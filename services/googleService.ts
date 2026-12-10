import { initializeApp } from 'firebase/app';
import { getAuth, signInWithPopup, signInWithRedirect, getRedirectResult, GoogleAuthProvider, onAuthStateChanged, User, Auth } from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

// Safe Storage Wrapper to prevent iframe/sandboxed SecurityError
const safeStorage = {
  getItem: (key: string): string | null => {
    try {
      if (typeof window !== 'undefined') {
        return window.localStorage ? window.localStorage.getItem(key) : null;
      }
    } catch (e) {
      console.warn("localStorage.getItem blocked:", e);
    }
    return null;
  },
  setItem: (key: string, value: string): void => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch (e) {
      console.warn("localStorage.setItem blocked:", e);
    }
  },
  removeItem: (key: string): void => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch (e) {
      console.warn("localStorage.removeItem blocked:", e);
    }
  }
};

const app = initializeApp(firebaseConfig);
export const auth: Auth = getAuth(app);

const createGoogleProvider = (fastReconnect: boolean = false): GoogleAuthProvider => {
  const googleProvider = new GoogleAuthProvider();
  // Request the drive.file scope which is least permissive but allows creating files
  googleProvider.addScope('https://www.googleapis.com/auth/drive.file');
  googleProvider.setCustomParameters({
    prompt: fastReconnect ? 'select_account' : 'consent select_account'
  });
  return googleProvider;
};

const provider = createGoogleProvider(false);

// Helper to accurately extract and localize Google Drive API errors
export const parseDriveApiError = (status: number, responseText: string): Error => {
  let message = responseText;
  let reason = '';
  try {
    const parsed = JSON.parse(responseText);
    if (parsed.error) {
      message = parsed.error.message || responseText;
      reason = parsed.error.errors?.[0]?.reason || parsed.error.status || '';
    }
  } catch (e) {
    // not json
  }

  const lowerMsg = message.toLowerCase();

  if (status === 401 || reason === 'authError' || lowerMsg.includes('invalid credentials') || lowerMsg.includes('token expired')) {
    handleAuthTokenExpired();
    const err = new Error('Phiên đăng nhập Google Drive đã hết hạn. Vui lòng bấm kết nối lại tài khoản.');
    (err as any).code = 'DRIVE_TOKEN_EXPIRED';
    return err;
  }

  if (
    reason === 'accessNotConfigured' ||
    lowerMsg.includes('has not been used in project') ||
    lowerMsg.includes('is disabled') ||
    lowerMsg.includes('enable it by visiting') ||
    lowerMsg.includes('drive.googleapis.com')
  ) {
    const err = new Error(
      'Google Drive API chưa được Kích hoạt (Enable) trên Google Cloud Console của dự án (gen-lang-client-0018947505). Bạn cần vào APIs & Services > Library > tìm "Google Drive API" và bấm ENABLE (Bật).'
    );
    (err as any).code = 'DRIVE_API_DISABLED';
    return err;
  }

  if (
    reason === 'insufficientPermissions' ||
    lowerMsg.includes('insufficient permission') ||
    lowerMsg.includes('insufficient authentication scopes') ||
    lowerMsg.includes('not granted the app read and write access')
  ) {
    handleAuthTokenExpired();
    const err = new Error(
      'Tài khoản chưa cấp quyền ghi vào Google Drive. Khi cửa sổ đăng nhập hiện ra, bạn cần TÍCH CHỌN vào ô vuông: "Xem, chỉnh sửa, tạo và xóa các tệp Google Drive mà bạn sử dụng với ứng dụng này".'
    );
    (err as any).code = 'DRIVE_SCOPE_MISSING';
    return err;
  }

  if (reason === 'storageQuotaExceeded' || lowerMsg.includes('storage quota')) {
    const err = new Error('Dung lượng Google Drive của bạn đã đầy (Storage Quota Exceeded).');
    (err as any).code = 'DRIVE_QUOTA_EXCEEDED';
    (err as any).status = status;
    return err;
  }

  if (
    status === 429 ||
    reason === 'rateLimitExceeded' ||
    reason === 'userRateLimitExceeded' ||
    reason === 'quotaExceeded' ||
    lowerMsg.includes('rate limit') ||
    lowerMsg.includes('quota exceeded') ||
    lowerMsg.includes('too many requests')
  ) {
    const err = new Error(`Google Drive API Quota Exceeded (429): ${message}`);
    (err as any).code = 'DRIVE_ERROR_429';
    (err as any).status = 429;
    return err;
  }

  const err = new Error(`Lỗi Google Drive (${status}): ${message}`);
  (err as any).code = `DRIVE_ERROR_${status}`;
  (err as any).status = status;
  return err;
};

