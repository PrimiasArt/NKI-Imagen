# HLC IMAGEN v4.3 / NKI STUDIO — CORE PROJECT ARCHITECTURE & OVERVIEW
> **SINGLE SOURCE OF TRUTH (SSOT) FOR DEVELOPERS & AI ASSISTANTS**  
> *Đọc tệp này trước khi phân tích hoặc triển khai bất kỳ tính năng nào. Không cần quét toàn bộ codebase.*  
> *Phiên bản: 4.8.0 | Môi trường: 100% Client-Side Web Application + PWA Offline Support*

---

## 1. TỔNG QUAN DỰ ÁN & CÔNG NGHỆ CỐT LÕI (TECH STACK)

- **Tên dự án**: HLC Imagen v4.3 (NKI Studio) — Google Gemini Standalone Studio.
- **Mục tiêu**: Nền tảng chuyên nghiệp độc lập kết hợp giữa **Tạo ảnh AI cao cấp (Imagen 3 / Gemini)**, **Thiết kế Prompt đa chiều (12-Field Structured JSON)**, **Studio chỉnh sửa ảnh Photoshop Pro (Curves, HSL, Liquify, Brushes, 3D Lighting)**, và **Bộ khử dấu vết AI quang học (Bypass Hive Detect & SynthID)**.
- **Không có Backend Server**: 100% Logic chạy trực tiếp trên Client (Browser Canvas 2D, Web Workers, IndexedDB, LocalStorage, Web APIs).

### Ngăn xếp Công nghệ (Tech Stack):
| Hạng mục | Công nghệ sử dụng | Mục đích |
| :--- | :--- | :--- |
| **Giao diện & Ngôn ngữ** | React 19, TypeScript 5.8, Vite 6 | Giao diện Single Page Application (SPA), hiệu năng cực cao |
| **Tạo kiểu (Styling)** | Tailwind CSS, Glassmorphism UI | Giao diện hiện đại, chế độ tối chuẩn Studio, đổ bóng mờ |
| **AI SDK** | `@google/genai` (^1.30.0) | Gọi trực tiếp Google Gemini API & Imagen 3 |
| **Xử lý Đồ họa & Spline** | HTML5 Canvas 2D, `ImageData`, `d3` (^7.9.0) | Đồ thị Curves 4 kênh, bộ lọc ảnh, xử lý pixel đa luồng |
| **Xử lý Siêu dữ liệu EXIF** | `piexifjs` (^1.0.6) | Nhúng và tẩy rửa EXIF máy ảnh phần cứng (Sony, Leica, Canon) |
| **Lưu trữ Cục bộ** | IndexedDB, File System Access API | Lưu trữ Gallery hàng ngàn ảnh, đồng bộ thư mục máy tính |
| **Đồng bộ Đám mây** | Google Drive API, Firebase Auth | Sao lưu ảnh và metadata lên Google Drive cá nhân |
| **Đóng gói & Offline** | `vite-plugin-pwa`, `jszip` | Hoạt động offline PWA, xuất file nén hàng loạt ZIP |

---

## 2. BẢN ĐỒ CẤU TRÚC THƯ MỤC & MODULES (DIRECTORY MAP)

```text
f:\Project\NKI v4.3/
├── App.tsx                     # Điều phối viên trung tâm: State toàn cục, router AppMode, thanh công cụ chính
├── types.ts                   # Định nghĩa hợp đồng dữ liệu toàn hệ thống (Types & Interfaces)
├── main.tsx                   # Điểm khởi chạy React DOM
├── index.html                 # Template HTML & Font assets
├── vite.config.ts             # Cấu hình Vite & PWA Service Worker
├── PROJECT_OVERVIEW.md        # Tệp này (Single Source of Truth)
├── components/                # Toàn bộ giao diện người dùng (Modals, Panels, Controls)
│   ├── LeicaPromptCards.tsx   # Giao diện Thẻ Nhiếp Ảnh trực quan thay thế JSON thô (Tiêu cự Leica, Ánh sáng, Màu phim, Khóa nhân vật)
│   ├── LeicaFilmstripDock.tsx # Dải phim 35mm dưới đáy màn hình (16 tấm gần nhất + thao tác 1-chạm nối luồng)
│   ├── LeicaOmnibarModal.tsx  # Thanh lệnh nhanh ⌘K / Ctrl+K (tìm không dấu, phím mũi tên, chuyển bàn làm việc & EXIF 1-chạm)
│   ├── JsonPromptEditor.tsx   # Trình biên tập hỗ trợ chuyển đổi 2 chế độ: [Thẻ Nhiếp Ảnh | { } JSON]
│   ├── PhotoStudio/           # Phòng tối Photoshop Pro 4 giai đoạn + Rèm kéo Trước/Sau (\) + Menu chuột phải
│   └── *.tsx                  # Các Modals tính năng (Storyboarding, Consistency, Presets, v.v.)
└── services/                  # Toàn bộ thuật toán & dịch vụ xử lý logic
```

