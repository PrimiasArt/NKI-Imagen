import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppMode, CameraPresetType } from '../types';
import {
  CAMERA_PROFILES,
  loadAntiAiSettings,
  saveAntiAiSettings,
  STEALTH_PRESETS,
} from '../services/antiAiCamouflageService';

export type StudioFinishKey = 'brass' | 'titanium' | 'slate';

export interface LeicaOmnibarActionItem {
  id: string;
  group: string;
  name: string;
  desc: string;
  tag: string;
  keywords: string;
  isActive?: boolean;
  keepOpen?: boolean;
  run: () => void;
}

interface LeicaOmnibarModalProps {
  isOpen: boolean;
  onClose: () => void;
  query: string;
  onQueryChange: (q: string) => void;
  currentTheme: StudioFinishKey;
  onChangeTheme: (theme: StudioFinishKey) => void;
  activeTab: AppMode;
  onSelectTab: (tab: AppMode) => void;
  onOpenPhotoStudio: () => void;
  onOpenInpainting: () => void;
  onOpenRelighting: () => void;
  onOpenSpatial3D: () => void;
  onOpenDnaBlender: () => void;
  onOpenVirtualTryOn: () => void;
  onOpenCharacterTurnaround: () => void;
  onOpenBiometricMorph: () => void;
  onOpenCharacterVault: () => void;
  onOpenStoryboard: () => void;
  onOpenTalkingActor: () => void;
  onOpenVoiceDirector: () => void;
  onOpenLookbook: () => void;
  onOpenNodeGraph: () => void;
  onOpenPipeline: () => void;
  onOpenSettings: () => void;
  onOpenApiKey: () => void;
  onOpenQueue: () => void;
  onTriggerDriveAction: () => void;
  isDriveConnected: boolean;
  onSanitizeCurrentPrompt: () => void;
  onShowToast: (msg: string) => void;
}

const stripDiacritics = (str: string): string =>
  str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

