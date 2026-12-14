import { CharacterPersona } from '../types';
import { APP_VERSION } from './updateService';
import {
  getCharacterPersonas,
  ensurePersonasLoaded,
  replaceAllCharacterPersonas,
  getDeletedPersonaTombstones,
  mergeDeletedPersonaTombstones
} from './consistencyService';
import {
  getAccessToken,
  getOrCreateFolder,
  getFileIdByName,
  downloadDriveFileAsText,
  uploadFileToDrive,
  updateFileContentInDrive,
  executeWithExponentialBackoff
} from './googleService';

const STORAGE_KEY_LAST_VAULT_SYNC = 'nki_vault_last_synced_at';
const DRIVE_VAULT_FOLDER_NAME = 'NKI_Imagen_Backups';
const DRIVE_VAULT_FILE_NAME = 'nki_character_vault_sync.json';

export interface VaultSyncResult {
  success: boolean;
  total: number;
  added?: number;
  updated?: number;
  cloudFileId?: string;
  lastSyncedAt?: number;
  message: string;
}

let activeVaultSyncPromise: Promise<VaultSyncResult> | null = null;
let pendingFollowUpSync = false;
let autoMutationDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function isDeletedByTombstone(persona: CharacterPersona, tombstones: Record<string, number>): boolean {
  const deletedAt = tombstones[persona.id];
  if (!deletedAt) return false;
  const personaTimestamp = persona.updatedAt || persona.createdAt || 0;
  return deletedAt >= personaTimestamp;
}

function mergeTwoPersonas(localP: CharacterPersona, cloudP: CharacterPersona): { merged: CharacterPersona; changedLocally: boolean } {
  const localTime = localP.updatedAt || localP.createdAt || 0;
  const cloudTime = cloudP.updatedAt || cloudP.createdAt || 0;
  const cloudIsNewer = cloudTime > localTime;

  const newer = cloudIsNewer ? cloudP : localP;
  const older = cloudIsNewer ? localP : cloudP;

  // Preserve newer photo ordering while keeping any unique photos from the other device
  const combinedPhotos = Array.from(new Set([...(newer.photos || []), ...(older.photos || [])]));

  // Choose richer or newer biometric synthesis
  const localBioCount = localP.biometricAnalysisCount || localP.biometricProfile?.sampleCount || 0;
  const cloudBioCount = cloudP.biometricAnalysisCount || cloudP.biometricProfile?.sampleCount || 0;
  const localBioSync = localP.lastBiometricSync || 0;
  const cloudBioSync = cloudP.lastBiometricSync || 0;

  const useCloudBio =
    (!localP.biometricProfile && !!cloudP.biometricProfile) ||
    (!!cloudP.biometricProfile && (cloudBioCount > localBioCount || (cloudBioCount === localBioCount && cloudBioSync > localBioSync)));

  const bestBio = useCloudBio ? cloudP.biometricProfile : localP.biometricProfile;

  // Merge per-photo biometric index & user-pinned master anchor flags keyed by fingerprint
  const olderIndex = older.photoIndex || {};
  const newerIndex = newer.photoIndex || {};
  const mergedPhotoIndex: NonNullable<CharacterPersona['photoIndex']> = { ...olderIndex };
  for (const [fp, meta] of Object.entries(newerIndex)) {
    const prev = mergedPhotoIndex[fp];
    mergedPhotoIndex[fp] = prev
      ? {
          ...prev,
          ...meta,
          isPinned: meta.isPinned ?? prev.isPinned,
          faceBox: meta.faceBox || prev.faceBox
        }
      : meta;
  }

  const merged: CharacterPersona = {
    ...older,
    ...newer,
    photos: combinedPhotos,
    photoIndex: Object.keys(mergedPhotoIndex).length > 0 ? mergedPhotoIndex : undefined,
    lockMode: newer.lockMode || older.lockMode || 'face_only',
    avatarImage: newer.avatarImage || older.avatarImage || combinedPhotos[0],
    biometricProfile: bestBio,
    biometricAnalysisCount: Math.max(localBioCount, cloudBioCount),
    biometricConfidence: Math.max(localP.biometricConfidence || 0, cloudP.biometricConfidence || 0),
    lastBiometricSync: Math.max(localBioSync, cloudBioSync),
    createdAt: Math.min(localP.createdAt || Date.now(), cloudP.createdAt || Date.now()),
    updatedAt: Math.max(localTime, cloudTime)
  };

  const changedLocally =
    cloudIsNewer ||
    combinedPhotos.length > (localP.photos?.length || 0) ||
    (!localP.biometricProfile && !!cloudP.biometricProfile);

  return { merged, changedLocally };
}

/**
 * Returns the timestamp of the last successful Google Drive vault sync
 */
export function getVaultLastSyncedAt(): number | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem(STORAGE_KEY_LAST_VAULT_SYNC);
  return raw ? parseInt(raw, 10) : null;
}

/**
 * Exports all character models and their synthesized biometric profiles to a downloadable JSON file.
 * Enables 100% offline, cross-machine migration.
 */