// Check if an error is transient (e.g. Rate Limit 429, Server Error 5xx, or Network Drop)
export const isTransientDriveError = (err: any): boolean => {
  if (!err) return false;
  const status = Number(err?.status || err?.statusCode || 0);
  const code = String(err?.code || '');
  const msg = (err?.message || String(err)).toLowerCase();

  // Rate Limit / API Quota Exceeded (429)
  if (
    status === 429 ||
    code === 'DRIVE_ERROR_429' ||
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('quota exceeded') ||
    msg.includes('userratelimitexceeded') ||
    msg.includes('ratelimitexceeded') ||
    msg.includes('too many requests')
  ) {
    return true;
  }

  // Transient Google server errors (500, 502, 503, 504)
  if (
    (status >= 500 && status <= 504) ||
    code.startsWith('DRIVE_ERROR_5') ||
    msg.includes('backenderror') ||
    msg.includes('500 internal server error') ||
    msg.includes('502 bad gateway') ||
    msg.includes('503 service unavailable') ||
    msg.includes('504 gateway timeout')
  ) {
    return true;
  }

  // Transient network dropouts or fetch errors
  if (
    err?.name === 'TypeError' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('connection reset') ||
    msg.includes('err_internet_disconnected')
  ) {
    return true;
  }

  return false;
};

export interface BackoffOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  multiplier?: number;
  onRetry?: (attempt: number, maxRetries: number, delayMs: number, error: any) => void;
  shouldRetry?: (error: any) => boolean;
}

/**
 * Executes an async task with exponential backoff and randomized jitter for transient network/quota (429) errors.
 */
export const executeWithExponentialBackoff = async <T>(
  fn: () => Promise<T>,
  options: BackoffOptions = {}
): Promise<T> => {
  const {
    maxRetries = 4,
    baseDelayMs = 1000,
    maxDelayMs = 16000,
    multiplier = 2,
    onRetry,
    shouldRetry = isTransientDriveError
  } = options;

  let attempt = 0;

  while (true) {
    try {
      return await fn();
    } catch (err: any) {
      attempt++;

      // Non-transient or exhausted all retries -> propagate error
      if (attempt > maxRetries || !shouldRetry(err)) {
        throw err;
      }

      // Exponential backoff: min(baseDelay * multiplier^(attempt - 1), maxDelay) * jitter (0.8 ~ 1.2)
      const calculatedDelay = Math.min(baseDelayMs * Math.pow(multiplier, attempt - 1), maxDelayMs);
      const jitter = 0.8 + Math.random() * 0.4;
      const actualDelayMs = Math.round(calculatedDelay * jitter);

      console.warn(
        `[Google Drive Exponential Backoff] Attempt ${attempt}/${maxRetries} failed with transient error: "${err?.message || err}". Retrying in ${actualDelayMs}ms...`
      );

      if (onRetry) {
        onRetry(attempt, maxRetries, actualDelayMs, err);
      }

      await new Promise(resolve => setTimeout(resolve, actualDelayMs));
    }
  }
};

let isSigningIn = false;
let cachedAccessToken: string | null = null;

