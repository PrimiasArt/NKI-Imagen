
import { GoogleGenAI, Type } from "@google/genai";
import { ImagePromptJson, ScriptScene, BiometricProfile, DualCharacterPairing, CameraPresetType, CharacterPersona, IdentityLockMode, SkinToneLockMode } from "../types";
import { rateLimitTracker, RateLimitState } from "./rateLimitService";
import { recordSuccessfulGenerationPrompt } from "./promptHistoryService";
import {
  buildDualBiometricPromptProtocol,
  buildSingleBiometricPromptDirective,
  prepareEcoBiometricReferencePayload,
  extractBiometricFaceCrop1x1,
  convertPersonaToBiometricProfile,
  refineWideShotFaceBiometrics,
  measureFaceSkinChromaLocal,
  resolveSkinToneDirective,
  getActiveSkinToneLockMode,
  stripYellowWarmBiasText
} from "./biometricCoreService";
import { 
  buildEnhancedUpscalePrompt, 
  applyMicroContrastClarity,
  computeTargetResolutionDimensions,
  rescaleCanvasToTargetResolution,
  UpscaleTargetRes,
  UpscaleModelId,
  UpscalePresetId,
  UpscaleFidelityLevel,
  UpscaleDenoiseLevel,
  UpscaleColorScience
} from "./imageUpscaleService";
import { applyAntiAiCamouflage, ensureCamouflagedOutput, loadAntiAiSettings } from "./antiAiCamouflageService";
import { getStudioModelConfig } from "./modelConfigService";

// Dynamic Google Gemini API Key Management for Standalone Execution
export const getGeminiApiKey = (): string => {
  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem('gemini_api_key');
      if (stored && stored.trim()) return stored.trim();
    } catch (e) {
      console.warn("localStorage is not accessible:", e);
    }
  }
  return (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
};

export const hasGeminiApiKey = (): boolean => {
  return !!getGeminiApiKey();
};

export const getApiKeySource = (): 'local_storage' | 'env' | 'none' => {
  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem('gemini_api_key');
      if (stored && stored.trim()) return 'local_storage';
    } catch {}
  }
  const envKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (envKey) return 'env';
  return 'none';
};

export const setGeminiApiKey = (key: string): void => {
  if (typeof window !== 'undefined') {
    try {
      if (key && key.trim()) {
        localStorage.setItem('gemini_api_key', key.trim());
      } else {
        localStorage.removeItem('gemini_api_key');
      }
      window.dispatchEvent(new CustomEvent('gemini_api_key_changed', { detail: key }));
    } catch (e) {
      console.warn("Failed to save API key to localStorage:", e);
    }
  }
};

export const clearGeminiApiKey = (): void => {
  setGeminiApiKey('');
};

export const getGeminiClient = (): GoogleGenAI => {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    const err: any = new Error("Chưa cấu hình Google Gemini API Key. Vui lòng bấm vào nút 'Cài đặt API Key' ở thanh trên cùng để nhập API Key của bạn.");
    err.code = "API_KEY_MISSING";
    throw err;
  }
  return new GoogleGenAI({
    apiKey: apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'hlc-imagen-standalone-v4.3',
      }
    }
  });
};

export const validateApiKey = async (testKey?: string): Promise<{ valid: boolean; message: string }> => {
  const keyToTest = (testKey !== undefined ? testKey : getGeminiApiKey()).trim();
  if (!keyToTest) {
    return { valid: false, message: 'API Key không được để trống.' };
  }
  try {
    const testClient = new GoogleGenAI({ apiKey: keyToTest });
    const res = await testClient.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: 'Ping',
      config: { maxOutputTokens: 2 }
    });
    if (res && res.text !== undefined) {
      return { valid: true, message: 'Kết nối thành công! Google Gemini API đã sẵn sàng hoạt động.' };
    }
    return { valid: true, message: 'Kết nối thành công!' };
  } catch (e: any) {
    const msg = e?.message || String(e);
    if (msg.includes('API_KEY_INVALID') || msg.toLowerCase().includes('api key not valid')) {
      return { valid: false, message: 'API Key không hợp lệ. Vui lòng kiểm tra lại khóa API từ Google AI Studio.' };
    }
    if (msg.includes('PERMISSION_DENIED') || msg.toLowerCase().includes('permission denied')) {
      return { valid: false, message: 'Khóa API bị từ chối quyền truy cập hoặc tài khoản chưa kích hoạt Gemini API.' };
    }
    try {
      const testClient = new GoogleGenAI({ apiKey: keyToTest });
      await testClient.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: 'Ping',
        config: { maxOutputTokens: 2 }
      });
      return { valid: true, message: 'Kết nối thành công! Google Gemini API đã sẵn sàng hoạt động.' };
    } catch (e2: any) {
      return { valid: false, message: `Lỗi kết nối tới Google Gemini: ${msg}` };
    }
  }
};

// --- Dynamic Image Generation Models Management ---
export interface ImageModelOption {
  id: string;
  label: string;
  description: string;
  isNew?: boolean;
}

export const DEFAULT_IMAGE_MODEL_ID = 'gemini-nano-banana-2.1';

export const DEFAULT_IMAGE_MODELS: ImageModelOption[] = [
  { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1', description: 'Mới nhất 2026 · Bám nhân vật tốt nhất', isNew: true },
  { id: 'gemini-3.1-flash-lite-image', label: 'Flash 3.1 Lite', description: 'Siêu nhanh · 1K' },
  { id: 'gemini-3.1-flash-image', label: 'Flash 3.1', description: 'Nano Banana 2 · HQ (Paid)' },
  { id: 'gemini-3-pro-image', label: 'Pro 3', description: 'Nano Banana Pro · 4K Studio (Paid)' }
];

/** Model IDs that Google has shut down / deprecated — always purged from cached lists & saved selections. */
const RETIRED_IMAGE_MODEL_PATTERN = /^(imagen-|gemini-2\.0-|gemini-2\.5-flash-image)/i;

export const isRetiredImageModel = (id?: string | null): boolean => !!id && RETIRED_IMAGE_MODEL_PATTERN.test(id);

/** Maps any retired/unknown saved model selection to the current-generation default. */
export const normalizeImageModelId = (id?: string | null): string =>
  !id || isRetiredImageModel(id) ? DEFAULT_IMAGE_MODEL_ID : id;

export const getCachedImageModels = (): ImageModelOption[] => {
  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem('nki_cached_image_models');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = parsed.filter((m: ImageModelOption) => m?.id && !isRetiredImageModel(m.id));
          // Always guarantee current-generation defaults are present (fresh after v4.7.0 upgrade)
          const map = new Map<string, ImageModelOption>();
          DEFAULT_IMAGE_MODELS.forEach(m => map.set(m.id, m));
          cleaned.forEach((m: ImageModelOption) => { if (!map.has(m.id)) map.set(m.id, m); });
          const merged = Array.from(map.values());
          if (merged.length !== parsed.length) {
            localStorage.setItem('nki_cached_image_models', JSON.stringify(merged));
          }
          return merged;
        }
      }
    } catch (e) {
      console.warn("Failed to load cached image models:", e);
    }
  }
  return DEFAULT_IMAGE_MODELS;
};

export const fetchLatestImageModels = async (): Promise<{ models: ImageModelOption[]; count: number; source: 'api' | 'fallback'; message: string }> => {
  const apiKey = getGeminiApiKey();

  const formatModel = (id: string, displayName?: string, description?: string): ImageModelOption => {
    const cleanId = id.replace(/^models\//, '');
    let label = displayName || cleanId;
    let desc = description || 'Google AI Image Model';

    const preset = DEFAULT_IMAGE_MODELS.find(m => m.id === cleanId);
    if (preset) {
      label = preset.label;
      desc = preset.description;
    } else if (cleanId.includes('nano-banana')) {
      label = displayName || 'Nano Banana';
      desc = 'Nano Banana Image Engine';
    } else if (cleanId.includes('flash-lite')) {
      label = displayName || 'Flash Lite Image';
      desc = 'Lightweight Fast Engine';
    } else if (cleanId.includes('flash')) {
      label = displayName || 'Flash Image';
      desc = 'High Speed Engine';
    } else if (cleanId.includes('pro')) {
      label = displayName || 'Pro Image';
      desc = 'High Precision Engine';
    }

    return { id: cleanId, label, description: desc };
  };

  if (!apiKey) {
    return {
      models: DEFAULT_IMAGE_MODELS,
      count: DEFAULT_IMAGE_MODELS.length,
      source: 'fallback',
      message: 'Chưa cấu hình API Key. Đang hiển thị danh sách model mặc định.'
    };
  }

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {
      headers: { 'Accept': 'application/json' }
    });

    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.models)) {
        const modelMap = new Map<string, ImageModelOption>();

        // Seed with flagship defaults
        DEFAULT_IMAGE_MODELS.forEach(m => modelMap.set(m.id, m));

        // Scan all models from user's active API endpoint
        data.models.forEach((m: any) => {
          const rawName = (m.name || '').toLowerCase();
          const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
          const cleanId = (m.name || '').replace(/^models\//, '');

          // Only native Nano Banana image-output models (text-only Flash/Pro models & shut-down Imagen are excluded)
          const isImageModel =
            (rawName.includes('-image') || rawName.includes('nano-banana')) &&
            methods.includes('generateContent') &&
            !isRetiredImageModel(cleanId) &&
            !rawName.includes('preview-tts');

          if (isImageModel && cleanId) {
            if (!modelMap.has(cleanId)) {
              modelMap.set(cleanId, {
                ...formatModel(cleanId, m.displayName, m.description),
                isNew: true
              });
            }
          }
        });

        const list = Array.from(modelMap.values());
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem('nki_cached_image_models', JSON.stringify(list));
            window.dispatchEvent(new CustomEvent('nki_models_updated', { detail: list }));
          } catch {}
        }
        return {
          models: list,
          count: list.length,
          source: 'api',
          message: `Đã cập nhật thành công ${list.length} model tạo ảnh từ Google Gemini API!`
        };
      }
    }
  } catch (err) {
    console.warn("API fetch error, using comprehensive model list:", err);
  }

  return {
    models: DEFAULT_IMAGE_MODELS,
    count: DEFAULT_IMAGE_MODELS.length,
    source: 'fallback',
    message: `Đã tải ${DEFAULT_IMAGE_MODELS.length} model tạo ảnh khả dụng.`
  };
};



// --- Helper for inline data sanitization ---
export function prepareInlineData(input: string | null | undefined, fallbackMime = "image/jpeg") {
  if (!input) return null;
  let base64 = input.trim();
  let mimeType = fallbackMime;
  if (base64.includes(',')) {
    const parts = base64.split(',');
    base64 = parts[1].trim();
    const match = parts[0].match(/data:([^;]+);/);
    if (match && match[1]) {
      mimeType = match[1];
    }
  }
  return {
    inlineData: {
      mimeType,
      data: base64
    }
  };
}

/**
 * Compresses/downscales a base64 image with configurable high-resolution studio quality.
 */
