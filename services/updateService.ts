/**
 * Service quản lý PWA Cài đặt Desktop & Auto-Update 1-Click
 * Kết nối với Service Worker và GitHub Repo (https://github.com/PrimiasArt/NKI-Imagen)
 */

export interface RemoteUpdateInfo {
  hasUpdate: boolean;
  latestCommitSha?: string;
  latestCommitMessage?: string;
  latestCommitDate?: string;
  latestReleaseTag?: string;
  releaseNotes?: string;
  error?: string;
}

export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '4.5.0';
export const BUILD_SHA = typeof __BUILD_SHA__ !== 'undefined' ? __BUILD_SHA__ : '';
export const BUILD_TIME = typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : new Date().toISOString();
export const GITHUB_REPO = 'https://github.com/PrimiasArt/NKI-Imagen';
export const GITHUB_API_COMMITS = 'https://api.github.com/repos/PrimiasArt/NKI-Imagen/commits/main';
export const GITHUB_API_RELEASES = 'https://api.github.com/repos/PrimiasArt/NKI-Imagen/releases/latest';

// Sync localStorage commit marker with the actual compiled bundle's commit SHA on boot
if (typeof window !== 'undefined' && BUILD_SHA && BUILD_SHA !== 'local') {
  try {
    localStorage.setItem('nki_last_synced_commit', BUILD_SHA);
  } catch {}
}

let deferredInstallPrompt: any = null;
const installListeners = new Set<(canInstall: boolean) => void>();

// Lắng nghe sự kiện cài đặt PWA
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installListeners.forEach(cb => cb(true));
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installListeners.forEach(cb => cb(false));
    console.log('[PWA] Ứng dụng NKI Studio đã được cài đặt vào hệ thống.');
  });
}

/**
 * Đăng ký listener khi trạng thái có thể cài đặt Desktop thay đổi
 */
export function subscribeInstallPrompt(callback: (canInstall: boolean) => void) {
  installListeners.add(callback);
  callback(!!deferredInstallPrompt);
  return () => {
    installListeners.delete(callback);
  };
}

/**
 * Kiểm tra xem app đã đang chạy ở chế độ Desktop Standalone hay chưa
 */
export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.includes('android-app://')
  );
}

/**
 * Kích hoạt popup cài đặt ứng dụng vào máy tính (1-Click Install)
 */
export async function promptPwaInstall(): Promise<boolean> {
  if (!deferredInstallPrompt) return false;
  try {
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      deferredInstallPrompt = null;
      installListeners.forEach(cb => cb(false));
      return true;
    }
  } catch (err) {
    console.error('[PWA] Lỗi khi kích hoạt cài đặt:', err);
  }
  return false;
}

/**
 * Kiểm tra cập nhật từ GitHub Repo (PrimiasArt/NKI-Imagen)
 */
export async function checkGitHubUpdates(): Promise<RemoteUpdateInfo> {
  try {
    const res = await fetch(GITHUB_API_COMMITS, {
      headers: {
        'Accept': 'application/vnd.github.v3+json'
      }
    });

    if (!res.ok) {
      if (res.status === 404) {
        return { hasUpdate: false, error: 'Chưa tìm thấy nhánh main trên GitHub repo hoặc repo đang đặt chế độ riêng tư.' };
      }
      return { hasUpdate: false, error: `GitHub API trả về mã lỗi: ${res.status}` };
    }

    const commitData = await res.json();
    const sha = commitData.sha ? commitData.sha.substring(0, 7) : '';
    const message = commitData.commit?.message || 'Bản cập nhật mới';
    const date = commitData.commit?.committer?.date || '';

    // So sánh với mã BUILD_SHA thực tế đang chạy trong bundle (ưu tiên) hoặc localStorage
    const runningSha = (BUILD_SHA && BUILD_SHA !== 'local') ? BUILD_SHA : localStorage.getItem('nki_last_synced_commit');
    const storedSha = localStorage.getItem('nki_last_synced_commit');
    const isNew = Boolean(sha && runningSha && runningSha !== sha && storedSha !== sha);

    return {
      hasUpdate: isNew,
      latestCommitSha: sha,
      latestCommitMessage: message,
      latestCommitDate: date
    };
  } catch (err: any) {
    return {
      hasUpdate: false,
      error: err.message || 'Không thể kết nối đến máy chủ GitHub để kiểm tra.'
    };
  }
}

/**
 * Đánh dấu commit hiện tại là đã cập nhật xong
 */
export function markCommitAsCurrent(sha: string) {
  if (sha) {
    localStorage.setItem('nki_last_synced_commit', sha);
  }
}

/**
 * Kích hoạt cập nhật Service Worker ngay lập tức (1-Click) — quét toàn bộ SW registrations & làm mới cache
 */
export async function triggerSwUpdate(registration?: ServiceWorkerRegistration | null) {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = registration
        ? [registration]
        : await navigator.serviceWorker.getRegistrations();

      for (const reg of regs) {
        try {
          await reg.update();
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        } catch {}
      }
    }
  } catch (err) {
    console.warn('[PWA] Service Worker force update note:', err);
  }

  setTimeout(() => {
    window.location.reload();
  }, 300);
}