// Initialize Auth Listener
export const initAuth = (
  onAuthSuccess?: (user: any, token: string) => void,
  onAuthFailure?: () => void
) => {
  // Check if we have stored GIS / Firebase Drive session
  const storedToken = safeStorage.getItem('google_drive_access_token');
  const storedProfile = safeStorage.getItem('google_drive_user_profile');
  if (storedToken && storedProfile && isDriveTokenValid()) {
    try {
      const parsedUser = JSON.parse(storedProfile);
      cachedAccessToken = storedToken;
      if (onAuthSuccess) onAuthSuccess(parsedUser, storedToken);
    } catch (e) {
      // ignore
    }
  }

  // Capture OAuth credential if returning from signInWithRedirect fallback
  getRedirectResult(auth)
    .then((redirectResult) => {
      if (redirectResult) {
        const credential = GoogleAuthProvider.credentialFromResult(redirectResult);
        if (credential?.accessToken) {
          cachedAccessToken = credential.accessToken;
          safeStorage.setItem('google_drive_access_token', cachedAccessToken);
          safeStorage.setItem('drive_auto_connect', 'true');
          safeStorage.setItem('google_drive_token_expires_at', String(Date.now() + 3500 * 1000));

          const userObj = {
            uid: redirectResult.user.uid,
            displayName: redirectResult.user.displayName || 'Google Drive User',
            email: redirectResult.user.email || '',
            photoURL: redirectResult.user.photoURL || ''
          };
          safeStorage.setItem('google_drive_user_profile', JSON.stringify(userObj));
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('google_drive_connected', { detail: { user: redirectResult.user, accessToken: cachedAccessToken } }));
          }
          if (onAuthSuccess) onAuthSuccess(redirectResult.user, cachedAccessToken);
        }
      }
    })
    .catch((err) => {
      console.warn('[GoogleAuth Redirect] Redirect result check note:', err);
    });

  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else {
        const token = safeStorage.getItem('google_drive_access_token');
        if (token && isDriveTokenValid()) {
          cachedAccessToken = token;
          if (onAuthSuccess) onAuthSuccess(user, token);
        } else {
          if (onAuthFailure) onAuthFailure();
        }
      }
    } else {
      // If we don't have a GIS cached session either
      if (!cachedAccessToken && !isDriveTokenValid()) {
        if (onAuthFailure) onAuthFailure();
      }
    }
  });
};

// Google OAuth Client ID management
export const getEffectiveGoogleClientId = (): string => {
  if (typeof window !== 'undefined') {
    const custom = safeStorage.getItem('custom_google_client_id')?.trim();
    if (custom) return custom;
  }
  return firebaseConfig.oAuthClientId || '481139169456-aucq56k4vf6a37a3d1eb9qeg4eas4u9h.apps.googleusercontent.com';
};

export const setCustomGoogleClientId = (clientId: string) => {
  if (typeof window !== 'undefined') {
    const trimmed = clientId.trim();
    if (trimmed) {
      safeStorage.setItem('custom_google_client_id', trimmed);
    } else {
      safeStorage.removeItem('custom_google_client_id');
    }
  }
};

const ensureGISScriptLoaded = (): Promise<void> => {
  return new Promise<void>((resolve, reject) => {
    if (typeof window !== 'undefined' && (window as any).google?.accounts?.oauth2) {
      resolve();
      return;
    }
    const existing = document.getElementById('google-gsi-client');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Identity Services SDK')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.id = 'google-gsi-client';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Identity Services SDK'));
    document.head.appendChild(script);
  });
};

