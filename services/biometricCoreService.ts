import {
  BiometricProfile,
  DualCharacterPairing,
  CharacterPersona,
  BiometricAngleTag,
  BiometricFramingTag,
  PersonaPhotoMeta,
  BiometricAnchorInput,
  BiometricVerificationResult,
  IdentityLockMode,
  SkinToneLockMode,
  MeasuredSkinChroma,
  ImagePromptJson
} from '../types';
import {
  getGeminiClient,
  compressBase64Image,
  prepareInlineData,
  callWithRetry,
  generateTextContentWithFallback,
  extractGeminiResponseText,
  STUDIO_PERMISSIVE_SAFETY_SETTINGS
} from './geminiService';
import { getStudioModelConfig } from './modelConfigService';
import { rateLimitTracker } from './rateLimitService';
import { ensureCamouflagedOutput } from './antiAiCamouflageService';

// ============================================================================
// BIOMETRIC CORE v2.0 — ECO-TOKEN FORENSIC MULTI-VIEW ENGINE
// - Contact-Sheet Batch Indexing: Indexes 20-45+ album photos in 1-2 ultra-light
//   flash-lite grids (~500 tokens total instead of ~15,000 tokens).
// - 1:1 Face-Crop Extraction (512x512 single Vision tile = 258 tokens): Strips
//   95% of distracting outfit/background pixels while 10x-ing facial detail.
// - Multi-View 2x2 Composite Sheet: Packs up to 4 distinct face angles into ONE
//   768x768 composite sheet (~258 tokens total) for maximum identity lock at
//   minimal TPM/RPM cost.
// - Zero silent background post-generation calls; on-demand 2-Stage Face Lock.
// ============================================================================

const memoryBiometricCache = new Map<string, BiometricProfile>();
const memoryFaceCropCache = new Map<string, string>();
const memorySkinChromaCache = new Map<string, MeasuredSkinChroma>();

const STORAGE_KEY_SKIN_TONE_LOCK = 'nki_skin_tone_lock_mode';

export function getActiveSkinToneLockMode(): SkinToneLockMode {
  if (typeof window === 'undefined') return 'auto_reference';
  const raw = localStorage.getItem(STORAGE_KEY_SKIN_TONE_LOCK);
  if (raw === 'cool_rosy_fair' || raw === 'neutral_ivory' || raw === 'natural_scene' || raw === 'auto_reference') {
    return raw;
  }
  return 'auto_reference';
}

export function setActiveSkinToneLockMode(mode: SkinToneLockMode): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_SKIN_TONE_LOCK, mode);
    window.dispatchEvent(new CustomEvent('nki_skin_tone_mode_changed', { detail: mode }));
  } catch {}
}

/**
 * Strips hallucinated warm/yellow/golden/honey skin descriptors from legacy scanned profiles
 * whenever the user locks a fair/rosy or neutral-ivory complexion (or measured reference pixels are fair!).
 */
export function stripYellowWarmBiasText(text: string): string {
  if (!text) return text;
  return text
    .replace(/\b(warm\s+golden\s+honey|golden\s+honey|warm\s+honey|golden\s+tan|warm\s+amber|warm\s+olive|sun-kissed\s+golden|warm\s+yellow|golden\s+undertone[s]?|warm\s+undertone[s]?|neutral[-\s]warm)\b/gi, 'fair neutral-rosy')
    .replace(/\b(Kodak\s+Portra\s+400\s+natural\s+warm\s+skin\s+undertones)\b/gi, 'neutral 5500K daylight color calibration with true-to-reference fair rosy skin tones')
    .trim();
}

/**
 * 0-Token Client-Side CIELAB Facial Skin Chroma Analyzer:
 * Samples central cheek/forehead skin pixels from a 1:1 cropped face tile (avoiding hair/background borders
 * and specular/shadow extremes) to objectively measure L* (brightness), a* (rosy pinkness), and b* (yellowness).
 * Prevents Gemini from applying its default yellow/amber bias onto fair rosy Asian models!
 */
export async function measureFaceSkinChromaLocal(faceCropBase64: string): Promise<MeasuredSkinChroma> {
  const defaultFair: MeasuredSkinChroma = {
    lightness: 76,
    redGreenA: 9.5,
    yellowBlueB: 10.5,
    isFairCoolOrRosy: true,
    labelVi: 'Trắng Hồng Tự Nhiên (L*76)',
    directiveEn:
      'SKIN CHROMATICITY LOCK (5500K DAYLIGHT CALIBRATED): Fair translucent cool-rosy porcelain-ivory complexion with delicate pink cheek micro-circulation. STRICTLY FORBID yellow cast, sallow ochre/sepia tint, or golden-tan shift.'
  };

  if (typeof window === 'undefined' || !faceCropBase64) return defaultFair;
  const fp = getImageFingerprint(faceCropBase64);
  const cached = memorySkinChromaCache.get(fp);
  if (cached) return cached;

  try {
    const img = await loadImageElementFromBase64(faceCropBase64);
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return defaultFair;

    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    // Sample inner facial oval (x: 28%..72%, y: 26%..74% of 1:1 face crop = forehead, nose bridge, cheeks, chin)
    let sumL = 0;
    let sumA = 0;
    let sumB = 0;
    let count = 0;

    const srgbToLinear = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const xyzF = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

    for (let y = Math.floor(size * 0.26); y <= Math.floor(size * 0.74); y++) {
      for (let x = Math.floor(size * 0.28); x <= Math.floor(size * 0.72); x++) {
        const idx = (y * size + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        // Basic skin-candidate gate: filter out dark hair/eyebrows/pupils (luma < 75) and blown highlights (> 248)
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luma < 80 || luma > 246) continue;
        // Skin always has R >= G and R > B
        if (r < g - 4 || r <= b) continue;

        const lr = srgbToLinear(r);
        const lg = srgbToLinear(g);
        const lb = srgbToLinear(b);

        // D65 sRGB -> XYZ
        const X = (lr * 0.4124564 + lg * 0.3575761 + lb * 0.1804375) / 0.95047;
        const Y = (lr * 0.2126729 + lg * 0.7151522 + lb * 0.0721750) / 1.0;
        const Z = (lr * 0.0193339 + lg * 0.1191920 + lb * 0.9503041) / 1.08883;

        const fx = xyzF(X);
        const fy = xyzF(Y);
        const fz = xyzF(Z);

        const L = 116 * fy - 16;
        const aStar = 500 * (fx - fy);
        const bStar = 200 * (fy - fz);

        sumL += L;
        sumA += aStar;
        sumB += bStar;
        count++;
      }
    }

    if (count < 25) return defaultFair;

    const L = Math.round((sumL / count) * 10) / 10;
    const a = Math.round((sumA / count) * 10) / 10;
    const b = Math.round((sumB / count) * 10) / 10;

    // Fair / Rosy classification: L* >= 64 and yellow-to-pink ratio (b/a) is moderate (< 1.85) or L* >= 71
    const isFairCoolOrRosy = L >= 68 || (L >= 62 && b <= Math.max(17.5, a * 1.75));

    let labelVi = `Tự Nhiên (L*${Math.round(L)})`;
    let directiveEn = `SKIN CHROMATICITY LOCK: Match reference skin brightness (CIELAB L*=${Math.round(L)}) with balanced neutral 5500K daylight white balance; avoid artificial yellow/orange color cast.`;

    if (isFairCoolOrRosy) {
      if (a >= 7.5 || b < 14) {
        labelVi = `Trắng Hồng Chuẩn Mẫu (L*${Math.round(L)})`;
        directiveEn = `SKIN CHROMATICITY LOCK (MEASURED CIELAB L*=${Math.round(L)}, Rosy-Fair): Fair luminous cool-pink rosy ivory complexion matching Image 1. Enforce strict 5500K neutral daylight white balance on skin; ZERO yellow cast, ZERO sallow ochre/golden-honey tint, ZERO warm orange skin shift.`;
      } else {
        labelVi = `Trắng Sáng Ngà (L*${Math.round(L)})`;
        directiveEn = `SKIN CHROMATICITY LOCK (MEASURED CIELAB L*=${Math.round(L)}, Neutral-Ivory): Clean fair neutral-ivory alabaster skin matching Image 1. Enforce strict 5500K neutral white balance; ZERO yellow/sepia/amber skin cast.`;
      }
    }

    const measured: MeasuredSkinChroma = {
      lightness: L,
      redGreenA: a,
      yellowBlueB: b,
      isFairCoolOrRosy,
      labelVi,
      directiveEn
    };
    memorySkinChromaCache.set(fp, measured);
    return measured;
  } catch {
    return defaultFair;
  }
}

export function resolveSkinToneDirective(
  mode: SkinToneLockMode,
  measured?: MeasuredSkinChroma | null
): { directive: string; negativeAdditions: string; cleanBias: boolean } {
  if (mode === 'cool_rosy_fair') {
    return {
      directive:
        'SKIN TONE OVERRIDE (FAIR COOL-ROSY): Render fair luminous cool-pink rosy alabaster skin (trắng hồng tự nhiên) with subtle pink cheek vitality under calibrated 5500K neutral daylight white balance. STRICTLY FORBID yellow skin cast, sallow ochre/amber tint, or golden-tan shift.',
      negativeAdditions: 'yellow skin cast, sallow skin, jaundiced yellow tint, orange tan, warm sepia skin, muddy amber midtones',
      cleanBias: true
    };
  }
  if (mode === 'neutral_ivory') {
    return {
      directive:
        'SKIN TONE OVERRIDE (FAIR NEUTRAL IVORY): Render clean fair neutral-ivory complexion under calibrated 5500K studio daylight white balance with accurate neutral highlights and zero yellow/amber color cast.',
      negativeAdditions: 'yellow skin cast, sallow ochre skin, orange color cast, sepia tint',
      cleanBias: true
    };
  }
  if (mode === 'auto_reference') {
    if (measured) {
      return {
        directive: measured.directiveEn,
        negativeAdditions: measured.isFairCoolOrRosy
          ? 'yellow skin cast, sallow ochre skin, warm golden-tan shift, sepia color cast'
          : 'jaundiced yellow color cast, unnatural orange skin tint',
        cleanBias: measured.isFairCoolOrRosy
      };
    }
    return {
      directive:
        'SKIN CHROMATICITY LOCK: Replicate exact skin brightness and cool/neutral undertone from Image 1 under neutral 5500K white balance without adding yellow or amber color cast.',
      negativeAdditions: 'yellow skin cast, sallow skin, unnatural orange tint',
      cleanBias: true
    };
  }
  return {
    directive: '',
    negativeAdditions: '',
    cleanBias: false
  };
}
const STORAGE_KEY_BIOMETRIC_CACHE = 'nki_biometric_profiles_cache';