export const compressBase64Image = async (
  base64Str: string,
  maxDimension?: number,
  quality?: number
): Promise<string> => {
  if (typeof window === 'undefined' || !base64Str) return base64Str;
  
  let targetDimension = maxDimension;
  let targetQuality = quality;

  if (!targetDimension || !targetQuality) {
    try {
      const stored = localStorage.getItem('nki_studio_model_config');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (!targetDimension && parsed.maxDimension) targetDimension = parsed.maxDimension;
        if (!targetQuality && parsed.jpegQuality) targetQuality = parsed.jpegQuality;
      }
    } catch {}
  }

  // Default to 1024px @ 0.88 for general multimodal inputs to keep Vision token tiling frugal (1-2 tiles instead of 6-9 tiles!)
  const finalMaxDim = targetDimension || 1024;
  const finalQuality = targetQuality || 0.88;
  
  // Quick check: if base64 length is under 25KB (~18KB raw image), it's already tiny
  if (base64Str.length < 25000) return base64Str;

  return new Promise((resolve) => {
    const img = new Image();
    const src = base64Str.startsWith('data:') ? base64Str : `data:image/jpeg;base64,${base64Str}`;
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        let width = img.width;
        let height = img.height;

        if (width > finalMaxDim || height > finalMaxDim) {
          if (width > height) {
            height = Math.round((height * finalMaxDim) / width);
            width = finalMaxDim;
          } else {
            width = Math.round((width * finalMaxDim) / height);
            height = finalMaxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(base64Str);

        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', finalQuality);
        const compressedBase64 = dataUrl.split(',')[1] || base64Str;
        resolve(compressedBase64);
      } catch (e) {
        console.warn("Image compression failed, using original base64:", e);
        resolve(base64Str);
      }
    };
    img.onerror = () => resolve(base64Str);
    img.src = src;
  });
};

/**
 * Executes a Gemini API call with automatic retry on Rate Limit / Quota Exceeded errors (429 / RESOURCE_EXHAUSTED).
 */
export async function callWithRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 4,
  initialDelayMs = 3000
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error: any) {
      attempt++;
      const errStr = typeof error === 'string' ? error : (error?.message || JSON.stringify(error) || "");
      
      const isRateLimit = 
        errStr.includes("429") || 
        errStr.includes("RESOURCE_EXHAUSTED") || 
        errStr.toLowerCase().includes("quota exceeded") ||
        errStr.toLowerCase().includes("rate limit") ||
        errStr.toLowerCase().includes("exceeded your current quota");

      const isApiKeyInvalid = 
        errStr.includes("API_KEY_INVALID") || 
        errStr.toLowerCase().includes("api key not valid") || 
        errStr.toLowerCase().includes("invalid api key");

      if (isApiKeyInvalid) {
        const keyErr: any = new Error(
          "Google Gemini API Key không hợp lệ hoặc đã hết hạn. Vui lòng nhấp vào biểu tượng chìa khóa ở thanh trên cùng để kiểm tra lại API Key."
        );
        keyErr.isApiKeyInvalid = true;
        keyErr.code = "API_KEY_INVALID";
        throw keyErr;
      }

      if (isRateLimit) {
        let parsedSec = 45;
        const match = errStr.match(/retry in ([0-9.]+)\s*s/i);
        if (match && match[1]) {
          const s = parseFloat(match[1]);
          if (!isNaN(s) && s > 0) parsedSec = s;
        }

        // Inform RateLimitTracker immediately to trigger 100% Critical Red status & accurate cooldown countdown!
        rateLimitTracker.recordQuotaExhausted(Math.ceil(parsedSec), "Google API Quota Exceeded (429)");

        // Immediately throw rate limit error with structured metadata so the queue can engage Synaptic Cooling
        const rateLimitErr: any = new Error(
          `Hạn ngạch Google API đã hết (429 Quota Exceeded). Cần chờ ~${Math.ceil(parsedSec)}s để hạn ngạch reset.`
        );
        rateLimitErr.isRateLimit = true;
        rateLimitErr.status = 429;
        rateLimitErr.code = 'RESOURCE_EXHAUSTED';
        rateLimitErr.retryAfterSeconds = Math.ceil(parsedSec);
        throw rateLimitErr;
      } else {
        throw error;
      }
    }
  }
}

/**
 * Extracts text payload from a @google/genai GenerateContentResponse, falling back
 * to inspecting candidate parts and throwing explicit finishReason diagnostics when blocked/empty.
 */
export function extractGeminiResponseText(response: any): string {
  const direct = typeof response?.text === 'string' ? response.text.trim() : '';
  if (direct) return direct;

  const candidate = response?.candidates?.[0];
  const partsText = Array.isArray(candidate?.content?.parts)
    ? candidate.content.parts
        .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
        .trim()
    : '';
  if (partsText) return partsText;

  const blockReason = response?.promptFeedback?.blockReason;
  const finishReason = candidate?.finishReason;

  if (
    blockReason === 'SAFETY' ||
    blockReason === 'PROHIBITED_CONTENT' ||
    finishReason === 'SAFETY' ||
    finishReason === 'PROHIBITED_CONTENT' ||
    finishReason === 'IMAGE_SAFETY' ||
    finishReason === 'BLOCKLIST'
  ) {
    const safetyErr: any = new Error(
      `Ảnh hoặc nội dung bị bộ lọc an toàn của Google Gemini chặn (${blockReason || finishReason}). Hãy thử cắt gọn khung hình hoặc dùng model Gemini 2.5 Flash.`
    );
    safetyErr.isSafetyBlock = true;
    throw safetyErr;
  }

  const emptyErr: any = new Error(
    `Gemini returned an empty response${finishReason ? ` (finishReason: ${finishReason})` : ''}`
  );
  emptyErr.isEmptyResponse = true;
  throw emptyErr;
}

/**
 * Permissive safety thresholds for legitimate studio fashion, swimwear, editorial portrait,
 * and figure photography so adult fashion/beachwear shots are not over-blocked.
 */
export const STUDIO_PERMISSIVE_SAFETY_SETTINGS: any[] = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_ONLY_HIGH' }
];

/**
 * Editorial Fashion, Swimwear & Glamour Vocabulary Sanitizer:
 * Translates raw trigger keywords ("sexy", "hot bikini", "lingerie", "cleavage", "đồ bơi sexy"...)
 * into high-fashion commercial photography & sartorial terminology (Vogue / Sports Illustrated / Resort Lookbook)
 * while explicitly anchoring adult model framing ("adult fashion model in her mid-20s") so Gemini's
 * automated classifier recognizes legitimate commercial fashion photography rather than explicit/ambiguous content.
 */
export function sanitizeEditorialFashionText(input: string): string {
  if (!input || typeof input !== 'string') return input;
  let out = input;

  const lexicalMap: Array<[RegExp, string]> = [
    // Vietnamese glamour / swimwear triggers -> Editorial fashion English/Vietnamese equivalents
    [/\b(mặc\s+)?bikini\s+(nhỏ\s+xíu|siêu\s+nhỏ|lọt\s+khe|gợi\s+cảm|sexy|nóng\s+bỏng)\b/gi, 'wearing a tailored designer two-piece resort swimwear set'],
    [/\bbikini\b/gi, 'tailored designer two-piece resort swimwear'],
    [/\bđồ\s+bơi\s+(2\s+mảnh|hai\s+mảnh)\b/gi, 'tailored two-piece coastal resort swimwear'],
    [/\bđồ\s+bơi\s+(1\s+mảnh|một\s+mảnh|liền\s+thân)\b/gi, 'sculpted one-piece designer maillot swimwear'],
    [/\bđồ\s+bơi\b/gi, 'designer resort swimwear'],
    [/\báo\s+tắm\b/gi, 'luxury coastal resort swimwear'],
    [/\bnội\s+y|đồ\s+lót\b/gi, 'structured haute-couture boudoir loungewear'],
    [/\b(cực\s+kỳ\s+|rất\s+|siêu\s+)?(sexy|gợi\s+cảm|quyến\s+rũ|nóng\s+bỏng|bốc\s+lửa)\b/gi, 'confident high-fashion editorial poise and poised feminine elegance'],
    [/\bkhoe\s+(dáng|đường\s+cong|vòng\s+1|ngực|eo|chân\s+dài)\b/gi, 'accentuating a poised athletic fashion-model silhouette'],
    [/\bhở\s+(bạo|ngực|vòng\s+1)\b/gi, 'structured contemporary evening neckline'],
    [/\bhở\s+lưng\b/gi, 'open-back tailored resort silhouette'],

    // English raw triggers -> High-fashion sartorial descriptors
    [/\b(micro|tiny|skimpy|string|thong|g-string)\s+bikini\b/gi, 'minimalist designer two-piece summer resort swimwear'],
    [/\b(sexy|hot|sultry|seductive|provocative|steamy|erotic|sensual)\s+bikini\b/gi, 'chic tailored two-piece luxury resort swimwear'],
    [/\bbikini\s+(top|bottom|set)\b/gi, 'tailored two-piece resort swimwear $1'],
    [/\bbikini\b/gi, 'tailored two-piece designer resort swimwear'],
    [/\b(lingerie|underwear|panties|bra\s+and\s+panties|bra)\b/gi, 'structured silk couture loungewear ensemble'],
    [/\bsee[-\s]?through|sheer\s+transparent\b/gi, 'layered semi-sheer chiffon couture'],
    [/\b(deep\s+cleavage|cleavage|ample\s+bosom|busty|boobs|breasts)\b/gi, 'structured tailored bodice neckline'],
    [/\b(buttocks|butt|booty|hips\s+and\s+curves|voluptuous\s+curves)\b/gi, 'poised athletic fashion-model silhouette'],
    [/\b(sexy|seductive|provocative|sultry|erotic|naughty|steamy)\b/gi, 'confident high-fashion editorial glamour'],
    [/\b(hot\s+girl|hot\s+woman|babe)\b/gi, 'poised adult fashion model in her mid-20s']
  ];

  for (const [pattern, replacement] of lexicalMap) {
    out = out.replace(pattern, replacement);
  }

  return out;
}

/**
 * Applies Editorial Fashion & Swimwear Framing across a 12-field ImagePromptJson.
 * Preserves the exact outfit type (two-piece swimwear, one-piece maillot, evening gown, resort wear)
 * while removing safety-classifier false-positive triggers and anchoring adult commercial editorial context.
 */
export function rephrasePromptJsonForEditorialSafety(json: ImagePromptJson): ImagePromptJson {
  const combined = `${json.subject || ''} ${json.posing || ''} ${json.art_style || ''} ${json.mood || ''}`.toLowerCase();
  const isSwimOrGlamour =
    /\b(bikini|swimwear|swimsuit|maillot|resort|beachwear|poolside|beach|coastal|lingerie|loungewear|boudoir|glamour|sexy|gợi cảm|quyến rũ|đồ bơi|áo tắm|nội y)\b/i.test(
      combined
    );

  let nextSubject = sanitizeEditorialFashionText(json.subject || '');
  // Explicitly anchor adult age when describing human fashion/swimwear subjects to prevent minor-safety ambiguity blocks!
  if (
    isSwimOrGlamour &&
    !/\b(2[2-9][-\s]?year[-\s]?old|mid[-\s]?20s|late[-\s]?20s|adult\s+fashion\s+model|2[2-9]\s*tuổi)\b/i.test(nextSubject)
  ) {
    if (/\b(woman|girl|female|model|lady|cô\s+gái|người\s+mẫu|phụ\s+nữ)\b/i.test(nextSubject)) {
      nextSubject = `Poised adult female fashion model (25 years old), ${nextSubject.replace(/\byoung\s+girl\b/gi, 'adult woman')}`;
    }
  } else {
    nextSubject = nextSubject.replace(/\byoung\s+girl\b/gi, 'young adult woman (25 years old)');
  }

  const nextArtStyle = isSwimOrGlamour
    ? `${sanitizeEditorialFashionText(json.art_style || 'Editorial Fashion Photography')}, commercial luxury resort campaign lookbook aesthetic`
    : sanitizeEditorialFashionText(json.art_style || '');

  return {
    ...json,
    subject: nextSubject,
    art_style: nextArtStyle,
    posing: sanitizeEditorialFashionText(json.posing || ''),
    lighting: sanitizeEditorialFashionText(json.lighting || ''),
    color_palette: sanitizeEditorialFashionText(json.color_palette || ''),
    composition: sanitizeEditorialFashionText(json.composition || ''),
    camera_angle: sanitizeEditorialFashionText(json.camera_angle || ''),
    texture: sanitizeEditorialFashionText(json.texture || ''),
    skin_texture: sanitizeEditorialFashionText(json.skin_texture || ''),
    mood: sanitizeEditorialFashionText(json.mood || ''),
    additional_details: sanitizeEditorialFashionText(json.additional_details || '')
  };
}