export async function exportCharacterVaultToJson(): Promise<void> {
  if (typeof window === 'undefined') return;

  const personas = await ensurePersonasLoaded();
  const payload = {
    app: `NKI Studio Imagen v${APP_VERSION}`,
    format: 'CharacterModelVault_BiometricCore',
    version: APP_VERSION,
    exportedAt: Date.now(),
    exportedAtFormatted: new Date().toLocaleString('vi-VN'),
    totalCharacters: personas.length,
    characters: personas,
    deletedTombstones: getDeletedPersonaTombstones()
  };

  const jsonString = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `nki_character_vault_backup_${dateStr}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Imports a Character Model Vault JSON backup file and merges models and biometric profiles
 * into the local database without overwriting or duplicating unnecessarily.
 */
export async function importCharacterVaultFromJson(file: File): Promise<VaultSyncResult> {
  const localList = await ensurePersonasLoaded();

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc tệp sao lưu.'));
    reader.onload = async (e) => {
      try {
        const text = e.target?.result as string;
        if (!text) throw new Error('Tệp rỗng.');
        const parsed = JSON.parse(text);

        let incomingPersonas: CharacterPersona[] = [];
        if (Array.isArray(parsed)) {
          incomingPersonas = parsed;
        } else if (parsed && Array.isArray(parsed.characters)) {
          incomingPersonas = parsed.characters;
        } else if (parsed && Array.isArray(parsed.personas)) {
          incomingPersonas = parsed.personas;
        } else {
          throw new Error('Định dạng tệp sao lưu kho mẫu không hợp lệ.');
        }

        const tombstones = mergeDeletedPersonaTombstones(parsed?.deletedTombstones);
        const mergedMap = new Map<string, CharacterPersona>();
        localList.forEach(p => {
          if (!isDeletedByTombstone(p, tombstones)) {
            mergedMap.set(p.id, p);
          }
        });

        let added = 0;
        let updated = 0;

        for (const inc of incomingPersonas) {
          if (!inc || !inc.id || !inc.name) continue;
          if (isDeletedByTombstone(inc, tombstones)) continue;

          if (mergedMap.has(inc.id)) {
            const existing = mergedMap.get(inc.id)!;
            const { merged, changedLocally } = mergeTwoPersonas(existing, inc);
            mergedMap.set(inc.id, merged);
            if (changedLocally) updated++;
          } else {
            mergedMap.set(inc.id, {
              ...inc,
              updatedAt: inc.updatedAt || inc.createdAt || Date.now()
            });
            added++;
          }
        }

        const finalList = Array.from(mergedMap.values());
        await replaceAllCharacterPersonas(finalList);

        // Push merged list to Drive in background if connected
        const token = getAccessToken();
        if (token) {
          syncCharacterVaultWithGoogleDrive(token).catch(console.warn);
        }

        resolve({
          success: true,
          total: finalList.length,
          added,
          updated,
          message: `Đã nạp thành công! Thêm mới: ${added}, Cập nhật: ${updated}, Tổng cộng: ${finalList.length} người mẫu.`
        });
      } catch (err: any) {
        reject(err);
      }
    };
    reader.readAsText(file);
  });
}

async function performCharacterVaultDriveSync(token: string): Promise<VaultSyncResult> {
  // 1. Ensure full IndexedDB personas (including multi-photo albums) are loaded in RAM first
  const localList = await ensurePersonasLoaded();

  // 2. Get or create the dedicated cloud backup folder on Google Drive
  const folderId = await executeWithExponentialBackoff(() =>
    getOrCreateFolder(token, DRIVE_VAULT_FOLDER_NAME)
  );
  if (!folderId) {
    throw new Error('Không thể khởi tạo thư mục đồng bộ NKI trên Google Drive.');
  }

  // 3. Locate existing sync file (check dedicated folder first, then anywhere on Drive as fallback)
  let existingFileId = await executeWithExponentialBackoff(() =>
    getFileIdByName(token, DRIVE_VAULT_FILE_NAME, folderId)
  );
  if (!existingFileId) {
    existingFileId = await executeWithExponentialBackoff(() =>
      getFileIdByName(token, DRIVE_VAULT_FILE_NAME)
    );
  }

  let tombstones = getDeletedPersonaTombstones();
  let cloudPersonas: CharacterPersona[] = [];

  if (existingFileId) {
    try {
      const cloudContent = await executeWithExponentialBackoff(() =>
        downloadDriveFileAsText(token, existingFileId!)
      );
      if (cloudContent && cloudContent.trim()) {
        const cloudData = JSON.parse(cloudContent);
        if (cloudData && typeof cloudData === 'object' && cloudData.deletedTombstones) {
          tombstones = mergeDeletedPersonaTombstones(cloudData.deletedTombstones);
        }
        cloudPersonas = Array.isArray(cloudData)
          ? cloudData
          : (cloudData.characters || cloudData.personas || []);
      }
    } catch (readErr) {
      console.warn('[VaultSyncService] Lỗi khi đọc file cloud, sẽ đồng bộ lại từ bản local:', readErr);
    }
  }

  const mergedMap = new Map<string, CharacterPersona>();
  localList.forEach(p => {
    if (p && p.id && !isDeletedByTombstone(p, tombstones)) {
      mergedMap.set(p.id, p);
    }
  });

  let addedFromCloud = 0;
  let updatedFromCloud = 0;

  for (const cloudP of cloudPersonas) {
    if (!cloudP || !cloudP.id || !cloudP.name) continue;
    if (isDeletedByTombstone(cloudP, tombstones)) continue;

    if (mergedMap.has(cloudP.id)) {
      const localP = mergedMap.get(cloudP.id)!;
      const { merged, changedLocally } = mergeTwoPersonas(localP, cloudP);
      mergedMap.set(cloudP.id, merged);
      if (changedLocally) {
        updatedFromCloud++;
      }
    } else {
      mergedMap.set(cloudP.id, {
        ...cloudP,
        updatedAt: cloudP.updatedAt || cloudP.createdAt || Date.now()
      });
      addedFromCloud++;
    }
  }

  // Sort newest updated/created custom characters ahead of default starter templates
  const starterIds = new Set(['persona_kaelen_01', 'persona_elena_02']);
  const finalList = Array.from(mergedMap.values()).sort((a, b) => {
    const aStarter = starterIds.has(a.id) ? 1 : 0;
    const bStarter = starterIds.has(b.id) ? 1 : 0;
    if (aStarter !== bStarter) return aStarter - bStarter;
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
  });

  // 4. Atomically update RAM cache + IndexedDB + localStorage so getCharacterPersonas() reflects synced items immediately
  await replaceAllCharacterPersonas(finalList);

  // 5. Upload / Update merged JSON back to Google Drive (with correct parameter order!)
  const payload = {
    app: `NKI Studio Imagen v${APP_VERSION}`,
    format: 'CharacterModelVault_BiometricCore',
    version: APP_VERSION,
    syncedAt: Date.now(),
    syncedAtFormatted: new Date().toLocaleString('vi-VN'),
    totalCharacters: finalList.length,
    characters: finalList,
    deletedTombstones: tombstones
  };

  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });

  let driveFileId = existingFileId;
  if (existingFileId) {
    await executeWithExponentialBackoff(() =>
      updateFileContentInDrive(token, existingFileId!, blob, 'application/json')
    );
  } else {
    // Signature: uploadFileToDrive(accessToken, filename, blob, mimeType, folderId)
    const uploadRes = await executeWithExponentialBackoff(() =>
      uploadFileToDrive(token, DRIVE_VAULT_FILE_NAME, blob, 'application/json', folderId)
    );
    driveFileId = uploadRes.id;
  }

  // 6. Record sync timestamp and notify all open views
  const now = Date.now();
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY_LAST_VAULT_SYNC, now.toString());
    window.dispatchEvent(new CustomEvent('nki_personas_updated', { detail: finalList }));
    window.dispatchEvent(new CustomEvent('nki_vault_synced', { detail: { lastSyncedAt: now, total: finalList.length, added: addedFromCloud, updated: updatedFromCloud } }));
  }

  return {
    success: true,
    total: finalList.length,
    added: addedFromCloud,
    updated: updatedFromCloud,
    cloudFileId: driveFileId || undefined,
    lastSyncedAt: now,
    message: `Đã đồng bộ Google Drive! (Tổng: ${finalList.length} nhân vật mẫu · Nhận mới: +${addedFromCloud}, Cập nhật: ${updatedFromCloud})`
  };
}

/**
 * Bi-directional Cloud Synchronization of Character Vault & Biometric Profiles with Google Drive.
 * Coalesces concurrent calls safely so rapid edits never corrupt or race on Google Drive.
 */
export async function syncCharacterVaultWithGoogleDrive(customToken?: string): Promise<VaultSyncResult> {
  const token = customToken || getAccessToken();
  if (!token) {
    throw new Error('Chưa kết nối Google Drive. Vui lòng kết nối tài khoản Google Drive để kích hoạt đồng bộ đám mây.');
  }

  if (activeVaultSyncPromise) {
    pendingFollowUpSync = true;
    return activeVaultSyncPromise;
  }

  activeVaultSyncPromise = (async () => {
    try {
      let result = await performCharacterVaultDriveSync(token);
      while (pendingFollowUpSync) {
        pendingFollowUpSync = false;
        const freshToken = getAccessToken() || token;
        result = await performCharacterVaultDriveSync(freshToken);
      }
      return result;
    } finally {
      activeVaultSyncPromise = null;
      pendingFollowUpSync = false;
    }
  })();

  return activeVaultSyncPromise;
}

// Automatically schedule background Drive sync whenever any persona is created, edited, deleted, or has photos added
if (typeof window !== 'undefined') {
  window.addEventListener('nki_persona_mutated', () => {
    const token = getAccessToken();
    if (!token) return;
    if (autoMutationDebounceTimer) {
      clearTimeout(autoMutationDebounceTimer);
    }
    autoMutationDebounceTimer = setTimeout(() => {
      const activeToken = getAccessToken();
      if (activeToken) {
        syncCharacterVaultWithGoogleDrive(activeToken).catch((err) => {
          console.warn('[VaultSyncService] Auto-sync after persona change note:', err);
        });
      }
    }, 1500);
  });
}
