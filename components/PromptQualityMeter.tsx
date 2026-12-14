import React, { useState, useMemo } from 'react';
import { ImagePromptJson, PromptQualityResult } from '../types';
import { calculatePromptQuality, autoEnrichPrompt } from '../services/promptQualityService';
import { useTranslation } from '../services/i18nService';

interface PromptQualityMeterProps {
  jsonPrompt: ImagePromptJson;
  onEnrichSuccess: (enrichedJson: ImagePromptJson) => void;
  className?: string;
}

export const PromptQualityMeter: React.FC<PromptQualityMeterProps> = ({
  jsonPrompt,
  onEnrichSuccess,
  className = ''
}) => {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);
  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichNotice, setEnrichNotice] = useState<string | null>(null);

  // Real-time calculation on prompt change
  const quality: PromptQualityResult = useMemo(() => {
    return calculatePromptQuality(jsonPrompt);
  }, [jsonPrompt]);

  const handleAutoEnrich = async () => {
    try {
      setIsEnriching(true);
      setEnrichNotice(null);
      const enriched = await autoEnrichPrompt(jsonPrompt);
      onEnrichSuccess(enriched);
      setEnrichNotice('Đã nâng cấp các chiều điện ảnh thành công');
      setTimeout(() => setEnrichNotice(null), 3000);
    } catch (err: any) {
      console.error('Auto-enrich error:', err);
      setEnrichNotice('Lỗi: ' + (err.message || 'Không thể tự động hoàn thiện prompt.'));
      setTimeout(() => setEnrichNotice(null), 4000);
    } finally {
      setIsEnriching(false);
    }
  };

  const getGradeColor = (grade: string) => {
    switch (grade) {
      case 'S':
      case 'A':
        return 'bg-primary-500/15 text-primary-300 border-primary-500/35';
      case 'B':
        return 'bg-white/[0.06] text-zinc-200 border-white/15';
      default:
        return 'bg-white/[0.03] text-zinc-400 border-white/10';
    }
  };

  const getScoreBarColor = (score: number) => {
    if (score >= 65) return 'bg-primary-400';
    if (score >= 45) return 'bg-zinc-400';
    return 'bg-[#D9232E]';
  };

  return (
    <div className={`relative ${className}`}>
      {/* Leica Exposure Meter Capsule */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setIsExpanded(!isExpanded)}
          className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[#16161A] hover:bg-[#1E1E24] border border-white/10 transition-colors group"
          title="Bấm để xem chi tiết chấm điểm chất lượng prompt & phân tích 6 chiều"
        >
          <span className="text-[11px] font-medium text-zinc-400 group-hover:text-zinc-200">
            Meter
          </span>

          <div className="w-12 h-1 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${getScoreBarColor(quality.score)}`}
              style={{ width: `${quality.score}%` }}
            />
          </div>

          <span className="text-[11px] font-mono tabular-nums text-zinc-200">
            {quality.score}%
          </span>

          <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded border ${getGradeColor(quality.grade)}`}>
            {quality.grade}
          </span>
        </button>

        {/* 1-Click Auto Enrich Button */}
        <button
          type="button"
          onClick={handleAutoEnrich}
          disabled={isEnriching}
          className="px-2.5 py-1.5 rounded-md bg-primary-500/12 hover:bg-primary-500/20 text-primary-300 border border-primary-500/30 text-[11px] font-medium transition-colors flex items-center gap-1.5 disabled:opacity-50"
          title="Tự động sử dụng AI để điền sâu bối cảnh, ánh sáng và chi tiết điện ảnh cao cấp"
        >
          <span>{isEnriching ? 'Enriching...' : 'Auto-Enrich'}</span>
        </button>
      </div>

      {/* Floating Notice Toast */}
      {enrichNotice && (
        <div className="absolute left-0 top-full mt-2 z-50 animate-in fade-in slide-in-from-top-1">
          <div className="glass-card px-3 py-1.5 rounded-lg border border-primary-500/40 bg-slate-950/95 text-xs font-semibold text-primary-300 shadow-xl flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-primary-400" />
            <span>{enrichNotice}</span>
          </div>
        </div>
      )}

      {/* Expanded Leica Exposure Meter Drawer */}
      {isExpanded && (
        <div className="absolute left-0 top-full mt-2 w-80 sm:w-96 p-4 rounded-xl glass-card border border-white/15 bg-slate-950/95 shadow-2xl z-50 space-y-3.5 animate-in fade-in zoom-in-95 duration-200">
          <div className="flex justify-between items-center pb-2 border-b border-white/10">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-primary-400" />
              <h4 className="text-xs font-semibold uppercase text-white tracking-wider">
                Phân Tích Chi Tiết 6 Chiều
              </h4>
            </div>
            <button
              onClick={() => setIsExpanded(false)}
              className="text-white/40 hover:text-white text-xs p-1"
            >
              ✕
            </button>
          </div>

          {/* 6 Dimension Progress Bars */}
          <div className="space-y-2">
            {[
              { key: 'subject', code: '01', label: 'Chủ Thể (Subject)', val: quality.dimensionScores.subject },
              { key: 'lighting', code: '02', label: 'Ánh Sáng (Lighting)', val: quality.dimensionScores.lighting },
              { key: 'composition', code: '03', label: 'Bố Cục (Composition)', val: quality.dimensionScores.composition },
              { key: 'camera', code: '04', label: 'Góc Máy & Lens', val: quality.dimensionScores.camera },
              { key: 'style', code: '05', label: 'Phong Cách (Style)', val: quality.dimensionScores.style },
              { key: 'details', code: '06', label: 'Vi Mô & Bề Mặt', val: quality.dimensionScores.details },
            ].map(dim => (
              <div key={dim.key} className="space-y-1">
                <div className="flex justify-between text-[10px]">
                  <span className="text-white/70 flex items-center gap-1.5">
                    <span className="font-mono text-[9px] text-primary-400">{dim.code}</span>
                    <span>{dim.label}</span>
                  </span>
                  <span className="font-mono font-bold text-white/90">{dim.val}%</span>
                </div>
                <div className="w-full h-1.5 bg-white/5 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${getScoreBarColor(dim.val)}`}
                    style={{ width: `${dim.val}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Strengths */}
          {quality.strengths.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-white/5">
              <span className="text-[10px] font-mono font-semibold uppercase text-emerald-400 tracking-wider flex items-center gap-1.5">
                <span>+</span> Điểm mạnh
              </span>
              <ul className="text-[11px] text-white/70 space-y-0.5 list-disc list-inside">
                {quality.strengths.map((s, i) => (
                  <li key={i} className="leading-tight">{s}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Improvements */}
          {quality.improvements.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-white/5">
              <span className="text-[10px] font-mono font-semibold uppercase text-primary-300 tracking-wider flex items-center gap-1.5">
                <span>•</span> Gợi ý nâng cấp
              </span>
              <ul className="text-[11px] text-white/70 space-y-0.5 list-disc list-inside">
                {quality.improvements.map((imp, i) => (
                  <li key={i} className="leading-tight">{imp}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Warnings (AI Traps) */}
          {quality.warnings.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-white/5 bg-red-500/10 p-2 rounded-lg border border-red-500/20">
              <span className="text-[10px] font-mono font-semibold uppercase text-red-400 tracking-wider flex items-center gap-1.5">
                <span>!</span> Cảnh báo bẫy AI
              </span>
              <ul className="text-[11px] text-red-300 space-y-0.5 list-disc list-inside">
                {quality.warnings.map((w, i) => (
                  <li key={i} className="leading-tight">{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Footer CTA */}
          <div className="pt-2 border-t border-white/10 flex items-center justify-between">
            <span className="text-[9px] font-mono text-white/40">OPTICAL METER · 6D</span>
            <button
              type="button"
              onClick={handleAutoEnrich}
              disabled={isEnriching}
              className="px-3 py-1.5 bg-primary-500 hover:bg-primary-400 text-black text-[10px] font-semibold uppercase tracking-wider rounded-lg transition-all active:scale-95 disabled:opacity-50"
            >
              {isEnriching ? 'Đang xử lý...' : 'Tối ưu ngay'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