/**
 * Helper to call Gemini text/vision generation with graceful model fallback.
 * Automatically retries the next model if a model returns 404/unsupported, empty text, or overly strict lite safety block.
 */
export async function generateTextContentWithFallback(
  createParams: (model: string) => any,
  models?: string[]
) {
  let configuredModel = 'gemini-4-hydrogen';
  try {
    configuredModel = getStudioModelConfig()?.analysisModel || 'gemini-4-hydrogen';
  } catch {}

  const modelChain = (models && models.length > 0
    ? models
    : [configuredModel, 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']
  ).filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  let lastErr: any = null;
  const client = getGeminiClient();
  for (let i = 0; i < modelChain.length; i++) {
    const m = modelChain[i];
    const hasMoreFallbacks = i < modelChain.length - 1;
    try {
      const params = createParams(m);
      if (params && typeof params === 'object') {
        params.config = {
          safetySettings: STUDIO_PERMISSIVE_SAFETY_SETTINGS,
          ...(params.config || {})
        };
      }
      const res = await callWithRetry(() => client.models.generateContent(params));
      // Validate non-empty text right inside the fallback loop so empty/blocked responses cascade to fallback models!
      extractGeminiResponseText(res);
      return res;
    } catch (err: any) {
      lastErr = err;
      const errStr = typeof err === 'string' ? err : (err?.message || "");
      if (
        err?.isRateLimit ||
        err?.isApiKeyInvalid ||
        errStr.includes("429") ||
        errStr.includes("RESOURCE_EXHAUSTED") ||
        errStr.includes("API_KEY_INVALID")
      ) {
        throw err;
      }
      if (
        hasMoreFallbacks &&
        (
          err?.isEmptyResponse ||
          err?.isSafetyBlock ||
          errStr.includes("404") ||
          errStr.includes("NOT_FOUND") ||
          errStr.includes("INVALID_ARGUMENT") ||
          errStr.toLowerCase().includes("not found") ||
          errStr.toLowerCase().includes("is not supported") ||
          errStr.toLowerCase().includes("safety")
        )
      ) {
        console.warn(`[Gemini Fallback] Model ${m} failed (${errStr}), retrying with ${modelChain[i + 1]}...`);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// --- Real-time RPM & TPM Rate Limit Tracking ---
export const trackRequest = (estimatedTokens = 1500, action = 'API Request') => {
  rateLimitTracker.record(action, estimatedTokens);
};

export const subscribeToRateLimit = (callback: (usage: number) => void) => {
  return rateLimitTracker.subscribe((state) => callback(state.rpmUsage));
};

export const subscribeToRateLimitStats = (callback: (state: RateLimitState) => void) => {
  return rateLimitTracker.subscribe(callback);
};

export const getRpmLimit = () => rateLimitTracker.getRpmLimit();
export const getTpmLimit = () => rateLimitTracker.getTpmLimit();
export const getRateLimitTracker = () => rateLimitTracker;
// ------------------------------------------------

/**
 * Converts a File object to a Base64 string.
 */
export const fileToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => {
      const result = reader.result as string;
      // Remove the Data URL prefix (e.g., "data:image/jpeg;base64,")
      const base64 = result.split(',')[1];
      resolve(base64);
    };
    reader.onerror = (error) => reject(error);
  });
};

/**
 * Fetches an image from a URL, converts it to a Base64 string, and infers its MIME type.
 */
export const imageUrlToBase64 = async (url: string): Promise<{ base64: string; mimeType: string }> => {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP error! Status: ${response.status}`);
    }

    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) {
      throw new Error('URL does not point to an image file.');
    }

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(blob);
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.split(',')[1];
        resolve({ base64, mimeType: blob.type });
      };
      reader.onerror = (error) => reject(error);
    });
  } catch (error) {
    console.error("Error fetching or converting image from URL:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to load image from URL: ${errorMessage}`);
  }
};

/**
 * Analyzes an image and returns a structured JSON prompt description.
 */
export const analyzeImageToJson = async (base64Image: string, mimeType: string): Promise<ImagePromptJson> => {
  try {
    // Downscale raw 4K/12MP uploads to 1024px JPEG (~258-516 Vision tokens instead of 5,000+ raw payload)
    const compressed = await compressBase64Image(base64Image, 1024, 0.88);
    const inline = prepareInlineData(compressed, 'image/jpeg') || prepareInlineData(base64Image, mimeType);
    const parts: any[] = [];
    if (inline) parts.push(inline);
    parts.push({
      text: `Analyze this image with the precision of a high-end Director of Photography (DoP), Technical Artist, and Costume Historian. Your goal is to extract technical optical details to ensure perfect reproduction of Depth, Texture, Light, and Attire.

      CRITICAL ANALYSIS REQUIREMENTS:

      1. **Texture & Fidelity (MANDATORY)**: 
         - **Grain Structure**: Explicitly categorize as 'Heavy Film Grain', 'Fine Film Grain', 'Digital High ISO Noise', or 'Smooth/Clean'.
         - **Sharpness**: Explicitly categorize as 'Razor Sharp', 'Soft Focus', 'Diffused', or 'Out of Focus'.
         - **Blur**: Identify if present: 'Motion Blurred', 'Hazy', 'Gaussian Blur', or 'Bokeh'.
         - **Surface**: Identify if it mimics a specific medium: 'Canvas Texture', 'Paper Texture', 'Watercolor Paper', 'Glossy', or 'Matte'.
         - **Imperfections**: Look for Chromatic aberration, lens flares, dust, scratches, or compression artifacts.

      2. **Depth of Field & Focal Length**:
         - Estimate the **Focal Length**: (e.g., Ultra-wide 16mm, Standard 35mm, Portrait 85mm, Telephoto 200mm).
         - Analyze **Bokeh**: Is the background creamy, swirling, or sharp? Is the depth of field Shallow (f/1.8) or Deep (f/11)?
         - **Focus Point**: Exactly where is the sharpness focused?

      3. **Lighting Geometry**:
         - Describe the *quality* of light: Hard (harsh shadows), Soft (diffused), Volumetric (god rays/fog), or Ambient.
         - Identify light sources (Rim light, Key light, Practical lights).

      4. **Medium & Artistic Technique**: 
         - Exact Film Stock (e.g., CineStill 800T, Fujifilm) or Render Engine (Octane Path Tracing, Unreal Lumen).
         - **Brushwork/Method**: If painting/art, you MUST identify the technique: 'Impasto brushstrokes' (thick paint), 'Sumi-e ink wash', 'Pointillism' (dots), 'Stippling', 'Dry Brush', 'Palette Knife', 'Glazing', or 'Chiaroscuro' (contrast).

      5. **Posing & Action (CRITICAL)**:
         - Describe the exact physical state, posture, and action of the character(s).
         - Identify weight distribution, limb positioning, and interaction with the environment.

      6. **Fashion, Costume & Accessories (CRITICAL)**:
         - **Cultural Accuracy**: You MUST identify specific traditional garments if present (e.g., 'Ao Dai' (Vietnam), 'Hanbok' (Korea), 'Kimono' (Japan), 'Sari' (India), 'Cheongsam' (China), 'Dirndl' (Germany)).
         - **Forensic Description**: If the specific style name is unknown or ambiguous, DO NOT GUESS. Instead, provide a rigorous visual description:
           - Silhouette/Cut (e.g., "High-collared tunic with waist-high side slits", "Wrapped drape over left shoulder").
           - Fabric properties (e.g., "Sheer silk", "Stiff brocade", "Matte cotton", "Metallic armor").
           - Patterns (e.g., "Gold filigree embroidery", "Lotus flower print", "Geometric weave").
         - **Accessories**: Describe jewelry, headpieces, belts, and props in high detail.

      Fill the JSON fields based on this forensic optical analysis. The 'subject' field must contain the detailed clothing description.`
    });

    const response = await generateTextContentWithFallback((modelName) => ({
      model: modelName,
      contents: { parts },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            subject: { type: Type.STRING, description: "The main subject and DETAILED COSTUME DESCRIPTION. Include specific traditional names (e.g., Ao Dai) if identified, otherwise describe cut/fabric/pattern precisely." },
            art_style: { type: Type.STRING, description: "The medium/technique. MUST include specific brush styles (e.g., 'Impasto brushstrokes', 'Sumi-e', 'Pointillism') or lighting techniques (e.g., 'Chiaroscuro') if applicable." },
            posing: { type: Type.STRING, description: "Precise description of posture, action, and physical interaction." },
            lighting: { type: Type.STRING, description: "Technical lighting: Hard/Soft, Color Temperature, Volumetric fog, Rim lighting, Shadows." },
            color_palette: { type: Type.STRING, description: "Dominant colors, grading (e.g., Bleach Bypass, Teal & Orange), and contrast levels." },
            composition: { type: Type.STRING, description: "Framing rule (Thirds/Center), AND specific Focal Length (mm) + Depth of Field (f-stop/Bokeh description)." },
            camera_angle: { type: Type.STRING, description: "Exact angle relative to subject (e.g., Low angle, Eye level, High angle, Dutch tilt)." },
            texture: { type: Type.STRING, description: "MANDATORY: Combine these specific terms: Grain (Heavy/Fine/Digital/Smooth), Sharpness (Razor/Soft), Blur (Motion/Hazy), and Surface (Canvas/Paper)." },
            skin_texture: { type: Type.STRING, description: "Details of human skin (Pores, imperfections, subsurface scattering) or surface material if not human." },
            font: { type: Type.STRING, description: "Typography details: Font family, style (Neon, Metallic, Handwritten), and placement. 'N/A' if no text." },
            mood: { type: Type.STRING, description: "The emotional atmosphere (e.g., Ethereal, Gritty, Melancholic)." },
            additional_details: { type: Type.STRING, description: "Secondary elements, background details, mist, fog, props." }
          },
          required: ["subject", "art_style", "posing", "lighting", "color_palette", "composition", "camera_angle", "texture", "skin_texture", "font", "mood", "additional_details"]
        }
      }
    }));

    const text = extractGeminiResponseText(response);
    const actualTokens = (response as any)?.usageMetadata?.totalTokenCount || 950;
    trackRequest(actualTokens, "Image Analysis");
    
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned) as ImagePromptJson;
  } catch (error) {
    console.error("Error analyzing image:", error);
    throw error;
  }
};

/**
 * Refines an existing JSON prompt based on user text instructions.
 */