// Google Identity Services (GIS) Direct OAuth2 Token Client with configurable prompt
// IMPORTANT: Keeps requestAccessToken() synchronous when GIS SDK is already loaded so browser User Activation is preserved!
export const requestGISToken = async (promptMode: string = ''): Promise<{ user: any; accessToken: string }> => {
  const clientId = getEffectiveGoogleClientId();
  const scope = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email';

  // Only await if GIS SDK is not yet on window (avoids losing synchronous user gesture!)
  if (typeof window === 'undefined' || !(window as any).google?.accounts?.oauth2) {
    await ensureGISScriptLoaded();
  }

  return new Promise((resolve, reject) => {
    try {
      const client = (window as any).google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: scope,
        callback: async (tokenResponse: any) => {
          if (tokenResponse.error) {
            const errCode = tokenResponse.error;
            const errDesc = tokenResponse.error_description || '';
            if (errCode === 'origin_mismatch' || String(errDesc).includes('origin_mismatch')) {
              const origin = typeof window !== 'undefined' ? window.location.origin : '';
              const mismatchErr = new Error(`Lỗi 400: origin_mismatch - Tên miền "${origin}" chưa được khai báo trong "Authorized JavaScript origins" của OAuth 2.0 Client ID trên Google Cloud Console.`);
              (mismatchErr as any).code = 'auth/origin-mismatch';
              (mismatchErr as any).origin = origin;
              reject(mismatchErr);
              return;
            }
            if (errCode === 'access_denied' || String(errDesc).includes('access_denied')) {
              const deniedErr = new Error(
                "Lỗi 403: access_denied - Tài khoản chưa được cấp quyền hoặc chưa nằm trong danh sách 'Test users' của OAuth Consent Screen trên Google Cloud Console."
              );
              (deniedErr as any).code = 'auth/access-denied';
              reject(deniedErr);
              return;
            }
            const gisErr = new Error(`Google GIS Error: ${errDesc || errCode}`);
            (gisErr as any).code = `auth/${errCode}`;
            reject(gisErr);
            return;
          }
          const accessToken = tokenResponse.access_token;
          if (!accessToken) {
            reject(new Error('No access token returned from Google Identity Services.'));
            return;
          }

          cachedAccessToken = accessToken;
          safeStorage.setItem('google_drive_access_token', accessToken);
          safeStorage.setItem('drive_auto_connect', 'true');
          const expiresInSec = Number(tokenResponse.expires_in) || 3599;
          safeStorage.setItem('google_drive_token_expires_at', String(Date.now() + expiresInSec * 1000));

          let userObj: any = {
            uid: 'gis-' + Date.now(),
            displayName: 'Google Drive User',
            email: '',
            photoURL: ''
          };

          try {
            const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (userInfoRes.ok) {
              const info = await userInfoRes.json();
              userObj = {
                uid: info.sub || userObj.uid,
                displayName: info.name || info.given_name || 'Google Drive User',
                email: info.email || '',
                photoURL: info.picture || ''
              };
            }
          } catch (e) {
            console.warn('Could not fetch userinfo from Google:', e);
          }

          safeStorage.setItem('google_drive_user_profile', JSON.stringify(userObj));
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('google_drive_connected', { detail: { user: userObj, accessToken } }));
          }
          resolve({ user: userObj, accessToken });
        },
        error_callback: (err: any) => {
          const errType = String(err?.type || '');
          const errStr = String(err?.message || err?.type || err);

          if (errType === 'popup_closed' || errStr.includes('popup_closed')) {
            const closedErr = new Error('Cửa sổ đăng nhập Google đã được đóng.');
            (closedErr as any).code = 'auth/popup-closed-by-user';
            reject(closedErr);
            return;
          }

          if (errType === 'popup_failed_to_open' || errStr.includes('popup_failed_to_open') || errStr.includes('popup-blocked')) {
            const blockedErr = new Error('Trình duyệt đã chặn cửa sổ bật lên (Popup) khi mở đăng nhập Google Drive.');
            (blockedErr as any).code = 'auth/popup-blocked';
            reject(blockedErr);
            return;
          }

          if (errStr.includes('origin_mismatch') || errType === 'origin_mismatch') {
            const origin = typeof window !== 'undefined' ? window.location.origin : '';
            const mismatchErr = new Error(`Lỗi 400: origin_mismatch - Domain "${origin}" chưa được cấp phép trong Authorized JavaScript origins của OAuth 2.0 Client ID trên Google Cloud Console.`);
            (mismatchErr as any).code = 'auth/origin-mismatch';
            (mismatchErr as any).origin = origin;
            reject(mismatchErr);
            return;
          }

          const wrappedErr = err instanceof Error ? err : new Error(`Google GIS Error: ${errStr}`);
          (wrappedErr as any).code = (err as any)?.code || 'auth/gis-error';
          reject(wrappedErr);
        }
      });

      client.requestAccessToken({ prompt: promptMode });
    } catch (e) {
      reject(e);
    }
  });
};

export const signInWithGIS = async (): Promise<{ user: any; accessToken: string }> => {
  return requestGISToken('consent select_account');
};

// Check if currently cached Drive token exists and is not expired (at least 60s margin)
export const isDriveTokenValid = (): boolean => {
  const token = safeStorage.getItem('google_drive_access_token');
  const expiresAt = safeStorage.getItem('google_drive_token_expires_at');
  if (!token) return false;
  if (!expiresAt) return true;
  return Date.now() < Number(expiresAt) - 60000;
};

// Check if user has opted into automatic Google Drive auto-connect
export const isDriveAutoConnectEnabled = (): boolean => {
  return safeStorage.getItem('drive_auto_connect') === 'true';
};