### Chi tiết các tệp trong `services/`:
1. **AI & Sinh ảnh / Text**:
   - `geminiService.ts`: Lõi kết nối `@google/genai`, xử lý Prompt-to-JSON, Image-to-JSON, sinh ảnh Imagen 3, chuỗi fallback models, cooling quota 429.
   - `modelConfigService.ts`: Quản lý cấu hình danh sách model Gemini & Imagen.
   - `generationQueueService.ts` / `pipelineQueueService.ts`: Hàng đợi tạo ảnh tuần tự hoặc song song kèm cơ chế retry.
   - `rateLimitService.ts`: Đo đạc RPM, TPM, tính toán thời gian hạ nhiệt "Synaptic Cooling".
2. **Khử Dấu AI & Thấu Kính (Anti-AI Camouflage — Optical ISP v2 + Zero-Leakage)**:
   - `antiAiCamouflageService.ts`: **Lõi Optical ISP v2 & Zero-Leakage Pipeline**. Tự động khử dấu ngay tại đầu ra mọi luồng sinh/biên tập ảnh (`ensureCamouflagedOutput` kèm `O(1)` Idempotency Guard + `ImageUniqueID` parity chống nén lặp). Hợp nhất nội suy bậc 3 Catmull-Rom Bicubic lệch pha lưới VAE/ViT (`8x8`/`16x16`), nén đỉnh sáng CMOS Highlight Knee khóa cứng 5500K, vi mao mạch dưới da trung bình bằng 0 (`6.5px`), hạt cảm biến Bayer CFA tương quan không gian (`2.4px`), bù nét bảo vệ vùng phẳng và nhúng EXIF phần cứng (Bypass `imagedetector.com` TruthScan, Hive Detect & SynthID).
3. **Photo Studio & Photoshop Engine**:
   - `photoshopCurvesService.ts`: Lõi tính toán đường cong Spline 4 kênh (RGB, Red, Green, Blue) & Histogram Levels.
   - `photoshopHslService.ts`: Lõi điều chỉnh màu chọn lọc 8 dải màu (Red, Orange, Yellow, Green, Aqua, Blue, Purple, Magenta).
   - `photoshopLiquifyService.ts`: Lõi nắn biến dạng lưới (Forward Warp, Push, Reconstruct, Pucker, Bloat).
   - `photoshopRetouchBrushService.ts`: Cọ Dodge & Burn, Clone Stamp, Healing Brush trên Canvas.
   - `opticalBokehService.ts`: Giả lập độ mở khẩu ống kính vật lý ($f/1.2 - f/16$), lá khẩu đa giác, méo quang học mắt mèo (cat-eye vignette).
   - `studioLighting3DService.ts` / `relightingService.ts`: Đèn Studio 3D ảo, tính toán pháp tuyến (Normal maps) và ánh sáng khối.
   - `frequencySeparationService.ts`: Kỹ thuật tách tần số làm mịn da (Texture cao tần vs Tone hạ tần).
   - `goboProjectorService.ts`: Chiếu bóng sáng hoa văn qua cửa sổ / rèm cửa (Gobo).
   - `volumetricAtmosphereService.ts`: Hiệu ứng thời tiết sương mù, mưa tuyết, luồng sáng volumetric ray.
   - `photoStudioInstructionData.ts`: Cơ sở tri thức hướng dẫn sử dụng Studio chi tiết cho từng công cụ.