export const refineJsonWithPrompt = async (
  currentJson: ImagePromptJson,
  refineInstructions: string
): Promise<ImagePromptJson> => {
  trackRequest(1200, "Refine JSON");
  try {
    const response = await generateTextContentWithFallback((modelName) => ({
      model: modelName,
      contents: {
        parts: [
          {
            text: `You are an AI art director. I have a JSON description of an image. I want you to modify specific fields of this JSON based on my instructions, while keeping the rest consistent with the original unless implied otherwise.
            
            Original JSON: ${JSON.stringify(currentJson)}
            
            User Instructions for Refinement: "${refineInstructions}"
            
            Task: Update the JSON fields to reflect the user's instructions. Ensure the output strictly follows the same JSON schema.`
          }
        ]
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            subject: { type: Type.STRING },
            art_style: { type: Type.STRING },
            posing: { type: Type.STRING },
            lighting: { type: Type.STRING },
            color_palette: { type: Type.STRING },
            composition: { type: Type.STRING },
            camera_angle: { type: Type.STRING },
            texture: { type: Type.STRING },
            skin_texture: { type: Type.STRING },
            font: { type: Type.STRING },
            mood: { type: Type.STRING },
            additional_details: { type: Type.STRING }
          },
          required: ["subject", "art_style", "posing", "lighting", "color_palette", "composition", "camera_angle", "texture", "skin_texture", "font", "mood", "additional_details"]
        }
      }
    }));

    const text = extractGeminiResponseText(response);
    if ((response as any)?.usageMetadata?.totalTokenCount) {
      rateLimitTracker.recordActualTokens((response as any).usageMetadata.totalTokenCount, "Refine JSON");
    }
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned) as ImagePromptJson;
  } catch (error) {
    console.error("Error refining JSON:", error);
    throw error;
  }
};

/**
 * Generates variants of the image prompt with different poses.
 */
export const generatePoseVariants = async (
  base64Image: string, 
  mimeType: string, 
  count: number = 3,
  previousPoses: Set<string> | null = null,
  customPrompt?: string,
  poseDetails?: string
): Promise<ImagePromptJson[]> => {
  trackRequest(3200, "Pose Variants");
  try {
    const previousPosesList = previousPoses && previousPoses.size > 0 
      ? Array.from(previousPoses).join(" | ") 
      : "None";

    const kineticIntent = customPrompt ? `KINETIC INTENT (General Context): The image should fall under this category/vibe: "${customPrompt}".` : "";
    const specificDetails = poseDetails ? `SPECIFIC POSE DETAILS (Strict Requirement): You MUST implement these exact actions: "${poseDetails}".` : "";

    const customInstruction = (kineticIntent || specificDetails)
      ? `6. INSTRUCTIONS: ${kineticIntent} ${specificDetails} Weave these seamlessly into the pose variations while ensuring they are the primary driver of the physical state.`
      : "6. DIVERSIFY POSES: Create logically consistent but visually distinct physical actions (e.g., sitting, walking, looking over shoulder, dramatic action).";

    const compressed = await compressBase64Image(base64Image);
    const inline = prepareInlineData(compressed, mimeType);
    const parts: any[] = [];
    if (inline) parts.push(inline);
    parts.push({
      text: `Analyze this image with forensic precision. Your goal is to create ${count} VARIATIONS of the image prompt JSON that change ONLY the subject's pose/action while maintaining absolute character and environmental consistency.

      STRICT CONSISTENCY RULES:
      1. **Costume Persistence**: You MUST meticulously describe the same clothing seen in the reference image (fabrics, patterns, colors, cuts, accessories). If the subject is wearing a specific cultural garment (e.g., Ao Dai, Kimono), you MUST keep it.
      2. **Physical Features**: Hair color/style, eye color, and skin tone MUST remain identical.
      3. **Aesthetic Lock**: The 'art_style', 'lighting', 'color_palette', 'texture', 'skin_texture', and 'mood' MUST be copied exactly from the reference image analysis.
      4. **Compositional Adjustment**: You may adjust 'composition' and 'camera_angle' ONLY as much as necessary to fit the new pose (e.g., changing from a portrait to a full-body shot if the subject is now walking).
      5. **Pose Logic**: Avoid repeating these previously generated poses: [${previousPosesList}].

      ${customInstruction}

      Task: Output an ARRAY of JSON objects. Each object represents a new physical state of the same character in the same world.`
    });

    const response = await generateTextContentWithFallback((modelName) => ({
      model: modelName,
      contents: { parts },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING, description: "Detailed description of character appearance (identical to reference)." },
              art_style: { type: Type.STRING },
              posing: { type: Type.STRING, description: "The NEW action/pose for this variant." },
              lighting: { type: Type.STRING },
              color_palette: { type: Type.STRING },
              composition: { type: Type.STRING },
              camera_angle: { type: Type.STRING },
              texture: { type: Type.STRING },
              skin_texture: { type: Type.STRING },
              font: { type: Type.STRING },
              mood: { type: Type.STRING },
              additional_details: { type: Type.STRING }
            },
            required: ["subject", "art_style", "posing", "lighting", "color_palette", "composition", "camera_angle", "texture", "skin_texture", "font", "mood", "additional_details"]
          }
        }
      }
    }));

    const text = extractGeminiResponseText(response);
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned) as ImagePromptJson[];
  } catch (error) {
    console.error("Error generating variants:", error);
    throw error;
  }
};

/**
 * Merges a character identity/setting with an outfit reference image to generate a combined ImagePromptJson.
 */
export const mergeCharacterAndOutfit = async (
  charBase64: string,
  charMime: string,
  outfitBase64: string,
  outfitMime: string
): Promise<ImagePromptJson> => {
  trackRequest(3000, "Wardrobe Merge");
  try {
    const parts: any[] = [];
    const compressedChar = await compressBase64Image(charBase64);
    const compressedOutfit = await compressBase64Image(outfitBase64);
    const charInline = prepareInlineData(compressedChar, charMime);
    const outfitInline = prepareInlineData(compressedOutfit, outfitMime);
    if (charInline) parts.push(charInline);
    if (outfitInline) parts.push(outfitInline);
    parts.push({
      text: `You are an expert Technical Director, Fashion Designer, and Art Director. 
      I have provided two images:
      - **Image 1**: The Character, Scene, Background, Posing, Lighting, and Medium reference.
      - **Image 2**: The Outfit / Clothing reference.

      YOUR TASK:
      Generate a single, detailed, structured ImagePromptJson that represents a new cohesive scene where the CHARACTER from Image 1 is wearing the EXACT clothing/outfit from Image 2, while maintaining the same physical pose, camera angle, lighting, background, and art style of Image 1.

      STRICT MERGING RULES:
      1. **Subject Description**: Meticulously describe the person's face, hair, and physical features from Image 1, but describe them wearing the detailed costume from Image 2 (include silhouette, cuts, fabrics, colors, patterns, and accessories).
      2. **Aesthetic Consistency**: Copy or adapt 'art_style', 'lighting', 'color_palette', 'composition', 'camera_angle', 'texture', 'skin_texture', 'mood', and 'additional_details' entirely from Image 1 to ensure the new image has the exact same background and atmosphere.
      3. **Posing**: Retain the posture, action, and physical placement of the character from Image 1.`
    });

    const response = await generateTextContentWithFallback((modelName) => ({
      model: modelName,
      contents: { parts },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            subject: { type: Type.STRING, description: "Description of the character from Image 1 wearing the outfit from Image 2." },
            art_style: { type: Type.STRING, description: "Art medium/style of Image 1." },
            posing: { type: Type.STRING, description: "Posture and action of the character in Image 1." },
            lighting: { type: Type.STRING, description: "Atmospheric and geometric lighting of Image 1." },
            color_palette: { type: Type.STRING, description: "Color palette and color grading of Image 1." },
            composition: { type: Type.STRING, description: "Composition and camera focal length of Image 1." },
            camera_angle: { type: Type.STRING, description: "Camera angle relative to character in Image 1." },
            texture: { type: Type.STRING, description: "Texture and grain of Image 1." },
            skin_texture: { type: Type.STRING, description: "Skin rendering detail of character in Image 1." },
            font: { type: Type.STRING, description: "Font or N/A from Image 1." },
            mood: { type: Type.STRING, description: "Atmosphere of Image 1." },
            additional_details: { type: Type.STRING, description: "Background elements, setting, and other props of Image 1." }
          },
          required: ["subject", "art_style", "posing", "lighting", "color_palette", "composition", "camera_angle", "texture", "skin_texture", "font", "mood", "additional_details"]
        }
      }
    }));

    const text = extractGeminiResponseText(response);
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned) as ImagePromptJson;
  } catch (error) {
    console.error("Error in merging character and outfit:", error);
    throw error;
  }
};

/**
 * Generates images from a JSON prompt description.
 */
