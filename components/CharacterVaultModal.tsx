import React, { useState, useEffect, useRef } from 'react';
import { CharacterPersona, BiometricProfile, BiometricAngleTag, BiometricFramingTag } from '../types';
import {
  getCharacterPersonas,
  ensurePersonasLoaded,
  saveCharacterPersona,
  deleteCharacterPersona,
  getActivePersonaId,
  setActivePersonaId,
  setConsistencyLockEnabled,
  addPhotoToPersona,
  addPhotosToPersona,
  updatePersonaDetails,
  removePhotoFromPersona,
  setPersonaAvatarPhoto,
  togglePinPersonaPhoto,
  upsertPersonaPhotoMeta,
  analyzeModelFaceTraits,
  compressFileToBase64
} from '../services/consistencyService';
import {
  synthesizeMultiPhotoBiometrics,
  getImageFingerprint,
  BIOMETRIC_ANGLE_LABELS,
  SYNTHETIC_ANCHOR_PRESETS,
  SyntheticAnchorPreset,
  generateSyntheticBiometricAnchor
} from '../services/biometricCoreService';
import {
  exportCharacterVaultToJson,
  importCharacterVaultFromJson,
  syncCharacterVaultWithGoogleDrive,
  getVaultLastSyncedAt
} from '../services/vaultSyncService';
import { getAccessToken } from '../services/googleService';
import { ensureCamouflagedOutput, alignFileNameWithImageMime } from '../services/antiAiCamouflageService';

interface CharacterVaultModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAsBiometricCore?: (imageUrl: string, persona: CharacterPersona) => void;
  initialUploadFile?: File | null;
}

