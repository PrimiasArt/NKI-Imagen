import React, { useState, useMemo, useEffect } from 'react';
import { CharacterPersona, ImagePromptJson, IdentityLockMode, SkinToneLockMode } from '../types';
import {
  getCharacterPersonas,
  getActivePersonaId,
  setActivePersonaId,
  isConsistencyLockEnabled,
  setConsistencyLockEnabled,
  getActiveIdentityLockMode,
  setActiveIdentityLockMode
} from '../services/consistencyService';
import {
  getActiveSkinToneLockMode,
  setActiveSkinToneLockMode,
  stripYellowWarmBiasText
} from '../services/biometricCoreService';
import { sanitizePromptJsonAntiAi } from '../services/antiAiCamouflageService';
import { textToImagePromptJson, rephrasePromptJsonForEditorialSafety } from '../services/geminiService';
import { PromptCopilotPanel } from './PromptCopilotPanel';

interface LeicaPromptCardsProps {
  value: string;
  onChange: (newJsonString: string) => void;
}

const DEFAULT_EMPTY_JSON: ImagePromptJson = {
  subject: '',
  art_style: 'Authentic Candid Photography, raw unedited optical photo style',
  posing: '',
  lighting: 'Clean 5500K neutral diffused window daylight, soft organic shadow falloff, zero yellow cast',
  color_palette: 'True-to-life Leica neutral 5500K daylight color science, clean whites, accurate fair rosy skin tones, zero yellow/amber color cast',
  composition: 'Rule of thirds, shallow depth of field, natural framing',
  camera_angle: 'Eye-level candid framing, shot on 50mm f/1.2 prime lens',
  texture: 'Tactile real-world fabric weave, organic surface micro-details',
  skin_texture: 'Fair translucent natural skin with subtle visible pores, fine peach fuzz, calibrated 5500K neutral white balance without yellow cast',
  font: 'None',
  mood: 'Serene, authentic, intimate presence',
  additional_details: 'Subtle optical lens falloff, natural 5500K ambient daylight',
};

const LEICA_FOCAL_STOPS = [
  { mm: 24, label: '24mm', note: 'Góc rộng bối cảnh', desc: '24mm f/1.4 wide environmental storytelling prime lens' },
  { mm: 35, label: '35mm', note: 'Đời thường Leica', desc: '35mm f/1.4 Summilux documentary street prime lens' },
  { mm: 50, label: '50mm', note: 'Mắt người f/1.2', desc: '50mm f/1.2 natural human-eye perspective prime lens' },
  { mm: 85, label: '85mm', note: 'Chân dung xóa phông', desc: '85mm f/1.2 creamy optical bokeh portrait prime lens' },
  { mm: 135, label: '135mm', note: 'Tele nén hậu cảnh', desc: '135mm f/1.8 telephoto background compression prime lens' },
];

const ANGLE_PRESETS = [
  { id: 'eye', label: 'Ngang tầm mắt', en: 'Eye-level natural framing' },
  { id: 'closeup', label: 'Cận cảnh chân dung', en: 'Intimate medium close-up portrait framing' },
  { id: 'low', label: 'Góc thấp tôn dáng', en: 'Subtle low-angle perspective' },
  { id: 'high', label: 'Góc cao nghệ thuật', en: 'Gentle high-angle editorial framing' },
];

const LIGHTING_CHIPS = [
  {
    id: 'window',
    label: 'Nắng cửa sổ mềm',
    en: 'Natural diffused window daylight from side, gentle organic shadow roll-off, zero artificial glow',
  },
  {
    id: 'golden',
    label: 'Giờ vàng nắng chiều',
    en: 'Warm golden hour sunlight with subtle rim hair light and soft ambient fill on face',
  },
  {
    id: 'rembrandt',
    label: 'Studio Rembrandt 45°',
    en: 'Classic 45-degree softbox Rembrandt key lighting creating natural facial depth and catchlights',
  },
  {
    id: 'overcast',
    label: 'Trời dịu trong trẻo',
    en: 'Soft overcast open-shade natural daylight, even flattering skin illumination',
  },
];