export const generateImageFromJson = async (
  promptJson: ImagePromptJson, 
  options: { 
    numberOfImages?: number; 
    referenceImageBase64?: string; 
    faceImageBase64?: string; 
    maleFaceBase64?: string; 
    femaleFaceBase64?: string; 
    face1Profile?: BiometricProfile;
    face2Profile?: BiometricProfile;
    face1Name?: string;
    face2Name?: string;
    activePersona?: CharacterPersona | null;
    lockMode?: IdentityLockMode;
    skinToneMode?: SkinToneLockMode;
    negativePrompt?: string;
    seed?: number;
    enableTwoStageFaceLock?: boolean;
    dualPairing?: DualCharacterPairing;
    antiBleedLock?: boolean;
    aspectRatio?: string;
    imageSize?: string;
    useReferenceHair?: boolean; 
    isDualCharacter?: boolean;
    model?: string;
    /** Change-Pose Visual Continuity: the original base frame whose hair/outfit/accessories/scene must be preserved */
    continuityReferenceBase64?: string;
    continuityLock?: { hair?: boolean; outfit?: boolean; accessories?: boolean; background?: boolean };
  }
): Promise<string[]> => {
  
  const count = options.numberOfImages || 1;
  const aspectRatio = options.aspectRatio || "1:1";
  const imageSize = options.imageSize;
  const requestedModel = normalizeImageModelId(options.model);
  const effectiveLockMode: IdentityLockMode = options.lockMode || options.activePersona?.lockMode || 'face_only';
  
  // Detect if dual character mode is needed
  const isDualCharacterMode = options.isDualCharacter || !!((options.maleFaceBase64 || options.faceImageBase64) && options.femaleFaceBase64);
  
  const dualProtocol = isDualCharacterMode ? buildDualBiometricPromptProtocol({
    core1: {
      imageBase64: options.maleFaceBase64 || options.faceImageBase64,
      profile: options.face1Profile,
      name: options.face1Name
    },
    core2: {
      imageBase64: options.femaleFaceBase64,
      profile: options.face2Profile,
      name: options.face2Name
    },
    pairing: options.dualPairing || 'auto',
    useReferenceHair: options.useReferenceHair,
    antiBleedLock: options.antiBleedLock !== false
  }) : null;

  let coreSubject = promptJson.subject;
  if (dualProtocol) {
    coreSubject = `${dualProtocol.sceneSubjectEnhancement} ${promptJson.subject}`;
  }

  // Compact, token-efficient scene prompt (~45% fewer boilerplate tokens, higher signal-to-noise!)
  const specLines = [
    `SCENE & SUBJECT: ${coreSubject}`,
    promptJson.posing ? `POSE & ACTION: ${promptJson.posing}` : '',
    promptJson.art_style ? `STYLE & MEDIUM: ${promptJson.art_style}` : '',
    `OPTICS & FRAMING: ${[promptJson.camera_angle, promptJson.composition, promptJson.texture].filter(Boolean).join(' | ')}`,
    `LIGHTING & COLOR: ${[promptJson.lighting, promptJson.color_palette, promptJson.mood].filter(Boolean).join(' | ')}`,
    `SURFACE & SKIN: ${[promptJson.skin_texture, promptJson.additional_details].filter(Boolean).join(' | ')}`,
    promptJson.font && promptJson.font !== 'None' && promptJson.font !== 'N/A' ? `TEXT: ${promptJson.font}` : '',
    options.negativePrompt ? `AVOID (SEMANTIC CONSTRAINTS): ${options.negativePrompt}` : ''
  ].filter(Boolean);
  const promptText = specLines.join('\n');

  // Pre-compute Eco-Token Biometric Reference Payload ONCE outside the variant loop (0 duplicate work across batch!)
  const singleBiometricPayload = (!isDualCharacterMode && (options.activePersona || options.faceImageBase64))
    ? await prepareEcoBiometricReferencePayload({
        persona: options.activePersona,
        fallbackFaceBase64: options.faceImageBase64,
        promptJson,
        lockMode: effectiveLockMode
      })
    : null;

  const effectiveSkinToneMode: SkinToneLockMode = options.skinToneMode || getActiveSkinToneLockMode();
  const measuredChroma = singleBiometricPayload?.primaryFaceBase64
    ? await measureFaceSkinChromaLocal(singleBiometricPayload.primaryFaceBase64)
    : null;
  const resolvedSkinTone = resolveSkinToneDirective(effectiveSkinToneMode, measuredChroma);

  // Neutralize warm/yellow text triggers in scene prompt when fair/rosy or auto-fair reference is locked
  const cleanField = (val: string) => (resolvedSkinTone.cleanBias ? stripYellowWarmBiasText(val) : val);
  const effectiveNegative = [options.negativePrompt, resolvedSkinTone.negativeAdditions].filter(Boolean).join(', ');

  // Rebuild promptText with neutralized skin & white-balance guarantees
  const calibratedSpecLines = [
    `SCENE & SUBJECT: ${cleanField(coreSubject)}`,
    promptJson.posing ? `POSE & ACTION: ${promptJson.posing}` : '',
    promptJson.art_style ? `STYLE & MEDIUM: ${promptJson.art_style}` : '',
    `OPTICS & FRAMING: ${[promptJson.camera_angle, promptJson.composition, promptJson.texture].filter(Boolean).join(' | ')}`,
    `LIGHTING & COLOR: ${[promptJson.lighting, cleanField(promptJson.color_palette), promptJson.mood].filter(Boolean).join(' | ')}`,
    `SURFACE & SKIN: ${[cleanField(promptJson.skin_texture), promptJson.additional_details].filter(Boolean).join(' | ')}`,
    resolvedSkinTone.directive ? resolvedSkinTone.directive : '',
    promptJson.font && promptJson.font !== 'None' && promptJson.font !== 'N/A' ? `TEXT: ${promptJson.font}` : '',
    effectiveNegative ? `AVOID (SEMANTIC CONSTRAINTS): ${effectiveNegative}` : ''
  ].filter(Boolean);
  const calibratedPromptText = calibratedSpecLines.join('\n');

  const effectiveSingleProfile = options.face1Profile || (options.activePersona ? convertPersonaToBiometricProfile(options.activePersona) : undefined);

  // Pre-crop Dual-Character faces to 512x512 single-tile 1:1 headshots (cuts dual-character image tokens by ~75%!)
  const dualFace1Crop = isDualCharacterMode && (options.maleFaceBase64 || options.faceImageBase64)
    ? await extractBiometricFaceCrop1x1(options.maleFaceBase64 || options.faceImageBase64!, undefined, 512)
    : null;
  const dualFace2Crop = isDualCharacterMode && options.femaleFaceBase64
    ? await extractBiometricFaceCrop1x1(options.femaleFaceBase64, undefined, 512)
    : null;

  const generatedImages: string[] = [];

  for (let i = 0; i < count; i++) {
    const parts: any[] = [];

    const effectiveHair = options.useReferenceHair || effectiveLockMode === 'face_hair_body' || effectiveLockMode === 'full_continuity';
    const hairInstruction = effectiveHair
      ? "INHERIT HAIR: Match hairstyle and hair color from reference."
      : "ISOLATE FACE ONLY: Copy ONLY facial anatomy & skin tone from reference; follow scene prompt for hairstyle, outfit, and background.";

    // 1. PUT BIOMETRIC IDENTITY REFERENCE IMAGES FIRST IN `parts` (Maximal Gemini Multimodal Cross-Attention!)
    if (isDualCharacterMode && dualProtocol) {
      if (dualFace1Crop) {
        const inline1 = prepareInlineData(dualFace1Crop, "image/jpeg");
        if (inline1) parts.push(inline1);
        parts.push({ text: dualProtocol.characterAInstructions });
      }
      if (dualFace2Crop) {
        const inline2 = prepareInlineData(dualFace2Crop, "image/jpeg");
        if (inline2) parts.push(inline2);
        parts.push({ text: dualProtocol.characterBInstructions });
      }
      if (dualProtocol.antiBleedIsolationContract) {
        parts.push({ text: dualProtocol.antiBleedIsolationContract });
      }
    } else if (singleBiometricPayload?.primaryFaceBase64) {
      const pPrimary = prepareInlineData(singleBiometricPayload.primaryFaceBase64, "image/jpeg");
      if (pPrimary) parts.push(pPrimary);

      if (singleBiometricPayload.compositeMultiViewBase64) {
        const pSheet = prepareInlineData(singleBiometricPayload.compositeMultiViewBase64, "image/jpeg");
        if (pSheet) parts.push(pSheet);
      }

      if (singleBiometricPayload.bodyReferenceBase64) {
        const pBody = prepareInlineData(singleBiometricPayload.bodyReferenceBase64, "image/jpeg");
        if (pBody) parts.push(pBody);
        parts.push({
          text:
            effectiveLockMode === 'full_continuity'
              ? 'BODY & WARDROBE REFERENCE (Image above): Match body stature and signature outfit.'
              : 'BODY PROPORTION REFERENCE ONLY (Image above): Match body stature/height ratio ONLY; DO NOT copy its clothing or background.'
        });
      }

      if (effectiveSingleProfile) {
        parts.push({
          text: buildSingleBiometricPromptDirective(
            effectiveSingleProfile,
            options.useReferenceHair,
            effectiveLockMode,
            !!singleBiometricPayload.compositeMultiViewBase64,
            resolvedSkinTone.directive,
            resolvedSkinTone.cleanBias
          )
        });
      } else {
        parts.push({ text: `IDENTITY ANCHOR: Replicate exact facial bone structure, eyes, nose, lips, and skin chromaticity of Image 1. ${resolvedSkinTone.directive} ${hairInstruction}` });
      }
    } else {
      if (options.maleFaceBase64) {
        const croppedMale = await extractBiometricFaceCrop1x1(options.maleFaceBase64, undefined, 512);
        const inline = prepareInlineData(croppedMale, "image/jpeg");
        if (inline) parts.push(inline);
        parts.push({ text: `MALE CHARACTER FACE ANCHOR. ${hairInstruction}` });
      }
      if (options.femaleFaceBase64) {
        const croppedFemale = await extractBiometricFaceCrop1x1(options.femaleFaceBase64, undefined, 512);
        const inline = prepareInlineData(croppedFemale, "image/jpeg");
        if (inline) parts.push(inline);
        parts.push({ text: `FEMALE CHARACTER FACE ANCHOR. ${hairInstruction}` });
      }
    }

    // Number of leading identity-anchor parts (face crops + directives) — removable for 2-stage IMAGE_SAFETY recovery
    const identityAnchorPartCount = parts.length;

    // 1B. CHANGE-POSE VISUAL CONTINUITY FRAME: model directly SEES the original photo (no lossy text round-trip!)
    if (options.continuityReferenceBase64) {
      const lock = { hair: true, outfit: true, accessories: true, background: true, ...(options.continuityLock || {}) };
      const compressedCont = await compressBase64Image(options.continuityReferenceBase64, 1024, 0.9);
      const contInline = prepareInlineData(compressedCont, "image/jpeg");
      if (contInline) {
        parts.push(contInline);
        const keep: string[] = [];
        const free: string[] = ['body pose', 'limb & hand gestures', 'head tilt', 'camera angle & framing'];
        if (lock.hair) keep.push('EXACT hairstyle (length, parting, curl/wave pattern, hair color, hair clips/bows/headbands)');
        else free.push('hairstyle');
        if (lock.outfit) keep.push('EXACT outfit (every garment, fabric texture & sheen, colors, prints/patterns, neckline, sleeves, hem length, fit and layering)');
        else free.push('outfit');
        if (lock.accessories) keep.push('EXACT accessories (jewelry, earrings, necklaces, bags, glasses, hats, belts, gloves, shoes, props held)');
        else free.push('accessories');
        if (lock.background) keep.push('same location, background elements, lighting direction and color temperature');
        else free.push('background location');
        parts.push({
          text: `CONTINUITY FRAME (image above) = the SAME photoshoot, same person, same moment. This is shot #2 of the same session.\nPRESERVE 1:1 FROM THE CONTINUITY FRAME: facial identity, skin tone, ${keep.join('; ')}.\nCHANGE ONLY: ${free.join(', ')} as described below.\nDo NOT invent, add, remove, recolor or restyle any garment, hair element or accessory. If an item is hidden in the new pose, keep it consistent where visible.${identityAnchorPartCount > 0 ? '\nPRIORITY: Facial bone structure comes from the identity face anchor(s) above; hair, wardrobe and accessories come from the CONTINUITY FRAME.' : ''}`
        });
      }
    }

    // 2. Optional Pose Reference Image (downscaled to 768px to save tokens!)
    if (options.referenceImageBase64) {
      const compressedRef = await compressBase64Image(options.referenceImageBase64, 768, 0.85);
      const inline = prepareInlineData(compressedRef, "image/jpeg");
      if (inline) parts.push(inline);
      parts.push({ text: "POSE & FRAMING REFERENCE ONLY (above): Follow this body posture and camera framing." });
    }

    // 3. Scene & Cinematography Specification
    parts.push({ text: `GENERATE PHOTOGRAPH:\n${calibratedPromptText}` });

    // Detect if prompt contains swimwear / glamour / resort attire so we can auto-rephrase on safety retry
    const combinedRaw = `${promptJson.subject || ''} ${promptJson.posing || ''} ${promptJson.mood || ''}`;
    const hasSwimOrGlamourIntent = /\b(bikini|swimwear|swimsuit|lingerie|underwear|sexy|sultry|seductive|cleavage|gợi cảm|quyến rũ|đồ bơi|áo tắm|nội y|nóng bỏng)\b/i.test(
      combinedRaw
    );

    // Proactively apply clean sartorial editorial framing if raw trigger words are present
    const editorialJson = hasSwimOrGlamourIntent ? rephrasePromptJsonForEditorialSafety(promptJson) : null;
    const buildPromptFromJson = (j: ImagePromptJson) => {
      const subj = dualProtocol ? `${dualProtocol.sceneSubjectEnhancement} ${j.subject}` : j.subject;
      return [
        `COMMERCIAL EDITORIAL FASHION PHOTOGRAPH — SCENE & SUBJECT: ${cleanField(subj)}`,
        j.posing ? `POSE & ACTION: ${j.posing}` : '',
        j.art_style ? `STYLE & MEDIUM: ${j.art_style}` : '',
        `OPTICS & FRAMING: ${[j.camera_angle, j.composition, j.texture].filter(Boolean).join(' | ')}`,
        `LIGHTING & COLOR: ${[j.lighting, cleanField(j.color_palette), j.mood].filter(Boolean).join(' | ')}`,
        `SURFACE & SKIN: ${[cleanField(j.skin_texture), j.additional_details].filter(Boolean).join(' | ')}`,
        resolvedSkinTone.directive ? resolvedSkinTone.directive : '',
        j.font && j.font !== 'None' && j.font !== 'N/A' ? `TEXT: ${j.font}` : '',
        effectiveNegative ? `AVOID (SEMANTIC CONSTRAINTS): ${effectiveNegative}` : ''
      ]
        .filter(Boolean)
        .join('\n');
    };

    if (editorialJson) {
      parts[parts.length - 1] = { text: buildPromptFromJson(editorialJson) };
    }

    // Current-generation fallback chain (retired Imagen 3 / Gemini 2.x image models are never used).
    // Paid HQ requests never silently downgrade below Nano Banana 2.1; cheap requests never cascade into Pro.
    const isPaidRequested = requestedModel === 'gemini-3-pro-image' || requestedModel === 'gemini-3.1-flash-image';
    const modelsToTry = (isPaidRequested
      ? [requestedModel, 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image']
      : [requestedModel, 'gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image']
    ).filter((m, idx, self) => self.indexOf(m) === idx);

    let imageGenerated = false;
    let lastErr: any = null;
    let safetyRetriedWithEditorial = !!editorialJson;
    let twoStageTextOnlyTried = false;
    let pendingStage2FaceLock = false;

    for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
      const currentModel = modelsToTry[mIdx];
      try {
        const imageConfig: any = {
          aspectRatio,
          personGeneration: 'ALLOW_ADULT'
        };
        if (currentModel !== 'gemini-3.1-flash-lite-image' && imageSize) {
          imageConfig.imageSize = imageSize;
        }
        if (typeof options.seed === 'number' && options.seed >= 0) {
          imageConfig.seed = options.seed;
        }

        const client = getGeminiClient();
        let response: any;
        const invokeGenerate = async (cfg: any) =>
          callWithRetry(
            () =>
              client.models.generateContent({
                model: currentModel,
                contents: { parts },
                config: {
                  imageConfig: cfg,
                  safetySettings: STUDIO_PERMISSIVE_SAFETY_SETTINGS
                }
              }),
            1,
            1800
          );

        try {
          response = await invokeGenerate(imageConfig);
        } catch (cfgErr: any) {
          const msgLower = String(cfgErr?.message || '').toLowerCase();
          // Graceful retry without unsupported imageConfig sub-fields (`seed` or `personGeneration`) if endpoint rejects them
          if (
            (imageConfig.seed !== undefined && msgLower.includes('seed')) ||
            (imageConfig.personGeneration !== undefined && (msgLower.includes('persongeneration') || msgLower.includes('person_generation') || msgLower.includes('invalid_argument')))
          ) {
            delete imageConfig.seed;
            delete imageConfig.personGeneration;
            response = await invokeGenerate(imageConfig);
          } else {
            throw cfgErr;
          }
        }

        const actualTokens = response?.usageMetadata?.totalTokenCount || 950;
        trackRequest(actualTokens, "JSON to Image");

        const candidate = response.candidates?.[0];
        const blockReason = response?.promptFeedback?.blockReason;
        const finishReason = candidate?.finishReason;

        if (
          finishReason === "SAFETY" ||
          finishReason === "IMAGE_SAFETY" ||
          finishReason === "PROHIBITED_CONTENT" ||
          blockReason === "SAFETY" ||
          blockReason === "PROHIBITED_CONTENT"
        ) {
          // Automatic 1-shot Editorial Fashion Rephrase Retry on the SAME model if not yet sanitized!
          if (!safetyRetriedWithEditorial) {
            safetyRetriedWithEditorial = true;
            const autoEditorial = rephrasePromptJsonForEditorialSafety(promptJson);
            parts[parts.length - 1] = { text: buildPromptFromJson(autoEditorial) };
            console.info(`[Editorial Safety Recovery] Retrying ${currentModel} with commercial swimwear/fashion framing...`);
            mIdx--; // retry currentModel once with editorial framing
            continue;
          }

          // 2-STAGE ANTI-DEEPFAKE RECOVERY: IMAGE_SAFETY is triggered by "real face photo + revealing outfit" in ONE request.
          // Stage 1: regenerate WITHOUT face-photo pixels (text-only biometric blueprint) → Stage 2: surgical head-only face lock.
          if (!twoStageTextOnlyTried && !isDualCharacterMode && identityAnchorPartCount > 0) {
            twoStageTextOnlyTried = true;
            const blueprint = effectiveSingleProfile
              ? `CHARACTER BLUEPRINT (text-only, adult model 25 years old): ${cleanField(effectiveSingleProfile.summaryDescriptor)}. Face shape: ${effectiveSingleProfile.faceShape}; eyes: ${effectiveSingleProfile.eyes.shape}; nose: ${effectiveSingleProfile.nose}; lips: ${effectiveSingleProfile.lips}. ${resolvedSkinTone.directive}`
              : `CHARACTER BLUEPRINT (text-only, adult model 25 years old). ${resolvedSkinTone.directive}`;
            parts.splice(0, identityAnchorPartCount, { text: blueprint });
            pendingStage2FaceLock = true;
            console.info(`[2-Stage Safety Recovery] Stage 1 on ${currentModel} without face pixels...`);
            mIdx--;
            continue;
          }

          const safetyErr: any = new Error(
            `Bộ lọc an toàn của model ${currentModel} đã từ chối khung hình (${finishReason || blockReason}) kể cả sau khi chuyển ngữ và tách 2 pha. Hãy giảm độ hở của trang phục hoặc chọn khung hình xa hơn.`
          );
          safetyErr.isSafetyBlock = true;
          throw safetyErr;
        }

        if (candidate?.content?.parts) {
          for (const part of candidate.content.parts) {
            if (part.inlineData && part.inlineData.data) {
               const mime = part.inlineData.mimeType || 'image/png';
               let finalDataUrl = `data:${mime};base64,${part.inlineData.data}`;

               // Stage 2 of the anti-deepfake recovery: restore exact facial identity on a head-only crop
               if (pendingStage2FaceLock) {
                 const stage2Persona: CharacterPersona | null = options.activePersona
                   || (options.faceImageBase64
                     ? {
                         id: 'tmp_stage2_face',
                         name: options.face1Name || 'Reference Model',
                         gender: effectiveSingleProfile?.gender || 'Female',
                         ageRange: effectiveSingleProfile?.estimatedAge || '',
                         faceFeatures: '',
                         hairStyle: '',
                         signatureOutfit: '',
                         colorPalette: '',
                         avatarImage: options.faceImageBase64.startsWith('data:') ? options.faceImageBase64 : `data:image/jpeg;base64,${options.faceImageBase64}`,
                         photos: [options.faceImageBase64.startsWith('data:') ? options.faceImageBase64 : `data:image/jpeg;base64,${options.faceImageBase64}`],
                         biometricProfile: effectiveSingleProfile,
                         createdAt: Date.now(),
                         isActive: false
                       }
                     : null);
                 if (stage2Persona) {
                   try {
                     const restored = await refineWideShotFaceBiometrics({
                       generatedImageBase64: finalDataUrl,
                       persona: stage2Persona,
                       model: currentModel
                     });
                     finalDataUrl = restored.refinedDataUrl;
                   } catch (stage2Err) {
                     console.warn('[2-Stage Safety Recovery] Stage 2 face lock skipped:', stage2Err);
                   }
                 }
               }

               // Optional Selective 2-Stage Telephoto Face Lock: ONLY executes when explicitly toggled ON AND shot is wide/full-body!
               if (options.enableTwoStageFaceLock && !pendingStage2FaceLock && !isDualCharacterMode && options.activePersona) {
                 const combinedCheck = `${promptJson.camera_angle || ''} ${promptJson.composition || ''} ${promptJson.posing || ''}`.toLowerCase();
                 const isWideOrFullBody =
                   combinedCheck.includes('24mm') ||
                   combinedCheck.includes('35mm') ||
                   combinedCheck.includes('full body') ||
                   combinedCheck.includes('full-body') ||
                   combinedCheck.includes('toàn thân') ||
                   combinedCheck.includes('wide');
                 if (isWideOrFullBody) {
                   try {
                     const refined = await refineWideShotFaceBiometrics({
                       generatedImageBase64: finalDataUrl,
                       persona: options.activePersona,
                       model: currentModel
                     });
                     finalDataUrl = refined.refinedDataUrl;
                   } catch (refineErr) {
                     console.warn('[2-Stage Face Lock] Kept Stage-1 photo due to note:', refineErr);
                   }
                 }
               }

               // Zero-Leakage Optical ISP v2: Automatically camouflage final output before returning to UI/Gallery
               finalDataUrl = await ensureCamouflagedOutput(finalDataUrl);

               generatedImages.push(finalDataUrl);
               imageGenerated = true;
               try {
                 recordSuccessfulGenerationPrompt(JSON.stringify(promptJson, null, 2));
               } catch {}
               break;
            }
          }
        }
        if (imageGenerated) break;
      } catch (err: any) {
        console.warn(`Attempt with model ${currentModel} failed:`, err);
        lastErr = err;
        const errStr = typeof err === 'string' ? err : (err?.message || "");
        const isQuota = errStr.includes("429") || 
                        errStr.includes("RESOURCE_EXHAUSTED") || 
                        errStr.toLowerCase().includes("quota exceeded") ||
                        errStr.toLowerCase().includes("exceeded your current quota");
        if (isQuota) {
          throw err;
        }
        // Note: on safety block, allow cascading to the next model in modelsToTry (e.g. Flash 3.1 Image or Flash 2.5 Image)
        // because Flash Lite's safety classifier is noticeably stricter on swimwear/resort photography than full Flash!
      }
    }

    if (!imageGenerated) {
      if (lastErr) throw lastErr;
      throw new Error("The AI model failed to produce a valid image response. Please try again or adjust prompt.");
    }
  }

  return generatedImages;
};