// Auto-restore Google Drive session on app launch without user friction
export const autoRestoreDriveSession = async (): Promise<{ user: any; accessToken: string } | null> => {
  if (!isDriveAutoConnectEnabled()) return null;

  // 1. Instant 0ms recovery if cached token is still within validity window
  if (isDriveTokenValid()) {
    const token = safeStorage.getItem('google_drive_access_token');
    const profileStr = safeStorage.getItem('google_drive_user_profile');
    if (token) {
      cachedAccessToken = token;
      let userObj: any = { displayName: 'Google Drive User' };
      if (profileStr) {
        try {
          userObj = JSON.parse(profileStr);
        } catch {}
      }
      return { user: userObj, accessToken: token };
    }
  }

  // 2. Do NOT invoke requestGISToken('') without an active user gesture:
  // GIS initTokenClient().requestAccessToken() always opens a popup window via window.open(),
  // which browsers block on page load / background timers. The UI shows "1-Click Nối Drive" instead.
  const hasUserGesture =
    typeof navigator !== 'undefined' && (navigator as any).userActivation
      ? Boolean((navigator as any).userActivation.isActive)
      : false;

  if (!hasUserGesture) {
    return null;
  }

  try {
    const result = await requestGISToken('');
    return result;
  } catch {
    return null;
  }
};

// 1-Click Fast Connect / Re-link
// CRITICAL: Never chain multiple async popup calls on a single click!
// Browsers allow only ONE window.open() per user gesture; chaining causes auth/popup-blocked
// and swallows the real underlying OAuth error.
export const quickConnectGoogleDrive = async (): Promise<{ user: any; accessToken: string } | null> => {
  // 1. If cached token is still valid, return immediately without opening any popup
  if (isDriveTokenValid()) {
    const token = safeStorage.getItem('google_drive_access_token');
    const profileStr = safeStorage.getItem('google_drive_user_profile');
    if (token) {
      cachedAccessToken = token;
      let userObj: any = { displayName: 'Google Drive User' };
      if (profileStr) {
        try {
          userObj = JSON.parse(profileStr);
        } catch {}
      }
      return { user: userObj, accessToken: token };
    }
  }

  // 2. If user explicitly configured their own Custom Google OAuth Client ID, use GIS directly on click gesture
  const customClientId = safeStorage.getItem('custom_google_client_id')?.trim();
  if (customClientId) {
    try {
      return await requestGISToken(isDriveAutoConnectEnabled() ? '' : 'consent select_account');
    } catch (err: any) {
      if (err?.code === 'auth/popup-closed-by-user') {
        return null;
      }
      throw err;
    }
  }

  // 3. Default: invoke Firebase signInWithPopup synchronously on the click gesture (preserves user activation!)
  return await googleSignIn({ fastReconnect: isDriveAutoConnectEnabled() });
};

// Redirect-based Sign-In fallback for strict popup blockers or in-app WebViews (no popup required)
export const googleSignInRedirect = async (): Promise<void> => {
  const activeProvider = createGoogleProvider(isDriveAutoConnectEnabled());
  await signInWithRedirect(auth, activeProvider);
};

