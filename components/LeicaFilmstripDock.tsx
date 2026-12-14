import React, { useState } from 'react';
import { GalleryItem, ImagePromptJson } from '../types';

interface LeicaFilmstripDockProps {
  items: GalleryItem[];
  isGenerating?: boolean;
  onLoadPrompt: (promptJson: ImagePromptJson) => void;
  onUseAsFaceRef: (src: string) => void;
  onUseAsPoseBase: (src: string) => void;
  onSendToUpscale: (src: string) => void;
  onOpenStudio: (src: string) => void;
  onDownloadStealth: (src: string, desc?: string) => void;
  onInspect: (src: string) => void;
}

export const LeicaFilmstripDock: React.FC<LeicaFilmstripDockProps> = ({
  items,
  isGenerating = false,
  onLoadPrompt,
  onUseAsFaceRef,
  onUseAsPoseBase,
  onSendToUpscale,
  onOpenStudio,
  onDownloadStealth,
  onInspect,
}) => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('nki_filmstrip_collapsed') === '1';
    }
    return false;
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (items.length === 0 && !isGenerating) return null;

  const recentFrames = items.slice(0, 16);
  const activeItem =
    recentFrames.find((i) => i.id === selectedId) || recentFrames[0] || null;

  const toggleCollapse = () => {
    const next = !isCollapsed;
    setIsCollapsed(next);
    try {
      localStorage.setItem('nki_filmstrip_collapsed', next ? '1' : '0');
    } catch {}
  };

  return (
    <div className="mt-6 w-full rounded-xl bg-[#0F0F12] border border-white/[0.08] overflow-hidden shadow-[0_4px_20px_rgba(0,0,0,0.45)]">
      {/* Top Leica Film Leader & 1-Tap Continuity Action Strip */}
      <div className="px-3 py-2 bg-[#141418] border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleCollapse}
            className="flex items-center gap-2 text-left group"
            title={isCollapsed ? 'Mở rộng dải phim gần đây' : 'Thu gọn dải phim'}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isGenerating ? 'bg-[#D9232E] animate-pulse' : 'bg-primary-400'
              }`}
            />
            <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-zinc-200 group-hover:text-primary-300 transition-colors">
              Dải Phim Gần Đây ({items.length})
            </span>
            <span className="text-[10px] font-mono text-zinc-500">
              {isCollapsed ? '[+ Mở]' : '[– Thu gọn]'}
            </span>
          </button>
        </div>

        {/* Instant 1-Tap Continuity Actions for Selected Frame */}
        {!isCollapsed && activeItem && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-mono text-zinc-500 mr-1 hidden xl:inline">
               Đang chọn #{String(recentFrames.indexOf(activeItem) + 1).padStart(2, '0')}:
            </span>

            {activeItem.metadata?.promptJson && (
              <button
                type="button"
                onClick={() => onLoadPrompt(activeItem.metadata!.promptJson)}
                className="px-2.5 py-1 rounded-md bg-[#1B1B21] hover:bg-[#24242C] border border-white/[0.08] text-[11px] text-zinc-200 hover:text-white transition-colors"
                title="Nạp lại cấu trúc 12-Field Prompt của tấm ảnh này"
              >
                ↺ Nạp Prompt
              </button>
            )}

            <button
              type="button"
              onClick={() => onUseAsFaceRef(activeItem.src)}
              className="px-2.5 py-1 rounded-md bg-[#1B1B21] hover:bg-[#24242C] border border-white/[0.08] text-[11px] text-zinc-200 hover:text-white transition-colors flex items-center gap-1.5"
              title="Đặt tấm ảnh này làm Khuôn mặt tham chiếu (Biometric Core)"
            >
              <svg className="w-3 h-3 opacity-75" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <circle cx="12" cy="8" r="3.5" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M5.5 20a6.5 6.5 0 0113 0" />
              </svg>
              <span>Lấy Khuôn Mặt</span>
            </button>

            <button
              type="button"
              onClick={() => onUseAsPoseBase(activeItem.src)}
              className="px-2.5 py-1 rounded-md bg-[#1B1B21] hover:bg-[#24242C] border border-white/[0.08] text-[11px] text-zinc-200 hover:text-white transition-colors flex items-center gap-1.5"
              title="Tạo biến thể dáng đứng mới từ ảnh này"
            >
              <svg className="w-3 h-3 opacity-75" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <circle cx="12" cy="5" r="2" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 7v7m0 0l-3 5m3-5l3 5M8 10h8" />
              </svg>
              <span>Đổi Dáng</span>
            </button>

            <button
              type="button"
              onClick={() => onSendToUpscale(activeItem.src)}
              className="px-2.5 py-1 rounded-md bg-[#1B1B21] hover:bg-[#24242C] border border-white/[0.08] text-[11px] text-zinc-200 hover:text-white transition-colors flex items-center gap-1.5"
              title="Đưa sang bàn Siêu phân giải 2K / 4K"
            >
              <svg className="w-3 h-3 opacity-75" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4" />
              </svg>
              <span>Nâng 4K</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenStudio(activeItem.src)}
              className="px-2.5 py-1 rounded-md bg-primary-500/15 hover:bg-primary-500/25 border border-primary-500/35 text-[11px] font-medium text-primary-300 transition-colors flex items-center gap-1.5"
              title="Đưa vào Phòng Tối Photo Studio để chỉnh da, màu & ánh sáng"
            >
              <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              <span>Mở Photo Studio</span>
            </button>

            <button
              type="button"
              onClick={() => onDownloadStealth(activeItem.src, activeItem.description)}
              className="px-2.5 py-1 rounded-md bg-[#1B1B21] hover:bg-[#24242C] border border-white/[0.08] text-[11px] font-medium text-zinc-200 hover:text-primary-300 transition-colors flex items-center gap-1.5"
              title="Xuất ảnh Khử Dấu AI 98% kèm EXIF máy ảnh thật"
            >
              <svg className="w-3 h-3 opacity-80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 3l7 3v6c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" />
              </svg>
              <span>Tải Khử Dấu AI</span>
            </button>
          </div>
        )}
      </div>

      {/* Horizontal 35mm Contact Sheet Strip */}
      {!isCollapsed && (
        <div className="p-2.5 flex items-center gap-2.5 overflow-x-auto custom-scrollbar">
          {isGenerating && (
            <div className="w-20 h-24 rounded-lg bg-[#16161B] border border-dashed border-primary-500/40 flex-none flex flex-col items-center justify-center p-2 text-center">
              <span className="w-2 h-2 rounded-full bg-[#D9232E] animate-ping mb-2" />
              <span className="text-[9px] font-mono text-primary-300 uppercase leading-tight">
                Đang tráng...
              </span>
            </div>
          )}

          {recentFrames.map((item, idx) => {
            const isSelected = activeItem?.id === item.id;
            const frameNo = String(idx + 1).padStart(2, '0');
            return (
              <div
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                onDoubleClick={() => onInspect(item.src)}
                className={`group relative w-20 h-24 rounded-lg overflow-hidden flex-none cursor-pointer border transition-all ${
                  isSelected
                    ? 'border-primary-400 ring-1 ring-primary-400/50'
                    : 'border-white/[0.08] opacity-75 hover:opacity-100 hover:border-white/25'
                }`}
                title="Nhấp chọn để dùng thanh công cụ nhanh • Nhấp đúp để phóng lớn chi tiết"
              >
                <img
                  src={item.src}
                  alt={item.description || `Frame ${frameNo}`}
                  className="w-full h-full object-cover"
                  loading="lazy"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-1.5 py-1 flex items-center justify-between">
                  <span className="text-[9px] font-mono text-primary-300 font-semibold">
                    {frameNo}A
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInspect(item.src);
                    }}
                    className="text-[9px] font-mono text-zinc-300 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Phóng lớn"
                  >
                    ⤢
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