const FILM_PALETTES = [
  {
    id: 'fuji_astia_rosy',
    label: 'Astia Trắng Hồng',
    swatches: ['#2B2D35', '#7B8491', '#E7C6C8', '#FAF5F4'],
    en: 'Fujifilm Astia 100F portrait color science, calibrated 5500K daylight white balance, luminous fair cool-rosy skin tones, clean whites, zero yellow cast',
  },
  {
    id: 'leica_nat',
    label: 'Leica Trung Tính',
    swatches: ['#1A1D20', '#4A555E', '#9BA39C', '#EAE6DF'],
    en: 'True-to-life Leica neutral 5500K color science, deep matte shadows, accurate organic fair skin tones, zero yellow/amber color cast',
  },
  {
    id: 'fuji_airy',
    label: 'Fuji Trong Trẻo',
    swatches: ['#2D3B40', '#698891', '#B7CFC8', '#F7F5F0'],
    en: 'Fujifilm Pro 400H airy luminous daylight palette, soft clean highlights, neutral cool shadows, zero sallow tint',
  },
  {
    id: 'portra_clean',
    label: 'Portra Dịu Nhẹ',
    swatches: ['#3A2E2B', '#8C6B5D', '#DFB8A5', '#F6EAE0'],
    en: 'Balanced Kodak Portra 160 neutral portrait palette, soft highlight roll-off, natural skin fidelity without excessive yellow cast',
  },
];