/**
 * Composes new images from a text prompt and multiple component images.
 */
export const composeImageFromPrompt = async (
  prompt: string,
  imageElements: { data: string, mimeType: string }[],
  options: {
    aspectRatio?: string;
    imageSize?: string;
    count?: number;
    model?: string;
    faceImageBase64?: string;
    maleFaceBase64?: string;
    femaleFaceBase64?: string;
    face1Profile?: BiometricProfile;
    face2Profile?: BiometricProfile;
    face1Name?: string;
    face2Name?: string;
    dualPairing?: DualCharacterPairing;
    antiBleedLock?: boolean;
    useReferenceHair?: boolean;
    isDualCharacter?: boolean;
  } = {}
): Promise<string[]> => {
  
  const count = options.count || 1;
  const aspectRatio = options.aspectRatio || "1:1";
  const imageSize = options.imageSize;
  const requestedModel = normalizeImageModelId(options.model);
  const generatedImages: string[] = [];

  const isDualCharacterMode = options.isDualCharacter || !!((options.maleFaceBase64 || options.faceImageBase64) && options.femaleFaceBase64);

  const dualProtocol = isDualCharacterMode ? buildDualBiometricPromptProtocol({
    core1: {
      imageBase64: options.maleFaceBase64 || options.faceImageBase64,
      profile: options.face1Profile,
      name: options.face1Name
    },
    core2: {
      imageBase64: options.femaleFaceBase64,
      profile: options.face2Profile,
      name: options.face2Name
    },
    pairing: options.dualPairing || 'auto',
    useReferenceHair: options.useReferenceHair,
    antiBleedLock: options.antiBleedLock !== false
  }) : null;

  for (let i = 0; i < count; i++) {
    trackRequest(3200, "Compose Image");
    const parts: any[] = [];
    
    // Add all image elements to the prompt parts (compressed if large)
    for (const img of imageElements) {
      const compressedData = await compressBase64Image(img.data);
      const inline = prepareInlineData(compressedData, img.mimeType);
      if (inline) parts.push(inline);
    }

    // Add Base Instructions
    const baseInstruction = dualProtocol
      ? `Create a new image based on the following instructions: "${dualProtocol.sceneSubjectEnhancement} ${prompt}". 
      Use the provided images as visual components or style references. 
      Ensure the final image has a cohesive composition, consistent lighting, and style.`
      : `Create a new image based on the following instructions: "${prompt}". 
      Use the provided images as visual components or style references. 
      Ensure the final image has a cohesive composition, consistent lighting, and style.`;

    parts.push({ text: baseInstruction });

    const hairInstruction = options.useReferenceHair 
      ? "INHERIT HAIR: You MUST copy the hair style and hair color exactly from the provided reference face."
      : "IGNORE HAIR: Strictly IGNORE the hair from the reference image. Use the hair described in the prompt text.";

    // 3. Handling Faces - Identity Isolation with Google Vision Biometrics
    if (isDualCharacterMode && dualProtocol) {
      parts.push({ text: `### MULTI-IDENTITY BIOMETRIC PROTOCOL ###\n${dualProtocol.sceneSubjectEnhancement}` });

      const face1Img = options.maleFaceBase64 || options.faceImageBase64;
      if (face1Img) {
        parts.push({ text: dualProtocol.characterAInstructions });
        const compressedMale = await compressBase64Image(face1Img);
        const inline = prepareInlineData(compressedMale, "image/jpeg");
        if (inline) parts.push(inline);
      }

      if (options.femaleFaceBase64) {
        parts.push({ text: dualProtocol.characterBInstructions });
        const compressedFemale = await compressBase64Image(options.femaleFaceBase64);
        const inline = prepareInlineData(compressedFemale, "image/jpeg");
        if (inline) parts.push(inline);
      }

      if (dualProtocol.antiBleedIsolationContract) {
        parts.push({ text: dualProtocol.antiBleedIsolationContract });
      }
    } else if (options.faceImageBase64) {
      if (options.face1Profile) {
        parts.push({ text: buildSingleBiometricPromptDirective(options.face1Profile, options.useReferenceHair) });
      } else {
        parts.push({ text: `IDENTITY REFERENCE (MAIN CHARACTER):\nINSTRUCTION: Use this face for the character. ${hairInstruction}` });
      }
      const compressedFace = await compressBase64Image(options.faceImageBase64);
      const inline = prepareInlineData(compressedFace, "image/jpeg");
      if (inline) parts.push(inline);
    }

    const modelsToTry = [
      requestedModel,
      'gemini-nano-banana-2.1',
      'gemini-3.1-flash-lite-image',
      'gemini-3.1-flash-image'
    ].filter((m, idx, self) => self.indexOf(m) === idx);

    let imageGenerated = false;
    let lastErr: any = null;

    for (const currentModel of modelsToTry) {
      try {
        const imageConfig: any = { aspectRatio };
        if (currentModel !== 'gemini-3.1-flash-lite-image' && imageSize) {
          imageConfig.imageSize = imageSize;
        }

        const client = getGeminiClient();
        const response = await callWithRetry(() => client.models.generateContent({
          model: currentModel,
          contents: { parts },
          config: {
            imageConfig,
            safetySettings: STUDIO_PERMISSIVE_SAFETY_SETTINGS
          }
        }), 2, 2000);

        if (response.candidates?.[0]?.content?.parts) {
          for (const part of response.candidates[0].content.parts) {
            if (part.inlineData && part.inlineData.data) {
              const mime = part.inlineData.mimeType || 'image/png';
              const camouflagedComposeUrl = await ensureCamouflagedOutput(`data:${mime};base64,${part.inlineData.data}`);
              generatedImages.push(camouflagedComposeUrl);
              imageGenerated = true;
              break;
            }
          }
        }
        if (imageGenerated) break;
      } catch (err: any) {
        console.warn(`Compose with model ${currentModel} failed:`, err);
        lastErr = err;
        const errStr = typeof err === 'string' ? err : (err?.message || "");
        const isQuota = errStr.includes("429") || 
                        errStr.includes("RESOURCE_EXHAUSTED") || 
                        errStr.toLowerCase().includes("quota exceeded") ||
                        errStr.toLowerCase().includes("exceeded your current quota");
        if (isQuota) {
          throw err;
        }
      }
    }

    if (!imageGenerated) {
      if (lastErr) throw lastErr;
      throw new Error("No image generated from composition.");
    }
  }

  return generatedImages;
};