// Sign in with Google Popup (preserves synchronous user gesture)
export const googleSignIn = async (options?: { fastReconnect?: boolean }): Promise<{ user: any; accessToken: string } | null> => {
  if (isSigningIn) {
    return null;
  }
  try {
    isSigningIn = true;
    const activeProvider = options?.fastReconnect ? createGoogleProvider(true) : provider;
    const result = await signInWithPopup(auth, activeProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to retrieve the Google Drive authorization token from active session.');
    }

    cachedAccessToken = credential.accessToken;
    safeStorage.setItem('google_drive_access_token', cachedAccessToken);
    safeStorage.setItem('drive_auto_connect', 'true');
    safeStorage.setItem('google_drive_token_expires_at', String(Date.now() + 3500 * 1000));

    const userObj = {
      uid: result.user.uid,
      displayName: result.user.displayName || 'Google Drive User',
      email: result.user.email || '',
      photoURL: result.user.photoURL || ''
    };
    safeStorage.setItem('google_drive_user_profile', JSON.stringify(userObj));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('google_drive_connected', { detail: { user: result.user, accessToken: cachedAccessToken } }));
    }
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: any) {
    const errStr = error?.message || String(error);
    const errCode = error?.code || '';

    // If user closed the popup or cancelled duplicate popup request, treat as benign cancellation
    if (
      errCode === 'auth/popup-closed-by-user' ||
      errCode === 'auth/cancelled-popup-request' ||
      errStr.includes('popup-closed-by-user') ||
      errStr.includes('cancelled-popup-request')
    ) {
      console.warn('Google Sign-in popup was closed or cancelled by user.');
      return null;
    }

    console.error('Google Sign-in Error:', error);

    if (errCode === 'auth/popup-blocked' || errStr.includes('popup-blocked')) {
      const popupErr = new Error(
        'Trình duyệt đã chặn cửa sổ bật lên (Popup) khi mở đăng nhập Google Drive.'
      );
      (popupErr as any).code = 'auth/popup-blocked';
      throw popupErr;
    }

    if (
      errStr.includes('access_denied') || 
      errStr.includes('403') || 
      errCode === 'auth/access-denied' ||
      errStr.toLowerCase().includes('permission denied')
    ) {
      const accessErr = new Error(
        "Lỗi 403: access_denied - Google Cloud OAuth Consent Screen đang ở chế độ Testing (Thử nghiệm). Quyền Google Drive (drive.file) chỉ cho phép tài khoản trong danh sách 'Test users' trên Google Cloud Console truy cập."
      );
      (accessErr as any).code = 'auth/access-denied';
      throw accessErr;
    }

    // If Firebase threw auth/unauthorized-domain, only auto-fallback to GIS if user gesture is still active;
    // otherwise throw clean auth/unauthorized-domain so ErrorModal can offer a 1-click GIS button with a fresh user gesture.
    if (
      errCode === 'auth/unauthorized-domain' || 
      errStr.includes('unauthorized-domain') || 
      errStr.includes('unauthorized domain') ||
      errCode === 'auth/internal-error'
    ) {
      const hasActiveGesture =
        typeof navigator !== 'undefined' && (navigator as any).userActivation
          ? Boolean((navigator as any).userActivation.isActive)
          : false;

      if (hasActiveGesture) {
        try {
          console.warn('Firebase popup encountered auth/unauthorized-domain while user gesture is active. Attempting GIS Token Client...');
          return await requestGISToken('select_account');
        } catch (gisErr: any) {
          if (gisErr?.code === 'auth/popup-closed-by-user') {
            return null;
          }
          console.error('GIS token request failed as well:', gisErr);
        }
      }

      const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
      const unauthErr = new Error(
        `Tên miền hoặc IP "${currentHost}" chưa được cấp phép trong danh sách "Authorized Domains" của dự án Firebase (gen-lang-client-0018947505).`
      );
      (unauthErr as any).code = 'auth/unauthorized-domain';
      (unauthErr as any).currentHost = currentHost;
      throw unauthErr;
    }

    throw error;
  } finally {
    isSigningIn = false;
  }
};

// Clear Google Drive auto connection intent and token
export const clearDriveAutoConnect = () => {
  cachedAccessToken = null;
  safeStorage.removeItem('drive_auto_connect');
  safeStorage.removeItem('google_drive_access_token');
  safeStorage.removeItem('google_drive_user_profile');
  safeStorage.removeItem('google_drive_token_expires_at');
};

// Retrieve Cached Token
export const getAccessToken = (): string | null => {
  return cachedAccessToken;
};

// Set token manually (e.g. on redirect / page refresh logic if needed)
export const setAccessToken = (token: string | null) => {
  cachedAccessToken = token;
  if (token) {
    safeStorage.setItem('google_drive_access_token', token);
    safeStorage.setItem('drive_auto_connect', 'true');
    safeStorage.setItem('google_drive_token_expires_at', String(Date.now() + 3500 * 1000));
  } else {
    safeStorage.removeItem('google_drive_access_token');
    safeStorage.removeItem('drive_auto_connect');
    safeStorage.removeItem('google_drive_token_expires_at');
  }
};

// Sign out
export const logout = async (): Promise<void> => {
  try {
    await auth.signOut();
  } catch {}
  cachedAccessToken = null;
  safeStorage.removeItem('google_drive_access_token');
  safeStorage.removeItem('drive_auto_connect');
  safeStorage.removeItem('google_drive_user_profile');
  safeStorage.removeItem('google_drive_token_expires_at');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('google_drive_disconnected'));
  }
};