export const LeicaOmnibarModal: React.FC<LeicaOmnibarModalProps> = ({
  isOpen,
  onClose,
  query,
  onQueryChange,
  currentTheme,
  onChangeTheme,
  activeTab,
  onSelectTab,
  onOpenPhotoStudio,
  onOpenInpainting,
  onOpenRelighting,
  onOpenSpatial3D,
  onOpenDnaBlender,
  onOpenVirtualTryOn,
  onOpenCharacterTurnaround,
  onOpenBiometricMorph,
  onOpenCharacterVault,
  onOpenStoryboard,
  onOpenTalkingActor,
  onOpenVoiceDirector,
  onOpenLookbook,
  onOpenNodeGraph,
  onOpenPipeline,
  onOpenSettings,
  onOpenApiKey,
  onOpenQueue,
  onTriggerDriveAction,
  isDriveConnected,
  onSanitizeCurrentPrompt,
  onShowToast,
}) => {
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [antiAiSnapshot, setAntiAiSnapshot] = useState(() => loadAntiAiSettings());
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (isOpen) {
      setAntiAiSnapshot(loadAntiAiSettings());
      setSelectedIndex(0);
    }
  }, [isOpen]);

  const handleApplyUltraStealth = () => {
    const current = loadAntiAiSettings();
    const updated = {
      ...current,
      enabled: true,
      ...STEALTH_PRESETS.ultra_stealth.settings,
    };
    saveAntiAiSettings(updated);
    setAntiAiSnapshot(updated);
    window.dispatchEvent(new CustomEvent('nki_antiai_settings_changed'));
    onShowToast('Đã bật Ultra Stealth Pro (Bypass Hive Detect <15% & Khử SynthID)');
  };

  const handleSetCameraExif = (preset: CameraPresetType) => {
    const current = loadAntiAiSettings();
    const updated = {
      ...current,
      enabled: true,
      cameraPreset: preset,
    };
    saveAntiAiSettings(updated);
    setAntiAiSnapshot(updated);
    window.dispatchEvent(new CustomEvent('nki_antiai_settings_changed'));
    onShowToast(`Đã chuyển cấu hình EXIF sang ${CAMERA_PROFILES[preset].name}`);
  };

  const allItems: LeicaOmnibarActionItem[] = useMemo(
    () => [
      // 1. Workspaces
      {
        id: 'ws-generator',
        group: 'Chuyển Nhanh Bàn Làm Việc (Workspaces)',
        name: 'Bàn Tạo Ảnh Chính (Generator)',
        desc: 'Thẻ nhiếp ảnh trực quan, khóa nhân vật, tiêu cự Leica & nút chụp đỏ tức thì',
        tag: 'Gen',
        keywords: 'tao anh generator json to img main chup anh leica prompt card',
        isActive: activeTab === AppMode.JSON_TO_IMG,
        run: () => onSelectTab(AppMode.JSON_TO_IMG),
      },
      {
        id: 'ws-studio',
        group: 'Chuyển Nhanh Bàn Làm Việc (Workspaces)',
        name: 'Phòng Tối Hậu Kỳ (Photo Studio)',
        desc: 'Quy trình 4 bước: Khung & Dáng, Mịn Da Tách Tần Số, Curves/HSL, Đèn 3D & Rèm Trước/Sau',
        tag: 'Darkroom',
        keywords: 'photo studio phong toi chinh sua anh photoshop min da curves hsl bokeh liquify truoc sau',
        isActive: activeTab === AppMode.AI_STUDIO,
        run: () => onOpenPhotoStudio(),
      },
      {
        id: 'ws-analyzer',
        group: 'Chuyển Nhanh Bàn Làm Việc (Workspaces)',
        name: 'Phân Tích Ảnh Thành Prompt (Analyzer)',
        desc: 'Bóc tách ánh sáng, tiêu cự, màu phim và bố cục từ bất kỳ bức ảnh mẫu nào',
        tag: 'Scan',
        keywords: 'phan tich anh image to json trich xuat prompt scan',
        isActive: activeTab === AppMode.IMG_TO_JSON,
        run: () => onSelectTab(AppMode.IMG_TO_JSON),
      },
      {
        id: 'ws-pose',
        group: 'Chuyển Nhanh Bàn Làm Việc (Workspaces)',
        name: 'Biến Đổi Tư Thế (Pose Studio)',
        desc: 'Giữ nguyên khuôn mặt và trang phục, sinh loạt dáng đứng & góc máy mới',
        tag: 'Pose',
        keywords: 'doi dang tu the pose variants',
        isActive: activeTab === AppMode.POSE_VARIANTS,
        run: () => onSelectTab(AppMode.POSE_VARIANTS),
      },
      {
        id: 'ws-compose',
        group: 'Chuyển Nhanh Bàn Làm Việc (Workspaces)',
        name: 'Ghép & Phối Cảnh Đa Ảnh (Composer)',
        desc: 'Hòa trộn nhiều chủ thể, đạo cụ và bối cảnh thành một khung hình thống nhất',
        tag: 'Compose',
        keywords: 'ghep anh phoi canh compose multi image',
        isActive: activeTab === AppMode.COMPOSE_IMAGE,
        run: () => onSelectTab(AppMode.COMPOSE_IMAGE),
      },
      {
        id: 'ws-upscale',
        group: 'Chuyển Nhanh Bàn Làm Việc (Workspaces)',
        name: 'Nâng Cấp Siêu Nét 4K (Upscaler)',
        desc: 'Tái tạo chi tiết vi mô, sợi vải và vân da lên độ phân giải 4K sắc nét',
        tag: '4K',
        keywords: 'nang net 4k upscale tang do phan giai lam net',
        isActive: activeTab === AppMode.UPSCALE_IMAGE,
        run: () => onSelectTab(AppMode.UPSCALE_IMAGE),
      },
      {
        id: 'ws-veo',
        group: 'Chuyển Nhanh Bàn Làm Việc (Workspaces)',
        name: 'Đạo Diễn Kịch Bản & Video Veo 3',
        desc: 'Thiết kế chuyển động máy quay và prompt điện ảnh cho Google Veo 3',
        tag: 'Veo 3',
        keywords: 'dao dien video veo 3 kich ban scenario cinema',
        isActive: activeTab === AppMode.VEO3_PROMPT_CREATOR || activeTab === AppMode.SCENARIO_EDITOR,
        run: () => onSelectTab(AppMode.VEO3_PROMPT_CREATOR),
      },
      {
        id: 'ws-gallery',
        group: 'Chuyển Nhanh Bàn Làm Việc (Workspaces)',
        name: 'Thư Viện Ảnh & Bộ Sưu Tập (Gallery)',
        desc: 'Quản lý toàn bộ cuộn phim đã chụp, xuất ZIP hàng loạt & đồng bộ đám mây',
        tag: 'Gallery',
        keywords: 'thu vien anh gallery bo suu tap zip',
        isActive: activeTab === AppMode.GALLERY,
        run: () => onSelectTab(AppMode.GALLERY),
      },

      // 2. Quick Stealth, Camera EXIF & System Controls
      {
        id: 'act-ultra-stealth',
        group: 'Khử Dấu AI, EXIF Máy Ảnh & Thao Tác 1-Chạm',
        name: 'Bật Khử Dấu Tối Thượng (Ultra Stealth Pro)',
        desc: 'Triệt tiêu SynthID & hạ điểm nhận diện Hive Detect xuống <15% với độ nét 98%',
        tag: antiAiSnapshot.enabled && antiAiSnapshot.stealthLevel === 'ultra_stealth' ? 'Đang Bật' : 'Stealth',
        keywords: 'khu dau ai bypass hive detect synthid ultra stealth chong nhan dien ai',
        isActive: antiAiSnapshot.enabled && antiAiSnapshot.stealthLevel === 'ultra_stealth',
        run: handleApplyUltraStealth,
      },
      {
        id: 'act-exif-leica',
        group: 'Khử Dấu AI, EXIF Máy Ảnh & Thao Tác 1-Chạm',
        name: 'Nhúng EXIF: Leica M11 (Summilux-M 50mm f/1.4)',
        desc: 'Ghi siêu dữ liệu quang học máy ảnh Leica M11 phần cứng khi xuất ảnh',
        tag: antiAiSnapshot.cameraPreset === 'LEICA_M11' ? 'Đang Chọn' : 'EXIF',
        keywords: 'exif leica m11 summilux 50mm may anh',
        isActive: antiAiSnapshot.cameraPreset === 'LEICA_M11',
        run: () => handleSetCameraExif('LEICA_M11'),
      },
      {
        id: 'act-exif-sony',
        group: 'Khử Dấu AI, EXIF Máy Ảnh & Thao Tác 1-Chạm',
        name: 'Nhúng EXIF: Sony Alpha 7 IV (FE 50mm f/1.2 GM)',
        desc: 'Ghi siêu dữ liệu cảm biến Full-Frame Sony A7 IV chuẩn nhiếp ảnh thương mại',
        tag: antiAiSnapshot.cameraPreset === 'SONY_A7IV' ? 'Đang Chọn' : 'EXIF',
        keywords: 'exif sony a7iv alpha 50mm gm may anh',
        isActive: antiAiSnapshot.cameraPreset === 'SONY_A7IV',
        run: () => handleSetCameraExif('SONY_A7IV'),
      },
      {
        id: 'act-exif-canon',
        group: 'Khử Dấu AI, EXIF Máy Ảnh & Thao Tác 1-Chạm',
        name: 'Nhúng EXIF: Canon EOS R5 (RF 85mm f/1.2L USM)',
        desc: 'Ghi siêu dữ liệu chân dung cao cấp Canon EOS R5 & ống kính 85mm L',
        tag: antiAiSnapshot.cameraPreset === 'CANON_R5' ? 'Đang Chọn' : 'EXIF',
        keywords: 'exif canon r5 eos 85mm may anh',
        isActive: antiAiSnapshot.cameraPreset === 'CANON_R5',
        run: () => handleSetCameraExif('CANON_R5'),
      },
      {
        id: 'act-sanitize-prompt',
        group: 'Khử Dấu AI, EXIF Máy Ảnh & Thao Tác 1-Chạm',
        name: 'Khử Bẫy Từ Khóa AI Trong Prompt Hiện Tại',
        desc: 'Lọc bỏ từ ngữ nhựa/CGI (hyperrealistic, 8k render) và thay bằng vân da thật',
        tag: 'Clean',
        keywords: 'khu bay tu khoa ai lam sach prompt sanitize natural skin',
        run: onSanitizeCurrentPrompt,
      },
      {
        id: 'act-drive',
        group: 'Khử Dấu AI, EXIF Máy Ảnh & Thao Tác 1-Chạm',
        name: isDriveConnected ? 'Đồng Bộ Cloud Vault Với Google Drive' : 'Kết Nối Tài Khoản Google Drive',
        desc: isDriveConnected
          ? 'Đồng bộ 2 chiều kho nhân vật, preset và ảnh chụp với Google Drive'
          : 'Liên kết Google Drive để tự động sao lưu ảnh gốc không giới hạn',
        tag: isDriveConnected ? 'Sync' : 'Drive',
        keywords: 'google drive dong bo sao luu cloud backup',
        run: onTriggerDriveAction,
      },
      {
        id: 'act-apikey',
        group: 'Khử Dấu AI, EXIF Máy Ảnh & Thao Tác 1-Chạm',
        name: 'Quản Lý Gemini API Key & Trạng Thái Kết Nối',
        desc: 'Nhập hoặc kiểm tra khóa Google Gemini API cho chế độ vận hành độc lập',
        tag: 'API Key',
        keywords: 'api key gemini khoa ket noi',
        run: onOpenApiKey,
      },
      {
        id: 'act-settings',
        group: 'Khử Dấu AI, EXIF Máy Ảnh & Thao Tác 1-Chạm',
        name: 'Cài Đặt Hệ Thống, Thư Mục Máy Tính & Khử Dấu',
        desc: 'Tùy chỉnh tự động lưu ổ cứng PC, chất lượng JPEG 98% và cấu hình Studio',
        tag: 'Settings',
        keywords: 'cai dat settings luu tru thu muc o cung',
        run: onOpenSettings,
      },

      // 3. Optical, Retouch & 3D Tools
      {
        id: 'tool-inpainting',
        group: 'Quang Học, Hậu Kỳ & Không Gian 3D',
        name: 'Cọ Sửa AI (Inpainting)',
        desc: 'Tô mask sửa cục bộ bàn tay, trang phục và xóa vật thể thừa',
        tag: 'Mask',
        keywords: 'co sua ai inpainting mask xoa vat the sua tay',
        run: onOpenInpainting,
      },
      {
        id: 'tool-relight',
        group: 'Quang Học, Hậu Kỳ & Không Gian 3D',
        name: '3D Relight & Virtual Gaffer',
        desc: 'Đánh sáng Studio 3D trực quan và tái tạo hướng sáng vật lý',
        tag: 'Optics',
        keywords: '3d relight danh sang den studio virtual gaffer',
        run: onOpenRelighting,
      },
      {
        id: 'tool-spatial3d',
        group: 'Quang Học, Hậu Kỳ & Không Gian 3D',
        name: 'Spatial 3D Parallax',
        desc: 'Tạo chiều sâu không gian 3D, Stereo SBS & bản đồ độ sâu',
        tag: '3D',
        keywords: 'spatial 3d parallax chieu sau depth map',
        run: onOpenSpatial3D,
      },
      {
        id: 'tool-dna',
        group: 'Quang Học, Hậu Kỳ & Không Gian 3D',
        name: 'Aesthetic DNA Blender',
        desc: 'Pha trộn sắc độ, quang học, chất liệu và trường phái nhiếp ảnh',
        tag: 'Color',
        keywords: 'aesthetic dna blender pha tron phong cach mau sac',
        run: onOpenDnaBlender,
      },

      // 4. Character, Wardrobe & Biometrics
      {
        id: 'tool-vton',
        group: 'Nhân Vật, Trang Phục & Sinh Trắc Học',
        name: 'Thử Đồ 2.0 (Virtual Try-On)',
        desc: 'Ướm trang phục từ ảnh sản phẩm flat-lay lên người mẫu giữ nguyên dáng',
        tag: 'Editorial',
        keywords: 'thu do virtual try on thay quan ao trang phuc',
        run: onOpenVirtualTryOn,
      },
      {
        id: 'tool-turnaround',
        group: 'Nhân Vật, Trang Phục & Sinh Trắc Học',
        name: 'Xoay Nhân Vật 360°',
        desc: 'Tạo bảng xoay 8 góc đồng nhất chuẩn Concept & VFX',
        tag: '8-Angle',
        keywords: 'xoay nhan vat 360 turnaround 8 goc',
        run: onOpenCharacterTurnaround,
      },
      {
        id: 'tool-biometric',
        group: 'Nhân Vật, Trang Phục & Sinh Trắc Học',
        name: 'Tuổi & Vi Biểu Cảm (Biometric Morph)',
        desc: 'Thanh trượt độ tuổi 18–70 và 6 sắc thái biểu cảm khuôn mặt',
        tag: 'Biometric',
        keywords: 'tuoi bieu cam biometric morph aging emotion cuoi',
        run: onOpenBiometricMorph,
      },
      {
        id: 'tool-vault',
        group: 'Nhân Vật, Trang Phục & Sinh Trắc Học',
        name: 'Kho Nhân Vật (Character Vault)',
        desc: 'Quản lý hồ sơ người mẫu, vóc dáng và khóa gương mặt nhất quán',
        tag: 'Vault',
        keywords: 'kho nhan vat character vault khoa khuon mat persona',
        run: onOpenCharacterVault,
      },

      // 5. Cinema, Commerce & Automation
      {
        id: 'tool-storyboard',
        group: 'Điện Ảnh, Thương Mại & Tự Động Hóa',
        name: 'Storyboard & Veo 3 Motion',
        desc: 'Phân cảnh điện ảnh 4 hồi và vector chuyển động máy quay',
        tag: 'Cinema',
        keywords: 'storyboard phan canh veo 3 motion',
        run: onOpenStoryboard,
      },
      {
        id: 'tool-talking',
        group: 'Điện Ảnh, Thương Mại & Tự Động Hóa',
        name: 'Talking Actor (Lip-Sync)',
        desc: 'Chuyển chân dung tĩnh thành diễn viên thoại biểu cảm',
        tag: 'Video',
        keywords: 'talking actor lip sync nhai mieng dien vien thoai',
        run: onOpenTalkingActor,
      },
      {
        id: 'tool-voice',
        group: 'Điện Ảnh, Thương Mại & Tự Động Hóa',
        name: 'Voice Director',
        desc: 'Chỉ đạo và biên tập cấu trúc prompt bằng giọng nói trực tiếp',
        tag: 'Voice',
        keywords: 'voice director giong noi',
        run: onOpenVoiceDirector,
      },
      {
        id: 'tool-lookbook',
        group: 'Điện Ảnh, Thương Mại & Tự Động Hóa',
        name: 'Lookbook Thương Mại 5 Góc',
        desc: 'Sinh đồng bộ 5 góc chụp sản phẩm & thời trang editorial',
        tag: 'Commerce',
        keywords: 'lookbook thuong mai 5 goc thoi trang',
        run: onOpenLookbook,
      },
      {
        id: 'tool-nodegraph',
        group: 'Điện Ảnh, Thương Mại & Tự Động Hóa',
        name: 'Multiverse Node Graph',
        desc: 'Bàn dựng sơ đồ phân nhánh đa phương án sáng tạo',
        tag: 'Graph',
        keywords: 'multiverse node graph so do phan nhanh',
        run: onOpenNodeGraph,
      },
      {
        id: 'tool-pipeline',
        group: 'Điện Ảnh, Thương Mại & Tự Động Hóa',
        name: 'Dây Chuyền AI (Visual Pipeline)',
        desc: 'Tự động hóa Tạo ảnh → Khử dấu → Siêu nét 4K → Google Drive',
        tag: 'Auto',
        keywords: 'day chuyen ai visual pipeline tu dong hoa',
        run: onOpenPipeline,
      },
      {
        id: 'tool-queue',
        group: 'Điện Ảnh, Thương Mại & Tự Động Hóa',
        name: 'Hàng Đợi Phơi Sáng (Exposure Queue)',
        desc: 'Xem tiến trình các khung hình đang tráng rửa ngầm và lịch sử tác vụ',
        tag: 'Queue',
        keywords: 'hang doi queue tien trinh',
        run: onOpenQueue,
      },
    ],
    [
      activeTab,
      antiAiSnapshot,
      isDriveConnected,
      onSelectTab,
      onOpenPhotoStudio,
      onOpenInpainting,
      onOpenRelighting,
      onOpenSpatial3D,
      onOpenDnaBlender,
      onOpenVirtualTryOn,
      onOpenCharacterTurnaround,
      onOpenBiometricMorph,
      onOpenCharacterVault,
      onOpenStoryboard,
      onOpenTalkingActor,
      onOpenVoiceDirector,
      onOpenLookbook,
      onOpenNodeGraph,
      onOpenPipeline,
      onOpenSettings,
      onOpenApiKey,
      onOpenQueue,
      onTriggerDriveAction,
      onSanitizeCurrentPrompt,
    ]
  );

  const filteredItems = useMemo(() => {
    const cleanQ = stripDiacritics(query.trim());
    if (!cleanQ) return allItems;
    const tokens = cleanQ.split(/\s+/).filter(Boolean);
    return allItems.filter((item) => {
      const haystack = stripDiacritics(`${item.name} ${item.desc} ${item.tag} ${item.keywords} ${item.group}`);
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const activeItem = filteredItems[selectedIndex];
    if (activeItem && itemRefs.current[activeItem.id]) {
      itemRefs.current[activeItem.id]?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex, filteredItems]);

  if (!isOpen) return null;

  const groupedSections = filteredItems.reduce<Array<{ group: string; items: Array<{ item: LeicaOmnibarActionItem; flatIdx: number }> }>>(
    (acc, item, flatIdx) => {
      let existing = acc.find((sec) => sec.group === item.group);
      if (!existing) {
        existing = { group: item.group, items: [] };
        acc.push(existing);
      }
      existing.items.push({ item, flatIdx });
      return acc;
    },
    []
  );

  const executeItem = (item: LeicaOmnibarActionItem) => {
    if (!item.keepOpen) {
      onClose();
      onQueryChange('');
    }
    item.run();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % filteredItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredItems[selectedIndex];
      if (target) {
        executeItem(target);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center bg-black/80 p-3 sm:p-4 pt-12 sm:pt-20 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl bg-[#121215] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Omnibar Search & Finish Header */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center gap-3 bg-[#0C0C0E]">
          <svg
            className="w-4 h-4 text-primary-400 flex-none"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={1.8}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Gõ lệnh nhanh: 'khử dấu', 'mịn da', 'leica', '4k', 'thử đồ', 'studio'..."
            className="flex-1 bg-transparent text-xs sm:text-sm text-white placeholder-zinc-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              className="text-[11px] text-zinc-500 hover:text-zinc-200 px-1.5 py-0.5"
              title="Xóa từ khóa"
            >
              ✕
            </button>
          )}
          <div className="hidden sm:flex items-center gap-1">
            {(['brass', 'titanium', 'slate'] as StudioFinishKey[]).map((finishKey) => (
              <button
                key={finishKey}
                type="button"
                onClick={() => onChangeTheme(finishKey)}
                title={`Vật liệu thân máy: ${finishKey === 'brass' ? 'Leica Brass' : finishKey === 'titanium' ? 'Titanium' : 'Graphite'}`}
                className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                  currentTheme === finishKey
                    ? 'border-primary-400/60 bg-primary-500/15 text-primary-300'
                    : 'border-white/10 text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {finishKey === 'brass' ? 'Brass' : finishKey === 'titanium' ? 'Titanium' : 'Graphite'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-zinc-400 hover:text-white"
          >
            ESC
          </button>
        </div>

        {/* Categorized Command List */}
        <div className="p-3.5 max-h-[64vh] overflow-y-auto custom-scrollbar space-y-4">
          {groupedSections.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <div className="text-xs text-zinc-300 font-medium">
                Không tìm thấy lệnh khớp với “{query}”
              </div>
              <div className="text-[11px] text-zinc-500">
                Thử gõ không dấu như: <span className="font-mono text-zinc-400">khu dau</span>,{' '}
                <span className="font-mono text-zinc-400">min da</span>,{' '}
                <span className="font-mono text-zinc-400">leica</span>,{' '}
                <span className="font-mono text-zinc-400">4k</span>,{' '}
                <span className="font-mono text-zinc-400">doi dang</span>
              </div>
            </div>
          ) : (
            groupedSections.map((section) => (
              <div key={section.group} className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 px-1">
                  {section.group}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {section.items.map(({ item, flatIdx }) => {
                    const isHighlighted = flatIdx === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          itemRefs.current[item.id] = el;
                        }}
                        type="button"
                        onMouseEnter={() => setSelectedIndex(flatIdx)}
                        onClick={() => executeItem(item)}
                        className={`text-left p-2.5 rounded-lg border transition-colors flex items-start justify-between gap-2.5 group ${
                          isHighlighted
                            ? 'bg-[#202026] border-primary-400/50'
                            : 'bg-[#17171B] hover:bg-[#1D1D22] border-white/[0.07]'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            {item.isActive && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-primary-400 flex-none"
                                title="Đang kích hoạt"
                              />
                            )}
                            <span
                              className={`text-xs font-medium truncate transition-colors ${
                                isHighlighted ? 'text-primary-300' : 'text-zinc-100 group-hover:text-primary-300'
                              }`}
                            >
                              {item.name}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-500 leading-snug line-clamp-2">
                            {item.desc}
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border flex-none ${
                            item.isActive
                              ? 'bg-primary-500/15 text-primary-300 border-primary-400/40'
                              : 'bg-black/40 text-zinc-400 border-white/[0.06]'
                          }`}
                        >
                          {item.tag}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Leica Telemetry Footer */}
        <div className="px-4 py-2 border-t border-white/[0.07] bg-[#0C0C0E] flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-zinc-500">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="px-1 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-300">↑↓</kbd> Chọn
            </span>
            <span>
              <kbd className="px-1 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-300">↵</kbd> Mở ngay
            </span>
            <span>
              <kbd className="px-1 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-300">ESC</kbd> Đóng
            </span>
          </div>
          <div className="flex items-center gap-2 text-zinc-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>
              EXIF: {antiAiSnapshot.cameraPreset.replace('_', ' ')} •{' '}
              {antiAiSnapshot.stealthLevel === 'ultra_stealth'
                ? 'ULTRA STEALTH'
                : antiAiSnapshot.stealthLevel === 'advanced'
                ? 'ADVANCED'
                : 'BALANCED'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