4. **Nhân vật Nhất quán & Biometric Core v2.0 (Eco-Token Multi-View)**:
   - `consistencyService.ts`: Quản lý kho nhân vật đa ảnh trên IndexedDB, 3 chế độ khóa đồng bộ (`face_only`, `face_hair_body`, `full_continuity`) và Ghim Ảnh Neo Chuẩn (`isPinned`).
   - `biometricCoreService.ts`: Lõi **Biometric Core v2.0** — lập chỉ mục album lớn (40+ ảnh) bằng Contact-Sheet tiết kiệm ~95% token, tự trích xuất ảnh cận mặt `1:1` (`512x512` = 1 tile ~258 token), đóng gói 4 góc mặt vào 1 tấm Multi-View Sheet, Xưởng sinh góc mặt/góc dáng chuẩn (`generateSyntheticBiometricAnchor`) và Khóa Nét Mặt 2 Lượt (`refineWideShotFaceBiometrics`).
   - `biometricMorphService.ts` / `characterTurnaroundService.ts`: Biến đổi độ tuổi/biểu cảm và tạo bộ ảnh xoay 360 độ.
5. **Video & Storyboard**:
   - `cinematicStoryboardService.ts`: Phân cảnh kịch bản điện ảnh, kết nối prompt cho Veo.
   - `talkingActorService.ts`: Tạo chuyển động khẩu hình và biểu cảm diễn viên.
   - `voiceDirectorService.ts`: Điều hướng giọng đọc và nhịp độ âm thanh.
6. **Lưu trữ, Đám mây & Hệ thống**:
   - `indexedDbService.ts`: Lưu trữ kho ảnh Gallery dưới client, truy xuất cực nhanh.
   - `googleService.ts`: Xác thực OAuth và tải ảnh tự động lên Google Drive.
   - `cloudVaultService.ts` / `vaultSyncService.ts`: Đồng bộ kho nhân vật.
   - `i18nService.ts`: Đa ngôn ngữ (Tiếng Việt, English, Japanese).
   - `presetService.ts` / `promptHistoryService.ts` / `promptSnapshotService.ts`: Quản lý preset và lịch sử prompt.

---

## 3. CẤU TRÚC DỮ LIỆU CỐT LÕI (`types.ts`)

### A. Chuẩn Prompt 12-Field JSON (`ImagePromptJson`)
```typescript
export interface ImagePromptJson {
  subject: string;            // Chủ thể chính (chi tiết nhân vật, trang phục, dáng vẻ)
  art_style: string;          // Phong cách nghệ thuật (Candid photo, cinematic, oil painting, v.v.)
  posing: string;             // Dáng đứng, cử chỉ, hướng nhìn
  lighting: string;           // Thiết lập ánh sáng (Rembrandt, softbox, ambient, golden hour)
  color_palette: string;      // Bảng màu chủ đạo (warm tones, pastel, moody teal & orange)
  composition: string;        // Bố cục khung hình (Rule of thirds, centered, close-up, wide)
  camera_angle: string;       // Góc máy & tiêu cự (Eye-level, low-angle, 85mm portrait, 35mm lens)
  texture: string;            // Chi tiết chất liệu (Fabric weave, polished wood, wet pavement)
  skin_texture: string;       // Vân da sinh học (Natural pores, fine lines, subtle peach fuzz)
  font: string;               // Phông chữ (nếu có chữ trong ảnh)
  mood: string;               // Cảm xúc & bầu không khí (Serene, intense, nostalgic, dreamy)
  additional_details: string; // Chi tiết nền, thời tiết, phụ kiện bổ sung
}
```