export const CharacterVaultModal: React.FC<CharacterVaultModalProps> = ({
  isOpen,
  onClose,
  onSelectAsBiometricCore,
  initialUploadFile
}) => {
  const [personas, setPersonas] = useState<CharacterPersona[]>([]);
  const [selectedPersonaId, setSelectedPersonaId] = useState<string | null>(null);
  const [activePersonaId, setActivePersonaIdState] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [genderFilter, setGenderFilter] = useState<'all' | 'Female' | 'Male'>('all');

  // Multi-Photo Biometric Synthesis & Consensus State
  const [isSynthesizingBiometrics, setIsSynthesizingBiometrics] = useState(false);
  const [synthesizeStatusText, setSynthesizeStatusText] = useState('');

  // Cross-Device Cloud Sync & Backup State
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [syncStatusMessage, setSyncStatusMessage] = useState<string | null>(null);
  const [lastSyncedAtState, setLastSyncedAtState] = useState<number | null>(() => getVaultLastSyncedAt());
  const importInputRef = useRef<HTMLInputElement>(null);

  // New Character Creation State
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);
  const [newPersona, setNewPersona] = useState<Partial<CharacterPersona>>({
    name: '',
    gender: 'Female',
    ageRange: '20-25 tuổi',
    bodyType: 'Thon thả chuẩn người mẫu (Slim Runway)',
    faceFeatures: '',
    hairStyle: '',
    signatureOutfit: '',
    colorPalette: 'Muted charcoal, ivory silk, champagne gold',
    photos: []
  });

  // Selected Persona Edit State
  const [isEditingSelected, setIsEditingSelected] = useState(false);
  const [editingPersonaData, setEditingPersonaData] = useState<Partial<CharacterPersona>>({});
  const [isAnalyzingEditAi, setIsAnalyzingEditAi] = useState(false);

  // Upload Photos to Selected Persona State
  const [isUploadingPhotos, setIsUploadingPhotos] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState('');
  const [isDraggingPhotos, setIsDraggingPhotos] = useState(false);

  // Biometric Core v2.0: Right-Column Sub-Tab, Album Angle Filter & Synthetic Angle/Pose Studio State
  const [dossierTab, setDossierTab] = useState<'dossier' | 'angle_studio'>('dossier');
  const [albumFilter, setAlbumFilter] = useState<'all' | 'pinned' | 'front' | 'oblique' | 'profile' | 'body'>('all');
  const [selectedAnchorPresetId, setSelectedAnchorPresetId] = useState<string>('head_front_id');
  const [customAnchorRequest, setCustomAnchorRequest] = useState<string>('');
  const [anchorEngineModel, setAnchorEngineModel] = useState<string>('gemini-nano-banana-2.1');
  const [isGeneratingAnchor, setIsGeneratingAnchor] = useState<boolean>(false);
  const [generatedCandidates, setGeneratedCandidates] = useState<
    Array<{
      id: string;
      dataUrl: string;
      label: string;
      angleTag: BiometricAngleTag;
      framing: BiometricFramingTag;
      pinnedToAlbum?: boolean;
    }>
  >([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const addPhotoInputRef = useRef<HTMLInputElement>(null);

  const loadData = () => {
    const list = getCharacterPersonas();
    setPersonas(list);
    const active = getActivePersonaId();
    setActivePersonaIdState(active);
    if (!selectedPersonaId && list.length > 0) {
      setSelectedPersonaId(active || list[0].id);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    loadData();

    let isMounted = true;
    // 1. Hydrate full IndexedDB personas (including multi-photo albums)
    ensurePersonasLoaded().then((loadedList) => {
      if (!isMounted) return;
      setPersonas(loadedList);
      const active = getActivePersonaId();
      setActivePersonaIdState(active);
      if (!selectedPersonaId && loadedList.length > 0) {
        setSelectedPersonaId(active || loadedList[0].id);
      }
    });

    // 2. Auto-pull & merge latest characters from Google Drive across devices on modal open
    const token = getAccessToken();
    if (token) {
      setIsSyncingDrive(true);
      syncCharacterVaultWithGoogleDrive(token)
        .then((res) => {
          if (!isMounted) return;
          setLastSyncedAtState(res.lastSyncedAt || Date.now());
          loadData();
          if ((res.added && res.added > 0) || (res.updated && res.updated > 0)) {
            setSyncStatusMessage(res.message);
            setTimeout(() => {
              if (isMounted) setSyncStatusMessage(null);
            }, 4500);
          }
        })
        .catch((err) => {
          console.warn('[CharacterVaultModal] Auto-sync on open note:', err);
        })
        .finally(() => {
          if (isMounted) setIsSyncingDrive(false);
        });
    }

    const handleVaultUpdate = () => {
      loadData();
      setLastSyncedAtState(getVaultLastSyncedAt());
    };

    window.addEventListener('nki_personas_updated', handleVaultUpdate);
    window.addEventListener('nki_vault_synced', handleVaultUpdate);

    return () => {
      isMounted = false;
      window.removeEventListener('nki_personas_updated', handleVaultUpdate);
      window.removeEventListener('nki_vault_synced', handleVaultUpdate);
    };
  }, [isOpen]);

  // Handle initial upload file passed in from Biometric Core
  useEffect(() => {
    if (isOpen && initialUploadFile) {
      compressFileToBase64(initialUploadFile).then(compressed => {
        if (compressed) {
          setIsCreatingNew(true);
          setIsEditingSelected(false);
          setNewPersona(prev => ({
            ...prev,
            avatarImage: compressed,
            photos: [compressed]
          }));
          triggerAiAnalysis(compressed);
        }
      }).catch(err => {
        console.error('Lỗi nén ảnh mẫu ban đầu:', err);
      });
    }
  }, [isOpen, initialUploadFile]);

  if (!isOpen) return null;

  const selectedPersona = personas.find(p => p.id === selectedPersonaId) || personas[0];

  const filteredPersonas = personas.filter(p => {
    const matchSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.faceFeatures.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.bodyType && p.bodyType.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchGender = genderFilter === 'all' || p.gender.toLowerCase() === genderFilter.toLowerCase();
    return matchSearch && matchGender;
  });

  const handleSelectCore = (photoUrl?: string) => {
    if (!selectedPersona) return;
    const chosenImage = photoUrl || selectedPersona.avatarImage || (selectedPersona.photos && selectedPersona.photos[0]);
    if (chosenImage && onSelectAsBiometricCore) {
      onSelectAsBiometricCore(chosenImage, selectedPersona);
      onClose();
    }
  };

  const handleToggleActiveLock = (persona: CharacterPersona) => {
    if (activePersonaId === persona.id) {
      setActivePersonaId(null);
      setConsistencyLockEnabled(false);
      setActivePersonaIdState(null);
      window.dispatchEvent(new CustomEvent('nki_select_biometric_persona', { detail: { persona: null } }));
    } else {
      setActivePersonaId(persona.id);
      setConsistencyLockEnabled(true);
      setActivePersonaIdState(persona.id);
      window.dispatchEvent(new CustomEvent('nki_select_biometric_persona', { detail: { persona } }));
    }
    loadData();
  };

  const handleGenerateAngleCandidate = async (overridePreset?: SyntheticAnchorPreset) => {
    if (!selectedPersona) return;
    const presetToUse =
      overridePreset || SYNTHETIC_ANCHOR_PRESETS.find(p => p.id === selectedAnchorPresetId);
    if (!presetToUse && !customAnchorRequest.trim()) {
      alert('Vui lòng chọn một góc mẫu hoặc nhập yêu cầu góc mặt / dáng đứng.');
      return;
    }

    try {
      setIsGeneratingAnchor(true);
      const res = await generateSyntheticBiometricAnchor({
        persona: selectedPersona,
        preset: presetToUse,
        customRequest: customAnchorRequest.trim() || undefined,
        model: anchorEngineModel
      });

      setGeneratedCandidates(prev => [
        {
          id: `cand_${Date.now()}`,
          dataUrl: res.imageDataUrl,
          label: presetToUse ? presetToUse.label : (customAnchorRequest.trim() || 'Góc tùy chỉnh'),
          angleTag: res.angleTag,
          framing: res.framing,
          pinnedToAlbum: false
        },
        ...prev
      ]);
    } catch (err: any) {
      console.error('Lỗi tạo ảnh góc chuẩn:', err);
      alert('Không thể tạo ảnh góc chuẩn: ' + (err?.message || err));
    } finally {
      setIsGeneratingAnchor(false);
    }
  };

  const handleDownloadAngleCandidate = async (dataUrl: string, rawFileName: string) => {
    const cleanUrl = await ensureCamouflagedOutput(dataUrl);
    const finalName = alignFileNameWithImageMime(rawFileName, cleanUrl);
    const link = document.createElement('a');
    link.href = cleanUrl;
    link.download = finalName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePinCandidateToAlbum = (candId: string) => {
    if (!selectedPersona) return;
    const cand = generatedCandidates.find(c => c.id === candId);
    if (!cand || cand.pinnedToAlbum) return;

    const fp = getImageFingerprint(cand.dataUrl);
    addPhotoToPersona(selectedPersona.id, cand.dataUrl);
    upsertPersonaPhotoMeta(selectedPersona.id, {
      [fp]: {
        fingerprint: fp,
        angle: cand.angleTag,
        framing: cand.framing,
        cleanScore: 98,
        isPinned: true,
        isSynthetic: true,
        label: cand.label,
        indexedAt: Date.now()
      }
    });

    setGeneratedCandidates(prev =>
      prev.map(c => (c.id === candId ? { ...c, pinnedToAlbum: true } : c))
    );
    setPersonas(getCharacterPersonas());

    const token = getAccessToken();
    if (token) {
      syncCharacterVaultWithGoogleDrive(token)
        .then(res => setLastSyncedAtState(res.lastSyncedAt || Date.now()))
        .catch(console.warn);
    }
  };

  const handleDeletePersona = (id: string) => {
    if (confirm('Bạn có chắc chắn muốn xóa nhân vật mẫu này khỏi kho data?')) {
      const updated = deleteCharacterPersona(id);
      setPersonas(updated);
      if (selectedPersonaId === id) {
        setSelectedPersonaId(updated[0]?.id || null);
      }
      setIsEditingSelected(false);
    }
  };

  // Start editing selected persona
  const handleStartEditing = () => {
    if (!selectedPersona) return;
    setEditingPersonaData({
      name: selectedPersona.name,
      gender: selectedPersona.gender || 'Female',
      ageRange: selectedPersona.ageRange || '',
      bodyType: selectedPersona.bodyType || '',
      faceFeatures: selectedPersona.faceFeatures || '',
      hairStyle: selectedPersona.hairStyle || '',
      signatureOutfit: selectedPersona.signatureOutfit || '',
      colorPalette: selectedPersona.colorPalette || '',
    });
    setIsEditingSelected(true);
  };

  // Save changes to selected persona
  const handleSaveEdit = () => {
    if (!selectedPersona) return;
    if (!editingPersonaData.name?.trim()) {
      alert('Vui lòng nhập tên người mẫu.');
      return;
    }

    try {
      updatePersonaDetails(selectedPersona.id, editingPersonaData);
      const updatedList = getCharacterPersonas();
      setPersonas(updatedList);
      setIsEditingSelected(false);
    } catch (err: any) {
      console.error('Lỗi khi lưu thông tin:', err);
      alert('Không thể cập nhật thông tin: ' + (err?.message || err));
    }
  };

  // Trigger AI trait scan on selected persona avatar during edit
  const handleTriggerEditAiAnalysis = async () => {
    if (!selectedPersona) return;
    const photo = selectedPersona.avatarImage || (selectedPersona.photos && selectedPersona.photos[0]);
    if (!photo) {
      alert('Nhân vật mẫu chưa có ảnh để AI phân tích.');
      return;
    }
    try {
      setIsAnalyzingEditAi(true);
      const traits = await analyzeModelFaceTraits(photo);
      setEditingPersonaData(prev => ({
        ...prev,
        ...traits,
        name: prev.name || traits.name || selectedPersona.name
      }));
    } catch (err) {
      console.error('Lỗi phân tích AI khi chỉnh sửa:', err);
      alert('Không thể phân tích AI ảnh mẫu.');
    } finally {
      setIsAnalyzingEditAi(false);
    }
  };

  // Process & upload multiple files to selected persona safely with client-side compression
  const processAndUploadFiles = async (files: File[]) => {
    if (!selectedPersona || files.length === 0) return;
    setIsUploadingPhotos(true);
    setUploadStatusText(`Đang nén & tối ưu ${files.length} ảnh...`);
    try {
      const compressedList: string[] = [];
      for (let i = 0; i < files.length; i++) {
        setUploadStatusText(`Đang tối ưu ảnh ${i + 1}/${files.length}...`);
        const base64 = await compressFileToBase64(files[i]);
        if (base64) compressedList.push(base64);
      }
      if (compressedList.length > 0) {
        setUploadStatusText(`Đang lưu vào album của ${selectedPersona.name}...`);
        addPhotosToPersona(selectedPersona.id, compressedList);
        const updatedList = getCharacterPersonas();
        setPersonas(updatedList);
      }
    } catch (err: any) {
      console.error('Lỗi upload ảnh vào model:', err);
      alert('Không thể thêm ảnh vào album: ' + (err?.message || err));
    } finally {
      setIsUploadingPhotos(false);
      setUploadStatusText('');
      if (addPhotoInputRef.current) {
        addPhotoInputRef.current.value = '';
      }
    }
  };

  const handleAddPhotosToSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    processAndUploadFiles(Array.from(files));
  };

  const handleDropPhotos = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingPhotos(false);
    if (!selectedPersona) return;
    const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'));
    if (files.length > 0) {
      processAndUploadFiles(files);
    }
  };

  // Multi-Photo Biometric Consensus Synthesis for an existing model
  const handleSynthesizeMultiPhoto = async (targetPersona?: CharacterPersona) => {
    const persona = targetPersona || selectedPersona;
    if (!persona) return;
    const photos = persona.photos || (persona.avatarImage ? [persona.avatarImage] : []);
    if (photos.length === 0) {
      alert('Vui lòng thêm ít nhất 1 ảnh vào album của người mẫu để đúc kết số liệu.');
      return;
    }

    try {
      setIsSynthesizingBiometrics(true);
      setSynthesizeStatusText(`Đang lập chỉ mục lưới tiết kiệm token cho ${photos.length} ảnh...`);

      const result = await synthesizeMultiPhotoBiometrics(
        photos,
        persona.name,
        persona.photoIndex,
        (progressMsg) => setSynthesizeStatusText(progressMsg)
      );
      
      const updatedPersona: CharacterPersona = {
        ...persona,
        ...result.personaTraits,
        photoIndex: result.photoIndex,
        biometricProfile: result.biometricProfile,
        biometricAnalysisCount: result.sampleCount,
        biometricConfidence: result.confidenceScore,
        lastBiometricSync: Date.now(),
        updatedAt: Date.now()
      };

      saveCharacterPersona(updatedPersona);
      const updatedList = getCharacterPersonas();
      setPersonas(updatedList);
      
      // Auto-sync with Google Drive if connected in background
      const token = getAccessToken();
      if (token) {
        syncCharacterVaultWithGoogleDrive(token)
          .then(res => setLastSyncedAtState(res.lastSyncedAt || Date.now()))
          .catch(console.warn);
      }
    } catch (err: any) {
      console.error('Lỗi khi đúc kết Biometric:', err);
      alert('Không thể đúc kết số liệu Biometric: ' + (err?.message || err));
    } finally {
      setIsSynthesizingBiometrics(false);
      setSynthesizeStatusText('');
    }
  };

  // Google Drive Cloud Sync Handler
  const handleSyncDrive = async () => {
    const token = getAccessToken();
    if (!token) {
      alert('Chưa kết nối Google Drive. Vui lòng kết nối tài khoản Google Drive ở thanh điều hướng trước khi đồng bộ.');
      return;
    }

    try {
      setIsSyncingDrive(true);
      setSyncStatusMessage('Đang kết nối & đồng bộ với Google Drive...');
      const res = await syncCharacterVaultWithGoogleDrive(token);
      setLastSyncedAtState(res.lastSyncedAt || Date.now());
      setSyncStatusMessage(res.message);
      const updatedList = getCharacterPersonas();
      setPersonas(updatedList);
      setTimeout(() => setSyncStatusMessage(null), 5000);
    } catch (err: any) {
      console.error('Lỗi đồng bộ Google Drive:', err);
      alert('Lỗi đồng bộ Google Drive: ' + (err?.message || err));
      setSyncStatusMessage(null);
    } finally {
      setIsSyncingDrive(false);
    }
  };

  // Export Character Vault to JSON File (Cross-Machine Migration)
  const handleExportVault = () => {
    exportCharacterVaultToJson();
  };

  // Import Character Vault from JSON File
  const handleImportVault = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setIsSyncingDrive(true);
      const res = await importCharacterVaultFromJson(file);
      const updatedList = getCharacterPersonas();
      setPersonas(updatedList);
      if (updatedList.length > 0 && !selectedPersonaId) {
        setSelectedPersonaId(updatedList[0].id);
      }
      alert(res.message);
    } catch (err: any) {
      alert('Không thể nạp tệp: ' + (err?.message || err));
    } finally {
      setIsSyncingDrive(false);
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  // Multi-Photo AI Analysis for New Model Creation
  const triggerAiAnalysis = async (photos: string[] | string) => {
    const photoList = Array.isArray(photos) ? photos : [photos];
    if (photoList.length === 0) return;

    try {
      setIsAnalyzingAi(true);
      if (photoList.length > 1) {
        const synthesis = await synthesizeMultiPhotoBiometrics(photoList, newPersona.name);
        setNewPersona(prev => ({
          ...prev,
          ...synthesis.personaTraits,
          name: synthesis.personaTraits.name || prev.name || 'Model ' + (personas.length + 1),
          photos: photoList,
          avatarImage: prev.avatarImage || photoList[0],
          biometricProfile: synthesis.biometricProfile,
          biometricAnalysisCount: synthesis.sampleCount,
          biometricConfidence: synthesis.confidenceScore,
          lastBiometricSync: Date.now()
        }));
      } else {
        const traits = await analyzeModelFaceTraits(photoList[0]);
        setNewPersona(prev => ({
          ...prev,
          ...traits,
          name: traits.name || prev.name || 'Model ' + (personas.length + 1),
          photos: prev.photos?.length ? prev.photos : [photoList[0]],
          avatarImage: prev.avatarImage || photoList[0]
        }));
      }
    } catch (err) {
      console.error('Lỗi phân tích AI:', err);
    } finally {
      setIsAnalyzingAi(false);
    }
  };

  const handleSaveNewPersona = () => {
    if (!newPersona.name?.trim()) {
      alert('Vui lòng nhập tên nhân vật mẫu.');
      return;
    }

    try {
      const created: CharacterPersona = {
        id: `persona_${Date.now()}`,
        name: newPersona.name.trim(),
        gender: newPersona.gender || 'Female',
        ageRange: newPersona.ageRange || '20-25 tuổi',
        bodyType: newPersona.bodyType || 'Thon thả',
        faceFeatures: newPersona.faceFeatures || 'Nét mặt thanh tú tự nhiên',
        hairStyle: newPersona.hairStyle || 'Tóc đen mượt tự nhiên',
        signatureOutfit: newPersona.signatureOutfit || 'Trang phục thanh lịch hiện đại',
        colorPalette: newPersona.colorPalette || 'Muted tones',
        avatarImage: newPersona.avatarImage,
        photos: newPersona.photos || (newPersona.avatarImage ? [newPersona.avatarImage] : []),
        biometricProfile: newPersona.biometricProfile,
        biometricAnalysisCount: newPersona.biometricAnalysisCount,
        biometricConfidence: newPersona.biometricConfidence,
        lastBiometricSync: newPersona.lastBiometricSync,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isActive: false
      };

      saveCharacterPersona(created);
      const updated = getCharacterPersonas();
      setPersonas(updated);
      setSelectedPersonaId(created.id);
      setIsCreatingNew(false);
      setIsEditingSelected(false);
      setNewPersona({
        name: '',
        gender: 'Female',
        ageRange: '20-25 tuổi',
        bodyType: 'Thon thả chuẩn người mẫu (Slim Runway)',
        faceFeatures: '',
        hairStyle: '',
        signatureOutfit: '',
        colorPalette: 'Muted charcoal, ivory silk',
        photos: []
      });
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      // Auto-sync with Google Drive if connected
      const token = getAccessToken();
      if (token) {
        syncCharacterVaultWithGoogleDrive(token)
          .then(res => setLastSyncedAtState(res.lastSyncedAt || Date.now()))
          .catch(console.warn);
      }
    } catch (err: any) {
      console.error('Lỗi khi lưu nhân vật mới:', err);
      alert('Không thể lưu nhân vật mẫu: ' + (err?.message || err));
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-2xl p-4 animate-in fade-in duration-200">
      <div 
        className="w-full max-w-5xl h-[90vh] bg-slate-900/95 border border-white/20 rounded-[32px] shadow-[0_30px_90px_rgba(0,0,0,0.85)] backdrop-blur-3xl overflow-hidden flex flex-col text-left"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="px-6 py-4 border-b border-white/10 bg-white/[0.02] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary-500/15 border border-primary-500/35 flex items-center justify-center text-primary-300">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <circle cx="12" cy="8" r="3.5" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M5.5 20a6.5 6.5 0 0113 0" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-white tracking-wider uppercase">
                  Kho Data Nhân Vật Mẫu & Biometric Core
                </h2>
                <span className="text-[10px] bg-primary-500/15 text-primary-300 font-mono px-2 py-0.5 rounded border border-primary-500/30 font-semibold">
                  {personas.length} Models
                </span>
              </div>
              <p className="text-[11px] text-white/50">
                Lưu trữ hồ sơ vóc dáng, diện mạo và album ảnh mẫu phục vụ đồng nhất nhân vật Biometric Core
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Cloud Sync & File Transfer Actions */}
            <div className="flex items-center gap-1 bg-[#121215] p-1 rounded-lg border border-white/10">
              <button
                type="button"
                onClick={handleSyncDrive}
                disabled={isSyncingDrive}
                className="px-2.5 py-1.5 rounded-md bg-[#1A1A1F] hover:bg-[#222228] text-zinc-200 border border-white/10 text-[11px] font-medium transition-colors flex items-center gap-1.5 disabled:opacity-50"
                title={lastSyncedAtState ? `Lần đồng bộ Drive gần nhất: ${new Date(lastSyncedAtState).toLocaleString('vi-VN')}` : 'Đồng bộ toàn bộ kho mẫu và dữ liệu Biometric lên Google Drive'}
              >
                {isSyncingDrive ? (
                  <div className="w-3 h-3 rounded-full border border-primary-300 border-t-transparent animate-spin" />
                ) : (
                  <svg className="w-3.5 h-3.5 text-primary-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z" />
                  </svg>
                )}
                <span>Đồng Bộ Drive</span>
                {lastSyncedAtState && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                )}
              </button>

              <button
                type="button"
                onClick={handleExportVault}
                className="px-2.5 py-1.5 rounded-md bg-[#1A1A1F] hover:bg-[#222228] text-zinc-300 hover:text-white border border-white/10 text-[11px] font-medium transition-colors flex items-center gap-1.5"
                title="Xuất toàn bộ data kho mẫu và số liệu biometric ra tệp JSON để chuyển sang máy khác"
              >
                <svg className="w-3.5 h-3.5 opacity-75" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5-5m0 0l5 5m-5-5v12" />
                </svg>
                <span className="hidden sm:inline">Xuất Data</span>
              </button>

              <label
                className="cursor-pointer px-2.5 py-1.5 rounded-md bg-[#1A1A1F] hover:bg-[#222228] text-zinc-300 hover:text-white border border-white/10 text-[11px] font-medium transition-colors flex items-center gap-1.5"
                title="Nạp data kho mẫu từ tệp JSON của máy khác"
              >
                <svg className="w-3.5 h-3.5 opacity-75" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
                </svg>
                <span className="hidden sm:inline">Nhập Data</span>
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  ref={importInputRef}
                  onChange={handleImportVault}
                />
              </label>
            </div>

            <button
              onClick={() => setIsCreatingNew(true)}
              className="px-3.5 py-1.5 rounded-lg bg-primary-500 hover:bg-primary-400 text-[#0B0B0C] text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <span>+</span>
              <span>Thêm Nhân Vật Mới</span>
            </button>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/15 text-white/70 hover:text-white flex items-center justify-center transition-colors border border-white/10"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Sync Status Banner */}
        {syncStatusMessage && (
          <div className="px-6 py-2 bg-primary-500/12 border-b border-primary-500/30 text-primary-300 text-xs font-medium flex items-center justify-between animate-in fade-in">
            <div className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-primary-400" />
              <span>{syncStatusMessage}</span>
            </div>
            <button
              onClick={() => setSyncStatusMessage(null)}
              className="text-white/50 hover:text-white text-xs"
            >
              ✕
            </button>
          </div>
        )}

        {/* Main Body: 2 Columns */}
        <div className="flex-1 flex overflow-hidden">
          
          {/* Left Column: Character List */}
          <div className="w-80 border-r border-white/10 bg-black/30 flex flex-col">
            {/* Filter Bar */}
            <div className="p-3 border-b border-white/10 space-y-2">
              <input
                type="text"
                placeholder="Tìm kiếm người mẫu..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full glass-input rounded-lg px-3 py-1.5 text-xs text-white placeholder-white/40 focus:outline-none"
              />
              <div className="flex gap-1 text-[10px] font-semibold bg-[#121215] p-0.5 rounded-lg border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setGenderFilter('all')}
                  className={`flex-1 py-1 rounded-md border transition-colors ${
                    genderFilter === 'all'
                      ? 'bg-[#202025] text-primary-300 border-primary-500/35'
                      : 'text-zinc-400 border-transparent hover:text-white'
                  }`}
                >
                  Tất cả
                </button>
                <button
                  type="button"
                  onClick={() => setGenderFilter('Female')}
                  className={`flex-1 py-1 rounded-md border transition-colors ${
                    genderFilter === 'Female'
                      ? 'bg-[#202025] text-primary-300 border-primary-500/35'
                      : 'text-zinc-400 border-transparent hover:text-white'
                  }`}
                >
                  Nữ
                </button>
                <button
                  type="button"
                  onClick={() => setGenderFilter('Male')}
                  className={`flex-1 py-1 rounded-md border transition-colors ${
                    genderFilter === 'Male'
                      ? 'bg-[#202025] text-primary-300 border-primary-500/35'
                      : 'text-zinc-400 border-transparent hover:text-white'
                  }`}
                >
                  Nam
                </button>
              </div>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1.5 custom-scrollbar">
              {filteredPersonas.map((p) => {
                const isSelected = selectedPersona?.id === p.id;
                const isLocked = activePersonaId === p.id;
                const photoCount = p.photos ? p.photos.length : (p.avatarImage ? 1 : 0);

                return (
                  <div
                    key={p.id}
                    onClick={() => { setSelectedPersonaId(p.id); setIsCreatingNew(false); }}
                    className={`p-2.5 rounded-xl border transition-colors cursor-pointer flex items-center gap-3 ${
                      isSelected
                        ? 'bg-primary-500/15 border-primary-400/60 text-white'
                        : 'bg-white/[0.03] border-white/5 hover:bg-white/10 text-white/70'
                    }`}
                  >
                    {/* Avatar Thumbnail */}
                    <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#18181C] border border-white/15 flex-shrink-0 relative">
                      {p.avatarImage ? (
                        <img src={p.avatarImage} alt={p.name} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-sm font-mono font-semibold text-primary-300">
                          {p.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                      {isLocked && (
                        <span className="absolute top-1 right-1 w-2.5 h-2.5 bg-primary-400 rounded-full ring-2 ring-black/60" title="Đang khóa nhân vật" />
                      )}
                    </div>

                    {/* Meta */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-white truncate">{p.name}</span>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-white/60 flex-none">
                          {photoCount} ảnh
                        </span>
                      </div>
                      <div className="text-[10px] text-white/50 truncate mt-0.5">
                        {p.gender} • {p.ageRange}
                      </div>
                      {p.bodyType && (
                        <div className="text-[9px] text-primary-300/85 truncate font-mono">
                          {p.bodyType}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Column: Character Details / Creation Panel */}
          <div className="flex-1 bg-slate-900/60 p-6 overflow-y-auto custom-scrollbar flex flex-col gap-5">
            {isCreatingNew ? (
              /* CREATE / EDIT FORM */
              <div className="space-y-4 animate-in fade-in duration-200">
                <div className="flex items-center justify-between pb-3 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-primary-400" />
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                      Thêm Nhân Vật Mẫu Mới Vào Kho Data
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsCreatingNew(false)}
                    className="text-xs text-white/50 hover:text-white"
                  >
                    Hủy bỏ
                  </button>
                </div>

                {/* Initial Photo Upload & AI Scan */}
                <div className="p-4 rounded-xl bg-white/[0.03] border border-white/10 flex flex-col sm:flex-row items-center gap-4">
                  <div className="w-24 h-24 rounded-xl overflow-hidden bg-[#18181C] border border-white/15 flex-shrink-0 flex items-center justify-center relative">
                    {newPersona.avatarImage ? (
                      <img src={newPersona.avatarImage} alt="preview" className="w-full h-full object-cover" />
                    ) : (
                      <svg className="w-7 h-7 text-white/30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 8a2 2 0 012-2h2.2l1.3-1.5h7l1.3 1.5H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V8z" />
                        <circle cx="12" cy="12.5" r="3.5" />
                      </svg>
                    )}
                    {newPersona.photos && newPersona.photos.length > 1 && (
                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-primary-500 text-[#0B0B0C] font-mono text-[9px] font-bold">
                        +{newPersona.photos.length}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <label className="cursor-pointer px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white transition-colors flex items-center gap-1.5">
                        <svg className="w-3.5 h-3.5 opacity-80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5-5m0 0l5 5m-5-5v12" />
                        </svg>
                        <span>{newPersona.photos && newPersona.photos.length > 0 ? 'Thêm / Đổi Ảnh (Chọn nhiều ảnh)' : 'Tải Ảnh Mẫu (Chọn 1 hoặc nhiều ảnh)'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          ref={fileInputRef}
                          onChange={async (e) => {
                            const files = e.target.files;
                            if (files && files.length > 0) {
                              try {
                                const fileArr = Array.from(files);
                                const compressedList: string[] = [];
                                for (let i = 0; i < fileArr.length; i++) {
                                  const c = await compressFileToBase64(fileArr[i]);
                                  if (c) compressedList.push(c);
                                }
                                if (compressedList.length > 0) {
                                  const allPhotos = [...(newPersona.photos || []), ...compressedList];
                                  setNewPersona(prev => ({
                                    ...prev,
                                    avatarImage: prev.avatarImage || compressedList[0],
                                    photos: allPhotos
                                  }));
                                  triggerAiAnalysis(allPhotos);
                                }
                              } catch (err) {
                                console.error('Lỗi tối ưu ảnh mẫu:', err);
                              }
                            }
                          }}
                        />
                      </label>

                      {newPersona.photos && newPersona.photos.length > 0 && (
                        <button
                          type="button"
                          onClick={() => triggerAiAnalysis(newPersona.photos!)}
                          disabled={isAnalyzingAi}
                          className="px-3.5 py-1.5 rounded-lg bg-primary-500/15 hover:bg-primary-500/25 border border-primary-500/35 text-primary-300 text-xs font-semibold transition-colors flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {isAnalyzingAi ? (
                            <>
                              <div className="w-3 h-3 rounded-full border-2 border-primary-300 border-t-transparent animate-spin" />
                              <span>AI đang đúc kết đa ảnh ({newPersona.photos.length} ảnh)...</span>
                            </>
                          ) : (
                            <>
                              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                                <circle cx="12" cy="12" r="9" />
                                <circle cx="12" cy="12" r="3" />
                              </svg>
                              <span>{newPersona.photos.length > 1 ? `Đúc Kết Biometric Đa Ảnh (${newPersona.photos.length} ảnh)` : 'AI Quét Diện Mạo'}</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-white/50">
                      Gợi ý: Tải lên từ 2–5 ảnh chân dung ở nhiều góc độ (chính diện, góc nghiêng, ánh sáng khác nhau) để AI đúc kết nhân trắc học chuẩn xác nhất.
                    </p>

                    {/* Mini photo thumbnails preview */}
                    {newPersona.photos && newPersona.photos.length > 1 && (
                      <div className="flex items-center gap-1.5 pt-1 overflow-x-auto">
                        {newPersona.photos.map((p, idx) => (
                          <div 
                            key={idx}
                            onClick={() => setNewPersona(prev => ({ ...prev, avatarImage: p }))}
                            className={`w-9 h-9 rounded-lg overflow-hidden border cursor-pointer transition-all flex-shrink-0 ${
                              newPersona.avatarImage === p ? 'border-amber-400 ring-2 ring-amber-400/40' : 'border-white/20 opacity-70 hover:opacity-100'
                            }`}
                            title="Bấm để chọn làm ảnh đại diện"
                          >
                            <img src={p} className="w-full h-full object-cover" alt="thumb" />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Form Fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                      Tên Nhân Vật / Model:
                    </label>
                    <input
                      type="text"
                      value={newPersona.name || ''}
                      onChange={(e) => setNewPersona(p => ({ ...p, name: e.target.value }))}
                      placeholder="VD: Maya Lin, Elena Rostova..."
                      className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                      Giới Tính:
                    </label>
                    <select
                      value={newPersona.gender || 'Female'}
                      onChange={(e) => setNewPersona(p => ({ ...p, gender: e.target.value }))}
                      className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    >
                      <option value="Female">Nữ (Female)</option>
                      <option value="Male">Nam (Male)</option>
                      <option value="Non-binary">Phi nhị giới (Non-binary)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                      Độ Tuổi:
                    </label>
                    <input
                      type="text"
                      value={newPersona.ageRange || ''}
                      onChange={(e) => setNewPersona(p => ({ ...p, ageRange: e.target.value }))}
                      placeholder="VD: 22-25 tuổi, Early 20s..."
                      className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                      Vóc Dáng (Body Type):
                    </label>
                    <input
                      type="text"
                      value={newPersona.bodyType || ''}
                      onChange={(e) => setNewPersona(p => ({ ...p, bodyType: e.target.value }))}
                      placeholder="VD: Thon thả chuẩn người mẫu (Slim Runway), Khỏe khoắn..."
                      className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                    Đặc Điểm Khuôn Mặt (Face Features):
                  </label>
                  <textarea
                    rows={2}
                    value={newPersona.faceFeatures || ''}
                    onChange={(e) => setNewPersona(p => ({ ...p, faceFeatures: e.target.value }))}
                    placeholder="Góc cằm sắc nét, mắt xanh ngọc, sống mũi cao, nốt ruồi duyên..."
                    className="w-full bg-slate-950 border border-white/15 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                    Kiểu Tóc (Hair Style):
                  </label>
                  <input
                    type="text"
                    value={newPersona.hairStyle || ''}
                    onChange={(e) => setNewPersona(p => ({ ...p, hairStyle: e.target.value }))}
                    placeholder="Tóc nâu hạt dẻ uốn sóng lơi nhẹ, mái bay..."
                    className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                    Phong Cách Trang Phục & Bảng Màu Đặc Trưng:
                  </label>
                  <input
                    type="text"
                    value={newPersona.signatureOutfit || ''}
                    onChange={(e) => setNewPersona(p => ({ ...p, signatureOutfit: e.target.value }))}
                    placeholder="Áo trench coat thời thượng, lụa satin cao cấp..."
                    className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsCreatingNew(false)}
                    className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 text-xs font-semibold"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveNewPersona}
                    className="px-5 py-2 rounded-lg bg-primary-500 hover:bg-primary-400 text-[#0B0B0C] text-xs font-semibold"
                  >
                    Lưu Vào Kho Data
                  </button>
                </div>
              </div>
            ) : selectedPersona ? (
              /* SELECTED PERSONA DOSSIER & ALBUM */
              <div className="space-y-5 animate-in fade-in duration-200">
                {/* Profile Header */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-xl bg-white/[0.03] border border-white/10">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#18181C] border border-primary-500/40 flex-shrink-0">
                      {selectedPersona.avatarImage ? (
                        <img src={selectedPersona.avatarImage} alt={selectedPersona.name} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xl font-mono font-semibold text-primary-300">
                          {selectedPersona.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-white">{selectedPersona.name}</h3>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-primary-500/15 text-primary-300 border border-primary-500/30">
                          {selectedPersona.gender} • {selectedPersona.ageRange}
                        </span>
                      </div>
                      <p className="text-xs text-primary-300/85 font-medium mt-0.5">
                        {selectedPersona.bodyType || 'Vóc dáng chuẩn người mẫu'}
                      </p>
                    </div>
                  </div>

                  {/* Top Action Buttons */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {onSelectAsBiometricCore && (
                      <button
                        type="button"
                        onClick={() => handleSelectCore()}
                        className="px-4 py-2 rounded-lg bg-primary-500 hover:bg-primary-400 text-[#0B0B0C] text-xs font-semibold flex items-center gap-1.5 transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                          <circle cx="12" cy="12" r="9" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                        <span>Chọn Làm Biometric Core</span>
                      </button>
                    )}
                    {!isEditingSelected ? (
                      <button
                        type="button"
                        onClick={handleStartEditing}
                        className="px-3 py-2 rounded-lg bg-[#1A1A1F] hover:bg-[#222228] text-zinc-200 border border-white/10 text-xs font-medium transition-colors flex items-center gap-1.5"
                        title="Chỉnh sửa thông tin và diện mạo model"
                      >
                        <svg className="w-3.5 h-3.5 opacity-80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                        </svg>
                        <span>Chỉnh Sửa</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setIsEditingSelected(false)}
                        className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white/70 text-xs font-medium transition-colors"
                      >
                        ✕ Hủy Sửa
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleToggleActiveLock(selectedPersona)}
                      className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 ${
                        activePersonaId === selectedPersona.id
                          ? 'bg-primary-500/20 border-primary-400/60 text-primary-300'
                          : 'bg-[#1A1A1F] border-white/10 hover:bg-[#222228] text-zinc-300'
                      }`}
                    >
                      <svg className="w-3.5 h-3.5 opacity-85" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                        <rect x="4" y="11" width="16" height="10" rx="2" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 018 0v4" />
                      </svg>
                      <span>{activePersonaId === selectedPersona.id ? 'Đang Khóa' : 'Khóa Nhân Vật'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePersona(selectedPersona.id)}
                      className="p-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 hover:text-red-300 transition-colors"
                      title="Xóa model này"
                    >
                      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </div>
                </div>

                {/* Sub-Tab Switcher: Dossier & Album vs Biometric Angle & Pose Studio */}
                <div className="flex flex-wrap items-center justify-between gap-2 p-1.5 rounded-lg bg-[#121215] border border-white/[0.08]">
                  <div className="flex items-center gap-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setDossierTab('dossier')}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors border ${
                        dossierTab === 'dossier'
                          ? 'bg-[#202025] text-primary-300 border-primary-500/40'
                          : 'text-zinc-400 hover:text-white border-transparent'
                      }`}
                    >
                      Hồ Sơ & Album Đa Góc ({selectedPersona.photos?.length || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDossierTab('angle_studio')}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors border flex items-center gap-1.5 ${
                        dossierTab === 'angle_studio'
                          ? 'bg-[#202025] text-primary-300 border-primary-500/40'
                          : 'text-zinc-400 hover:text-white border-transparent'
                      }`}
                      title="Từ 1-3 ảnh mặt có sẵn, cho AI tạo thêm các ảnh góc mặt nghiêng, profile 90° hoặc dáng cơ thể chuẩn trên nền sạch để ghim vào kho mẫu"
                    >
                      <span>Xưởng Tạo Góc Mặt & Dáng Chuẩn</span>
                      <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-primary-500/15 text-primary-300 border border-primary-500/30">
                        AI Lab
                      </span>
                    </button>
                  </div>

                  <span className="text-[10px] font-mono text-zinc-500 px-2 hidden md:inline">
                    Eco-Token: Tự rút 4 góc mặt 1:1 (~516 tok/lần chụp)
                  </span>
                </div>

                {dossierTab === 'angle_studio' ? (
                  /* BIOMETRIC ANGLE & POSE STUDIO (BOOTSTRAP MISSING ANGLES & BODY POSES) */
                  <div className="space-y-4 animate-in fade-in duration-200">
                    <div className="p-4 rounded-xl bg-[#131316] border border-white/10 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-white/10">
                        <div>
                          <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                            Xưởng Sinh Ảnh Neo Góc Mặt & Góc Dáng Chuẩn (Studio Reference Lab)
                          </h4>
                          <p className="text-[11px] text-white/55 mt-0.5">
                            AI học từ các ảnh mặt hiện có của <strong className="text-primary-300">{selectedPersona.name}</strong> để dựng ảnh góc mặt nghiêng hoặc góc dáng toàn thân trên phông nền Studio trung tính (không ám màu trang phục cũ). Tấm nào ưng ý hãy bấm <strong>Ghim Làm Neo Chuẩn</strong>.
                          </p>
                        </div>
                        <select
                          value={anchorEngineModel}
                          onChange={(e) => setAnchorEngineModel(e.target.value)}
                          className="bg-[#1A1A1F] border border-white/15 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-200 focus:outline-none flex-shrink-0"
                          title="Chọn động cơ tạo ảnh góc chuẩn"
                        >
                          <option value="gemini-3.1-flash-lite-image">Flash 3.1 Lite (Tiết kiệm)</option>
                          <option value="gemini-3.1-flash-image">Flash 3.1 HQ</option>
                          <option value="gemini-3-pro-image">Pro 3 HQ</option>
                        </select>
                      </div>

                      {/* 1. Headshot Angle Presets */}
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                          01 · Chọn Góc Mặt Chuẩn Nền Sạch (1:1 Headshot Anchors):
                        </span>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {SYNTHETIC_ANCHOR_PRESETS.filter(p => p.category === 'headshot').map(preset => {
                            const active = selectedAnchorPresetId === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => setSelectedAnchorPresetId(preset.id)}
                                className={`p-2.5 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 ${
                                  active
                                    ? 'bg-primary-500/15 border-primary-400/60 text-primary-300 font-semibold'
                                    : 'bg-[#1A1A1F] border-white/[0.08] text-zinc-300 hover:border-white/20'
                                }`}
                              >
                                <span className="text-[11px] truncate">{preset.label}</span>
                                <span className="text-[9px] font-mono opacity-75 flex-none">
                                  {BIOMETRIC_ANGLE_LABELS[preset.angleTag]?.short}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* 2. Body & Pose Angle Presets */}
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                          02 · Chọn Góc Dáng & Tỷ Lệ Cơ Thể (3:4 Body Proportion Anchors):
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                          {SYNTHETIC_ANCHOR_PRESETS.filter(p => p.category === 'body_pose').map(preset => {
                            const active = selectedAnchorPresetId === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => setSelectedAnchorPresetId(preset.id)}
                                className={`p-2.5 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 ${
                                  active
                                    ? 'bg-primary-500/15 border-primary-400/60 text-primary-300 font-semibold'
                                    : 'bg-[#1A1A1F] border-white/[0.08] text-zinc-300 hover:border-white/20'
                                }`}
                              >
                                <span className="text-[11px] truncate">{preset.label}</span>
                                <span className="text-[9px] font-mono opacity-75 flex-none">3:4</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* 3. Custom Angle / Hair / Pose Instruction + Generate CTA */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={customAnchorRequest}
                          onChange={(e) => setCustomAnchorRequest(e.target.value)}
                          placeholder="Ghi chú thêm (tùy chọn): VD 'Tóc búi cao lộ rõ tai & xương hàm', 'Cười mỉm nhẹ', 'Cao 1m68 mảnh mai'..."
                          className="flex-1 glass-input rounded-lg px-3 py-2 text-xs text-white placeholder-white/40 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleGenerateAngleCandidate()}
                          disabled={isGeneratingAnchor || ((selectedPersona.photos?.length || 0) === 0 && !selectedPersona.avatarImage)}
                          className="px-4 py-2 rounded-lg bg-primary-500 hover:bg-primary-400 text-[#0B0B0C] text-xs font-semibold transition-colors disabled:opacity-45 whitespace-nowrap flex items-center justify-center gap-2"
                        >
                          {isGeneratingAnchor ? (
                            <>
                              <div className="w-3.5 h-3.5 rounded-full border-2 border-[#0B0B0C] border-t-transparent animate-spin" />
                              <span>Đang dựng góc chuẩn...</span>
                            </>
                          ) : (
                            <span>Tạo Ảnh Góc Này</span>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Generated Anchor Candidates Review Strip */}
                    {generatedCandidates.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-white uppercase tracking-wider">
                            Kết Quả Vừa Dựng ({generatedCandidates.length}) — Kiểm tra & Ghim tấm giống nhất vào Album
                          </span>
                          <button
                            type="button"
                            onClick={() => setGeneratedCandidates([])}
                            className="text-[11px] text-zinc-400 hover:text-white"
                          >
                            Xóa danh sách tạm
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {generatedCandidates.map(cand => (
                            <div
                              key={cand.id}
                              className="rounded-xl overflow-hidden border border-white/15 bg-[#131316] flex flex-col"
                            >
                              <div className="aspect-square bg-black/40 relative overflow-hidden">
                                <img src={cand.dataUrl} alt={cand.label} className="w-full h-full object-cover" />
                                <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 text-primary-300 font-mono text-[9px] border border-white/15">
                                  {BIOMETRIC_ANGLE_LABELS[cand.angleTag]?.short}
                                </span>
                              </div>
                              <div className="p-2.5 space-y-2">
                                <div className="text-[11px] font-semibold text-white truncate">{cand.label}</div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={cand.pinnedToAlbum}
                                    onClick={() => handlePinCandidateToAlbum(cand.id)}
                                    className={`flex-1 py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors ${
                                      cand.pinnedToAlbum
                                        ? 'bg-white/10 text-primary-300 border border-primary-500/30 cursor-default'
                                        : 'bg-primary-500 hover:bg-primary-400 text-[#0B0B0C]'
                                    }`}
                                  >
                                    {cand.pinnedToAlbum ? '✓ Đã Ghim Vào Album' : 'Ghim Làm Neo Chuẩn'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadAngleCandidate(cand.dataUrl, `${selectedPersona.name}_${cand.angleTag}.png`)}
                                    className="px-2.5 py-1.5 rounded-md bg-[#1C1C22] hover:bg-[#25252D] border border-white/10 text-[11px] text-zinc-300"
                                    title="Tải ảnh đã khử dấu AI về máy"
                                  >
                                    ↓
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                <>
                {/* EDIT MODE FORM VS DISPLAY DOSSIER */}
                {isEditingSelected ? (
                  <div className="p-4 rounded-xl bg-slate-950/80 border border-primary-500/30 space-y-4 animate-in fade-in duration-200">
                    <div className="flex items-center justify-between pb-2 border-b border-white/10">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-primary-400" />
                        <h4 className="text-xs font-bold text-primary-300 uppercase tracking-wider">
                          Chỉnh Sửa Thông Tin Model: {selectedPersona.name}
                        </h4>
                      </div>
                      {(selectedPersona.avatarImage || (selectedPersona.photos && selectedPersona.photos.length > 0)) && (
                        <button
                          type="button"
                          onClick={handleTriggerEditAiAnalysis}
                          disabled={isAnalyzingEditAi}
                          className="px-3 py-1 rounded-lg bg-primary-500/15 hover:bg-primary-500/25 border border-primary-500/35 text-primary-300 text-[11px] font-semibold transition-colors flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {isAnalyzingEditAi ? (
                            <>
                              <div className="w-2.5 h-2.5 rounded-full border-2 border-primary-300 border-t-transparent animate-spin" />
                              <span>AI đang phân tích...</span>
                            </>
                          ) : (
                            <>
                              <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                                <circle cx="12" cy="12" r="9" />
                                <circle cx="12" cy="12" r="3" />
                              </svg>
                              <span>AI Quét Lại Diện Mạo</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                          Tên Model:
                        </label>
                        <input
                          type="text"
                          value={editingPersonaData.name || ''}
                          onChange={(e) => setEditingPersonaData(p => ({ ...p, name: e.target.value }))}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                          Giới Tính:
                        </label>
                        <select
                          value={editingPersonaData.gender || 'Female'}
                          onChange={(e) => setEditingPersonaData(p => ({ ...p, gender: e.target.value }))}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        >
                          <option value="Female">Nữ (Female)</option>
                          <option value="Male">Nam (Male)</option>
                          <option value="Non-binary">Phi nhị giới (Non-binary)</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                          Độ Tuổi:
                        </label>
                        <input
                          type="text"
                          value={editingPersonaData.ageRange || ''}
                          onChange={(e) => setEditingPersonaData(p => ({ ...p, ageRange: e.target.value }))}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                          Vóc Dáng (Body Type):
                        </label>
                        <input
                          type="text"
                          value={editingPersonaData.bodyType || ''}
                          onChange={(e) => setEditingPersonaData(p => ({ ...p, bodyType: e.target.value }))}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                        Đặc Điểm Khuôn Mặt (Face Features):
                      </label>
                      <textarea
                        rows={2}
                        value={editingPersonaData.faceFeatures || ''}
                        onChange={(e) => setEditingPersonaData(p => ({ ...p, faceFeatures: e.target.value }))}
                        className="w-full bg-slate-900 border border-white/15 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                          Kiểu Tóc (Hair Style):
                        </label>
                        <input
                          type="text"
                          value={editingPersonaData.hairStyle || ''}
                          onChange={(e) => setEditingPersonaData(p => ({ ...p, hairStyle: e.target.value }))}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                          Bảng Màu Chủ Đạo:
                        </label>
                        <input
                          type="text"
                          value={editingPersonaData.colorPalette || ''}
                          onChange={(e) => setEditingPersonaData(p => ({ ...p, colorPalette: e.target.value }))}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-white/60 uppercase tracking-wider block mb-1">
                        Trang Phục Đặc Trưng:
                      </label>
                      <input
                        type="text"
                        value={editingPersonaData.signatureOutfit || ''}
                        onChange={(e) => setEditingPersonaData(p => ({ ...p, signatureOutfit: e.target.value }))}
                        className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    <div className="pt-2 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setIsEditingSelected(false)}
                        className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 text-xs font-semibold"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveEdit}
                        className="px-5 py-2 rounded-lg bg-primary-500 hover:bg-primary-400 text-[#0B0B0C] text-xs font-semibold flex items-center gap-1.5"
                      >
                        <span>✓</span>
                        <span>Lưu Thay Đổi</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Traits Cards Grid */
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-slate-950/60 border border-white/10 space-y-1">
                      <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                        Đặc điểm khuôn mặt
                      </span>
                      <p className="text-white/80 leading-relaxed">
                        {selectedPersona.faceFeatures}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-950/60 border border-white/10 space-y-1">
                      <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                        Kiểu tóc & Màu tóc
                      </span>
                      <p className="text-white/80 leading-relaxed">
                        {selectedPersona.hairStyle}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-950/60 border border-white/10 space-y-1">
                      <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                        Trang phục đặc trưng
                      </span>
                      <p className="text-white/80 leading-relaxed">
                        {selectedPersona.signatureOutfit}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-950/60 border border-white/10 space-y-1">
                      <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">
                        Bảng màu chủ đạo
                      </span>
                      <p className="text-primary-300 leading-relaxed font-mono">
                        {selectedPersona.colorPalette}
                      </p>
                    </div>
                  </div>
                )}

                {/* Multi-Photo Biometric Ground-Truth Consensus Panel */}
                <div className="p-4 rounded-xl bg-[#131316] border border-white/10 space-y-3">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-2.5 border-b border-white/10">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-primary-500/15 border border-primary-500/30 flex items-center justify-center text-primary-300 flex-shrink-0">
                        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                          <circle cx="12" cy="12" r="9" />
                          <path strokeLinecap="round" d="M12 3v3m0 12v3M3 12h3m12 0h3" />
                        </svg>
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                            Số Liệu Nhân Trắc Học Đa Ảnh (Biometric Consensus)
                          </h4>
                          {selectedPersona.biometricProfile ? (
                            <span className="px-2 py-0.5 rounded bg-primary-500/15 text-primary-300 border border-primary-500/30 text-[9px] font-mono font-semibold flex items-center gap-1">
                              <span>✓ Đúc kết từ {selectedPersona.biometricAnalysisCount || selectedPersona.photos?.length || 1} ảnh</span>
                              <span>({Math.round((selectedPersona.biometricConfidence || 0.95) * 100)}% Tin Cậy)</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-white/5 text-zinc-400 border border-white/10 text-[9px] font-mono">
                              Chưa đúc kết đa ảnh
                            </span>
                          )}
                        </div>
                        <p className="text-[10.5px] text-white/50">
                          {selectedPersona.lastBiometricSync 
                            ? `Đồng bộ lần cuối: ${new Date(selectedPersona.lastBiometricSync).toLocaleString('vi-VN')} • Số liệu bất biến qua đối soát nhiều góc chụp`
                            : 'AI phân tích đối soát tất cả ảnh của model để đúc kết số liệu giải phẫu chuẩn xác nhất'}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSynthesizeMultiPhoto()}
                      disabled={isSynthesizingBiometrics || (selectedPersona.photos?.length || 0) === 0}
                      className="px-3.5 py-1.5 rounded-lg bg-[#1C1C22] hover:bg-[#24242C] border border-primary-500/40 text-primary-300 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0"
                      title="AI sẽ quét và đối soát toàn bộ ảnh trong album của người mẫu này để trích xuất số liệu chuẩn xác nhất"
                    >
                      {isSynthesizingBiometrics ? (
                        <>
                          <div className="w-3.5 h-3.5 rounded-full border-2 border-primary-300 border-t-transparent animate-spin" />
                          <span>{synthesizeStatusText || 'Đang đúc kết...'}</span>
                        </>
                      ) : (
                        <>
                          <span>↺</span>
                          <span>{selectedPersona.biometricProfile ? `Đúc Kết Lại (${selectedPersona.photos?.length || 0} ảnh)` : `Đúc Kết Biometric Đa Ảnh (${selectedPersona.photos?.length || 0} ảnh)`}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {selectedPersona.biometricProfile ? (
                    <div className="space-y-2.5 text-xs animate-in fade-in duration-200">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="p-3 rounded-lg bg-black/40 border border-white/5 space-y-1">
                          <span className="text-[9.5px] font-bold text-white/40 uppercase tracking-wider block">Khuôn Mặt & Xương Hàm</span>
                          <p className="text-white/95 font-semibold text-xs">{selectedPersona.biometricProfile.faceShape}</p>
                          <p className="text-white/60 text-[11px] leading-snug">{selectedPersona.biometricProfile.jawline}</p>
                        </div>

                        <div className="p-3 rounded-lg bg-black/40 border border-white/5 space-y-1">
                          <span className="text-[9.5px] font-bold text-white/40 uppercase tracking-wider block">Mắt, Lông Mày & Mũi</span>
                          <p className="text-white/95 font-semibold text-xs">{selectedPersona.biometricProfile.eyes.shape} • {selectedPersona.biometricProfile.eyes.color}</p>
                          <p className="text-white/60 text-[11px] leading-snug">{selectedPersona.biometricProfile.nose}</p>
                        </div>

                        <div className="p-3 rounded-lg bg-black/40 border border-white/5 space-y-1">
                          <span className="text-[9.5px] font-bold text-white/40 uppercase tracking-wider block">Môi, Tóc & Sắc Tố Da</span>
                          <p className="text-white/95 font-semibold text-xs">{selectedPersona.biometricProfile.lips}</p>
                          <p className="text-primary-300 text-[11px] font-mono leading-snug">Undertone: {selectedPersona.biometricProfile.undertone}</p>
                        </div>
                      </div>

                      {/* Diffusion Prompt Conditioning Descriptor & Anti-Drift Guards */}
                      <div className="p-3 rounded-lg bg-black/40 border border-white/10 text-[11px] text-white/75 space-y-1.5">
                        <div className="flex items-center justify-between flex-wrap gap-1">
                          <span className="text-primary-300 font-bold uppercase tracking-wider text-[9.5px]">Chỉ Thị Biometric Forensic Blueprint:</span>
                          <span className="text-[9px] text-white/40 font-mono">Contact-Sheet Eco-Token · Đồng bộ Drive</span>
                        </div>
                        <p className="font-mono text-white/80 leading-relaxed text-[10.5px]">
                          {selectedPersona.biometricProfile.summaryDescriptor}
                        </p>
                        {selectedPersona.biometricProfile.identityDriftGuards && selectedPersona.biometricProfile.identityDriftGuards.length > 0 && (
                          <div className="pt-1.5 border-t border-white/5 flex flex-wrap gap-1">
                            <span className="text-[9.5px] font-mono text-primary-300 mr-1">Chốt chống trôi nét:</span>
                            {selectedPersona.biometricProfile.identityDriftGuards.map((g, gi) => (
                              <span key={gi} className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/10 text-zinc-300">
                                {g}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-lg bg-primary-500/10 border border-primary-500/25 text-xs text-white/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-primary-400 flex-none" />
                        <span>Người mẫu này chưa có số liệu nhân trắc học đúc kết đa ảnh. Hãy nhấn <b>"Đúc Kết Biometric Đa Ảnh"</b> để AI tổng hợp từ tất cả góc chụp ({selectedPersona.photos?.length || 0} ảnh) thành bộ thông số chuẩn xác nhất.</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Photo Gallery (Kho Ảnh Của Model) */}
                <div 
                  className={`space-y-3 pt-2 rounded-xl transition-all ${
                    isDraggingPhotos ? 'p-3 bg-primary-500/10 border-2 border-dashed border-primary-400' : ''
                  }`}
                  onDragOver={(e) => { e.preventDefault(); setIsDraggingPhotos(true); }}
                  onDragLeave={() => setIsDraggingPhotos(false)}
                  onDrop={handleDropPhotos}
                >
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-primary-400" />
                      <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                        Album Ảnh Của Model ({selectedPersona.photos?.length || 0} ảnh)
                      </h4>
                      <span className="text-[10px] text-white/40 hidden sm:inline">
                        (Kéo thả ảnh vào đây)
                      </span>
                    </div>

                    <label className={`cursor-pointer px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors flex items-center gap-1.5 ${
                      isUploadingPhotos
                        ? 'bg-white/5 text-white/50 border-white/10 cursor-not-allowed opacity-60'
                        : 'bg-[#1A1A1F] hover:bg-[#222228] border-white/10 text-zinc-200'
                    }`}>
                      {isUploadingPhotos ? (
                        <>
                          <div className="w-3 h-3 rounded-full border-2 border-primary-300 border-t-transparent animate-spin" />
                          <span>{uploadStatusText || 'Đang xử lý...'}</span>
                        </>
                      ) : (
                        <>
                          <span>+</span>
                          <span>Thêm Ảnh Vào Album</span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            ref={addPhotoInputRef}
                            onChange={handleAddPhotosToSelected}
                            disabled={isUploadingPhotos}
                          />
                        </>
                      )}
                    </label>
                  </div>

                  {/* Uploading Status Banner */}
                  {isUploadingPhotos && (
                    <div className="p-2.5 rounded-lg bg-primary-500/15 border border-primary-500/30 flex items-center gap-2 text-xs text-primary-300">
                      <div className="w-3.5 h-3.5 rounded-full border-2 border-primary-300 border-t-transparent animate-spin flex-shrink-0" />
                      <span>{uploadStatusText}</span>
                    </div>
                  )}

                  {/* Angle & Master Pin Filter Strip for Large 40+ Photo Albums */}
                  {(selectedPersona.photos?.length || 0) > 0 && (() => {
                    const pIdx = selectedPersona.photoIndex || {};
                    const pinnedCount = (selectedPersona.photos || []).filter(ph => pIdx[getImageFingerprint(ph)]?.isPinned).length;
                    return (
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1 flex-wrap">
                          {[
                            { id: 'all', label: `Tất cả (${selectedPersona.photos?.length || 0})` },
                            { id: 'pinned', label: `Đã Ghim Neo (${pinnedCount})` },
                            { id: 'front', label: 'Chính diện 0°' },
                            { id: 'oblique', label: 'Góc 3/4' },
                            { id: 'profile', label: 'Profile 90°' },
                            { id: 'body', label: 'Toàn thân' },
                          ].map(f => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setAlbumFilter(f.id as any)}
                              className={`px-2 py-1 rounded-md text-[10px] font-mono border transition-colors ${
                                albumFilter === f.id
                                  ? 'bg-primary-500/15 text-primary-300 border-primary-500/40 font-semibold'
                                  : 'bg-[#17171B] text-zinc-400 border-white/[0.08] hover:text-white'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                        <span className="text-[10px] text-white/45">
                          Gợi ý: Ghim 2–4 ảnh mặt rõ, nền sạch nhất làm Neo Chuẩn để khóa mặt tối ưu
                        </span>
                      </div>
                    );
                  })()}

                  {/* Photos Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {selectedPersona.photos && selectedPersona.photos.length > 0 ? (
                      selectedPersona.photos
                        .map((photo, idx) => ({ photo, idx, fp: getImageFingerprint(photo) }))
                        .filter(({ fp }) => {
                          if (albumFilter === 'all') return true;
                          const meta = selectedPersona.photoIndex?.[fp];
                          if (albumFilter === 'pinned') return !!meta?.isPinned;
                          if (albumFilter === 'front') return meta?.angle === 'front_id';
                          if (albumFilter === 'oblique') return meta?.angle === 'three_quarter_left' || meta?.angle === 'three_quarter_right' || meta?.angle === 'back_turn';
                          if (albumFilter === 'profile') return meta?.angle === 'profile_left' || meta?.angle === 'profile_right';
                          if (albumFilter === 'body') return meta?.framing === 'full_body' || meta?.angle === 'full_body';
                          return true;
                        })
                        .map(({ photo, idx, fp }) => {
                          const isAvatar = selectedPersona.avatarImage === photo;
                          const meta = selectedPersona.photoIndex?.[fp];
                          const isPinned = !!meta?.isPinned;
                          const angleShort = meta?.angle ? BIOMETRIC_ANGLE_LABELS[meta.angle]?.short : null;

                          return (
                            <div
                              key={`${fp}_${idx}`}
                              className={`group relative aspect-[3/4] rounded-xl overflow-hidden border bg-black/40 transition-colors ${
                                isPinned
                                  ? 'border-primary-400 ring-1 ring-primary-400/40'
                                  : 'border-white/15 hover:border-primary-400/60'
                              }`}
                            >
                              <img src={photo} alt={`model-${idx}`} className="w-full h-full object-cover" />
                              
                              <div className="absolute top-2 left-2 flex flex-col gap-1">
                                {isAvatar && (
                                  <span className="px-1.5 py-0.5 rounded bg-primary-500 text-[#0B0B0C] font-mono font-bold text-[8.5px]">
                                    AVATAR
                                  </span>
                                )}
                                {isPinned && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#141417]/90 text-primary-300 border border-primary-400/60 font-mono font-bold text-[8.5px]">
                                    NEO CHUẨN
                                  </span>
                                )}
                              </div>

                              {angleShort && (
                                <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/70 text-zinc-200 border border-white/15 font-mono text-[8.5px]">
                                  {angleShort}
                                </span>
                              )}

                              {/* Hover Actions Overlay */}
                              <div className="leica-darkroom-keep absolute inset-0 bg-black/75 backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-2.5 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    togglePinPersonaPhoto(selectedPersona.id, fp);
                                    setPersonas(getCharacterPersonas());
                                  }}
                                  className={`w-full py-1 px-2 rounded-md font-semibold text-[10px] transition-colors border ${
                                    isPinned
                                      ? 'bg-white/15 text-primary-200 border-primary-400/50 hover:bg-white/25'
                                      : 'bg-primary-500/25 hover:bg-primary-500/40 text-primary-200 border-primary-400/40'
                                  }`}
                                  title="Ảnh được Ghim Neo Chuẩn luôn được ưu tiên rút trích số 1 khi tạo ảnh"
                                >
                                  {isPinned ? 'Bỏ Ghim Neo' : 'Ghim Neo Chuẩn'}
                                </button>
                                {onSelectAsBiometricCore && (
                                  <button
                                    type="button"
                                    onClick={() => handleSelectCore(photo)}
                                    className="w-full py-1.5 px-2 rounded-md bg-primary-500 hover:bg-primary-400 text-[#0B0B0C] font-semibold text-[10px] transition-colors"
                                  >
                                    Dùng Làm Core
                                  </button>
                                )}
                                {!isAvatar && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPersonaAvatarPhoto(selectedPersona.id, photo);
                                      setPersonas(getCharacterPersonas());
                                    }}
                                    className="w-full py-1 px-2 rounded-md bg-white/15 hover:bg-white/25 text-white font-medium text-[10px] transition-colors"
                                  >
                                    Đặt Làm Avatar
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    removePhotoFromPersona(selectedPersona.id, idx);
                                    setPersonas(getCharacterPersonas());
                                  }}
                                  className="w-full py-1 px-2 rounded-md bg-red-500/30 hover:bg-red-500/50 text-red-200 font-medium text-[10px] transition-colors"
                                >
                                  Xóa Ảnh
                                </button>
                              </div>
                            </div>
                          );
                        })
                    ) : (
                      <div className="col-span-full p-8 rounded-xl bg-white/[0.02] border border-dashed border-white/15 text-center space-y-2">
                        <p className="text-xs text-white/50">Model này chưa có ảnh trong album.</p>
                        <p className="text-[11px] text-white/30">Kéo thả ảnh vào đây hoặc bấm "Thêm Ảnh Vào Album" ở góc phải để thêm ảnh.</p>
                      </div>
                    )}
                  </div>
                </div>
                </>
                )}
              </div>
            ) : (
              <div className="h-full flex items-center justify-center text-white/40 text-xs">
                Chưa có nhân vật mẫu nào được chọn.
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  );
};