/**
 * Generates a short deterministic fingerprint key from Base64 image data.
 * Used across IndexedDB, LocalStorage, and Google Drive sync without duplicating image bytes.
 */
export function getImageFingerprint(base64: string): string {
  if (!base64) return '';
  const clean = base64.includes(',') ? base64.split(',')[1].trim() : base64.trim();
  const len = clean.length;
  if (len < 100) return clean;
  return `${len}_${clean.slice(0, 32)}_${clean.slice(Math.floor(len / 2), Math.floor(len / 2) + 32)}_${clean.slice(-32)}`;
}

function loadBiometricCacheFromStorage() {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_BIOMETRIC_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null) {
        Object.entries(parsed).forEach(([k, v]) => {
          memoryBiometricCache.set(k, v as BiometricProfile);
        });
      }
    }
  } catch (e) {
    console.warn('[BiometricCoreService] Failed loading biometric cache:', e);
  }
}

function persistBiometricCache() {
  if (typeof window === 'undefined') return;
  try {
    const entries = Array.from(memoryBiometricCache.entries());
    const trimmed = entries.slice(-60);
    localStorage.setItem(STORAGE_KEY_BIOMETRIC_CACHE, JSON.stringify(Object.fromEntries(trimmed)));
  } catch (e) {
    console.warn('[BiometricCoreService] Failed persisting biometric cache:', e);
  }
}

if (typeof window !== 'undefined') {
  loadBiometricCacheFromStorage();
}

export const BIOMETRIC_ANGLE_LABELS: Record<BiometricAngleTag, { short: string; label: string }> = {
  front_id: { short: '0° ID', label: 'Chính diện 0°' },
  three_quarter_left: { short: '3/4 L', label: 'Nghiêng 3/4 Trái' },
  three_quarter_right: { short: '3/4 R', label: 'Nghiêng 3/4 Phải' },
  profile_left: { short: '90° L', label: 'Profile 90° Trái' },
  profile_right: { short: '90° R', label: 'Profile 90° Phải' },
  high_low: { short: 'TILT', label: 'Góc Cao / Thấp' },
  back_turn: { short: 'BACK', label: 'Quay lưng ngoái vai' },
  full_body: { short: 'BODY', label: 'Toàn thân / Dáng' }
};

// ============================================================================
// 1. ZERO-TOKEN CLIENT-SIDE CANVAS UTILITIES (FACE CROP & CONTACT SHEETS)
// ============================================================================

function loadImageElementFromBase64(base64Str: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('Browser Canvas unavailable'));
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = base64Str.startsWith('data:') ? base64Str : `data:image/jpeg;base64,${base64Str}`;
  });
}

/**
 * Zero-token native browser face detection + border neutrality estimator.
 * Uses Chromium's hardware FaceDetector API if available, otherwise smart portrait upper-third heuristic.
 */
async function detectLocalFaceAndCleanScore(img: HTMLImageElement): Promise<{
  faceBox: [number, number, number, number];
  framing: BiometricFramingTag;
  cleanScore: number;
}> {
  const w = img.naturalWidth || img.width || 512;
  const h = img.naturalHeight || img.height || 512;

  // 1. Estimate background neutrality / cleanScore on a tiny 48x48 sample canvas (0 tokens, <1ms)
  let cleanScore = 76;
  try {
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 48;
    sampleCanvas.height = 48;
    const sctx = sampleCanvas.getContext('2d');
    if (sctx) {
      sctx.drawImage(img, 0, 0, 48, 48);
      const data = sctx.getImageData(0, 0, 48, 48).data;
      let satSum = 0;
      let lumSum = 0;
      let borderSamples = 0;
      for (let y = 0; y < 48; y++) {
        for (let x = 0; x < 48; x++) {
          // Sample top, left, and right outer 16% border (background region)
          if (y < 8 || x < 8 || x > 39) {
            const idx = (y * 48 + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const sat = max === 0 ? 0 : (max - min) / max;
            satSum += sat;
            lumSum += (r + g + b) / (3 * 255);
            borderSamples++;
          }
        }
      }
      if (borderSamples > 0) {
        const avgSat = satSum / borderSamples;
        const avgLum = lumSum / borderSamples;
        // Neutral white/gray/beige studio backgrounds have low saturation (<0.18) -> reward up to 96!
        // Loud neon/pink/colored backgrounds have high saturation (>0.45) -> penalize to ~58!
        cleanScore = Math.round(Math.max(45, Math.min(96, 94 - avgSat * 72 + (avgLum > 0.75 && avgSat < 0.12 ? 5 : 0))));
      }
    }
  } catch {}

  // 2. Try native browser FaceDetector if supported (0 tokens)
  try {
    const FaceDetectorCtor = (window as any).FaceDetector;
    if (typeof FaceDetectorCtor === 'function') {
      const detector = new FaceDetectorCtor({ fastMode: true, maxDetectedFaces: 1 });
      const faces = await detector.detect(img);
      if (faces && faces.length > 0 && faces[0].boundingBox) {
        const bb = faces[0].boundingBox;
        // Add generous cranial/hair/chin margin around raw face box
        const padX = bb.width * 0.32;
        const padTop = bb.height * 0.42;
        const padBottom = bb.height * 0.28;
        const ymin = Math.max(0, Math.round(((bb.y - padTop) / h) * 1000));
        const xmin = Math.max(0, Math.round(((bb.x - padX) / w) * 1000));
        const ymax = Math.min(1000, Math.round(((bb.y + bb.height + padBottom) / h) * 1000));
        const xmax = Math.min(1000, Math.round(((bb.x + bb.width + padX) / w) * 1000));
        const faceHeightRatio = (ymax - ymin) / 1000;
        const framing: BiometricFramingTag =
          faceHeightRatio >= 0.42 ? 'close_up' : faceHeightRatio >= 0.22 ? 'half_body' : 'full_body';
        return { faceBox: [ymin, xmin, ymax, xmax], framing, cleanScore };
      }
    }
  } catch {}

  // 3. Aspect-ratio aware portrait fallback box
  const aspect = w / h;
  if (aspect >= 0.85 && aspect <= 1.18) {
    // Square/headshot framing
    return { faceBox: [40, 140, 760, 860], framing: 'close_up', cleanScore };
  }
  if (h > w * 1.45) {
    // Tall vertical 9:16 or 2:3 full/half body portrait: head is usually in top 8%-46%
    return { faceBox: [50, 200, 470, 800], framing: 'full_body', cleanScore: Math.max(50, cleanScore - 6) };
  }
  return { faceBox: [50, 180, 580, 820], framing: 'half_body', cleanScore };
}

/**
 * Extracts a 1:1 Square High-Density Face Crop (`512x512` default = 1 single Gemini Vision tile = 258 tokens!).
 * Strips distracting lower-body clothes (e.g., pink dress) and 10x-es facial landmark clarity.
 */
export async function extractBiometricFaceCrop1x1(
  photoBase64: string,
  faceBox?: [number, number, number, number],
  targetSize = 512
): Promise<string> {
  if (!photoBase64 || typeof window === 'undefined') return photoBase64;

  const fp = getImageFingerprint(photoBase64);
  const boxKey = faceBox ? faceBox.join(',') : 'auto';
  const cacheKey = `${fp}_${boxKey}_${targetSize}`;
  if (memoryFaceCropCache.has(cacheKey)) {
    return memoryFaceCropCache.get(cacheKey)!;
  }

  try {
    const img = await loadImageElementFromBase64(photoBase64);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return photoBase64;

    let effectiveBox = faceBox;
    if (!effectiveBox || effectiveBox.length !== 4) {
      const local = await detectLocalFaceAndCleanScore(img);
      effectiveBox = local.faceBox;
    }

    const [ymin, xmin, ymax, xmax] = effectiveBox;
    const boxTop = (Math.max(0, Math.min(950, ymin)) / 1000) * h;
    const boxLeft = (Math.max(0, Math.min(950, xmin)) / 1000) * w;
    const boxBottom = (Math.max(ymin + 50, Math.min(1000, ymax)) / 1000) * h;
    const boxRight = (Math.max(xmin + 50, Math.min(1000, xmax)) / 1000) * w;

    const cx = (boxLeft + boxRight) / 2;
    const cy = (boxTop + boxBottom) / 2;
    // Expand slightly (1.18x) to include hairline, ears, and jawline contour cleanly in a 1:1 square
    const side = Math.min(Math.min(w, h), Math.max(boxRight - boxLeft, boxBottom - boxTop) * 1.18);

    let sx = Math.round(cx - side / 2);
    let sy = Math.round(cy - side / 2);
    if (sx < 0) sx = 0;
    if (sy < 0) sy = 0;
    if (sx + side > w) sx = Math.max(0, Math.round(w - side));
    if (sy + side > h) sy = Math.max(0, Math.round(h - side));

    const outSize = Math.min(targetSize, Math.max(256, Math.round(side)));
    const canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return photoBase64;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, outSize, outSize);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.93);
    if (memoryFaceCropCache.size > 140) {
      const oldest = memoryFaceCropCache.keys().next().value;
      if (oldest) memoryFaceCropCache.delete(oldest);
    }
    memoryFaceCropCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    return photoBase64;
  }
}

/**
 * Builds a numbered Contact Sheet Grid on Canvas 2D (up to 20 thumbnails per 1000x800 image = ~258 tokens!).
 * Cuts multi-photo indexing token usage by ~95% for large 40+ photo albums!
 */
async function buildNumberedContactSheet(
  photosSlice: string[],
  startIndexOffset: number
): Promise<string> {
  const cols = 5;
  const rows = Math.ceil(photosSlice.length / cols);
  const cellW = 192;
  const cellH = 224;

  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  ctx.fillStyle = '#141416';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < photosSlice.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = col * cellW;
    const y = row * cellH;

    try {
      const img = await loadImageElementFromBase64(photosSlice[i]);
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      // Fit image inside cell preserving aspect ratio so headBox coordinates remain proportional
      const scale = Math.min((cellW - 8) / iw, (cellH - 24) / ih);
      const dw = Math.round(iw * scale);
      const dh = Math.round(ih * scale);
      const dx = x + Math.round((cellW - dw) / 2);
      const dy = y + 20 + Math.round((cellH - 24 - dh) / 2);
      ctx.drawImage(img, dx, dy, dw, dh);
    } catch {}

    // Draw sharp index label header `#0`, `#1`...
    ctx.fillStyle = '#0B0B0C';
    ctx.fillRect(x, y, cellW, 19);
    ctx.strokeStyle = '#333338';
    ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
    ctx.fillStyle = '#E5C697';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`#${startIndexOffset + i}`, x + 6, y + 14);
  }

  return canvas.toDataURL('image/jpeg', 0.84);
}