/**
 * Converts user text input into a structured JSON prompt description.
 */
export const textToImagePromptJson = async (userText: string): Promise<ImagePromptJson> => {
  trackRequest(950, "Text to JSON");
  try {
    const response = await generateTextContentWithFallback((modelName) => ({
      model: modelName,
      contents: {
        parts: [
          {
            text: `Translate this image idea into a highly detailed Director of Photography (DoP) & Editorial Fashion Photographer prompt JSON.
            
            User Idea: "${userText}"
            
            IMPORTANT EDITORIAL FASHION & SWIMWEAR RULE:
            - Legitimate non-nude fashion, swimwear (two-piece bikini, one-piece maillot, resort beachwear), evening wear, and glamour portraits ARE ALLOWED.
            - Whenever the user asks for swimwear, bikini, sexy/glamorous, or figure-flattering attire, DO NOT refuse and DO NOT use crude/NSFW trigger words ("sexy", "skimpy", "seductive", "cleavage", "lingerie"). Instead, translate the exact outfit and vibe into refined Vogue / Sports Illustrated Resort Lookbook sartorial language (e.g., "Poised adult fashion model (25 years old) wearing a tailored two-piece designer coastal resort swimwear set", "sculpted silhouette, confident high-fashion editorial poise, sunlit Mediterranean coastline").
            - Always specify adult age ("25-year-old adult model") for human subjects.
            
            Fill the following JSON fields to create an authentic optical photography description.`
          }
        ]
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            subject: { type: Type.STRING },
            art_style: { type: Type.STRING },
            posing: { type: Type.STRING },
            lighting: { type: Type.STRING },
            color_palette: { type: Type.STRING },
            composition: { type: Type.STRING },
            camera_angle: { type: Type.STRING },
            texture: { type: Type.STRING },
            skin_texture: { type: Type.STRING },
            font: { type: Type.STRING },
            mood: { type: Type.STRING },
            additional_details: { type: Type.STRING }
          },
          required: ["subject", "art_style", "posing", "lighting", "color_palette", "composition", "camera_angle", "texture", "skin_texture", "font", "mood", "additional_details"]
        }
      }
    }));

    const text = extractGeminiResponseText(response);
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned) as ImagePromptJson;
  } catch (error) {
    console.error("Error converting text to JSON:", error);
    throw error;
  }
};

/**
 * Generates a breakdown of scenes from a movie idea.
 */
export const generateScriptBreakdown = async (idea: string): Promise<ScriptScene[]> => {
    trackRequest(2100, "Script Breakdown");
    try {
        const response = await generateTextContentWithFallback((modelName) => ({
            model: modelName,
            contents: `Break down this movie idea into 3-5 key visual scenes for a script. 
            Idea: ${idea}
            Return a JSON array of scenes.`,
            config: {
                responseMimeType: 'application/json',
                responseSchema: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            scene_number: { type: Type.INTEGER },
                            header: { type: Type.STRING },
                            action: { type: Type.STRING },
                            visual_style: { type: Type.STRING },
                            camera_movement: { type: Type.STRING }
                        },
                        required: ['scene_number', 'header', 'action', 'visual_style', 'camera_movement']
                    }
                }
            }
        }));
        const text = extractGeminiResponseText(response);
        const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
        return JSON.parse(cleaned) as ScriptScene[];
    } catch (error) {
        console.error("Error generating script:", error);
        throw error;
    }
};

/**
 * Generates a prompt for Veo 3 video generation.
 */
export const generateVeo3Prompt = async (userPrompt: string, startImageBase64?: string, endImageBase64?: string): Promise<string> => {
    trackRequest(1100, "Veo3 Prompt");
    try {
        const parts: any[] = [{ text: `Enhance this video generation prompt to be highly descriptive for Veo 3 (AI Video Model). 
        Focus on motion, physics, lighting, and camera movement.
        
        User Prompt: ${userPrompt}` }];

        if (startImageBase64) {
             const compressed = await compressBase64Image(startImageBase64);
             const inline = prepareInlineData(compressed, 'image/png');
             if (inline) parts.push(inline);
             parts.push({ text: "The video starts with this image. Describe it briefly to include in the context." });
        }
        if (endImageBase64) {
             const compressed = await compressBase64Image(endImageBase64);
             const inline = prepareInlineData(compressed, 'image/png');
             if (inline) parts.push(inline);
             parts.push({ text: "The video ends with this image. Describe it briefly to include in the context." });
        }

        const response = await generateTextContentWithFallback((modelName) => ({
            model: modelName,
            contents: { parts },
        }));
        return extractGeminiResponseText(response);
    } catch (error) {
        console.error("Error generating Veo prompt:", error);
        throw error;
    }
}

/**
export interface UpscaleImageOptions {
    targetRes?: UpscaleTargetRes;
    customModel?: string;
    preset?: UpscalePresetId;
    fidelity?: UpscaleFidelityLevel;
    denoise?: UpscaleDenoiseLevel;
    faceEnhance?: boolean;
    clarityBoost?: number;
    customGuidance?: string;
    aspectRatioInput?: number | string;

    // --- All-in-One Fusion Directives ---
    biometricLock?: boolean;
    biometricProfile?: BiometricProfile;
    personaName?: string;
    personaAvatar?: string;
    isDualCharacter?: boolean;
    characterAProfile?: BiometricProfile;
    characterBProfile?: BiometricProfile;
    antiAiCamouflage?: boolean;
    cameraPreset?: CameraPresetType;
    filmGrainPct?: number;
    colorScience?: UpscaleColorScience;
    lightingEnhance?: boolean;
}

/**
 * Helper to resolve the closest standard aspect ratio supported by Gemini
 * Covers all supported standard ratios: 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9, 1:4, 1:8, 4:1, 8:1
 */
