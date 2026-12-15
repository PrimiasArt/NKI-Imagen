import React, { useState } from 'react';
import { CharacterPersona, IdentityLockMode, ImagePromptJson, SkinToneLockMode } from '../types';
import {
  ZERO_TOKEN_COPILOT_PRESETS,
  applyZeroTokenCopilotPreset,
  askPromptCopilotAgent,
  CopilotPatchResult
} from '../services/promptCopilotService';

interface PromptCopilotPanelProps {
  currentJson: ImagePromptJson;
  onApplyJson: (nextJson: ImagePromptJson) => void;
  activePersona?: CharacterPersona | null;
  lockMode?: IdentityLockMode;
  skinToneMode?: SkinToneLockMode;
  selectedModel?: string;
}

interface CopilotMessage {
  id: string;
  userText: string;
  result: CopilotPatchResult;
  previousJson: ImagePromptJson;
  undone?: boolean;
}

const FIELD_LABELS_VI: Record<keyof ImagePromptJson, string> = {
  subject: 'Chủ thể',
  art_style: 'Phong cách',
  posing: 'Dáng pose',
  lighting: 'Ánh sáng',
  color_palette: 'Màu phim',
  composition: 'Bố cục',
  camera_angle: 'Ống kính',
  texture: 'Chất liệu',
  skin_texture: 'Sắc tố da',
  font: 'Chữ',
  mood: 'Cảm xúc',
  additional_details: 'Chi tiết phụ'
};

export const PromptCopilotPanel: React.FC<PromptCopilotPanelProps> = ({
  currentJson,
  onApplyJson,
  activePersona,
  lockMode,
  skinToneMode,
  selectedModel
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [input, setInput] = useState<string>('');
  const [isThinking, setIsThinking] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [history, setHistory] = useState<CopilotMessage[]>([]);

  const handleInstantPreset = (presetId: string, label: string) => {
    setErrorText(null);
    const snapshotBefore = { ...currentJson };
    const res = applyZeroTokenCopilotPreset(presetId, currentJson);
    onApplyJson(res.updatedJson);
    setHistory((prev) => [
      {
        id: `cp_${Date.now()}`,
        userText: `[Sửa nhanh 0-Token] ${label}`,
        result: res,
        previousJson: snapshotBefore
      },
      ...prev.slice(0, 5)
    ]);
  };

  const handleAskAgent = async () => {
    const trimmed = input.trim();
    if (!trimmed || isThinking) return;
    setIsThinking(true);
    setErrorText(null);
    const snapshotBefore = { ...currentJson };

    try {
      const res = await askPromptCopilotAgent({
        userInstructionVi: trimmed,
        currentJson,
        activePersona,
        lockMode,
        skinToneMode,
        selectedModel
      });
      onApplyJson(res.updatedJson);
      setHistory((prev) => [
        {
          id: `cp_${Date.now()}`,
          userText: trimmed,
          result: res,
          previousJson: snapshotBefore
        },
        ...prev.slice(0, 5)
      ]);
      setInput('');
    } catch (err: any) {
      setErrorText(err?.message || 'Trợ lý AI tạm thời không phản hồi. Hãy thử lại.');
    } finally {
      setIsThinking(false);
    }
  };

  const handleUndo = (msgId: string) => {
    const target = history.find((m) => m.id === msgId);
    if (!target || target.undone) return;
    onApplyJson(target.previousJson);
    setHistory((prev) => prev.map((m) => (m.id === msgId ? { ...m, undone: true } : m)));
  };

  return (
    <div className="rounded-lg bg-[#131317] border border-primary-500/25 overflow-hidden">
      {/* Compact Header Toggle */}
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.02] transition-colors text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-1.5 h-1.5 rounded-full bg-primary-400 flex-none" />
          <span className="text-[11px] font-semibold text-zinc-100 tracking-wide truncate">
            Trợ Lý Đạo Diễn Prompt AI (Sửa Nhanh & Tư Vấn)
          </span>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary-500/15 text-primary-300 border border-primary-500/30 flex-none">
            ECO ~0–550 TOKENS
          </span>
        </div>
        <span className="text-[11px] font-mono text-primary-300 flex-none">
          {isOpen ? 'Thu gọn ▴' : 'Mở Trợ Lý ▾'}
        </span>
      </button>

      {isOpen && (
        <div className="px-3 pb-3 pt-1.5 border-t border-white/[0.06] space-y-2.5">
          {/* 1. Zero-Token 1-Tap Surgical Fixes */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono text-zinc-400">
                CHỈNH PHẪU THUẬT 1 CHẠM (0 TỐN TOKEN API):
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ZERO_TOKEN_COPILOT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleInstantPreset(preset.id, preset.label)}
                  title={preset.tooltip}
                  className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors flex items-center gap-1 ${
                    preset.id === 'fix_yellow_rosy'
                      ? 'bg-primary-500/15 hover:bg-primary-500/25 text-primary-200 border-primary-500/40'
                      : 'bg-[#1B1B21] hover:bg-[#23232B] text-zinc-300 hover:text-white border-white/[0.08]'
                  }`}
                >
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 2. Conversational Vietnamese Prompt Coaching & Surgical Edit Input */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAskAgent();
                }
              }}
              placeholder="Gõ yêu cầu sửa hoặc hỏi AI (VD: đổi sang bikini trắng bên hồ bơi resort, giữ da trắng hồng không ám vàng)..."
              className="flex-1 glass-input rounded-md px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500"
            />
            <button
              type="button"
              onClick={handleAskAgent}
              disabled={isThinking || !input.trim()}
              className="px-3 py-1.5 rounded-md bg-primary-500 hover:bg-primary-400 disabled:opacity-35 text-[#0B0B0C] text-[11px] font-semibold transition-colors whitespace-nowrap"
            >
              {isThinking ? 'Đang sửa...' : 'Sửa & Tư Vấn ↵'}
            </button>
          </div>

          {errorText && (
            <div className="px-2.5 py-1.5 rounded-md bg-red-500/10 border border-red-500/30 text-[11px] text-red-300">
              {errorText}
            </div>
          )}

          {/* 3. Recent Copilot Replies & 1-Click Undo */}
          {history.length > 0 && (
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="p-2 rounded-md bg-[#0E0E11] border border-white/[0.06] text-[11px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-400 truncate font-medium">“{item.userText}”</span>
                    <div className="flex items-center gap-1.5 flex-none">
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-400 border border-white/[0.06]">
                        {item.result.isZeroTokenInstant ? '0 TOKEN' : `~${item.result.usedTokens} TOK`}
                      </span>
                      {!item.undone ? (
                        <button
                          type="button"
                          onClick={() => handleUndo(item.id)}
                          className="text-[10px] font-mono text-primary-300 hover:underline"
                        >
                          Hoàn tác
                        </button>
                      ) : (
                        <span className="text-[10px] font-mono text-zinc-500">Đã hoàn tác</span>
                      )}
                    </div>
                  </div>
                  <p className="text-zinc-200 leading-relaxed">{item.result.advisorReplyVi}</p>
                  {item.result.changedFields.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-[9px] font-mono text-zinc-500">Đã cập nhật:</span>
                      {item.result.changedFields.map((f) => (
                        <span
                          key={f}
                          className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-primary-500/10 text-primary-300 border border-primary-500/25"
                        >
                          {FIELD_LABELS_VI[f] || f}
                        </span>
                      ))}
                    </div>
                  )}
                  {item.result.tipsVi && item.result.tipsVi.length > 0 && (
                    <div className="text-[10px] text-zinc-400 italic pt-0.5">
                      Mẹo: {item.result.tipsVi.join(' • ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