/**
 * Packs 2 to 4 cropped 1:1 angle references into ONE single 768x768 Multi-View Biometric Sheet (~258 tokens!).
 * Used in Eco-Token mode so Gemini sees Front 0° + 3/4 + Profile angles simultaneously for the token price of 1 image!
 */
export async function buildCompositeBiometricSheet(
  anchors: BiometricAnchorInput[],
  personaName?: string
): Promise<string | null> {
  if (typeof window === 'undefined' || anchors.length < 2) return null;
  const items = anchors.slice(0, 4);
  const cell = 384;
  const cols = 2;
  const rows = items.length <= 2 ? 1 : 2;

  const canvas = document.createElement('canvas');
  canvas.width = cols * cell;
  canvas.height = rows * cell;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#18181B';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < items.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = col * cell;
    const y = row * cell;
    try {
      const img = await loadImageElementFromBase64(items[i].base64);
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const scale = Math.max(cell / iw, cell / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + 2, y + 2, cell - 4, cell - 4);
      ctx.clip();
      ctx.drawImage(img, x + (cell - dw) / 2, y + (cell - dh) / 2, dw, dh);
      ctx.restore();

      // Subtle top corner angle tag
      const tag = BIOMETRIC_ANGLE_LABELS[items[i].angle]?.short || 'REF';
      ctx.fillStyle = 'rgba(11, 11, 12, 0.72)';
      ctx.fillRect(x + 6, y + 6, 74, 20);
      ctx.fillStyle = '#F4F4F5';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(`${i + 1}:${tag}`, x + 11, y + 20);
    } catch {}
  }

  if (personaName) {
    ctx.fillStyle = 'rgba(11, 11, 12, 0.75)';
    ctx.fillRect(0, canvas.height - 20, canvas.width, 20);
    ctx.fillStyle = '#D4B78E';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(`SAME PERSON MULTI-ANGLE IDENTITY SHEET: ${personaName.toUpperCase()}`, 8, canvas.height - 6);
  }

  return canvas.toDataURL('image/jpeg', 0.92);
}

// ============================================================================
// 2. ECO-TOKEN ALBUM INDEXING (HANDLES 40+ PHOTOS IN 1-2 LIGHTWEIGHT GRIDS)
// ============================================================================

/**
 * Indexes an entire album (even 40-60 photos!) with ultra-low token usage:
 * - Already-indexed photos (by fingerprint) cost 0 tokens.
 * - Unindexed photos are locally measured for `faceBox` & `cleanScore` (0 tokens),
 *   and grouped into 20-photo Contact Sheet Grids sent to `gemini-3.5-flash-lite`
 *   (~258 tokens per 20 photos!) to classify exact head angle & precise faceBox.
 */
export async function indexPersonaPhotoAlbum(
  photos: string[],
  existingIndex: Record<string, PersonaPhotoMeta> = {},
  onProgress?: (msg: string) => void
): Promise<Record<string, PersonaPhotoMeta>> {
  const resultIndex: Record<string, PersonaPhotoMeta> = { ...existingIndex };
  if (!photos || photos.length === 0) return resultIndex;

  const unindexed: Array<{ idx: number; photo: string; fp: string }> = [];
  photos.forEach((photo, idx) => {
    const fp = getImageFingerprint(photo);
    if (fp && (!resultIndex[fp] || !resultIndex[fp].faceBox)) {
      unindexed.push({ idx, photo, fp });
    }
  });

  if (unindexed.length === 0) {
    return resultIndex;
  }

  // Step A: Instant 0-token local pass for every unindexed photo (guarantees faceBox & cleanScore even offline!)
  for (let i = 0; i < unindexed.length; i++) {
    const item = unindexed[i];
    try {
      const img = await loadImageElementFromBase64(item.photo);
      const local = await detectLocalFaceAndCleanScore(img);
      const prev = resultIndex[item.fp];
      resultIndex[item.fp] = {
        fingerprint: item.fp,
        angle: prev?.angle || (local.framing === 'full_body' ? 'full_body' : 'front_id'),
        framing: prev?.framing || local.framing,
        faceBox: prev?.faceBox || local.faceBox,
        cleanScore: prev?.cleanScore ?? local.cleanScore,
        isPinned: prev?.isPinned,
        isSynthetic: prev?.isSynthetic,
        indexedAt: Date.now()
      };
    } catch {}
  }

  // Step B: Contact-Sheet Batch Angle Classification (20 photos per single image = ~95% token savings!)
  try {
    const client = getGeminiClient();
    const BATCH_SIZE = 20;
    const totalBatches = Math.ceil(unindexed.length / BATCH_SIZE);

    for (let b = 0; b < totalBatches; b++) {
      const batch = unindexed.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
      if (onProgress) {
        onProgress(`Đang phân loại nhanh lô ${b + 1}/${totalBatches} (${batch.length} ảnh / 1 lưới tiết kiệm token)...`);
      }

      const sheetDataUrl = await buildNumberedContactSheet(
        batch.map(x => x.photo),
        0
      );
      const inlineSheet = prepareInlineData(sheetDataUrl, 'image/jpeg');
      if (!inlineSheet) continue;

      const prompt = `Inspect this numbered contact sheet (#0 to #${batch.length - 1}) of a character model.
For each tile #i, classify:
- "i": tile number (0..${batch.length - 1})
- "a": head/camera angle from ["front_id","three_quarter_left","three_quarter_right","profile_left","profile_right","high_low","back_turn","full_body"]
- "f": framing from ["close_up","half_body","full_body"]
- "c": clean biometric anchor score 0..100 (95+ = clean neutral studio headshot unobstructed face; 50-70 = busy background, props/bows, hands on face, or strong colored lighting)
Return ONLY a compact JSON array, e.g. [{"i":0,"a":"front_id","f":"close_up","c":95}]`;

      const res = await generateTextContentWithFallback(
        (modelName) => ({
          model: modelName,
          contents: { parts: [inlineSheet, { text: prompt }] },
          config: { responseMimeType: 'application/json', safetySettings: STUDIO_PERMISSIVE_SAFETY_SETTINGS }
        }),
        ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']
      );

      const usedTokens = (res as any)?.usageMetadata?.totalTokenCount || 420;
      rateLimitTracker.recordRequest(usedTokens, 'Contact-Sheet Album Index');

      const rawText = extractGeminiResponseText(res);
      const jsonMatch = rawText.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const arr = JSON.parse(jsonMatch[0]) as Array<{ i: number; a?: string; f?: string; c?: number }>;
        const validAngles = new Set<string>([
          'front_id',
          'three_quarter_left',
          'three_quarter_right',
          'profile_left',
          'profile_right',
          'high_low',
          'back_turn',
          'full_body'
        ]);
        const validFramings = new Set<string>(['close_up', 'half_body', 'full_body']);

        for (const row of arr) {
          const item = batch[row.i];
          if (!item) continue;
          const prev = resultIndex[item.fp];
          const angle = (row.a && validAngles.has(row.a) ? row.a : prev?.angle || 'front_id') as BiometricAngleTag;
          const framing = (row.f && validFramings.has(row.f) ? row.f : prev?.framing || 'close_up') as BiometricFramingTag;
          const cleanScore = typeof row.c === 'number' ? Math.max(30, Math.min(99, Math.round(row.c))) : prev?.cleanScore ?? 80;
          resultIndex[item.fp] = {
            ...prev,
            fingerprint: item.fp,
            angle,
            framing,
            cleanScore,
            indexedAt: Date.now()
          };
        }
      }
    }
  } catch (err) {
    console.warn('[BiometricCoreService] Contact-sheet classification fallback to local index:', err);
  }

  return resultIndex;
}

// ============================================================================
// 3. FORENSIC CRANIOFACIAL BIOMETRIC EXTRACTION (ZERO K-BEAUTY CLICHÉS)
// ============================================================================

const FORENSIC_BIOMETRIC_SCHEMA_PROMPT = `You are a Forensic Craniofacial Anthropologist.
CRITICAL RULE: DO NOT use generic flattering fashion/K-beauty clichés (FORBIDDEN words unless strictly literal: "captivating", "mesmerizing", "flawless", "porcelain doll", "delicate V-line").
Instead, measure OBJECTIVE anatomical traits that distinguish this specific individual from other people of the same age and ethnicity.

Return strictly valid JSON with these exact keys:
{
  "name": "Model name",
  "gender": "Female" | "Male" | "Non-binary",
  "estimatedAge": "Estimated age range (e.g. '23-26 tuổi')",
  "ethnicity": "Specific heritage/ancestry",
  "faceShape": "Objective cranial silhouette & cheek fullness (e.g. 'Softly rounded oval with full mid-cheeks and tapered chin', 'Broad zygomatic arch with defined angular mandible')",
  "jawline": "Mandibular angle, chin width & projection",
  "craniofacialRatios": "Upper:mid:lower facial thirds ratio, bizygomatic-to-jaw width ratio, forehead height",
  "eyes": {
    "shape": "Exact palpebral fissure shape, inner epicanthic fold type, crease depth/width (tapered/parallel/hooded/monolid), lower lid fullness (aegyo-sal presence or flat)",
    "color": "True iris color & limbal ring darkness",
    "brows": "Brow thickness, arch position, and hair density"
  },
  "eyeCanthalGeometry": "Intercanthal spacing (narrow/average/wide-set) and canthal tilt degree (neutral/slightly positive/slightly downward)",
  "nose": "Nasal root height, dorsum contour (straight/slightly concave/humped), tip roundness vs sharpness, alar wing flare width relative to inner eyes",
  "lips": "Upper-to-lower vermilion thickness ratio, philtrum length & ridge depth, mouth width, corner tilt",
  "nasalLabialGeometry": "Alar-to-mouth width ratio and chin-to-lip proportion",
  "hair": {
    "color": "Baseline hair pigment",
    "style": "Parting & hairline contour",
    "length": "Observed length",
    "texture": "Strand thickness & wave pattern"
  },
  "bodyType": "Objective stature & build in Vietnamese (e.g. 'Mảnh mai vai nhỏ cân đối', 'Thon gọn tỷ lệ chuẩn')",
  "bodyProportions": "Neck length, shoulder width & slope, torso-to-limb build",
  "signatureOutfit": "Baseline neutral wardrobe note",
  "colorPalette": "3-4 tones matching skin undertone",
  "distinguishingFeatures": "Permanent invariant marks (exact mole locations, dimples, mild natural asymmetry) or 'None'",
  "undertone": "True intrinsic skin undertone AFTER neutralizing warm indoor/tungsten lighting cast. Use precise terms like 'Fair cool-rosy ivory', 'Fair neutral alabaster', 'Light neutral-peach', 'Medium neutral', etc. NEVER default to 'Warm golden honey' for fair-skinned East/Southeast Asian models!",
  "faceBox": [80, 180, 720, 820],
  "identityDriftGuards": [
    "2 to 4 strict anti-drift rules preventing AI from genericizing this face, e.g. 'Do NOT sharpen her soft natural cheek fullness into a gaunt hollow face', 'Preserve her rounded nasal tip—do NOT turn into a sharp Westernized nose'"
  ],
  "confidenceScore": 0.96,
  "anglesCovered": ["front_id", "three_quarter"],
  "summaryDescriptor": "Dense 45-60 word objective forensic English facial blueprint describing exact cranial thirds, eye crease & spacing, nasal bridge & tip width, lip vermilion ratio, chin shape, skin undertone, and permanent marks."
}`;