export const LeicaPromptCards: React.FC<LeicaPromptCardsProps> = ({ value, onChange }) => {
  const [personas, setPersonas] = useState<CharacterPersona[]>(() => getCharacterPersonas());
  const [lockedPersonaId, setLockedPersonaId] = useState<string | null>(() =>
    isConsistencyLockEnabled() ? getActivePersonaId() : null
  );
  const [lockMode, setLockMode] = useState<IdentityLockMode>(() => getActiveIdentityLockMode());
  const [skinToneMode, setSkinToneMode] = useState<SkinToneLockMode>(() => getActiveSkinToneLockMode());
  const [smartIdea, setSmartIdea] = useState<string>('');
  const [isExpandingIdea, setIsExpandingIdea] = useState<boolean>(false);
  const [ideaFeedback, setIdeaFeedback] = useState<string | null>(null);
  const [showAdvancedFields, setShowAdvancedFields] = useState<boolean>(false);

  useEffect(() => {
    const syncAll = () => {
      setPersonas(getCharacterPersonas());
      setLockedPersonaId(isConsistencyLockEnabled() ? getActivePersonaId() : null);
      setLockMode(getActiveIdentityLockMode());
      setSkinToneMode(getActiveSkinToneLockMode());
    };
    window.addEventListener('storage', syncAll);
    window.addEventListener('focus', syncAll);
    window.addEventListener('nki_personas_updated', syncAll);
    window.addEventListener('nki_active_persona_changed', syncAll);
    window.addEventListener('nki_consistency_lock_toggled', syncAll);
    window.addEventListener('nki_identity_lock_mode_changed', syncAll);
    window.addEventListener('nki_skin_tone_mode_changed', syncAll);
    return () => {
      window.removeEventListener('storage', syncAll);
      window.removeEventListener('focus', syncAll);
      window.removeEventListener('nki_personas_updated', syncAll);
      window.removeEventListener('nki_active_persona_changed', syncAll);
      window.removeEventListener('nki_consistency_lock_toggled', syncAll);
      window.removeEventListener('nki_identity_lock_mode_changed', syncAll);
      window.removeEventListener('nki_skin_tone_mode_changed', syncAll);
    };
  }, []);

  const parsed = useMemo<ImagePromptJson>(() => {
    try {
      const obj = JSON.parse(value);
      if (obj && typeof obj === 'object') {
        return { ...DEFAULT_EMPTY_JSON, ...obj };
      }
    } catch {
      // If plain text is currently in value, treat it as subject
    }
    const trimmed = value.trim();
    return {
      ...DEFAULT_EMPTY_JSON,
      subject: trimmed && !trimmed.startsWith('{') ? trimmed : '',
    };
  }, [value]);

  const updateFields = (patch: Partial<ImagePromptJson>) => {
    const updated: ImagePromptJson = { ...parsed, ...patch };
    onChange(JSON.stringify(updated, null, 2));
  };

  // Detect currently active focal length from camera_angle string
  const activeFocalMm = useMemo(() => {
    const str = parsed.camera_angle || '';
    for (const stop of LEICA_FOCAL_STOPS) {
      if (str.includes(`${stop.mm}mm`)) return stop.mm;
    }
    return 50;
  }, [parsed.camera_angle]);

  const activeAngleId = useMemo(() => {
    const str = (parsed.camera_angle || '').toLowerCase();
    if (str.includes('close-up')) return 'closeup';
    if (str.includes('low-angle')) return 'low';
    if (str.includes('high-angle')) return 'high';
    return 'eye';
  }, [parsed.camera_angle]);

  const handleSelectOptics = (mm: number, angleId: string) => {
    const lens = LEICA_FOCAL_STOPS.find((s) => s.mm === mm) || LEICA_FOCAL_STOPS[2];
    const angle = ANGLE_PRESETS.find((a) => a.id === angleId) || ANGLE_PRESETS[0];
    updateFields({
      camera_angle: `${angle.en}, shot on ${lens.desc}`,
      composition:
        mm >= 85
          ? 'Rule of thirds portrait framing, shallow depth of field with smooth optical background separation'
          : mm <= 24
            ? 'Balanced environmental framing with natural foreground-to-background spatial depth'
            : 'Natural documentary rule-of-thirds composition, authentic optical depth',
    });
  };

  const handleTogglePersona = (persona: CharacterPersona) => {
    if (lockedPersonaId === persona.id) {
      setLockedPersonaId(null);
      setConsistencyLockEnabled(false);
      window.dispatchEvent(new CustomEvent('nki_select_biometric_persona', { detail: { persona: null } }));
      return;
    }

    const effectiveMode = persona.lockMode || lockMode;
    setLockedPersonaId(persona.id);
    setActivePersonaId(persona.id);
    setConsistencyLockEnabled(true);
    setLockMode(effectiveMode);
    setActiveIdentityLockMode(effectiveMode);

    // Sync actual Multi-Angle Pixel Reference Pack into App.tsx Biometric Core slot!
    window.dispatchEvent(new CustomEvent('nki_select_biometric_persona', { detail: { persona } }));

    // Only overwrite subject if empty or user is in full_continuity mode; in face_only, preserve user's custom wardrobe/scene!
    const currentSubj = parsed.subject.trim();
    if (!currentSubj || effectiveMode === 'full_continuity') {
      const descriptor = [
        `${persona.name} (${persona.gender}, ${persona.ageRange})`,
        effectiveMode !== 'face_only' ? persona.bodyType : '',
        persona.biometricProfile?.summaryDescriptor || persona.faceFeatures,
        effectiveMode !== 'face_only' ? persona.hairStyle : '',
        effectiveMode === 'full_continuity' && persona.signatureOutfit ? `wearing ${persona.signatureOutfit}` : '',
      ]
        .filter(Boolean)
        .join(', ');

      updateFields({
        subject: descriptor,
        skin_texture:
          'Natural human skin with subtle visible pores, fine peach fuzz, authentic unretouched complexion',
        ...(effectiveMode === 'full_continuity' && persona.colorPalette ? { color_palette: persona.colorPalette } : {}),
      });
    }
  };

  const handleChangeLockMode = (mode: IdentityLockMode) => {
    setLockMode(mode);
    setActiveIdentityLockMode(mode);
  };

  const handleChangeSkinToneMode = (mode: SkinToneLockMode) => {
    setSkinToneMode(mode);
    setActiveSkinToneLockMode(mode);
    if (mode === 'cool_rosy_fair') {
      updateFields({
        subject: stripYellowWarmBiasText(parsed.subject),
        skin_texture:
          'Fair translucent cool-rosy alabaster skin with delicate pink micro-circulation and fine natural pores, strict 5500K neutral white balance, zero yellow cast',
        color_palette:
          parsed.color_palette.includes('Portra 400') || !parsed.color_palette
            ? FILM_PALETTES[0].en
            : stripYellowWarmBiasText(parsed.color_palette),
      });
    } else if (mode === 'neutral_ivory') {
      updateFields({
        subject: stripYellowWarmBiasText(parsed.subject),
        skin_texture:
          'Clean fair neutral-ivory alabaster skin with subtle natural pores, calibrated 5500K neutral daylight white balance, zero yellow or amber cast',
        color_palette: stripYellowWarmBiasText(parsed.color_palette),
      });
    }
  };

  // Smart Unified Input: accepts either natural Vietnamese/English text OR pasted JSON
  const handleSmartInputSubmit = async () => {
    const text = smartIdea.trim();
    if (!text) return;

    // 1. Direct JSON detection
    if (text.startsWith('{') && text.endsWith('}')) {
      try {
        const obj = JSON.parse(text);
        onChange(JSON.stringify({ ...DEFAULT_EMPTY_JSON, ...obj }, null, 2));
        setSmartIdea('');
        setIdeaFeedback('Đã nạp trực tiếp cấu trúc JSON vào 12 trường');
        setTimeout(() => setIdeaFeedback(null), 2800);
        return;
      } catch {
        // Continue to AI expansion if malformed
      }
    }

    // 2. Natural Idea -> AI 12-Field Expansion
    setIsExpandingIdea(true);
    setIdeaFeedback(null);
    try {
      const generated = await textToImagePromptJson(text);
      const cleaned = sanitizePromptJsonAntiAi(generated, 'LEICA_M11');
      onChange(JSON.stringify(cleaned, null, 2));
      setSmartIdea('');
      setIdeaFeedback('Đã chuyển ý tưởng thành 12 thông số nhiếp ảnh chuẩn');
      setTimeout(() => setIdeaFeedback(null), 3200);
    } catch {
      // Graceful zero-API fallback: place directly into subject so user is never blocked!
      updateFields({ subject: text });
      setSmartIdea('');
      setIdeaFeedback('Đã đưa mô tả trực tiếp vào ô Chủ thể');
      setTimeout(() => setIdeaFeedback(null), 2800);
    } finally {
      setIsExpandingIdea(false);
    }
  };

  return (
    <div className="w-full rounded-xl bg-[#101013] border border-white/[0.08] p-3 sm:p-3.5 space-y-3">
      {/* 1. Smart Unified Intent Input (Natural Text or Pasted JSON) */}
      <div className="rounded-lg bg-[#151519] border border-white/[0.07] p-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0 px-1">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D9232E] flex-none" />
          <input
            type="text"
            value={smartIdea}
            onChange={(e) => setSmartIdea(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSmartInputSubmit();
              }
            }}
            placeholder="Nhập nhanh ý tưởng tiếng Việt (VD: Cô gái mặc kimono bên hiên gỗ nắng chiều) hoặc dán JSON..."
            className="w-full bg-transparent text-xs text-zinc-100 placeholder-zinc-500 outline-none"
          />
        </div>
        <div className="flex items-center justify-end gap-1.5 flex-none">
          <button
            type="button"
            onClick={() => {
              const editorial = rephrasePromptJsonForEditorialSafety(parsed);
              const cleaned = sanitizePromptJsonAntiAi(editorial, 'SONY_A7IV');
              onChange(JSON.stringify(cleaned, null, 2));
              setIdeaFeedback('Đã chuyển sang thuật ngữ Thời Trang / Resort Swimwear hợp lệ (vượt lọc an toàn)');
              setTimeout(() => setIdeaFeedback(null), 3200);
            }}
            className="px-2.5 py-1.5 rounded-md bg-[#1C1C22] hover:bg-[#24242C] border border-primary-500/30 text-[11px] font-medium text-primary-300 hover:text-primary-200 transition-colors whitespace-nowrap"
            title="Chuyển từ khóa nhạy cảm (bikini, sexy, gợi cảm...) thành ngôn ngữ nhiếp ảnh thời trang Resort Lookbook hợp lệ để không bị Gemini chặn nhầm"
          >
            Chuẩn Thời Trang
          </button>
          <button
            type="button"
            onClick={() => {
              const cleaned = sanitizePromptJsonAntiAi(parsed, 'SONY_A7IV');
              onChange(JSON.stringify(cleaned, null, 2));
              setIdeaFeedback('Đã lọc sạch từ khóa bẫy AI trên cả 12 trường');
              setTimeout(() => setIdeaFeedback(null), 2600);
            }}
            className="px-2.5 py-1.5 rounded-md bg-[#1C1C22] hover:bg-[#24242C] border border-white/[0.08] text-[11px] font-medium text-zinc-300 hover:text-white transition-colors"
            title="Loại bỏ các từ khóa nhân tạo (8k, plastic skin, octane render) gây lộ dấu AI"
          >
            Khử bẫy AI
          </button>
          <button
            type="button"
            onClick={handleSmartInputSubmit}
            disabled={isExpandingIdea || !smartIdea.trim()}
            className="px-3 py-1.5 rounded-md bg-primary-500 hover:bg-primary-400 disabled:opacity-35 text-[#0B0B0C] text-[11px] font-semibold transition-colors whitespace-nowrap"
          >
            {isExpandingIdea ? 'Đang bung...' : 'Bung 12 trường ↵'}
          </button>
        </div>
      </div>

      {ideaFeedback && (
        <div className="px-2.5 py-1 rounded-md bg-primary-500/10 border border-primary-500/25 text-[11px] text-primary-300 font-mono flex items-center gap-2">
          <span>✓</span>
          <span>{ideaFeedback}</span>
        </div>
      )}

      {/* 1B. AI Prompt Director Copilot & 0-Token Surgical Fixes */}
      <PromptCopilotPanel
        currentJson={parsed}
        onApplyJson={(nextObj) => onChange(JSON.stringify(nextObj, null, 2))}
        activePersona={lockedPersonaId ? personas.find((p) => p.id === lockedPersonaId) || null : null}
        lockMode={lockMode}
        skinToneMode={skinToneMode}
      />

      {/* 2. Subject & 1-Tap Character Vault Lock */}
      <div className="rounded-lg bg-[#141418] border border-white/[0.07] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-[11px] font-semibold text-zinc-200 tracking-wide flex items-center gap-1.5">
            <span className="font-mono text-[10px] text-primary-400">01</span>
            <span>Chủ Thể & Khóa Khuôn Mặt (Subject)</span>
          </label>
          {lockedPersonaId && (() => {
            const lockedP = personas.find((x) => x.id === lockedPersonaId);
            const count = lockedP?.photos?.length || (lockedP?.avatarImage ? 1 : 0);
            const activeAngles = Math.min(4, Math.max(1, count));
            return (
              <span className="text-[10px] font-mono text-primary-300 bg-primary-500/15 border border-primary-500/30 px-2 py-0.5 rounded">
                BIOMETRIC CORE · {activeAngles} GÓC NEO ({count} ẢNH)
              </span>
            );
          })()}
        </div>

        {/* 1-Tap Persona Strip */}
        {personas.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <span className="text-[10px] font-mono text-zinc-500 flex-none mr-0.5">Nhân vật:</span>
            {personas.map((p) => {
              const active = lockedPersonaId === p.id;
              const thumb = p.avatarImage || p.photos?.[0];
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleTogglePersona(p)}
                  className={`px-2 py-1 rounded-md border text-[11px] flex items-center gap-1.5 flex-none transition-colors ${
                    active
                      ? 'bg-primary-500 text-[#0B0B0C] border-primary-400 font-semibold'
                      : 'bg-[#1A1A1F] hover:bg-[#222229] text-zinc-300 border-white/[0.07]'
                  }`}
                  title={active ? 'Nhấp để bỏ khóa nhân vật này' : `Khóa gương mặt & bộ ảnh đa góc của ${p.name}`}
                >
                  {thumb ? (
                    <img src={thumb} alt={p.name} className="w-3.5 h-3.5 rounded-full object-cover" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded-full bg-black/30 text-[9px] font-mono flex items-center justify-center">
                      {p.name.slice(0, 1)}
                    </span>
                  )}
                  <span>{p.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* 3-Mode Identity Lock Switch (Appears when a character is locked) */}
        {lockedPersonaId && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 rounded-md bg-[#101013] border border-white/[0.06]">
            <span className="text-[10px] font-mono text-zinc-400">Chế độ bám mẫu:</span>
            <div className="inline-flex items-center gap-0.5 bg-[#17171B] p-0.5 rounded-md border border-white/[0.07]">
              {(
                [
                  { id: 'face_only', label: 'Chỉ Mặt', tip: 'Khóa 100% gương mặt 1:1, tự do thay đổi kiểu tóc & trang phục theo prompt' },
                  { id: 'face_hair_body', label: 'Mặt + Tóc + Dáng', tip: 'Khóa gương mặt, kiểu tóc & tỷ lệ vóc dáng, tự do đổi trang phục mới' },
                  { id: 'full_continuity', label: 'Toàn Diện', tip: 'Khóa trọn mặt, tóc, dáng & trang phục đặc trưng cho chuỗi cảnh phim' },
                ] as Array<{ id: IdentityLockMode; label: string; tip: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleChangeLockMode(m.id)}
                  title={m.tip}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors border ${
                    lockMode === m.id
                      ? 'bg-[#222228] text-primary-300 border-primary-500/40 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-200 border-transparent'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Skin Tone Chromaticity Lock (Prevents Gemini Yellow/Amber Cast on Fair Rosy Skin!) */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 rounded-md bg-[#101013] border border-white/[0.06]">
          <span className="text-[10px] font-mono text-zinc-400">Khóa sắc tố da (5500K):</span>
          <div className="inline-flex flex-wrap items-center gap-0.5 bg-[#17171B] p-0.5 rounded-md border border-white/[0.07]">
            {(
              [
                {
                  id: 'auto_reference',
                  label: 'Đo Từ Ảnh Gốc',
                  tip: 'Tự đo độ sáng & sắc hồng CIELAB từ pixel má/trán của ảnh mẫu (0 tốn token) và chống ám vàng'
                },
                {
                  id: 'cool_rosy_fair',
                  label: 'Trắng Hồng',
                  tip: 'Ép chuẩn làn da trắng hồng hào trong trẻo (Cool-Rosy Fair), khử sạch 100% ánh vàng mật ong/ochre'
                },
                {
                  id: 'neutral_ivory',
                  label: 'Trắng Ngà 5500K',
                  tip: 'Da trắng sáng trung tính chuẩn studio 5500K, không ám vàng không ám đỏ'
                },
                {
                  id: 'natural_scene',
                  label: 'Theo Nắng Cảnh',
                  tip: 'Cho phép da nhuốm màu nắng chiều/đèn vàng tự do theo bối cảnh'
                },
              ] as Array<{ id: SkinToneLockMode; label: string; tip: string }>
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => handleChangeSkinToneMode(s.id)}
                title={s.tip}
                className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors border ${
                  skinToneMode === s.id
                    ? 'bg-[#222228] text-primary-300 border-primary-500/40 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200 border-transparent'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <textarea
          value={parsed.subject}
          onChange={(e) => updateFields({ subject: e.target.value })}
          rows={2}
          placeholder="Mô tả nhân vật, trang phục, biểu cảm tự nhiên..."
          className="w-full glass-input rounded-lg p-2.5 text-xs text-zinc-100 placeholder-zinc-500 leading-relaxed resize-y"
        />

        {/* Inline Pose Input */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
          <div className="sm:col-span-8">
            <input
              type="text"
              value={parsed.posing}
              onChange={(e) => updateFields({ posing: e.target.value })}
              placeholder="Dáng đứng & cử chỉ (VD: Ngoái nhìn nhẹ qua vai, bước đi tự nhiên)..."
              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 placeholder-zinc-500"
            />
          </div>
          <div className="sm:col-span-4 flex items-center gap-1">
            {[
              { label: 'Tự nhiên', val: 'Relaxed candid posture, natural unposed body language' },
              { label: 'Qua vai', val: 'Looking back gently over shoulder toward camera' },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => updateFields({ posing: p.val })}
                className="flex-1 py-1.5 px-2 rounded-md bg-[#1B1B20] hover:bg-[#24242B] border border-white/[0.07] text-[10px] text-zinc-300 hover:text-white transition-colors truncate"
              >
                + {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3. Laser-Etched Leica Focal Length Ruler & Camera Angle */}
      <div className="rounded-lg bg-[#141418] border border-white/[0.07] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-semibold text-zinc-200 tracking-wide flex items-center gap-1.5">
            <span className="font-mono text-[10px] text-primary-400">02</span>
            <span>Ống Kính & Góc Máy (Leica Optics)</span>
          </label>
          <span className="text-[10px] font-mono text-primary-300">
            {LEICA_FOCAL_STOPS.find((s) => s.mm === activeFocalMm)?.note}
          </span>
        </div>

        {/* Machined Focal Length Scale */}
        <div className="grid grid-cols-5 gap-1 bg-[#0C0C0E] p-1 rounded-lg border border-white/[0.06]">
          {LEICA_FOCAL_STOPS.map((stop) => {
            const isSelected = activeFocalMm === stop.mm;
            return (
              <button
                key={stop.mm}
                type="button"
                onClick={() => handleSelectOptics(stop.mm, activeAngleId)}
                className={`py-1.5 px-1 rounded-md font-mono text-[11px] transition-colors flex flex-col items-center ${
                  isSelected
                    ? 'bg-[#222228] text-primary-300 border border-primary-500/40 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <span>{stop.label}</span>
                <span className="w-2 h-0.5 mt-1 rounded-full bg-current opacity-50" />
              </button>
            );
          })}
        </div>

        {/* Angle Pills */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {ANGLE_PRESETS.map((ang) => {
            const isSelected = activeAngleId === ang.id;
            return (
              <button
                key={ang.id}
                type="button"
                onClick={() => handleSelectOptics(activeFocalMm, ang.id)}
                className={`py-1.5 px-2 rounded-md text-[11px] border transition-colors truncate ${
                  isSelected
                    ? 'bg-primary-500/15 text-primary-300 border-primary-500/35 font-medium'
                    : 'bg-[#1A1A1F] text-zinc-400 hover:text-zinc-200 border-white/[0.06]'
                }`}
              >
                {ang.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Lighting & Film Color Science Chips */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {/* Lighting */}
        <div className="rounded-lg bg-[#141418] border border-white/[0.07] p-3 space-y-2">
          <label className="text-[11px] font-semibold text-zinc-200 tracking-wide flex items-center gap-1.5">
            <span className="font-mono text-[10px] text-primary-400">03</span>
            <span>Ánh Sáng (Lighting)</span>
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {LIGHTING_CHIPS.map((l) => {
              const active = parsed.lighting.includes(l.en.slice(0, 18));
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => updateFields({ lighting: l.en })}
                  className={`py-1.5 px-2 rounded-md text-[11px] text-left border transition-colors truncate ${
                    active
                      ? 'bg-primary-500/15 text-primary-300 border-primary-500/35 font-medium'
                      : 'bg-[#1A1A1F] text-zinc-400 hover:text-zinc-200 border-white/[0.06]'
                  }`}
                >
                  {l.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Film Color Science */}
        <div className="rounded-lg bg-[#141418] border border-white/[0.07] p-3 space-y-2">
          <label className="text-[11px] font-semibold text-zinc-200 tracking-wide flex items-center gap-1.5">
            <span className="font-mono text-[10px] text-primary-400">04</span>
            <span>Màu Phim (Color Science)</span>
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {FILM_PALETTES.map((fp) => {
              const active = parsed.color_palette.includes(fp.en.slice(0, 16));
              return (
                <button
                  key={fp.id}
                  type="button"
                  onClick={() => updateFields({ color_palette: fp.en })}
                  className={`py-1.5 px-2 rounded-md text-[11px] border transition-colors flex items-center justify-between gap-1 ${
                    active
                      ? 'bg-primary-500/15 text-primary-300 border-primary-500/35 font-medium'
                      : 'bg-[#1A1A1F] text-zinc-400 hover:text-zinc-200 border-white/[0.06]'
                  }`}
                >
                  <span className="truncate">{fp.label}</span>
                  <span className="flex items-center -space-x-1 flex-none">
                    {fp.swatches.map((hex, idx) => (
                      <span
                        key={idx}
                        className="w-2.5 h-2.5 rounded-full border border-black/60"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5. Collapsible Secondary Fields (Progressive Disclosure to keep UI calm) */}
      <div className="pt-1 border-t border-white/[0.06]">
        <button
          type="button"
          onClick={() => setShowAdvancedFields((prev) => !prev)}
          className="w-full flex items-center justify-between py-1 text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors"
        >
          <span className="font-medium">
            {showAdvancedFields
              ? '▾ Thu gọn 7 thông số chi tiết (Vân da, Chất liệu, Không khí, Bối cảnh...)'
              : '▸ Tinh chỉnh thêm Vân da, Chất liệu, Không khí & Bối cảnh (7 trường phụ)'}
          </span>
          <span className="text-[10px] font-mono text-zinc-500">12-FIELD SYNC</span>
        </button>

        {showAdvancedFields && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-2.5">
            {(
              [
                ['art_style', 'Phong cách ảnh (Art Style)'],
                ['skin_texture', 'Bề mặt da (Skin Texture)'],
                ['texture', 'Chất liệu vật lý (Texture)'],
                ['composition', 'Bố cục khung hình (Composition)'],
                ['mood', 'Cảm xúc & Không khí (Mood)'],
                ['additional_details', 'Chi tiết bối cảnh phụ (Details)'],
              ] as Array<[keyof ImagePromptJson, string]>
            ).map(([key, label]) => (
              <div key={key} className="space-y-1">
                <label className="text-[10px] font-mono text-zinc-400 block">{label}</label>
                <input
                  type="text"
                  value={parsed[key] || ''}
                  onChange={(e) => updateFields({ [key]: e.target.value })}
                  className="w-full glass-input rounded-md px-2.5 py-1.5 text-xs text-zinc-200"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
