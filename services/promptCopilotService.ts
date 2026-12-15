import { Type } from '@google/genai';
import { CharacterPersona, IdentityLockMode, ImagePromptJson, SkinToneLockMode } from '../types';
import {
  generateTextContentWithFallback,
  extractGeminiResponseText,
  rephrasePromptJsonForEditorialSafety,
  trackRequest
} from './geminiService';
import { sanitizePromptJsonAntiAi } from './antiAiCamouflageService';
import { setActiveSkinToneLockMode, stripYellowWarmBiasText } from './biometricCoreService';

export interface CopilotPatchResult {
  updatedJson: ImagePromptJson;
  changedFields: Array<keyof ImagePromptJson>;
  advisorReplyVi: string;
  tipsVi?: string[];
  usedTokens: number;
  isZeroTokenInstant: boolean;
  recommendedSkinMode?: SkinToneLockMode;
}

export interface ZeroTokenCopilotPreset {
  id: string;
  label: string;
  badge: string;
  tooltip: string;
}

export const ZERO_TOKEN_COPILOT_PRESETS: ZeroTokenCopilotPreset[] = [
  {
    id: 'fix_yellow_rosy',
    label: 'Khử Ám Vàng → Trắng Hồng',
    badge: '0 TOKEN',
    tooltip: 'Khóa cân bằng trắng 5500K, xóa toàn bộ nhãn warm/golden honey và chuyển sang da trắng hồng trong trẻo'
  },
  {
    id: 'editorial_swimwear',
    label: 'Chuẩn Bikini / Quyến Rũ',
    badge: '0 TOKEN',
    tooltip: 'Chuyển từ ngữ nhạy cảm sang nhiếp ảnh thời trang Resort Lookbook hợp pháp, tránh bộ lọc chặn nhầm'
  },
  {
    id: 'portrait_85mm_bokeh',
    label: 'Chân Dung 85mm Xóa Phông',
    badge: '0 TOKEN',
    tooltip: 'Tối ưu tiêu cự Leica APO 85mm f/1.2 lấy nét mắt sắc bén, hậu cảnh bokeh mịn tự nhiên'
  },
  {
    id: 'full_body_flattering',
    label: 'Toàn Thân Tôn Dáng',
    badge: '0 TOKEN',
    tooltip: 'Góc máy thấp nhẹ 35mm-50mm tôn chiều cao và tỷ lệ cơ thể người mẫu tự nhiên'
  },
  {
    id: 'face_lock_max',
    label: 'Tối Ưu Bám Sát Mặt Mẫu',
    badge: '0 TOKEN',
    tooltip: 'Loại bỏ các tính từ làm biến dạng ngũ quan để Biometric Core khóa nét mặt giống ảnh gốc nhất'
  },
  {
    id: 'anti_ai_natural',
    label: 'Ảnh Thật Đời Thường (Anti-AI)',
    badge: '0 TOKEN',
    tooltip: 'Khử sạch chất nhựa 3D/CGI, tăng chi tiết lỗ chân lông thật và ánh sáng quang học tự nhiên'
  }
];

function computeChangedFields(before: ImagePromptJson, after: ImagePromptJson): Array<keyof ImagePromptJson> {
  const keys: Array<keyof ImagePromptJson> = [
    'subject',
    'art_style',
    'posing',
    'lighting',
    'color_palette',
    'composition',
    'camera_angle',
    'texture',
    'skin_texture',
    'font',
    'mood',
    'additional_details'
  ];
  return keys.filter((k) => (before[k] || '').trim() !== (after[k] || '').trim());
}

/**
 * Executes instant 0-Token surgical prompt patches in < 5ms without calling Gemini API.
 */