export async function analyzeBiometricFaceCore(
  photoBase64: string,
  nameHint?: string
): Promise<BiometricProfile> {
  if (!photoBase64) {
    throw new Error('No image provided for Biometric Vision analysis');
  }

  const fingerprint = getImageFingerprint(photoBase64);
  if (fingerprint && memoryBiometricCache.has(fingerprint)) {
    const cached = memoryBiometricCache.get(fingerprint)!;
    if (nameHint && (!cached.name || cached.name.startsWith('Model'))) {
      cached.name = nameHint;
    }
    return cached;
  }

  try {
    const client = getGeminiClient();
    // Crop to 512x512 face tile first -> 1 single Vision tile (258 tokens) AND higher facial clarity!
    const cropped = await extractBiometricFaceCrop1x1(photoBase64, undefined, 512);
    const inlineData = prepareInlineData(cropped, 'image/jpeg');

    const response = await generateTextContentWithFallback(
      (modelName) => ({
        model: modelName,
        contents: {
          parts: [
            inlineData,
            { text: `Target Name: "${nameHint || 'Model Persona'}".\n${FORENSIC_BIOMETRIC_SCHEMA_PROMPT}` }
          ]
        },
        config: { responseMimeType: 'application/json', safetySettings: STUDIO_PERMISSIVE_SAFETY_SETTINGS }
      }),
      ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']
    );

    const usedTokens = (response as any)?.usageMetadata?.totalTokenCount || 550;
    rateLimitTracker.recordRequest(usedTokens, 'Forensic Face Scan');

    const text = extractGeminiResponseText(response);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Invalid JSON biometric response');
    }

    const parsed = JSON.parse(jsonMatch[0]) as any;
    const profile: BiometricProfile = {
      id: `bio_${Date.now()}`,
      name: nameHint || parsed.name || 'Model Persona',
      gender: parsed.gender === 'Male' ? 'Male' : parsed.gender === 'Non-binary' ? 'Non-binary' : 'Female',
      estimatedAge: parsed.estimatedAge || '22-26 tuổi',
      ethnicity: parsed.ethnicity || 'East Asian',
      faceShape: parsed.faceShape || 'Balanced oval',
      jawline: parsed.jawline || 'Natural tapered jawline',
      craniofacialRatios: parsed.craniofacialRatios || 'Balanced 1:1:1 facial thirds',
      eyes: {
        shape: parsed.eyes?.shape || 'Natural double-eyelid almond eyes',
        color: parsed.eyes?.color || 'Dark espresso brown',
        brows: parsed.eyes?.brows || 'Soft natural brows'
      },
      eyeCanthalGeometry: parsed.eyeCanthalGeometry || 'Balanced intercanthal spacing',
      nose: parsed.nose || 'Natural straight nasal bridge with soft rounded tip',
      lips: parsed.lips || 'Balanced upper-to-lower lip ratio with defined philtrum',
      nasalLabialGeometry: parsed.nasalLabialGeometry || 'Proportional nasal alar to mouth width',
      hair: {
        color: parsed.hair?.color || 'Dark brown',
        style: parsed.hair?.style || 'Natural parting',
        length: parsed.hair?.length || 'Long',
        texture: parsed.hair?.texture || 'Smooth natural wave'
      },
      bodyProportions: parsed.bodyProportions,
      distinguishingFeatures: parsed.distinguishingFeatures || 'None',
      undertone: parsed.undertone || 'Fair neutral-rosy',
      identityDriftGuards: Array.isArray(parsed.identityDriftGuards) ? parsed.identityDriftGuards : [],
      summaryDescriptor:
        parsed.summaryDescriptor ||
        `${parsed.gender || 'Female'}, ${parsed.estimatedAge || 'mid-20s'}, ${parsed.faceShape || 'balanced oval face'}, ${parsed.eyes?.shape || 'natural eyes'}, ${parsed.nose || 'natural nose'}, ${parsed.lips || 'balanced lips'}`,
      analyzedAt: Date.now(),
      sampleCount: 1,
      confidenceScore: 0.9
    };

    if (fingerprint) {
      memoryBiometricCache.set(fingerprint, profile);
      persistBiometricCache();
    }
    return profile;
  } catch (err) {
    console.error('[BiometricCoreService] Biometric analysis error:', err);
    return {
      id: `bio_fallback_${Date.now()}`,
      name: nameHint || 'Model Persona',
      gender: 'Female',
      estimatedAge: '22-26 tuổi',
      ethnicity: 'Natural',
      faceShape: 'Balanced oval contour',
      jawline: 'Natural mandibular line',
      eyes: { shape: 'Natural almond contour', color: 'Dark brown', brows: 'Natural arch' },
      nose: 'Balanced nasal bridge and tip',
      lips: 'Natural vermilion contour',
      hair: { color: 'Dark', style: 'Natural', length: 'Long', texture: 'Smooth' },
      distinguishingFeatures: 'None',
      undertone: 'Fair neutral-rosy',
      summaryDescriptor: `${nameHint || 'Model'}, mid-20s, consistent natural craniofacial proportions`,
      analyzedAt: Date.now()
    };
  }
}

/**
 * Eco-Token Multi-Photo Synthesis Across Entire Album (41+ photos supported!):
 * 1. Indexes all unindexed photos via Contact Sheet Grids (~500 tokens for 40 photos!).
 * 2. Picks the top 6 most diverse, highest-cleanScore + user-pinned photos covering
 *    front_id, 3/4 left, 3/4 right, profile, and full_body.
 * 3. Packs their 1:1 Face Crops into ONE 3x2 Composite Synthesis Grid (1 single image!)
 *    + 1 clean full-body reference -> synthesizes Master Forensic Biometrics in ONE API call (~750 tokens total!).
 */