### B. Thiết lập Khử Dấu AI (`AntiAiCamouflageSettings`)
```typescript
export type CameraPresetType = 'SONY_A7IV' | 'FUJIFILM_XT4' | 'CANON_R5' | 'LEICA_M11' | 'IPHONE_15_PRO';
export type AntiAiStealthLevel = 'balanced' | 'advanced' | 'ultra_stealth';

export interface AntiAiCamouflageSettings {
  enabled: boolean;
  stealthLevel?: AntiAiStealthLevel; // 'ultra_stealth' khuyên dùng để bypass Hive Detect
  grainIntensity: number;            // 0.005 đến 0.030 (chuẩn studio 0.016)
  microResample: boolean;            // Vi dịch chuyển đàn hồi sub-pixel (< 0.28px) phá vỡ SynthID
  cameraPreset: CameraPresetType;    // Giả lập máy ảnh thực tế
  stripMetadata: boolean;            // Xóa C2PA / XMP của AI
  jpegQuality: number;               // 0.98 (Studio Extra Fine Quality)
  bayerCfaEmulation?: boolean;       // Giả lập cảm biến RGGB Poisson-Gaussian
  chromaticAberration?: boolean;     // Tán sắc quang học song tuyến viền thấu kính
  dermisTexture?: boolean;           // Cấy lỗ chân lông da tự nhiên xóa da sáp AI
  synthIdDisruption?: boolean;       // Dither hỗn loạn dải tần trung SynthID
}
```

### C. Mục Gallery (`GalleryItem`) & Siêu dữ liệu
```typescript
export interface GalleryItem {
  id: string;
  src: string;                  // Base64 Data URL hoặc Blob URL
  type: 'JSON_TO_IMG' | 'POSE' | 'COMPOSE' | 'UPSCALE';
  createdAt: number;
  description?: string;
  metadata?: {
    promptJson: ImagePromptJson;
    model: string;
    aspectRatio: string;
    seed?: number;
    upscaledFrom?: string;
  };
  collectionId?: string;
  driveFileId?: string;
}
```

---

## 4. CÁC QUY TRÌNH XỬ LÝ QUAN TRỌNG (PIPELINES)

### Pipeline 1: Tạo Prompt & Phân tích Đa Phương Thức
```mermaid
flowchart TD
    Raw["User Input (Text / Image)"] --> Engine["geminiService.ts"]
    Engine --> ModelFallback{"Model Chain Fallback"}
    ModelFallback -->|"Thử 1"| M1["gemini-2.5-flash"]
    ModelFallback -->|"Thử 2"| M2["gemini-3.6-flash"]
    ModelFallback -->|"Thử 3"| M3["gemini-2.0-flash"]
    M1 & M2 & M3 --> Parse["JSON Sanitizer & Fixer"]
    Parse --> PJSON["12-Field ImagePromptJson"]
    PJSON --> Quality["promptQualityService.ts (Thang điểm 100 S/A/B/C/D)"]
    Quality --> UI["JsonPromptEditor.tsx"]
```

### Pipeline 2: Sinh Ảnh & Khắc Phục Lỗi Hạn Ngạch 429 (Synaptic Cooling)
- **Sinh ảnh**: Dùng `imagen-3.0-generate-002` hoặc `gemini-2.5-flash` tạo ảnh chất lượng cao.
- **Xử lý 429 Quota Exceeded**:
  - Tự động bắt lỗi HTTP 429 từ Google API.
  - Phân tích số giây chờ từ `retryAfterSeconds` hoặc header.
  - Kích hoạt **Synaptic Cooling Banner**: Hiển thị đồng hồ đếm ngược trực quan cho người dùng, đóng băng các yêu cầu tạo mới để bảo vệ API key không bị khóa.

### Pipeline 3: Photo Studio Pro (Photoshop Suite & Computational Optics)
Xử lý ảnh trực tiếp trên Canvas đa lớp (`PhotoStudioWorkspace.tsx`):
1. **Curves & Levels 4-Channel**: Tính toán bảng tra cứu (LUT 256 phần tử) từ thuật toán Spline qua thư viện `d3`. Hỗ trợ kênh RGB tổng, Kênh Đỏ, Lục, Lam riêng biệt.
2. **8-Channel Selective HSL**: Chuyển đổi RGB $\leftrightarrow$ HSL ở tốc độ 60fps qua mảng TypedArray `Uint8ClampedArray`. Cho phép đổi màu độc lập (ví dụ: chỉ chỉnh màu áo xanh hoặc da cam).
3. **Liquify Mesh Warp**: Chia ảnh thành lưới tam giác / mắt lưới vi mô, biến dạng ảnh tức thời bằng chuột (Forward Warp, Reconstruct, Bloat, Pucker).
4. **Dodge & Burn & Clone Stamp**: Cọ vẽ tăng sáng/dìm tối khối vùng mặt theo bán kính và độ phơi sáng; cọ sao chép mẫu điểm ảnh (Alt + Click).
5. **Frequency Separation (Mịn da tách tần)**: Tách ảnh thành 2 lớp: High-Frequency (vân da, lỗ chân lông, độ sắc) và Low-Frequency (sắc tố màu, vùng tối sáng) để tẩy mụn mà không làm mất chất da.
6. **Instruction Guide System**: Hệ thống tài liệu 2 chế độ: Tab Hướng Dẫn cố định + Thẻ nổi Draggable Glass card bấm phím F1.