// Handle Expired Token
export const handleAuthTokenExpired = () => {
  cachedAccessToken = null;
  safeStorage.removeItem('google_drive_access_token');
  safeStorage.removeItem('google_drive_token_expires_at');
  // Keep 'drive_auto_connect' = 'true' so the app knows user wants Drive and can 1-Click reconnect
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('google_drive_token_expired'));
  }
};

// Fetch image as blob from Data URL or absolute URL
export const fetchImageAsBlob = async (src: string): Promise<{ blob: Blob; mimeType: string }> => {
  if (src.startsWith('data:')) {
    const parts = src.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
    const base64Data = parts[1];
    
    const byteCharacters = atob(base64Data);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], { type: mimeType });
    return { blob, mimeType };
  } else {
    const response = await fetch(src);
    const blob = await response.blob();
    return { blob, mimeType: blob.type || 'image/png' };
  }
};

// Convert a Blob to a permanent Base64 Data URL (data:image/png;base64,...)
export const blobToDataUrl = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed converting blob to data URL.'));
      }
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};

// Find Google Drive folder by name
export const getFolderIdByName = async (
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string | null> => {
  let query = `name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  if (parentId) {
    query += ` and '${parentId}' in parents`;
  }
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)`;
  
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw parseDriveApiError(response.status, errorText);
  }

  const data = await response.json();
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }
  return null;
};

// Create a new folder
export const createFolder = async (
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string> => {
  const metadata = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
    parents: parentId ? [parentId] : undefined,
  };

  const response = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw parseDriveApiError(response.status, errorText);
  }

  const data = await response.json();
  return data.id;
};

// Get or create a Google Drive folder by name
export const getOrCreateFolder = async (
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string> => {
  const existingId = await getFolderIdByName(accessToken, folderName, parentId);
  if (existingId) {
    return existingId;
  }
  return await createFolder(accessToken, folderName, parentId);
};

// Upload Blob/File to Google Drive
export const uploadFileToDrive = async (
  accessToken: string,
  filename: string,
  blob: Blob,
  mimeType: string,
  folderId?: string
): Promise<{ id: string; name: string; mimeType: string }> => {
  // Check if a file with the same name already exists in this folder to avoid creating duplicate files
  if (folderId) {
    try {
      const existingId = await getFileIdByName(accessToken, filename, folderId);
      if (existingId) {
        await updateFileContentInDrive(accessToken, existingId, blob, mimeType);
        return { id: existingId, name: filename, mimeType };
      }
    } catch (checkErr) {
      console.warn('[uploadFileToDrive] Check existing file failed, proceeding to upload new:', checkErr);
    }
  }

  const metadata = {
    name: filename,
    mimeType: mimeType,
    parents: folderId ? [folderId] : undefined,
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', blob);

  const response = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    }
  );

  if (!response.ok) {
    const errText = await response.text();
    throw parseDriveApiError(response.status, errText);
  }

  return response.json();
};

// Retrieve subfolders inside a specific parent folder ID
export const getSubfolders = async (
  accessToken: string,
  parentFolderId: string
): Promise<Array<{ id: string; name: string }>> => {
  const query = `'${parentFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)`;
  
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const errText = await response.text();
    throw parseDriveApiError(response.status, errText);
  }

  const data = await response.json();
  return data.files || [];
};

// List image files in a folder ID
export const listDriveFiles = async (
  accessToken: string,
  folderId: string
): Promise<Array<{ id: string; name: string; mimeType: string; createdTime?: string; size?: string; md5Checksum?: string }>> => {
  const query = `'${folderId}' in parents and trashed = false and mimeType starts with 'image/'`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType,createdTime,size,md5Checksum)&orderBy=createdTime desc`;
  
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const errText = await response.text();
    throw parseDriveApiError(response.status, errText);
  }

  const data = await response.json();
  return data.files || [];
};

// Permanently delete a file from Google Drive
export const deleteDriveFile = async (
  accessToken: string,
  fileId: string
): Promise<boolean> => {
  const url = `https://www.googleapis.com/drive/v3/files/${fileId}`;
  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (response.status === 204 || response.ok) {
    return true;
  }
  if (response.status === 404) {
    return true; // Already deleted
  }
  const errText = await response.text();
  throw parseDriveApiError(response.status, errText);
};