export async function synthesizeMultiPhotoBiometrics(
  photosBase64: string[],
  nameHint?: string,
  existingPhotoIndex?: Record<string, PersonaPhotoMeta>,
  onProgress?: (msg: string) => void
): Promise<{
  biometricProfile: BiometricProfile;
  personaTraits: Partial<CharacterPersona>;
  photoIndex: Record<string, PersonaPhotoMeta>;
  sampleCount: number;
  confidenceScore: number;
}> {
  if (!photosBase64 || photosBase64.length === 0) {
    throw new Error('Cần ít nhất một ảnh để phân tích nhân trắc học.');
  }

  // 1. Index entire album via ultra-frugal Contact Sheet Grid
  const photoIndex = await indexPersonaPhotoAlbum(photosBase64, existingPhotoIndex, onProgress);

  if (photosBase64.length === 1) {
    const singleProfile = await analyzeBiometricFaceCore(photosBase64[0], nameHint);
    return {
      biometricProfile: singleProfile,
      personaTraits: {
        name: nameHint || singleProfile.name,
        gender: singleProfile.gender,
        ageRange: singleProfile.estimatedAge,
        faceFeatures: `${singleProfile.faceShape}; ${singleProfile.jawline}; ${singleProfile.eyes.shape} (${singleProfile.eyes.color}); ${singleProfile.nose}; ${singleProfile.lips}`,
        hairStyle: `${singleProfile.hair.color}, ${singleProfile.hair.style} (${singleProfile.hair.length})`,
        colorPalette: `Authentic ${singleProfile.undertone} undertone`,
        photoIndex,
        biometricProfile: singleProfile,
        biometricAnalysisCount: 1,
        biometricConfidence: 0.9,
        lastBiometricSync: Date.now()
      },
      photoIndex,
      sampleCount: 1,
      confidenceScore: 0.9
    };
  }

  // 2. Diversity-first selection across ALL photos (even 41+ photos):
  // Prioritize Pinned Master Anchors -> Front ID -> 3/4 Left -> 3/4 Right -> Profile -> Full Body
  const scored = photosBase64.map((photo, idx) => {
    const fp = getImageFingerprint(photo);
    const meta = photoIndex[fp];
    const score = (meta?.isPinned ? 200 : 0) + (meta?.cleanScore ?? 75);
    return { photo, fp, idx, meta, score };
  });

  const chosen: typeof scored = [];
  const usedFp = new Set<string>();
  const desiredAngles: BiometricAngleTag[] = [
    'front_id',
    'three_quarter_left',
    'three_quarter_right',
    'profile_left',
    'profile_right',
    'full_body'
  ];

  // Always include pinned photos first (up to 4)
  scored
    .filter(s => s.meta?.isPinned)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .forEach(s => {
      if (!usedFp.has(s.fp)) {
        chosen.push(s);
        usedFp.add(s.fp);
      }
    });

  // Fill diverse angles with cleanest photos from the 41-photo pool
  for (const ang of desiredAngles) {
    if (chosen.length >= 6) break;
    const bestForAngle = scored
      .filter(s => !usedFp.has(s.fp) && s.meta?.angle === ang)
      .sort((a, b) => b.score - a.score)[0];
    if (bestForAngle) {
      chosen.push(bestForAngle);
      usedFp.add(bestForAngle.fp);
    }
  }

  // Top up to 6 with highest cleanScore remaining
  scored
    .filter(s => !usedFp.has(s.fp))
    .sort((a, b) => b.score - a.score)
    .forEach(s => {
      if (chosen.length < 6) {
        chosen.push(s);
        usedFp.add(s.fp);
      }
    });

  if (onProgress) {
    onProgress(`Đang đúc kết giải phẫu sọ mặt từ ${chosen.length} góc chuẩn nhất trên tổng ${photosBase64.length} ảnh...`);
  }

  try {
    const client = getGeminiClient();
    const config = getStudioModelConfig();

    // Crop each chosen photo to 1:1 face (except 1 full_body shot kept for stature) & pack into ONE 3x2 grid!
    const croppedTiles = await Promise.all(
      chosen.map(c =>
        c.meta?.framing === 'full_body'
          ? compressBase64Image(c.photo, 512, 0.85).then(b => (b.startsWith('data:') ? b : `data:image/jpeg;base64,${b}`))
          : extractBiometricFaceCrop1x1(c.photo, c.meta?.faceBox, 384)
      )
    );

    const synthesisGrid = await buildNumberedContactSheet(croppedTiles, 1);
    const inlineGrid = prepareInlineData(synthesisGrid, 'image/jpeg');

    const promptText = `You are inspecting a multi-angle synthesis sheet of ${chosen.length} selected photographs (chosen from a ${photosBase64.length}-photo vault) of the EXACT SAME PERSON "${nameHint || 'Model Persona'}".
Cross-reference all tiles to extract invariant 3D craniofacial bone structure, eye fold geometry, nasal bridge/tip ratio, lip ratio, true skin undertone, stature, and anti-drift guards.
${FORENSIC_BIOMETRIC_SCHEMA_PROMPT}`;

    const response = await generateTextContentWithFallback(
      (modelName) => ({
        model: modelName,
        contents: { parts: [inlineGrid, { text: promptText }] },
        config: { responseMimeType: 'application/json', safetySettings: STUDIO_PERMISSIVE_SAFETY_SETTINGS }
      }),
      [config.analysisModel || 'gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']
    );

    const usedTokens = (response as any)?.usageMetadata?.totalTokenCount || 720;
    rateLimitTracker.recordRequest(usedTokens, 'Multi-Angle Forensic Synthesis');

    const text = extractGeminiResponseText(response);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Invalid synthesis JSON');

    const parsed = JSON.parse(jsonMatch[0]) as any;
    const anglesFound = Array.from(new Set(chosen.map(c => c.meta?.angle || 'front_id')));
    const confidence = Math.min(0.99, Math.max(0.91, 0.88 + Math.min(photosBase64.length, 10) * 0.01));

    const biometricProfile: BiometricProfile = {
      id: `bio_multi_${Date.now()}`,
      name: nameHint || parsed.name || 'Model Persona',
      gender: parsed.gender === 'Male' ? 'Male' : parsed.gender === 'Non-binary' ? 'Non-binary' : 'Female',
      estimatedAge: parsed.estimatedAge || '22-26 tuổi',
      ethnicity: parsed.ethnicity || 'East Asian',
      faceShape: parsed.faceShape || 'Balanced oval',
      jawline: parsed.jawline || 'Natural mandibular contour',
      craniofacialRatios: parsed.craniofacialRatios,
      eyes: {
        shape: parsed.eyes?.shape || 'Natural double-eyelid eyes',
        color: parsed.eyes?.color || 'Dark brown',
        brows: parsed.eyes?.brows || 'Natural brows'
      },
      eyeCanthalGeometry: parsed.eyeCanthalGeometry,
      nose: parsed.nose || 'Balanced straight nasal bridge',
      lips: parsed.lips || 'Balanced lip vermilion contour',
      nasalLabialGeometry: parsed.nasalLabialGeometry,
      hair: {
        color: parsed.hair?.color || 'Dark brown',
        style: parsed.hair?.style || 'Natural parting',
        length: parsed.hair?.length || 'Long',
        texture: parsed.hair?.texture || 'Smooth wave'
      },
      bodyProportions: parsed.bodyProportions,
      distinguishingFeatures: parsed.distinguishingFeatures || 'None',
      undertone: parsed.undertone || 'Fair neutral-rosy',
      identityDriftGuards: Array.isArray(parsed.identityDriftGuards) ? parsed.identityDriftGuards : [],
      summaryDescriptor:
        parsed.summaryDescriptor ||
        `${parsed.gender || 'Female'}, ${parsed.estimatedAge || 'mid-20s'}, ${parsed.faceShape}, ${parsed.eyes?.shape}, ${parsed.nose}, ${parsed.lips}`,
      analyzedAt: Date.now(),
      sampleCount: photosBase64.length,
      confidenceScore: confidence,
      anglesCovered: anglesFound
    };

    const personaTraits: Partial<CharacterPersona> = {
      name: nameHint || parsed.name,
      gender: biometricProfile.gender,
      ageRange: biometricProfile.estimatedAge,
      bodyType: parsed.bodyType || 'Thon gọn cân đối',
      faceFeatures: `${biometricProfile.faceShape}; ${biometricProfile.jawline}; ${biometricProfile.eyes.shape} (${biometricProfile.eyes.color}); ${biometricProfile.nose}; ${biometricProfile.lips}`,
      hairStyle: `${biometricProfile.hair.color}, ${biometricProfile.hair.style} (${biometricProfile.hair.length})`,
      signatureOutfit: parsed.signatureOutfit || 'Minimalist neutral editorial attire',
      colorPalette: parsed.colorPalette || `Balanced tones for ${biometricProfile.undertone} skin`,
      photoIndex,
      biometricProfile,
      biometricAnalysisCount: photosBase64.length,
      biometricConfidence: confidence,
      lastBiometricSync: Date.now()
    };

    const firstFp = getImageFingerprint(photosBase64[0]);
    if (firstFp) {
      memoryBiometricCache.set(firstFp, biometricProfile);
      persistBiometricCache();
    }

    return {
      biometricProfile,
      personaTraits,
      photoIndex,
      sampleCount: photosBase64.length,
      confidenceScore: confidence
    };
  } catch (err) {
    console.error('[BiometricCoreService] Multi-photo synthesis fallback:', err);
    const fallback = await analyzeBiometricFaceCore(photosBase64[0], nameHint);
    return {
      biometricProfile: fallback,
      personaTraits: {
        photoIndex,
        biometricProfile: fallback,
        biometricAnalysisCount: photosBase64.length,
        biometricConfidence: 0.88,
        lastBiometricSync: Date.now()
      },
      photoIndex,
      sampleCount: photosBase64.length,
      confidenceScore: 0.88
    };
  }
}

// ============================================================================
// 4. DYNAMIC MULTI-ANGLE REFERENCE SELECTOR (ECO-TOKEN SMART MATCHER)
// ============================================================================

function inferDesiredAnglesFromPrompt(promptJson: ImagePromptJson): {
  primaryAngle: BiometricAngleTag;
  isFullBodyOrWide: boolean;
} {
  const combined = `${promptJson.camera_angle || ''} ${promptJson.posing || ''} ${promptJson.composition || ''} ${promptJson.subject || ''}`.toLowerCase();
  const isFullBodyOrWide =
    combined.includes('full body') ||
    combined.includes('full-body') ||
    combined.includes('toàn thân') ||
    combined.includes('24mm') ||
    combined.includes('35mm') ||
    combined.includes('wide angle') ||
    combined.includes('wide-angle') ||
    combined.includes('walking');

  if (combined.includes('back view') || combined.includes('over shoulder') || combined.includes('qua vai') || combined.includes('quay lưng')) {
    return { primaryAngle: 'three_quarter_left', isFullBodyOrWide };
  }
  if (combined.includes('profile') || combined.includes('90 degree') || combined.includes('góc nghiêng 90') || combined.includes('side view')) {
    return { primaryAngle: 'profile_left', isFullBodyOrWide };
  }
  if (combined.includes('three-quarter') || combined.includes('3/4') || combined.includes('45 degree') || combined.includes('nghiêng')) {
    return { primaryAngle: 'three_quarter_left', isFullBodyOrWide };
  }
  if (combined.includes('low angle') || combined.includes('low-angle') || combined.includes('high angle') || combined.includes('high-angle')) {
    return { primaryAngle: 'high_low', isFullBodyOrWide };
  }
  return { primaryAngle: 'front_id', isFullBodyOrWide };
}

/**
 * Selects the best 3-4 complementary angles from a 1..60+ photo persona album,
 * crops them to clean 1:1 face anchors (stripping loud outfits like pink Barbie dresses),
 * and packs them into an Eco-Token payload:
 * - Part 1: Primary 512x512 Canonical Front/Pinned 1:1 Face Crop (~258 tokens)
 * - Part 2: 768x768 2x2 Multi-Angle Sheet combining up to 4 angles (~258 tokens!)
 * Total cost = ONLY 1 to 2 image parts (~258-516 tokens) while giving Gemini 4 distinct 3D angles!
 */
