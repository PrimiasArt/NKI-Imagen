/**
 * Model Configuration Service for NKI Studio & AI Photo Studio
 * Controls which Gemini models and image resolutions are used across
 * Studio features (Inpainting, Wardrobe, Sculptor, Gobo, Atmosphere, Segmentation).
 */

export interface StudioModelConfig {
  studioModel: string;
  analysisModel: string;
  maxDimension: number; // e.g. 1536 or 2048 for high-res crisp outputs
  jpegQuality: number;  // e.g. 0.92 for high fidelity
  upscaleModel?: string; // 'gemini-3-pro-image' | 'gemini-3.1-flash-image' | 'auto'
  upscaleTargetRes?: '4k' | '2k' | '1k';
  upscalePreset?: 'portrait' | 'fashion' | 'cinematic' | 'anime' | 'faithful';
  upscaleFaceEnhance?: boolean;
  upscaleClarityBoost?: number;
}

const STORAGE_KEY_STUDIO_CONFIG = 'nki_studio_model_config';

export const DEFAULT_STUDIO_CONFIG: StudioModelConfig = {
  studioModel: 'gemini-nano-banana-2.1', // Nano Banana 2.1 (Oct 2026): best character consistency at Lite-level price
  analysisModel: 'gemini-4-hydrogen',
  maxDimension: 1536, // Sharp HD (fixes 480px blurriness)
  jpegQuality: 0.92,
  upscaleModel: 'gemini-3-pro-image',
  upscaleTargetRes: '4k',
  upscalePreset: 'portrait',
  upscaleFaceEnhance: true,
  upscaleClarityBoost: 15
};

export const AVAILABLE_STUDIO_MODELS = [
  {
    id: 'gemini-nano-banana-2.1',
    label: 'Nano Banana 2.1 (Khuyên dùng · Mới nhất)',
    description: 'Thế hệ 10/2026: bám nhân vật & trang phục tốt nhất, 1K/2K/4K, giá ngang bản Lite'
  },
  {
    id: 'gemini-3-pro-image',
    label: 'Pro 3 Image (Nano Banana Pro)',
    description: 'Chất lượng cao nhất, sắc nét 2K/4K, chi tiết vải và tóc chân thực nhất'
  },
  {
    id: 'gemini-3.1-flash-image',
    label: 'Flash 3.1 Image (Nano Banana 2)',
    description: 'Cân bằng tốc độ và độ sắc nét'
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    label: 'Flash 3.1 Lite Image (Nano Banana 2 Lite)',
    description: 'Tốc độ siêu nhanh, chỉ 1K'
  }
];

export const AVAILABLE_ANALYSIS_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Khuyên dùng)', description: 'Thế hệ 4 mới nhất, có Free Tier, phân tích đa phương thức chính xác' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', description: 'Flash thế hệ 3 mạnh nhất, tốc độ cao' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', description: 'Siêu nhanh, tiết kiệm token nhất' }
];

const RETIRED_ANALYSIS_MODEL_PATTERN = /^gemini-(2\.0|2\.5|3\.1-flash$|3\.5-flash$)/i;
const RETIRED_STUDIO_MODEL_PATTERN = /^(imagen-|gemini-2\.0-|gemini-2\.5-flash-image)/i;

export const RESOLUTION_OPTIONS = [
  { value: 2048, label: 'Siêu Nét 2K (2048px)', description: 'Chất lượng tối đa, vải vóc và vân da sắc nét tuyệt đối' },
  { value: 1536, label: 'Độ Nét Cao HD (1536px)', description: 'Chuẩn studio chuyên nghiệp, cân bằng tốc độ' },
  { value: 1024, label: 'Tiêu Chuẩn (1024px)', description: 'Tiết kiệm dung lượng và thời gian xử lý' }
];

export function getStudioModelConfig(): StudioModelConfig {
  if (typeof window === 'undefined') return DEFAULT_STUDIO_CONFIG;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_STUDIO_CONFIG);
    if (!raw) return DEFAULT_STUDIO_CONFIG;
    const merged: StudioModelConfig = { ...DEFAULT_STUDIO_CONFIG, ...JSON.parse(raw) };
    // v4.7.0 auto-migration: retired Gemini 2.x / Imagen 3 selections → current-generation models
    let migrated = false;
    if (!merged.analysisModel || RETIRED_ANALYSIS_MODEL_PATTERN.test(merged.analysisModel)) {
      merged.analysisModel = DEFAULT_STUDIO_CONFIG.analysisModel;
      migrated = true;
    }
    if (!merged.studioModel || RETIRED_STUDIO_MODEL_PATTERN.test(merged.studioModel)) {
      merged.studioModel = DEFAULT_STUDIO_CONFIG.studioModel;
      migrated = true;
    }
    if (merged.upscaleModel && RETIRED_STUDIO_MODEL_PATTERN.test(merged.upscaleModel)) {
      merged.upscaleModel = DEFAULT_STUDIO_CONFIG.upscaleModel;
      migrated = true;
    }
    if (migrated) {
      try { localStorage.setItem(STORAGE_KEY_STUDIO_CONFIG, JSON.stringify(merged)); } catch {}
    }
    return merged;
  } catch (e) {
    console.warn('Failed to parse studio model config:', e);
    return DEFAULT_STUDIO_CONFIG;
  }
}

export function saveStudioModelConfig(config: Partial<StudioModelConfig>): StudioModelConfig {
  const current = getStudioModelConfig();
  const updated = { ...current, ...config };
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY_STUDIO_CONFIG, JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent('nki_studio_config_updated', { detail: updated }));
  }
  return updated;
}