### Pipeline 4: Anti-AI Camouflage Optical ISP v2 & Zero-Leakage Pipeline (Bypass TruthScan `imagedetector.com` & Hive Detect)
**Cơ chế khép kín 100% đầu ra và đánh sập cả mạng ViT Grad-CAM (TruthScan) lẫn CNN/DCT (Hive Detect) mà giữ trọn độ sắc nét & tông da 5500K:**
1. **Zero-Leakage & Idempotency Guard**: Tự động gọi `ensureCamouflagedOutput` ngay tại đầu ra của toàn bộ 12 dịch vụ sinh/chỉnh ảnh (`geminiService`, `biometricCoreService`, `aiStudioService`, `inpaintingService`, `virtualTryOnService`, `characterTurnaroundService`, `biometricMorphService`, v.v.) và các kênh lưu trữ (`Gallery`, `CharacterVaultModal`, `ZIP`, `Local Disk`, `Google Drive`). Nhờ bộ nhớ chữ ký `O(1)` và `ImageUniqueID` XOR parity, ảnh không bao giờ bị nén JPEG lặp 2 lần (nếu người dùng đổi dòng máy ảnh khi tải về, chỉ thay header EXIF trong `< 2ms`).
2. **Single-Pass Catmull-Rom Bicubic Optical Desync**: Hợp nhất vi co khung (`~0.45%`), vi xoay trục cảm biến (`~0.07°`), cong trường thấu kính, 3 sóng đàn hồi vô tỉ (`53/29/13.7px`) và tán sắc `Radial Lateral CA` trong duy nhất 1 lượt nội suy bậc 3 Catmull-Rom (`4x4` tap) — phá sạch lưới patch `8x8` & `16x16` mà sắc nét hơn nội suy song tuyến kép.
3. **5500K-Locked Skin CMOS Highlight Knee & Zero-Mean Sub-Dermal Micro-Chroma**: Đặc trị vùng Heatmap đỏ trên gò má, sống mũi, trán và xương quai xanh của TruthScan bằng nén đỉnh sáng CMOS thuần Luminance (không đổi sắc độ, tuyệt đối không ám vàng) kết hợp vi biến thiên mao mạch dưới da trung bình bằng `0.000` ở dải tương quan `6.5px`.
4. **Demosaiced Bayer CFA Correlated Photon Grain (`2.4px` FWHM)**: Mô phỏng tương quan không gian hậu nội suy RGGB (`1/f^β`) kèm `TPDF Sub-LSB Dither`, sống sót qua lượng tử hóa DCT `8x8` (JPEG `0.96`) mà mắt thường nhìn ở `100% zoom` vẫn thấy da mịn màng, tự nhiên.
5. **Edge-Protected Optical Acutance & Hardware EXIF**: Chỉ bù nét vi biên (`+22%`) trên chi tiết thật (mắt, lông mi, tóc, vải), giữ `0%` hạt nhiễu ở nền phẳng, đồng bộ đuôi `.jpg` chuẩn MIME và nhúng đầy đủ EXIF phần cứng (`Sony A7 IV`, `Leica M11`, `Canon R5`, `Fujifilm X-T4`, `iPhone 15 Pro Max`).

---

## 5. QUẢN LÝ TRẠNG THÁI & LOCAL STORAGE (STORAGE CONTRACTS)