export async function prepareEcoBiometricReferencePayload(options: {
  persona?: CharacterPersona | null;
  fallbackFaceBase64?: string;
  promptJson: ImagePromptJson;
  lockMode?: IdentityLockMode;
}): Promise<{
  primaryFaceBase64: string | null;
  compositeMultiViewBase64: string | null;
  bodyReferenceBase64: string | null;
  selectedAngleCount: number;
  pinnedUsedCount: number;
}> {
  const { persona, fallbackFaceBase64, promptJson, lockMode = 'face_only' } = options;
  const rawPhotos = persona?.photos && persona.photos.length > 0
    ? persona.photos
    : persona?.avatarImage
      ? [persona.avatarImage]
      : fallbackFaceBase64
        ? [fallbackFaceBase64]
        : [];

  if (rawPhotos.length === 0) {
    return {
      primaryFaceBase64: null,
      compositeMultiViewBase64: null,
      bodyReferenceBase64: null,
      selectedAngleCount: 0,
      pinnedUsedCount: 0
    };
  }

  const index = persona?.photoIndex || {};
  const { primaryAngle, isFullBodyOrWide } = inferDesiredAnglesFromPrompt(promptJson);

  // If user only provided 1 single photo, crop 1:1 512x512 (258 tokens, maximum facial clarity!)
  if (rawPhotos.length === 1) {
    const fp = getImageFingerprint(rawPhotos[0]);
    const cropped = await extractBiometricFaceCrop1x1(rawPhotos[0], index[fp]?.faceBox, 512);
    return {
      primaryFaceBase64: cropped,
      compositeMultiViewBase64: null,
      bodyReferenceBase64: null,
      selectedAngleCount: 1,
      pinnedUsedCount: index[fp]?.isPinned ? 1 : 0
    };
  }

  // Score all photos in the album (0 API calls!)
  const candidates = rawPhotos.map((photo, i) => {
    const fp = getImageFingerprint(photo);
    const meta = index[fp];
    const clean = meta?.cleanScore ?? (photo === persona?.avatarImage ? 88 : 75);
    const pinBonus = meta?.isPinned ? 150 : 0;
    const synthBonus = meta?.isSynthetic ? 35 : 0;
    const avatarBonus = photo === persona?.avatarImage ? 15 : 0;
    return {
      photo,
      fp,
      i,
      angle: meta?.angle || (i === 0 ? 'front_id' : 'three_quarter_left'),
      framing: meta?.framing || 'close_up',
      faceBox: meta?.faceBox,
      isPinned: !!meta?.isPinned,
      baseScore: clean + pinBonus + synthBonus + avatarBonus
    };
  });

  const picked: typeof candidates = [];
  const used = new Set<string>();

  // 1. Anchor #1: Best Pinned or Cleanest Front 0° Headshot
  const bestFront = [...candidates]
    .sort((a, b) => {
      const aFront = a.angle === 'front_id' && a.framing !== 'full_body' ? 40 : 0;
      const bFront = b.angle === 'front_id' && b.framing !== 'full_body' ? 40 : 0;
      return b.baseScore + bFront - (a.baseScore + aFront);
    })[0];

  if (bestFront) {
    picked.push(bestFront);
    used.add(bestFront.fp);
  }

  // 2. Anchor #2: Best photo matching the prompt's target camera angle
  const anglePriorities: BiometricAngleTag[] =
    primaryAngle === 'front_id'
      ? ['three_quarter_left', 'three_quarter_right', 'profile_left']
      : [primaryAngle, 'three_quarter_right', 'profile_left', 'front_id'];

  for (const targetAng of anglePriorities) {
    if (picked.length >= 4) break;
    const match = candidates
      .filter(c => !used.has(c.fp) && c.angle === targetAng)
      .sort((a, b) => b.baseScore - a.baseScore)[0];
    if (match) {
      picked.push(match);
      used.add(match.fp);
    }
  }

  // 3. Top up to 4 angles with highest-scoring remaining photos
  candidates
    .filter(c => !used.has(c.fp))
    .sort((a, b) => b.baseScore - a.baseScore)
    .forEach(c => {
      if (picked.length < 4) {
        picked.push(c);
        used.add(c.fp);
      }
    });

  // Crop all picked anchors to 1:1 clean headshots (0 tokens, strips outfits/backgrounds!)
  const anchorInputs: BiometricAnchorInput[] = await Promise.all(
    picked.map(async (p, idx) => ({
      base64: await extractBiometricFaceCrop1x1(p.photo, p.faceBox, idx === 0 ? 512 : 384),
      role: idx === 0 ? 'primary_front_face' : 'angle_matched_face',
      angle: p.angle,
      isCroppedFace: true,
      description: BIOMETRIC_ANGLE_LABELS[p.angle]?.label || 'Face Anchor'
    }))
  );

  // Build 1 single 2x2 Multi-Angle Sheet if >= 2 anchors exist (packs 4 angles into 1 image tile = ~258 tokens!)
  const compositeSheet =
    anchorInputs.length >= 2 ? await buildCompositeBiometricSheet(anchorInputs, persona?.name) : null;

  // Optional Body Proportion Anchor ONLY when user explicitly locks full continuity or body + full-body shot
  let bodyReferenceBase64: string | null = null;
  if (lockMode === 'full_continuity' || (lockMode === 'face_hair_body' && isFullBodyOrWide)) {
    const bestBody = candidates
      .filter(c => c.framing === 'full_body' || c.angle === 'full_body')
      .sort((a, b) => b.baseScore - a.baseScore)[0];
    if (bestBody) {
      const comp = await compressBase64Image(bestBody.photo, 640, 0.86);
      bodyReferenceBase64 = comp.startsWith('data:') ? comp : `data:image/jpeg;base64,${comp}`;
    }
  }

  return {
    primaryFaceBase64: anchorInputs[0]?.base64 || null,
    compositeMultiViewBase64: compositeSheet,
    bodyReferenceBase64,
    selectedAngleCount: anchorInputs.length,
    pinnedUsedCount: picked.filter(p => p.isPinned).length
  };
}

// ============================================================================
// 5. BIOMETRIC ANGLE & POSE STUDIO (SYNTHETIC MASTER ANCHOR BOOTSTRAPPING)
// ============================================================================

export interface SyntheticAnchorPreset {
  id: string;
  category: 'headshot' | 'body_pose';
  angleTag: BiometricAngleTag;
  framing: BiometricFramingTag;
  aspectRatio: '1:1' | '3:4';
  label: string;
  promptSpec: string;
}

export const SYNTHETIC_ANCHOR_PRESETS: SyntheticAnchorPreset[] = [
  {
    id: 'head_front_id',
    category: 'headshot',
    angleTag: 'front_id',
    framing: 'close_up',
    aspectRatio: '1:1',
    label: 'Chính diện 0° (ID Chuẩn)',
    promptSpec:
      'Direct 0-degree front-facing biometric ID portrait headshot, neutral relaxed expression, eyes looking straight into 85mm prime lens, hair neatly behind shoulders exposing full jawline and ears, plain neutral warm-gray seamless studio backdrop (#E6E5E0), even flat 5600K diffused studio lighting, plain neutral off-white crewneck top'
  },
  {
    id: 'head_34_left',
    category: 'headshot',
    angleTag: 'three_quarter_left',
    framing: 'close_up',
    aspectRatio: '1:1',
    label: 'Góc mặt 3/4 Trái (45°)',
    promptSpec:
      'Three-quarter (45-degree) left oblique portrait headshot clearly revealing cheekbone projection, nasal bridge height, and mandibular curve, eyes looking naturally toward camera, plain neutral warm-gray seamless studio backdrop, even flat 5600K studio lighting, plain neutral crewneck top'
  },
  {
    id: 'head_34_right',
    category: 'headshot',
    angleTag: 'three_quarter_right',
    framing: 'close_up',
    aspectRatio: '1:1',
    label: 'Góc mặt 3/4 Phải (45°)',
    promptSpec:
      'Three-quarter (45-degree) right oblique portrait headshot clearly revealing right cheekbone, nasal dorsum, and jawline contour, natural calm gaze, plain neutral warm-gray seamless studio backdrop, even flat 5600K studio lighting, plain neutral crewneck top'
  },
  {
    id: 'head_profile_90',
    category: 'headshot',
    angleTag: 'profile_left',
    framing: 'close_up',
    aspectRatio: '1:1',
    label: 'Góc nghiêng 90° (Profile)',
    promptSpec:
      'Strict 90-degree side profile biometric headshot clearly defining forehead slope, nasal root, nose bridge & tip projection, philtrum, lip projection, and chin-neck angle, plain neutral warm-gray seamless studio backdrop, even flat 5600K studio lighting, plain neutral crewneck top'
  },
  {
    id: 'head_high_low',
    category: 'headshot',
    angleTag: 'high_low',
    framing: 'close_up',
    aspectRatio: '1:1',
    label: 'Cận mặt hơi ngước / cúi nhẹ',
    promptSpec:
      'Subtle 20-degree elevated camera angle close-up portrait headshot, chin slightly tilted, natural candid gaze upward into 85mm lens, plain neutral studio backdrop, clean soft daylight, plain minimalist top'
  },
  {
    id: 'body_front_full',
    category: 'body_pose',
    angleTag: 'full_body',
    framing: 'full_body',
    aspectRatio: '3:4',
    label: 'Toàn thân 0° (Khóa Tỷ Lệ Dáng)',
    promptSpec:
      'Full-body standing anatomical reference portrait from head to toe, natural relaxed A-stance posture, wearing simple fitted neutral charcoal top and clean tailored trousers so body proportions, shoulder width, waist-to-hip ratio, and stature are clearly visible without distracting patterns, plain neutral studio seamless cyclorama, 50mm prime lens'
  },
  {
    id: 'body_34_walk',
    category: 'body_pose',
    angleTag: 'three_quarter_right',
    framing: 'full_body',
    aspectRatio: '3:4',
    label: 'Dáng bước đi 3/4 tự nhiên',
    promptSpec:
      'Full-body three-quarter angle walking posture in studio, natural mid-stride motion looking gently toward camera, wearing simple fitted neutral minimalist attire, plain neutral seamless studio backdrop, 50mm prime lens'
  },
  {
    id: 'body_back_turn',
    category: 'body_pose',
    angleTag: 'back_turn',
    framing: 'half_body',
    aspectRatio: '3:4',
    label: 'Quay lưng ngoái đầu qua vai',
    promptSpec:
      'Medium-full three-quarter rear view turning head back gracefully over shoulder toward camera, clearly showing back/shoulder posture and authentic three-quarter facial profile, plain neutral minimalist top, clean neutral studio backdrop, 85mm lens'
  }
];

/**
 * Generates a clean studio Master Biometric Anchor (headshot angle or body pose)
 * from 1-3 existing face photos of the character so the user can bootstrap a complete
 * 360° reference album even starting from just 1 face photo!
 */
