import React, { useState, useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { 
  APP_VERSION, 
  BUILD_SHA,
  GITHUB_REPO, 
  checkGitHubUpdates, 
  RemoteUpdateInfo, 
  markCommitAsCurrent,
  triggerSwUpdate,
  subscribeInstallPrompt,
  promptPwaInstall,
  isRunningStandalone 
} from '../services/updateService';

export const UpdateNotificationToast: React.FC = () => {
  const [githubUpdate, setGithubUpdate] = useState<RemoteUpdateInfo | null>(null);
  const [canInstall, setCanInstall] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [installSuccess, setInstallSuccess] = useState(false);

  // Hook chính thức từ VitePWA
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(swUrl, registration) {
      console.log('[PWA] Service Worker registered:', swUrl);
      if (registration) {
        // Tự động kiểm tra bản cập nhật mỗi 15 phút
        setInterval(() => {
          registration.update().catch(e => console.warn('[PWA] Check update failed:', e));
        }, 15 * 60 * 1000);
      }
    },
    onRegisterError(error) {
      console.error('[PWA] Service Worker registration failed:', error);
    },
  });

  // Lắng nghe sự kiện Desktop Install
  useEffect(() => {
    const unsub = subscribeInstallPrompt((available) => {
      setCanInstall(available && !isRunningStandalone());
    });
    return unsub;
  }, []);

  // Kiểm tra GitHub Repo ngầm khi khởi động
  useEffect(() => {
    let isMounted = true;
    checkGitHubUpdates().then((info) => {
      if (isMounted && info.hasUpdate) {
        setGithubUpdate(info);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  const handleApplyUpdate = async () => {
    setIsUpdating(true);
    if (githubUpdate?.latestCommitSha) {
      markCommitAsCurrent(githubUpdate.latestCommitSha);
    }
    try {
      if (needRefresh) {
        await updateServiceWorker(true);
      } else {
        await triggerSwUpdate();
      }
    } catch (e) {
      console.warn('[PWA] Update error, falling back to reload:', e);
      window.location.reload();
    }
  };

  const handleInstallDesktop = async () => {
    const accepted = await promptPwaInstall();
    if (accepted) {
      setInstallSuccess(true);
      setTimeout(() => setInstallSuccess(false), 4000);
    }
  };

  const hasUpdate = needRefresh || (githubUpdate && githubUpdate.hasUpdate);

  if (isDismissed && !hasUpdate) return null;

  return (
    <>
      {/* 1. TOAST THÔNG BÁO CẬP NHẬT 1-CLICK */}
      {hasUpdate && !isDismissed && (
        <div className="fixed bottom-6 right-6 z-[9999] max-w-md w-full animate-in slide-in-from-bottom-5 duration-300">
          <div className="glass-card p-4 rounded-xl border border-primary-500/40 shadow-2xl bg-[#141417]/95 space-y-3.5">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-primary-500/15 border border-primary-500/35 text-primary-300 flex items-center justify-center flex-none font-mono font-bold text-xs">
                UPD
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                    <span>Đã có bản cập nhật mới</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-primary-500/15 text-primary-300 border border-primary-500/30">
                      {githubUpdate?.latestCommitSha ? `#${githubUpdate.latestCommitSha}` : 'NEW'}
                    </span>
                  </h4>
                  <button 
                    onClick={() => setIsDismissed(true)}
                    className="text-white/40 hover:text-white text-xs p-1 transition-colors"
                    title="Để sau"
                  >
                    ✕
                  </button>
                </div>
                <p className="text-xs text-white/70 mt-1 line-clamp-2">
                  {githubUpdate?.latestCommitMessage 
                    ? githubUpdate.latestCommitMessage.split('\n')[0]
                    : 'Bản triển khai mới trên Vercel đã sẵn sàng áp dụng.'}
                </p>
                <p className="text-[10px] font-mono text-zinc-400 mt-1">
                  Đang chạy: v{APP_VERSION}{BUILD_SHA ? ` (#${BUILD_SHA})` : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
              <button
                onClick={() => setIsDismissed(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white/60 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
              >
                Để sau
              </button>
              <button
                onClick={handleApplyUpdate}
                disabled={isUpdating}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold uppercase tracking-wider text-[#0B0B0C] bg-primary-500 hover:bg-primary-400 transition-colors flex items-center gap-1.5"
              >
                {isUpdating ? (
                  <>
                    <svg className="animate-spin h-3.5 w-3.5 text-black" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    <span>Đang cập nhật...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                    <span>Cập nhật ngay (1-Click)</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. THÔNG BÁO CÀI ĐẶT THÀNH CÔNG */}
      {installSuccess && (
        <div className="fixed top-6 right-6 z-[9999] animate-in slide-in-from-top-4 duration-300">
          <div className="glass-card px-4 py-3 rounded-2xl border border-emerald-500/40 bg-emerald-950/80 backdrop-blur-xl flex items-center gap-3 text-xs font-bold text-white shadow-xl">
            <span className="text-lg">🎉</span>
            <span>Ứng dụng NKI Studio đã được cài đặt thành công ra màn hình máy tính!</span>
          </div>
        </div>
      )}
    </>
  );
};