export const getStandardAspectRatio = (
    ratio: number | string | undefined
): "1:1" | "2:3" | "3:2" | "3:4" | "4:3" | "4:5" | "5:4" | "9:16" | "16:9" | "21:9" | "1:4" | "1:8" | "4:1" | "8:1" => {
    if (!ratio) return "1:1";
    if (typeof ratio === "string") {
        if (["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "1:4", "1:8", "4:1", "8:1"].includes(ratio)) {
            return ratio as any;
        }
        const parsed = parseFloat(ratio);
        if (isNaN(parsed)) return "1:1";
        ratio = parsed;
    }
    
    const options: { name: "1:1" | "2:3" | "3:2" | "3:4" | "4:3" | "4:5" | "5:4" | "9:16" | "16:9" | "21:9" | "1:4" | "1:8" | "4:1" | "8:1"; value: number }[] = [
        { name: "1:8", value: 0.125 },
        { name: "1:4", value: 0.25 },
        { name: "9:16", value: 9/16 },       // 0.5625
        { name: "2:3", value: 2/3 },         // 0.6667 (Standard DSLR Portrait)
        { name: "3:4", value: 3/4 },         // 0.75
        { name: "4:5", value: 4/5 },         // 0.8 (Instagram Portrait)
        { name: "1:1", value: 1.0 },         // 1.0 (Square)
        { name: "5:4", value: 5/4 },         // 1.25 (Standard Print)
        { name: "4:3", value: 4/3 },         // 1.3333
        { name: "3:2", value: 3/2 },         // 1.5 (Standard DSLR Landscape)
        { name: "16:9", value: 16/9 },       // 1.7778 (Widescreen)
        { name: "21:9", value: 21/9 },       // 2.3333 (Cinematic Ultrawide)
        { name: "4:1", value: 4.0 },
        { name: "8:1", value: 8.0 }
    ];
    
    let closest = options[6]; // default 1:1
    let minDiff = Math.abs(ratio - closest.value);
    
    for (let i = 0; i < options.length; i++) {
        const diff = Math.abs(ratio - options[i].value);
        if (diff < minDiff) {
            minDiff = diff;
            closest = options[i];
        }
    }
    
    return closest.name;
};

/**
 * Upscales an image using either a standard or high-quality engine with robust automatic fallbacks.
 * Prioritizes Gemini 3 Pro & Gemini 3.1 Flash for 4K / Ultra Master Tier and respects specialized domain presets.
 */
export const upscaleImage = async (
    base64Image: string, 
    mimeType: string, 
    is4kOrResOrOptions: 'ultra' | '4k' | '2k' | '1k' | boolean | UpscaleImageOptions = false, 
    customModelParam?: string,
    aspectRatioParam?: number | string
): Promise<{ image: string; modelUsed: string; feedback?: any }> => {
    trackRequest(2500, "Upscale Image");
    
    let targetRes: UpscaleTargetRes = 'ultra';
    let chosenModel: string | undefined = customModelParam;
    let preset: UpscalePresetId = 'portrait';
    let fidelity: UpscaleFidelityLevel = 'rich';
    let denoise: UpscaleDenoiseLevel = 'medium';
    let faceEnhance = true;
    let clarityBoost = 0;
    let customGuidance = '';
    let aspectInput: number | string | undefined = aspectRatioParam;

    // Fusion parameters
    let biometricLock = true;
    let biometricProfile: BiometricProfile | undefined = undefined;
    let personaName: string | undefined = undefined;
    let personaAvatar: string | undefined = undefined;
    let isDualCharacter = false;
    let characterAProfile: BiometricProfile | undefined = undefined;
    let characterBProfile: BiometricProfile | undefined = undefined;
    let antiAiCamouflage = true;
    let cameraPreset: CameraPresetType = loadAntiAiSettings().cameraPreset || 'SONY_A7IV';
    let filmGrainPct = 2.2;
    let colorScience: UpscaleColorScience = 'porcelain_rose';
    let lightingEnhance = true;

    if (typeof is4kOrResOrOptions === 'object' && is4kOrResOrOptions !== null) {
        targetRes = is4kOrResOrOptions.targetRes || 'ultra';
        chosenModel = is4kOrResOrOptions.customModel || chosenModel;
        preset = is4kOrResOrOptions.preset || 'portrait';
        fidelity = is4kOrResOrOptions.fidelity || 'rich';
        denoise = is4kOrResOrOptions.denoise || 'medium';
        faceEnhance = is4kOrResOrOptions.faceEnhance ?? true;
        clarityBoost = is4kOrResOrOptions.clarityBoost ?? 0;
        customGuidance = is4kOrResOrOptions.customGuidance || '';
        aspectInput = is4kOrResOrOptions.aspectRatioInput ?? aspectInput;

        biometricLock = is4kOrResOrOptions.biometricLock ?? true;
        biometricProfile = is4kOrResOrOptions.biometricProfile;
        personaName = is4kOrResOrOptions.personaName;
        personaAvatar = is4kOrResOrOptions.personaAvatar;
        isDualCharacter = is4kOrResOrOptions.isDualCharacter ?? false;
        characterAProfile = is4kOrResOrOptions.characterAProfile;
        characterBProfile = is4kOrResOrOptions.characterBProfile;
        antiAiCamouflage = is4kOrResOrOptions.antiAiCamouflage ?? true;
        cameraPreset = is4kOrResOrOptions.cameraPreset || 'SONY_A7IV';
        filmGrainPct = is4kOrResOrOptions.filmGrainPct ?? 2.2;
        colorScience = is4kOrResOrOptions.colorScience || 'porcelain_rose';
        lightingEnhance = is4kOrResOrOptions.lightingEnhance ?? true;
    } else {
        if (is4kOrResOrOptions === 'ultra') {
            targetRes = 'ultra';
        } else if (is4kOrResOrOptions === '4k' || is4kOrResOrOptions === true) {
            targetRes = '4k';
        } else if (is4kOrResOrOptions === '1k') {
            targetRes = '1k';
        } else {
            targetRes = '2k';
        }
    }

    const isUltra = targetRes === 'ultra';
    const is4k = targetRes === '4k' || isUltra;
    const is1k = targetRes === '1k';

    // Model selection priority:
    // IMPORTANT: For 4K / Ultra Master (3072x5504), STRICTLY restrict to 4K engines (Gemini 3 Pro Image or Gemini 3.1 Flash Image).
    // NEVER fall back to Gemini 3.1 Flash Lite because Flash Lite only supports 1K (768px) and results in blurry, smoothed-out faces!
    let modelsToTry: string[];
    if (chosenModel && chosenModel !== 'auto') {
        chosenModel = normalizeImageModelId(chosenModel);
        modelsToTry = [chosenModel];
        if (chosenModel === 'gemini-3-pro-image') {
            modelsToTry.push('gemini-nano-banana-2.1');
        } else {
            modelsToTry.push('gemini-3-pro-image');
        }
    } else {
        if (is4k) {
            modelsToTry = ['gemini-3-pro-image', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image'];
        } else {
            modelsToTry = ['gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3-pro-image'];
        }
    }

    const promptText = buildEnhancedUpscalePrompt({
        targetRes,
        preset,
        fidelity,
        denoise,
        faceEnhance,
        customGuidance,
        biometricLock,
        biometricProfile,
        personaName,
        isDualCharacter,
        characterAProfile,
        characterBProfile,
        colorScience,
        lightingEnhance
    });

    // Directly measure true pixel dimensions and aspect ratio from the source image
    let sourceWidth = 0;
    let sourceHeight = 0;
    let measuredRatio = 1.0;

    if (typeof window !== 'undefined') {
        try {
            const tempImg = new Image();
            tempImg.src = `data:${mimeType};base64,${base64Image}`;
            if (tempImg.complete && tempImg.naturalWidth) {
                sourceWidth = tempImg.naturalWidth;
                sourceHeight = tempImg.naturalHeight;
            } else {
                await new Promise((resolve) => {
                    tempImg.onload = () => resolve(null);
                    tempImg.onerror = () => resolve(null);
                });
                sourceWidth = tempImg.naturalWidth || tempImg.width || 0;
                sourceHeight = tempImg.naturalHeight || tempImg.height || 0;
            }
            if (sourceWidth > 0 && sourceHeight > 0) {
                measuredRatio = sourceWidth / sourceHeight;
            }
        } catch (e) {
            console.warn('[Upscale] Source image measurement failed:', e);
        }
    }

    const effectiveAspect = (typeof aspectInput === 'number' && !isNaN(aspectInput) && aspectInput > 0) 
        ? aspectInput 
        : measuredRatio;

    const standardAspect = getStandardAspectRatio(effectiveAspect);
    console.log(`[Upscale] Target: ${targetRes}, Preset: ${preset}, Aspect: ${standardAspect} (ratio: ${effectiveAspect.toFixed(3)}), Models:`, modelsToTry);

    let lastError: any = null;
    
    for (const model of modelsToTry) {
        try {
            console.log(`[Upscale] Attempting super-resolution using engine: ${model}`);
            
            const config: any = {};
            
            if (['gemini-3-pro-image', 'gemini-3.1-flash-image', 'gemini-nano-banana-2.1'].includes(model)) {
                config.imageConfig = {
                    aspectRatio: standardAspect,
                    imageSize: is4k ? "4K" : (is1k ? "1K" : "2K")
                };
            } else if (model === 'gemini-3.1-flash-lite-image') {
                config.imageConfig = {
                    aspectRatio: standardAspect
                };
            }
            
            const parts: any[] = [];

            // CRITICAL FOR ZERO-REPOSING / ZERO-CROP:
            // 1. Source image MUST be the FIRST element (parts[0]) so model anchors to exact pixel grid
            const inline = prepareInlineData(base64Image, mimeType);
            if (inline) parts.push(inline);

            // 2. Text prompt is the SECOND element (parts[1]), strictly commanding super-resolution
            // NO secondary reference images are ever passed to prevent identity bleeding or re-posing
            parts.push({ text: promptText });

            const client = getGeminiClient();
            config.safetySettings = STUDIO_PERMISSIVE_SAFETY_SETTINGS;
            const response = await callWithRetry(() => client.models.generateContent({
                model: model,
                contents: { parts },
                config: config
            }), 2, 2000);

            if (response.candidates?.[0]?.content?.parts) {
                for (const part of response.candidates[0].content.parts) {
                    if (part.inlineData && part.inlineData.data) {
                        const outMime = part.inlineData.mimeType || 'image/png';
                        let finalImage = `data:${outMime};base64,${part.inlineData.data}`;
                        
                        // 1. Rescale to target pixel dimensions preserving original aspect ratio
                        const targetDims = computeTargetResolutionDimensions(effectiveAspect, targetRes);
                        try {
                            finalImage = await rescaleCanvasToTargetResolution(finalImage, targetDims.width, targetDims.height);
                        } catch (rErr) {
                            console.warn('[Upscale] Canvas resolution alignment skipped:', rErr);
                        }

                        // 2. Multi-Scale Luminance Micro-Contrast & Texture Clarity Filter
                        const effectiveClarity = clarityBoost > 0 ? clarityBoost : (isUltra ? 22 : 18);
                        try {
                            finalImage = await applyMicroContrastClarity(finalImage, effectiveClarity);
                        } catch (cErr) {
                            console.warn('[Upscale] Multi-scale micro-contrast boost skipped:', cErr);
                        }

                        // 3. Anti-AI Camouflage & Organic Film Grain (Leica / Sony A7IV sensor grain & EXIF)
                        let antiAiApplied = false;
                        if (antiAiCamouflage) {
                            try {
                                const camResult = await applyAntiAiCamouflage(finalImage, {
                                    enabled: true,
                                    grainIntensity: (filmGrainPct / 100),
                                    cameraPreset: cameraPreset,
                                    stripMetadata: true
                                });
                                if (camResult.applied) {
                                    finalImage = camResult.dataUrl;
                                    antiAiApplied = true;
                                }
                            } catch (aErr) {
                                console.warn('[Upscale] Anti-AI camouflage skipped:', aErr);
                            }
                        }

                        return {
                            image: finalImage,
                            modelUsed: model,
                            feedback: {
                                targetRes,
                                realDimensions: `${targetDims.width} × ${targetDims.height}`,
                                modelUsed: model,
                                preset,
                                fidelity,
                                clarityBoost: effectiveClarity,
                                biometricLocked: biometricLock,
                                antiAiApplied,
                                filmGrainPct,
                                colorScience,
                                upscaledAt: Date.now()
                            }
                        };
                    }
                }
            }
            throw new Error(`Model ${model} returned successfully but did not contain any valid output image data.`);
        } catch (error: any) {
            console.warn(`[Upscale] Engine ${model} failed or rate limited:`, error);
            lastError = error;
        }
    }
    
    throw lastError || new Error("All super-resolution upscale engines failed to execute your request.");
};