export interface DriveDeduplicationReport {
  totalScanned: number;
  duplicatesFound: number;
  deletedFiles: Array<{ id: string; name: string }>;
  foldersScanned: number;
}

/**
 * Quét toàn bộ thư mục gốc và thư mục con trên Google Drive,
 * phát hiện và xóa vĩnh viễn các file trùng lặp (trùng tên hoặc trùng md5Checksum).
 * Luôn giữ lại 1 bản mới nhất duy nhất cho mỗi ảnh.
 */
export const purgeDriveDuplicates = async (
  accessToken: string,
  rootFolderId: string
): Promise<DriveDeduplicationReport> => {
  const report: DriveDeduplicationReport = {
    totalScanned: 0,
    duplicatesFound: 0,
    deletedFiles: [],
    foldersScanned: 0
  };

  try {
    const subfolders = await getSubfolders(accessToken, rootFolderId);
    const targetFolders = [
      { id: rootFolderId, name: 'Root' },
      ...subfolders
    ];

    for (const folder of targetFolders) {
      report.foldersScanned++;
      const files = await listDriveFiles(accessToken, folder.id);
      report.totalScanned += files.length;

      // Group files by hash/name to find duplicates
      const seenFiles = new Map<string, typeof files[0]>();
      const duplicatesToDelete: typeof files[0][] = [];

      for (const file of files) {
        // Normalize name: strip extension and non-alphanumeric
        const cleanName = file.name.toLowerCase().replace(/\.(png|jpe?g|webp)$/i, '').trim();
        const key = file.md5Checksum 
          ? `md5:${file.md5Checksum}` 
          : `name:${cleanName}`;

        if (seenFiles.has(key)) {
          // Since files are ordered by createdTime desc, seenFiles has the newest one.
          // This one is an older duplicate copy!
          duplicatesToDelete.push(file);
        } else {
          seenFiles.set(key, file);
        }
      }

      // Purge the duplicate files from Google Drive
      for (const dup of duplicatesToDelete) {
        try {
          await deleteDriveFile(accessToken, dup.id);
          report.duplicatesFound++;
          report.deletedFiles.push({ id: dup.id, name: dup.name });
        } catch (err) {
          console.warn(`[purgeDriveDuplicates] Could not delete duplicate file ${dup.id} (${dup.name}):`, err);
        }
      }
    }
  } catch (err) {
    console.error('[purgeDriveDuplicates] Error during Drive deduplication scan:', err);
  }

  return report;
};

// Download Drive file as local blob URL for temporary image display
export const downloadDriveFile = async (
  accessToken: string,
  fileId: string
): Promise<{ blob: Blob; mimeType: string }> => {
  const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const errText = await response.text();
    throw parseDriveApiError(response.status, errText);
  }

  const blob = await response.blob();
  return { blob, mimeType: response.headers.get('content-type') || 'image/png' };
};

// Prompt for re-authentication or refresh Google session
export const refreshGoogleDriveSession = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    const result = await googleSignIn();
    return result;
  } catch (error) {
    console.error("Refresh Google Drive Session error:", error);
    throw error;
  }
};

// Find a file by exact name in a specific parent folder
export const getFileIdByName = async (
  accessToken: string,
  fileName: string,
  parentId?: string
): Promise<string | null> => {
  let query = `name = '${fileName}' and trashed = false`;
  if (parentId) {
    query += ` and '${parentId}' in parents`;
  }
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,modifiedTime)`;
  
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw parseDriveApiError(response.status, errorText);
  }

  const data = await response.json();
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }
  return null;
};

// Update existing file content on Google Drive
export const updateFileContentInDrive = async (
  accessToken: string,
  fileId: string,
  blob: Blob,
  mimeType: string
): Promise<{ id: string; name: string }> => {
  const url = `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': mimeType,
    },
    body: blob,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw parseDriveApiError(response.status, errText);
  }

  return response.json();
};

// Download Drive file as UTF-8 text (e.g. JSON database)
export const downloadDriveFileAsText = async (
  accessToken: string,
  fileId: string
): Promise<string> => {
  const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const errText = await response.text();
    throw parseDriveApiError(response.status, errText);
  }

  return response.text();
};