| Khóa (Key) | Kiểu dữ liệu | Mô tả |
| :--- | :--- | :--- |
| `gemini_api_key` | `string` | Google Gemini API Key của người dùng |
| `nki_anti_ai_settings` | `AntiAiCamouflageSettings` | Cấu hình cấp độ khử dấu AI, preset máy ảnh, độ hạt |
| `nki_user_presets` | `PersonalPreset[]` | Danh sách preset prompt do người dùng tự lưu |
| `nki_prompt_snapshots` | `PromptSnapshot[]` | Các snapshot lưu trạng thái prompt tại từng thời điểm |
| `nki_character_vault` | `CharacterPersona[]` | Kho nhân vật nhất quán và dữ liệu sinh trắc học |
| `app_storage_settings` | `AppStorageSettings` | Cấu hình tự động lưu Gallery, Google Drive, thư mục máy tính |
| `app_language` | `'vi' \| 'en' \| 'ja'` | Ngôn ngữ giao diện hiện tại |
| `nki_studio_finish` | `'brass' \| 'titanium' \| 'slate'` | Vật liệu hoàn thiện thân máy Leica (Brass mặc định, Titanium, Graphite) |
| `nki_leica_prompt_view` | `'visual' \| 'json'` | Chế độ hiển thị trình soạn thảo Prompt (Thẻ Nhiếp Ảnh mặc định hoặc JSON thô) |

---

## 5B. KIẾN TRÚC GIAO DIỆN & TRẢI NGHIỆM NGƯỜI DÙNG (LEICA TITANIUM & BRASS UX-FIRST)

1. **Triết lý Phòng Tối Quang Học (Optical Darkroom)**:
   - Bề mặt trung tính chuẩn màu (`#0B0B0C` $\to$ `#202025`), viền mảnh `1px` (`border-white/[0.08]`), điểm nhấn Đồng Champagne (`#C8A97E`) và chấm đỏ nút chụp Leica (`#D9232E`). Không dùng hiệu ứng đèn neon loè loẹt gây sai lệch nhận thức màu sắc ảnh.
2. **Thẻ Nhiếp Ảnh Trực Quan (`LeicaPromptCards.tsx`)**:
   - Mặc định ẩn cú pháp JSON phức tạp; cung cấp ô nhập ý tưởng tự nhiên (hoặc dán JSON tự nhận diện), chọn nhanh Nhân vật đã khóa, Thước tiêu cự khắc laser (`24mm` – `135mm`), Ánh sáng & Màu phim 1 chạm (*Kodak Portra 400*, *Leica Trung Tính*, *Điện Ảnh Trầm Ấm*, *Fuji Trong Trẻo*) và ngăn mở rộng cho 6 trường phụ.
3. **Bàn Chụp Tức Thì Không Khóa Giao Diện (Non-Blocking Shutter & Viewfinder)**:
   - Mở ứng dụng vào thẳng tab **Tạo ảnh (`JSON_TO_IMG`)**. Nút chụp đỏ Leica ghim nổi (`sticky bottom-2`, phím tắt `Ctrl+Enter`) cho phép bấm chụp nối hàng đợi liên tục (`Queue Next`) trong khi khung ngắm bên phải vẫn giữ nguyên ảnh cũ để xem, sửa Studio hoặc tải về.
   - Thanh hành động nối luồng 1 chạm ngay dưới ảnh và **Dải Phim 35mm (`LeicaFilmstripDock.tsx`)** dưới đáy giúp chuyển ảnh sang *Photo Studio*, *Đổi dáng*, *Nâng 4K*, *Lấy khuôn mặt* hoặc *Tải Khử Dấu AI* không cần tải xuống rồi upload lại.