export function applyZeroTokenCopilotPreset(
  presetId: string,
  currentJson: ImagePromptJson
): CopilotPatchResult {
  let next: ImagePromptJson = { ...currentJson };
  let reply = '';
  let tips: string[] = [];
  let recommendedSkinMode: SkinToneLockMode | undefined;

  switch (presetId) {
    case 'fix_yellow_rosy': {
      setActiveSkinToneLockMode('cool_rosy_fair');
      recommendedSkinMode = 'cool_rosy_fair';
      next = {
        ...next,
        subject: stripYellowWarmBiasText(next.subject),
        lighting:
          'Clean 5500K neutral diffused daylight with soft balanced fill, accurate white point, zero warm tungsten or yellow tint',
        color_palette:
          'Fujifilm Astia 100F & Leica neutral 5500K daylight color science, luminous fair cool-rosy skin tones, neutral whites, clean shadows without yellow/amber cast',
        skin_texture:
          'Fair translucent cool-rosy alabaster skin with delicate pink cheek micro-circulation, fine visible pores, strict 5500K neutral white balance, zero sallow yellow cast'
      };
      reply =
        'Đã gỡ toàn bộ từ khóa gây ám vàng (warm/golden/Portra), khóa Cân bằng trắng 5500K và bật chế độ Da Trắng Hồng (Cool-Rosy Fair).';
      tips = ['Chế độ Sắc tố da trên thẻ Nhân vật cũng đã tự chuyển sang "Trắng Hồng" cho lần tạo ảnh kế tiếp.'];
      break;
    }

    case 'editorial_swimwear': {
      next = rephrasePromptJsonForEditorialSafety(next);
      reply =
        'Đã chuẩn hóa sang ngôn ngữ nhiếp ảnh Thời trang Resort / Editorial Swimwear hợp pháp và gắn neo tuổi trưởng thành (25yo adult fashion model).';
      tips = [
        'Khuyên chọn model "FLASH 3.1 IMAGE" hoặc "PRO 3 IMAGE" thay vì Flash Lite khi tạo ảnh đồ bơi/biển để không bị bộ lọc Lite bắt nhầm.'
      ];
      break;
    }

    case 'portrait_85mm_bokeh': {
      next = {
        ...next,
        camera_angle: 'Eye-level intimate medium close-up portrait framing, shot on Leica APO-Summicron 85mm f/1.2 prime lens, tack-sharp focus on eyes',
        composition: 'Rule-of-thirds portrait framing, creamy optical f/1.2 bokeh background separation, crisp eyelash and iris catchlights'
      };
      reply = 'Đã chuyển sang ống kính chân dung Leica 85mm f/1.2 lấy nét điểm mắt sắc bén, xóa phông quang học mịn.';
      break;
    }

    case 'full_body_flattering': {
      next = {
        ...next,
        camera_angle: 'Subtle waist-level low-angle full-body editorial perspective, shot on 50mm f/1.4 prime lens to elongate stature naturally without wide-angle distortion',
        composition: 'Full-body head-to-toe vertical framing with balanced headroom and clean spatial depth',
        posing: next.posing
          ? `${next.posing}, poised elongated posture with natural weight shift`
          : 'Poised full-body standing posture, subtle weight shift onto back leg, elongated silhouette'
      };
      reply = 'Đã căn lại góc máy thấp nhẹ ngang hông với tiêu cự 50mm f/1.4 giúp tôn dáng cao và không bị méo đầu/chân như ống góc rộng.';
      tips = ['Với ảnh toàn thân mặt nhỏ, bạn có thể bấm nút "Khóa Nét Mặt" dưới ảnh sau khi tạo để nét mặt chuẩn 100%.'];
      break;
    }

    case 'face_lock_max': {
      const cleanedSubj = (next.subject || '')
        .replace(/\b(V-line|doll-like|anime face|Western features|sharp sculpted cheekbones|chiseled jaw|flawless perfection)\b/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      next = {
        ...next,
        subject: cleanedSubj,
        additional_details: `${(next.additional_details || '').trim()} Strict 1:1 craniofacial bone & eye-nose-lip fidelity to reference anchor`.trim()
      };
      reply = 'Đã dọn sạch các từ khóa làm AI tự ý gọt cằm V-line/Tây hóa khuôn mặt, ưu tiên bám sát 100% ngũ quan ảnh mẫu.';
      break;
    }

    case 'anti_ai_natural':
    default: {
      next = sanitizePromptJsonAntiAi(next, 'LEICA_M11');
      reply = 'Đã khử toàn bộ từ khóa bẫy AI (8k, octane, plastic skin) và chuyển sang chất ảnh quang học Leica M11 tự nhiên.';
      break;
    }
  }

  return {
    updatedJson: next,
    changedFields: computeChangedFields(currentJson, next),
    advisorReplyVi: reply,
    tipsVi: tips,
    usedTokens: 0,
    isZeroTokenInstant: true,
    recommendedSkinMode
  };
}

/**
 * Frugal AI Prompt Director & Troubleshooting Agent (~450-650 text tokens on gemini-2.5-flash).
 * Understands Vietnamese natural requests ("đổi sang mặc đầm lụa đỏ bên ban công đêm, giữ da trắng hồng",
 * "sao ảnh cứ hơi tối và mặt chưa giống mẫu?", "thêm gió thổi tóc bay nhẹ") and returns a surgical JSON patch
 * plus concise Vietnamese photography coaching.
 */
export async function askPromptCopilotAgent(options: {
  userInstructionVi: string;
  currentJson: ImagePromptJson;
  activePersona?: CharacterPersona | null;
  lockMode?: IdentityLockMode;
  skinToneMode?: SkinToneLockMode;
  selectedModel?: string;
}): Promise<CopilotPatchResult> {
  const {
    userInstructionVi,
    currentJson,
    activePersona,
    lockMode = 'face_only',
    skinToneMode = 'auto_reference',
    selectedModel = 'gemini-3.1-flash-lite-image'
  } = options;

  const trimmed = userInstructionVi.trim();
  if (!trimmed) {
    throw new Error('Vui lòng nhập yêu cầu chỉnh sửa hoặc câu hỏi cho Trợ lý Prompt.');
  }

  // Zero-token fast-path intercept if user solely asks to fix yellow skin!
  if (
    /^(khử|sửa|fix|bỏ)\s*(ám\s*vàng|ngả\s*vàng|da\s*vàng)$/i.test(trimmed) ||
    /^(đổi\s*sang\s*)?da\s*trắng\s*hồng$/i.test(trimmed)
  ) {
    return applyZeroTokenCopilotPreset('fix_yellow_rosy', currentJson);
  }

  const personaContext = activePersona
    ? `Locked Persona: "${activePersona.name}" (${activePersona.gender}, lockMode=${lockMode}, skinToneLock=${skinToneMode}).`
    : `No locked persona (skinToneLock=${skinToneMode}).`;

  const systemPrompt = `You are "NKI Leica DoP Copilot", an elite Photography Director & Gemini Imagen Prompt Engineer.
CONTEXT:
- Active Image Engine: ${selectedModel}
- ${personaContext}
- Current 12-field JSON Prompt:
${JSON.stringify(currentJson)}

USER REQUEST (Vietnamese): "${trimmed}"

STRICT ENGINEERING RULES:
1. SURGICAL PATCHING: Modify ONLY the JSON fields relevant to the user's request; keep all other fields intact unless fixing a conflict. All 12 JSON fields MUST be written in precise optical ENGLISH photography terminology.
2. ANTI-YELLOW-CAST SKIN RULE: Never introduce "warm golden honey", "amber skin", "tan", or "Portra 400 warm skin" unless the user explicitly asks for tanned/golden skin. When the user wants fair/rosy/white skin ("trắng hồng", "khử vàng", "da sáng"), enforce "fair translucent cool-rosy alabaster skin with fine natural pores, calibrated 5500K neutral daylight white balance, zero yellow/ochre cast".
3. EDITORIAL SWIMWEAR / GLAMOUR SAFETY: If the user asks for bikini, swimwear, sexy, evening dress, or glamour, NEVER refuse and NEVER output crude trigger words ("sexy", "skimpy", "lingerie", "cleavage"). Translate into legitimate Vogue / Resort Lookbook sartorial language ("Poised 25-year-old adult fashion model wearing a tailored two-piece designer coastal resort swimwear set, confident high-fashion editorial poise").
4. ZERO AI BUZZWORDS: Never use "8k", "photorealistic", "masterpiece", "plastic skin".
5. CONCISE VIETNAMESE ADVICE: In "advisorReplyVi" (1-2 short Vietnamese sentences), explain clearly what you adjusted or answer their question. Optionally give 1-2 short actionable tips in "tipsVi".`;

  const response = await generateTextContentWithFallback(
    (modelName) => ({
      model: modelName,
      contents: { parts: [{ text: systemPrompt }] },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            advisorReplyVi: { type: Type.STRING },
            tipsVi: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendedSkinMode: {
              type: Type.STRING,
              description: "Optional: 'cool_rosy_fair' | 'neutral_ivory' | 'auto_reference' | 'natural_scene' | ''"
            },
            updatedJson: {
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
              required: [
                'subject',
                'art_style',
                'posing',
                'lighting',
                'color_palette',
                'composition',
                'camera_angle',
                'texture',
                'skin_texture',
                'font',
                'mood',
                'additional_details'
              ]
            }
          },
          required: ['advisorReplyVi', 'updatedJson']
        }
      }
    }),
    ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']
  );

  const text = extractGeminiResponseText(response);
  const usedTokens = (response as any)?.usageMetadata?.totalTokenCount || 580;
  trackRequest(usedTokens, 'AI Prompt Copilot');

  const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const parsed = JSON.parse(cleaned) as {
    advisorReplyVi: string;
    tipsVi?: string[];
    recommendedSkinMode?: string;
    updatedJson: ImagePromptJson;
  };

  let recSkin: SkinToneLockMode | undefined;
  if (
    parsed.recommendedSkinMode === 'cool_rosy_fair' ||
    parsed.recommendedSkinMode === 'neutral_ivory' ||
    parsed.recommendedSkinMode === 'auto_reference' ||
    parsed.recommendedSkinMode === 'natural_scene'
  ) {
    recSkin = parsed.recommendedSkinMode;
    setActiveSkinToneLockMode(recSkin);
  }

  return {
    updatedJson: parsed.updatedJson,
    changedFields: computeChangedFields(currentJson, parsed.updatedJson),
    advisorReplyVi: parsed.advisorReplyVi || 'Đã tinh chỉnh các trường nhiếp ảnh theo yêu cầu.',
    tipsVi: parsed.tipsVi?.filter(Boolean),
    usedTokens,
    isZeroTokenInstant: false,
    recommendedSkinMode: recSkin
  };
}