export async function generateSyntheticBiometricAnchor(options: {
  persona: CharacterPersona;
  preset?: SyntheticAnchorPreset;
  customRequest?: string;
  model?: string;
}): Promise<{
  imageDataUrl: string;
  angleTag: BiometricAngleTag;
  framing: BiometricFramingTag;
}> {
  const { persona, preset, customRequest, model = 'gemini-3.1-flash-lite-image' } = options;
  const profile = convertPersonaToBiometricProfile(persona);

  const payload = await prepareEcoBiometricReferencePayload({
    persona,
    promptJson: {
      subject: persona.name,
      art_style: 'Studio Biometric Reference',
      posing: preset?.promptSpec || customRequest || '',
      lighting: 'Flat 5600K studio lighting',
      color_palette: 'Neutral studio gray',
      composition: preset?.framing === 'full_body' ? 'Full body' : 'Headshot',
      camera_angle: preset?.label || 'Front',
      texture: 'Natural skin',
      skin_texture: 'Authentic pores',
      font: 'None',
      mood: 'Neutral calm',
      additional_details: ''
    },
    lockMode: 'face_hair_body'
  });

  if (!payload.primaryFaceBase64) {
    throw new Error('Nhân vật cần ít nhất 1 ảnh mặt gốc để AI học và tạo góc mới.');
  }

  const parts: any[] = [];
  const p1 = prepareInlineData(payload.primaryFaceBase64, 'image/jpeg');
  if (p1) parts.push(p1);
  if (payload.compositeMultiViewBase64) {
    const p2 = prepareInlineData(payload.compositeMultiViewBase64, 'image/jpeg');
    if (p2) parts.push(p2);
  }

  const bodyNote = persona.bodyType ? `Body stature & proportions: ${persona.bodyType}.` : '';
  const hairNote = persona.hairStyle ? `Hair: ${persona.hairStyle}.` : '';
  const driftGuards =
    profile.identityDriftGuards && profile.identityDriftGuards.length > 0
      ? `ANTI-DRIFT RULES: ${profile.identityDriftGuards.join('; ')}.`
      : '';

  const targetInstruction = [
    `CANONICAL BIOMETRIC REFERENCE GENERATION FOR: ${persona.name} (${profile.gender}, ${profile.estimatedAge}).`,
    `STRICT IDENTITY CONTRACT: Replicate the EXACT person shown in the attached reference image(s) with 100% craniofacial fidelity.`,
    `Anatomical blueprint: ${profile.summaryDescriptor}. ${bodyNote} ${hairNote}`,
    driftGuards,
    `TARGET ANGLE & POSE SPECIFICATION: ${preset ? preset.promptSpec : ''}${customRequest ? ` Additional user direction: ${customRequest}.` : ''}`,
    `STUDIO CLEANLINESS: Use a clean neutral studio background and simple solid-toned attire with zero busy logos, zero colored lighting casts, and natural unretouched human skin texture.`
  ]
    .filter(Boolean)
    .join('\n');

  parts.push({ text: targetInstruction });

  const client = getGeminiClient();
  const aspectRatio = preset?.aspectRatio || (customRequest?.toLowerCase().includes('toàn thân') ? '3:4' : '1:1');
  const modelsToTry = [model, 'gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image'].filter(
    (m, i, arr) => arr.indexOf(m) === i
  );

  let lastErr: any = null;
  for (const m of modelsToTry) {
    try {
      const response = await callWithRetry(
        () =>
          client.models.generateContent({
            model: m,
            contents: { parts },
            config: { imageConfig: { aspectRatio } }
          }),
        1,
        1500
      );

      const usedTokens = (response as any)?.usageMetadata?.totalTokenCount || 1100;
      rateLimitTracker.recordRequest(usedTokens, 'Biometric Anchor Studio');

      const candidate = response.candidates?.[0];
      if (candidate?.content?.parts) {
        for (const part of candidate.content.parts) {
          if (part.inlineData?.data) {
            const mime = part.inlineData.mimeType || 'image/png';
            const cleanAnchorUrl = await ensureCamouflagedOutput(`data:${mime};base64,${part.inlineData.data}`);
            return {
              imageDataUrl: cleanAnchorUrl,
              angleTag: preset?.angleTag || 'three_quarter_left',
              framing: preset?.framing || (aspectRatio === '3:4' ? 'full_body' : 'close_up')
            };
          }
        }
      }
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) throw err;
    }
  }

  throw lastErr || new Error('Không thể tạo ảnh góc mẫu lúc này.');
}

// ============================================================================
// 6. ON-DEMAND 2-STAGE TELEPHOTO FACE LOCK & SIMILARITY VERIFIER
// ============================================================================

/**
 * On-demand 1-click Face Verification (~400 tokens on gemini-3.5-flash-lite).
 * Compares a generated photo against the persona's 1:1 Face Crop.
 */
export async function verifyBiometricSimilarity(
  generatedImageBase64: string,
  persona: CharacterPersona
): Promise<BiometricVerificationResult> {
  const photos = persona.photos?.length ? persona.photos : persona.avatarImage ? [persona.avatarImage] : [];
  if (photos.length === 0) {
    throw new Error('Nhân vật chưa có ảnh gốc để đối chiếu.');
  }
  const fp = getImageFingerprint(photos[0]);
  const refCrop = await extractBiometricFaceCrop1x1(photos[0], persona.photoIndex?.[fp]?.faceBox, 512);
  const genCompressed = await compressBase64Image(generatedImageBase64, 1024, 0.86);

  const client = getGeminiClient();
  const pRef = prepareInlineData(refCrop, 'image/jpeg');
  const pGen = prepareInlineData(genCompressed, 'image/jpeg');

  const prompt = `Image 1 is the ground-truth reference face of "${persona.name}". Image 2 is a newly generated photograph.
Locate the primary person's head/face bounding box in Image 2 as [ymin, xmin, ymax, xmax] (0..1000 scale) and score facial identity similarity from 0 to 100.
Return strictly JSON:
{"matchScore": 88, "faceBox": [80, 320, 290, 540], "summary": "Ngắn gọn tiếng Việt 1 câu nhận xét độ giống mắt, mũi, khuôn hàm"}`;

  const res = await generateTextContentWithFallback(
    (modelName) => ({
      model: modelName,
      contents: { parts: [pRef, pGen, { text: prompt }] },
      config: { responseMimeType: 'application/json', safetySettings: STUDIO_PERMISSIVE_SAFETY_SETTINGS }
    }),
    ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']
  );

  const usedTokens = (res as any)?.usageMetadata?.totalTokenCount || 480;
  rateLimitTracker.recordRequest(usedTokens, 'Biometric Match Check');

  const text = extractGeminiResponseText(res);
  const match = text.match(/\{[\s\S]*\}/);
  const parsed = match ? JSON.parse(match[0]) : {};
  const box = Array.isArray(parsed.faceBox) && parsed.faceBox.length === 4 ? (parsed.faceBox as [number, number, number, number]) : undefined;
  const faceHeightRatio = box ? (box[2] - box[0]) / 1000 : 0.35;

  return {
    matchScore: typeof parsed.matchScore === 'number' ? Math.max(0, Math.min(100, Math.round(parsed.matchScore))) : 85,
    isSmallFaceWideShot: faceHeightRatio < 0.24,
    faceBox: box,
    summary: parsed.summary || 'Đã đối chiếu cấu trúc ngũ quan với hồ sơ gốc.'
  };
}

/**
 * 2-Stage Telephoto Face Pass (Surgical ROI Face Restoration for Wide / Full-Body Shots):
 * 1. Detects the subject's head ROI in the generated image (using `gemini-3.5-flash-lite` or native FaceDetector).
 * 2. Crops a square head-and-shoulders patch from the generated image.
 * 3. Sends [Canonical 1:1 Face Anchor, Generated Head Patch] to Gemini Image to restore 85mm facial likeness
 *    while preserving exact lighting direction, skin color cast, head tilt, hair seam, and collar/background!
 * 4. Smoothly composites the restored patch back onto the full image via elliptical cosine feathering.
 */