4. **Photo Studio 4 Giai Đoạn & Rèm Kéo Trước/Sau (`PhotoStudioWorkspace.tsx`)**:
   - Gom 16 công cụ thành 4 bước tuần tự (`01 Khung & Dáng` $\to$ `02 Da & Nét` $\to$ `03 Màu & Đèn` $\to$ `04 AI & Lớp`), tích hợp **Rèm kéo Trước/Sau trực tiếp** (phím `\`) và **Menu công cụ nhanh chuột phải** ngay trên Canvas.
5. **Thanh Lệnh Nhanh Leica Omnibar (`LeicaOmnibarModal.tsx`, `⌘K` / `Ctrl+K`)**:
   - Tìm kiếm tiếng Việt không dấu, điều hướng bàn phím `↑↓` + `Enter`, chuyển nhanh mọi bàn làm việc, bật `Ultra Stealth Pro` và đổi EXIF máy ảnh (`Leica M11`, `Sony A7 IV`, `Canon R5`) trong 1 thao tác.

---

## 6. QUY TẮC PHÁT TRIỂN & TRÁNH LỖI (DEVELOPMENT GUIDELINES)

1. **Luôn kiểm tra biên dịch bằng lệnh Build**:
   - Khi chỉnh sửa bất kỳ file TypeScript/React nào, chạy lệnh:
     ```powershell
     npm.cmd run build
     ```
   - Đảm bảo Vite biên dịch hoàn tất với exit code 0 (`built in ...s`).
2. **Không làm chậm Canvas 2D**:
   - Mọi thao tác xử lý điểm ảnh lớn ($1024 \times 1024$ trở lên) phải thao tác trực tiếp trên `Uint8ClampedArray` của `ImageData.data`.
   - Tránh gọi `ctx.getImageData` / `ctx.putImageData` nhiều lần trong vòng lặp hoạt ảnh.
3. **Đảm bảo tính tương thích ngược (Backward Compatibility)**:
   - Khi hàm `applyAntiAiCamouflage` trả về kết quả, luôn cung cấp cả hai thuộc tính `dataUrl` và `camouflagedDataUrl` để không làm đứt gãy các component cũ.
4. **Không viết lại toàn bộ file nếu chỉ sửa một hàm**:
   - Sử dụng công cụ `replace_file_content` theo từng khối chính xác để tiết kiệm context và thời gian.
5. **Đường dẫn trên Windows**:
   - Dùng đường dẫn Windows chuẩn `f:\Project\NKI v4.3` hoặc dấu gạch chéo xuôi `f:/Project/NKI v4.3` trong Markdown link.

---

## 7. MỤC TRA CỨU NHANH THEO YÊU CẦU (QUICK REFERENCE INDEX)

- **Khi cần can thiệp Photoshop / Chỉnh sửa ảnh / Cọ vẽ**:
  $\to$ Xem [`components/PhotoStudio/PhotoStudioWorkspace.tsx`](file:///f:/Project/NKI%20v4.3/components/PhotoStudio/PhotoStudioWorkspace.tsx) và các file tương ứng trong `services/photoshop*.ts`.
- **Khi cần tối ưu khử dấu vết AI / Bypass Detectors / EXIF**:
  $\to$ Xem [`services/antiAiCamouflageService.ts`](file:///f:/Project/NKI%20v4.3/services/antiAiCamouflageService.ts) và tab Anti-AI trong [`components/SettingsModal.tsx`](file:///f:/Project/NKI%20v4.3/components/SettingsModal.tsx).
- **Khi cần sửa đổi gọi API Gemini / Imagen / Hạn ngạch**:
  $\to$ Xem [`services/geminiService.ts`](file:///f:/Project/NKI%20v4.3/services/geminiService.ts) và [`services/rateLimitService.ts`](file:///f:/Project/NKI%20v4.3/services/rateLimitService.ts).
- **Khi cần sửa đổi Type hoặc Interface dữ liệu**:
  $\to$ Xem [`types.ts`](file:///f:/Project/NKI%20v4.3/types.ts).
- **Khi cần bổ sung hướng dẫn thao tác trong Studio**:
  $\to$ Xem [`services/photoStudioInstructionData.ts`](file:///f:/Project/NKI%20v4.3/services/photoStudioInstructionData.ts).
- **Khi cần điều chỉnh Gallery / Lưu trữ ảnh**:
  $\to$ Xem [`services/indexedDbService.ts`](file:///f:/Project/NKI%20v4.3/services/indexedDbService.ts) và [`services/googleService.ts`](file:///f:/Project/NKI%20v4.3/services/googleService.ts).