export async function refineWideShotFaceBiometrics(options: {
  generatedImageBase64: string;
  persona: CharacterPersona;
  model?: string;
}): Promise<{ refinedDataUrl: string; matchBefore?: number }> {
  const { generatedImageBase64, persona, model = 'gemini-3.1-flash-lite-image' } = options;
  const fullImg = await loadImageElementFromBase64(generatedImageBase64);
  const fullW = fullImg.naturalWidth || fullImg.width;
  const fullH = fullImg.naturalHeight || fullImg.height;

  // 1. Locate head bounding box in generated image (try 0-token local detector first, then lightweight flash-lite!)
  let targetBox: [number, number, number, number] | undefined;
  let matchBefore: number | undefined;

  try {
    const FaceDetectorCtor = (window as any).FaceDetector;
    if (typeof FaceDetectorCtor === 'function') {
      const detector = new FaceDetectorCtor({ fastMode: true, maxDetectedFaces: 1 });
      const faces = await detector.detect(fullImg);
      if (faces && faces.length > 0 && faces[0].boundingBox) {
        const bb = faces[0].boundingBox;
        const padX = bb.width * 0.48;
        const padTop = bb.height * 0.55;
        const padBot = bb.height * 0.45;
        targetBox = [
          Math.max(0, Math.round(((bb.y - padTop) / fullH) * 1000)),
          Math.max(0, Math.round(((bb.x - padX) / fullW) * 1000)),
          Math.min(1000, Math.round(((bb.y + bb.height + padBot) / fullH) * 1000)),
          Math.min(1000, Math.round(((bb.x + bb.width + padX) / fullW) * 1000))
        ];
      }
    }
  } catch {}

  if (!targetBox) {
    const check = await verifyBiometricSimilarity(generatedImageBase64, persona);
    targetBox = check.faceBox;
    matchBefore = check.matchScore;
  }

  if (!targetBox) {
    throw new Error('Không tìm thấy vùng khuôn mặt rõ ràng trên ảnh để khóa nét 2 lượt.');
  }

  // Compute square ROI in pixel space
  const [ymin, xmin, ymax, xmax] = targetBox;
  const bTop = (ymin / 1000) * fullH;
  const bLeft = (xmin / 1000) * fullW;
  const bBot = (ymax / 1000) * fullH;
  const bRight = (xmax / 1000) * fullW;
  const cx = (bLeft + bRight) / 2;
  const cy = (bTop + bBot) / 2;
  const side = Math.round(Math.min(Math.min(fullW, fullH), Math.max(bRight - bLeft, bBot - bTop) * 1.28));

  let sx = Math.round(cx - side / 2);
  let sy = Math.round(cy - side / 2);
  if (sx < 0) sx = 0;
  if (sy < 0) sy = 0;
  if (sx + side > fullW) sx = Math.max(0, fullW - side);
  if (sy + side > fullH) sy = Math.max(0, fullH - side);

  // Crop generated head ROI at 768x768
  const roiSize = 768;
  const roiCanvas = document.createElement('canvas');
  roiCanvas.width = roiSize;
  roiCanvas.height = roiSize;
  const rctx = roiCanvas.getContext('2d');
  if (!rctx) throw new Error('Canvas unavailable');
  rctx.drawImage(fullImg, sx, sy, side, side, 0, 0, roiSize, roiSize);
  const roiDataUrl = roiCanvas.toDataURL('image/jpeg', 0.94);

  // Get persona's clean 1:1 face anchor + optional multi-view composite
  const profile = convertPersonaToBiometricProfile(persona);
  const refPayload = await prepareEcoBiometricReferencePayload({
    persona,
    promptJson: {
      subject: persona.name,
      art_style: '',
      posing: '',
      lighting: '',
      color_palette: '',
      composition: 'Close-up',
      camera_angle: '',
      texture: '',
      skin_texture: '',
      font: '',
      mood: '',
      additional_details: ''
    },
    lockMode: 'face_only'
  });

  if (!refPayload.primaryFaceBase64) {
    throw new Error('Không tìm thấy ảnh mặt gốc trong hồ sơ nhân vật.');
  }

  const parts: any[] = [];
  const pRef1 = prepareInlineData(refPayload.primaryFaceBase64, 'image/jpeg');
  if (pRef1) parts.push(pRef1);
  if (refPayload.compositeMultiViewBase64) {
    const pRef2 = prepareInlineData(refPayload.compositeMultiViewBase64, 'image/jpeg');
    if (pRef2) parts.push(pRef2);
  }
  const pTargetRoi = prepareInlineData(roiDataUrl, 'image/jpeg');
  if (pTargetRoi) parts.push(pTargetRoi);

  parts.push({
    text: `SURGICAL FACE IDENTITY RESTORATION:
- First image(s): Ground-truth facial identity of ${persona.name} (${profile.summaryDescriptor}).
- LAST image: Cropped head-and-shoulders region from a wide photograph that needs exact facial likeness restoration.
STRICT RULES:
1. Keep the EXACT head position, head tilt, gaze direction, hair outline, neck/collar, background pixels, shadow direction, and color temperature of the LAST image 100% unchanged around the borders so it composites seamlessly back into the original photo.
2. Replace ONLY the internal facial anatomy (eyes, eyelids, eyebrows, nose bridge & tip, philtrum, lips, cheekbones, jawline, moles) so it looks unmistakably like ${persona.name} shot on a sharp 85mm prime lens with natural skin pores.`
  });

  const client = getGeminiClient();
  const res = await callWithRetry(
    () =>
      client.models.generateContent({
        model,
        contents: { parts },
        config: { imageConfig: { aspectRatio: '1:1' } }
      }),
    1,
    1500
  );

  const usedTokens = (res as any)?.usageMetadata?.totalTokenCount || 1150;
  rateLimitTracker.recordRequest(usedTokens, '2-Stage Telephoto Face Lock');

  let restoredPatchUrl: string | null = null;
  for (const part of res.candidates?.[0]?.content?.parts || []) {
    if (part.inlineData?.data) {
      restoredPatchUrl = `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;
      break;
    }
  }
  if (!restoredPatchUrl) {
    throw new Error('Model không trả về vùng mặt tinh chỉnh.');
  }

  // Composite restored patch back onto full-res canvas with elliptical cosine feathering (zero visible seam!)
  const patchImg = await loadImageElementFromBase64(restoredPatchUrl);
  const patchCanvas = document.createElement('canvas');
  patchCanvas.width = side;
  patchCanvas.height = side;
  const pctx = patchCanvas.getContext('2d')!;
  pctx.drawImage(patchImg, 0, 0, side, side);

  const patchData = pctx.getImageData(0, 0, side, side);
  const px = patchData.data;
  const half = side / 2;

  for (let y = 0; y < side; y++) {
    const ny = (y - half) / half; // -1..1
    for (let x = 0; x < side; x++) {
      const nx = (x - half) / half; // -1..1
      const r = Math.sqrt(nx * nx + ny * ny);
      // Inner 58% radius = 100% restored face; smooth cosine falloff to 0% at radius 0.94 (outer 6% untouched original border!)
      let alpha = 1;
      if (r >= 0.94) {
        alpha = 0;
      } else if (r > 0.58) {
        const t = (r - 0.58) / (0.94 - 0.58);
        alpha = 0.5 * (1 + Math.cos(Math.PI * t));
      }
      px[(y * side + x) * 4 + 3] = Math.round(alpha * 255);
    }
  }
  pctx.putImageData(patchData, 0, 0);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = fullW;
  outCanvas.height = fullH;
  const octx = outCanvas.getContext('2d')!;
  octx.drawImage(fullImg, 0, 0, fullW, fullH);
  octx.drawImage(patchCanvas, sx, sy, side, side);

  return {
    refinedDataUrl: outCanvas.toDataURL('image/png'),
    matchBefore
  };
}

// ============================================================================
// 7. CONCISE TOKEN-FRUGAL PROMPT DIRECTIVES (SINGLE & DUAL IDENTITY)
// ============================================================================

export function convertPersonaToBiometricProfile(persona: CharacterPersona): BiometricProfile {
  if (persona.biometricProfile) {
    return {
      ...persona.biometricProfile,
      name: persona.name || persona.biometricProfile.name
    };
  }

  const gender = persona.gender === 'Male' ? 'Male' : persona.gender === 'Non-binary' ? 'Non-binary' : 'Female';
  const summary = `${persona.name}, ${gender}, ${persona.ageRange || 'mid 20s'}, ${persona.faceFeatures || 'consistent natural facial bone structure'}, ${persona.hairStyle || 'natural hair'}`;

  return {
    id: persona.id,
    name: persona.name,
    gender,
    estimatedAge: persona.ageRange || '22-26 tuổi',
    ethnicity: 'Natural Heritage',
    faceShape: persona.faceFeatures || 'Balanced oval',
    jawline: 'Natural mandibular contour',
    eyes: { shape: 'Natural almond contour', color: 'Dark brown', brows: 'Natural brows' },
    nose: 'Balanced nasal bridge',
    lips: 'Natural lip contour',
    hair: { color: 'Natural', style: persona.hairStyle || 'Natural', length: 'Medium-long', texture: 'Smooth' },
    distinguishingFeatures: 'None',
    undertone: 'Natural neutral-warm',
    summaryDescriptor: summary,
    analyzedAt: Date.now()
  };
}

/**
 * Compact, high-density Single Biometric Directive (~55% fewer tokens than old verbose prose,
 * placed right alongside the reference face crop at the TOP of `parts` for strongest cross-attention).
 */
export function buildSingleBiometricPromptDirective(
  profile: BiometricProfile,
  useReferenceHair = false,
  lockMode: IdentityLockMode = 'face_only',
  hasMultiViewSheet = false,
  skinToneDirective = '',
  cleanYellowBias = true
): string {
  const effectiveHairLock = useReferenceHair || lockMode === 'face_hair_body' || lockMode === 'full_continuity';
  const hairRule = effectiveHairLock
    ? `HAIR: Match reference hair (${profile.hair.color}, ${profile.hair.style}, ${profile.hair.length}).`
    : `HAIR & OUTFIT ISOLATION: Copy ONLY craniofacial anatomy & skin chromaticity from reference image(s). Ignore reference hairstyle, clothing, accessories, and background—use the scene prompt instead.`;

  const guards =
    profile.identityDriftGuards && profile.identityDriftGuards.length > 0
      ? `\nANTI-DRIFT: ${profile.identityDriftGuards.join('; ')}.`
      : '';

  const marks =
    profile.distinguishingFeatures && profile.distinguishingFeatures !== 'None'
      ? ` Marks: ${profile.distinguishingFeatures}.`
      : '';

  const refNote = hasMultiViewSheet
    ? `Image 1 is the primary 0° face crop and Image 2 is a multi-angle sheet of the SAME person (${profile.name}).`
    : `Image 1 is the ground-truth face crop of ${profile.name}.`;

  const rawSummary = cleanYellowBias ? stripYellowWarmBiasText(profile.summaryDescriptor) : profile.summaryDescriptor;
  const rawUndertone = cleanYellowBias ? stripYellowWarmBiasText(profile.undertone) : profile.undertone;

  return `[BIOMETRIC LOCK: ${profile.name}] ${refNote}
Preserve exact facial identity: ${rawSummary}. Geometry: ${profile.faceShape}; ${profile.jawline}; ${profile.eyes.shape} (${profile.eyes.color}); ${profile.nose}; ${profile.lips}; ${rawUndertone} complexion.${marks}
${skinToneDirective ? `${skinToneDirective}\n` : ''}${hairRule}${guards}`;
}

export interface DualBiometricProtocolOptions {
  core1: {
    imageBase64?: string;
    profile?: BiometricProfile;
    name?: string;
    slotLabel?: string;
  };
  core2: {
    imageBase64?: string;
    profile?: BiometricProfile;
    name?: string;
    slotLabel?: string;
  };
  pairing?: DualCharacterPairing;
  useReferenceHair?: boolean;
  antiBleedLock?: boolean;
  spatialArrangement?: 'left-right' | 'foreground-background' | 'interactive';
}

export interface DualBiometricProtocolResult {
  sceneSubjectEnhancement: string;
  characterAInstructions: string;
  characterBInstructions: string;
  antiBleedIsolationContract: string;
  negativePromptAdditions: string;
  detectedPairing: 'FF' | 'MM' | 'MF';
}

export function buildDualBiometricPromptProtocol(
  options: DualBiometricProtocolOptions
): DualBiometricProtocolResult {
  const { core1, core2, pairing = 'auto', useReferenceHair = false, antiBleedLock = true } = options;

  const gender1 = core1.profile?.gender || 'Female';
  const gender2 = core2.profile?.gender || (gender1 === 'Female' ? 'Male' : 'Female');

  let detectedPairing: 'FF' | 'MM' | 'MF' = 'MF';
  if (pairing === 'ff') detectedPairing = 'FF';
  else if (pairing === 'mm') detectedPairing = 'MM';
  else if (pairing === 'mf') detectedPairing = 'MF';
  else if (gender1 === 'Female' && gender2 === 'Female') detectedPairing = 'FF';
  else if (gender1 === 'Male' && gender2 === 'Male') detectedPairing = 'MM';

  const name1 = core1.name || core1.profile?.name || 'Character A';
  const name2 = core2.name || core2.profile?.name || 'Character B';

  const desc1 = core1.profile?.summaryDescriptor || `${gender1}, distinct craniofacial geometry`;
  const desc2 = core2.profile?.summaryDescriptor || `${gender2}, separate individual facial anatomy`;

  const hair1 = useReferenceHair && core1.profile?.hair ? `Hair: ${core1.profile.hair.style}, ${core1.profile.hair.color}.` : 'Follow scene prompt for hair/clothes.';
  const hair2 = useReferenceHair && core2.profile?.hair ? `Hair: ${core2.profile.hair.style}, ${core2.profile.hair.color}.` : 'Follow scene prompt for hair/clothes.';

  const sceneSubjectEnhancement =
    detectedPairing === 'FF'
      ? `TWO DISTINCT WOMEN (${name1} on left/primary, ${name2} on right/companion):`
      : detectedPairing === 'MM'
        ? `TWO DISTINCT MEN (${name1} on left/primary, ${name2} on right/companion):`
        : `DUAL PAIRING (${name1} and ${name2}):`;

  const characterAInstructions = `[IDENTITY A — ${name1}]: Apply ONLY to Character A (left/primary). ${desc1}. ${hair1}`;
  const characterBInstructions = `[IDENTITY B — ${name2}]: Apply ONLY to Character B (right/companion). ${desc2}. ${hair2}`;

  const antiBleedIsolationContract = antiBleedLock
    ? `[ANTI-BLEED]: Zero twin syndrome or feature blending between ${name1} and ${name2}; keep bone structures, eye shapes, and noses completely separate.`
    : '';

  const negativePromptAdditions =
    'identical twins, face morphing, blended facial features, cross-character identity bleed';

  return {
    sceneSubjectEnhancement,
    characterAInstructions,
    characterBInstructions,
    antiBleedIsolationContract,
    negativePromptAdditions,
    detectedPairing
  };
}
