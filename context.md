# NKI STUDIO / NKI IMAGEN — BẢN BÀN GIAO NGỮ CẢNH CHI TIẾT (`context.md`)

> **Tài liệu bàn giao toàn diện cho phiên hội thoại mới (Handoff Context)**
> - **Cập nhật lúc**: `2026-12-16 13:30 (UTC+7)`
> - **Thư mục làm việc (Workspace)**: `f:\Project\NKI v4.3`
> - **Phiên bản hiện tại (`package.json`)**: `4.8.0` (`nki-studio-imagen`)
> - **Git Branch & HEAD**: `main` @ commit `ac773f1` (đã đồng bộ 100% với `origin/main` tại `https://github.com/PrimiasArt/NKI-Imagen.git`)
> - **Môi trường kiểm thử chính thức**: **https://nki-imagen.vercel.app** (100% Client-Side SPA + PWA, Vercel tự động build & deploy khi push lên `origin main`)

---

## 1. QUY TẮC BẮT BUỘC KHI LÀM VIỆC (`AGENTS.md`)

Mọi phiên hội thoại mới **BẮT BUỘC** tuân thủ nghiêm ngặt 3 quy tắc trong [`AGENTS.md`](file:///f:/Project/NKI%20v4.3/AGENTS.md):

1. **TUYỆT ĐỐI KHÔNG chạy Local Dev Server**:
   - **KHÔNG** chạy `npm run dev`, `vite`, `vite preview`, hay mở bất kỳ cổng `localhost` nào. Người dùng kiểm thử trực tiếp trên bản production **https://nki-imagen.vercel.app**.
2. **Quy trình Bump Version → Build → Commit → Push Vercel**:
   - Trước mỗi đợt push cập nhật tính năng / giao diện / sửa lỗi lên GitHub, **luôn tăng `"version"` trong [`package.json`](file:///f:/Project/NKI%20v4.3/package.json)** (ví dụ `4.7.0` → `4.7.1` hoặc `4.8.0`). [`vite.config.ts`](file:///f:/Project/NKI%20v4.3/vite.config.ts) sẽ tự động nhúng `APP_VERSION` vào Header, Settings và PWA Service Worker.
   - Luôn kiểm tra biên dịch bằng PowerShell:
     ```powershell
     npm.cmd run build
     ```
     *(Lưu ý môi trường shell là **Windows PowerShell 5.1**: không dùng toán tử `&&` hay `||`; dùng `; if ($LASTEXITCODE -eq 0) { ... }`).*
   - Khi `npm.cmd run build` trả về exit code `0`, thực hiện `git commit` (chuẩn Conventional Commits) và `git push origin main`.
3. **Tài liệu Kiến trúc Chuẩn (Single Source of Truth)**:
   - Đọc [`PROJECT_OVERVIEW.md`](file:///f:/Project/NKI%20v4.3/PROJECT_OVERVIEW.md) trước khi phân tích hoặc mở rộng tính năng để tránh quét toàn bộ dự án gây tốn token. Luôn cập nhật `PROJECT_OVERVIEW.md` khi thêm module mới.
4. **Lưu ý phần cứng ổ `F:`**:
   - Dự án nằm trên ổ `F:` (`f:\Project\NKI v4.3`). Đôi khi ổ `F:` tạm ngắt kết nối khi máy nghỉ; nếu gặp lỗi `f:\Project\NKI v4.3: no such directory`, dừng thao tác và nhắc người dùng kết nối lại ổ `F:`.
   - Các file mã nguồn trên Windows dùng chuẩn xuống dòng `CRLF (\r\n)`. Tránh gọi nhiều lệnh `edit_file` song song lên **cùng một file** để không gây lệch `LF`/`CRLF`.

---

## 2. TỔNG QUAN KIẾN TRÚC & TRẠNG THÁI HIỆN TẠI (`v4.8.0`)

### 2.1. Ngăn xếp công nghệ & Hệ thống Model AI (`v4.8.0`)
- **Frontend**: React 19.2, TypeScript 5.8, Vite 6.2, Tailwind CSS, HTML5 Canvas 2D (`ImageData` / `Uint8ClampedArray`), `d3` v7.9 (Spline Curves), `piexifjs` v1.0.6 (nhúng/tẩy EXIF máy ảnh phần cứng), `jszip` v3.10, IndexedDB + File System Access API + Google Drive OAuth Sync + `vite-plugin-pwa` v2.0.
- **SDK & Models hiện hành** ([`services/modelConfigService.ts`](file:///f:/Project/NKI%20v4.3/services/modelConfigService.ts), [`services/geminiService.ts`](file:///f:/Project/NKI%20v4.3/services/geminiService.ts)):
  - **Model tạo/biên tập ảnh mặc định (`studioModel`)**: `gemini-nano-banana-2.1` (*Nano Banana 2.1* — bám nhân vật & trang phục tốt nhất, hỗ trợ 1K/2K/4K, chi phí ngang bản Lite).
  - **Các model ảnh khác**: `gemini-3-pro-image` (*Pro 3 Image / Nano Banana Pro* — mặc định cho Upscale 4K), `gemini-3.1-flash-image` (*Nano Banana 2*), `gemini-3.1-flash-lite-image` (*Nano Banana 2 Lite*).
  - **Model phân tích đa phương thức & ngôn ngữ mặc định (`analysisModel`)**: `gemini-4-hydrogen` (chuỗi fallback: `gemini-3.8-flash` → `gemini-3.5-flash-lite`).
  - Hệ thống tự động migrate các cấu hình model cũ đã ngừng hoạt động (`imagen-*`, `gemini-2.0-*`, `gemini-2.5-*`) trong `localStorage` (`nki_studio_model_config`) sang thế hệ model mới.

### 2.2. Ngôn ngữ Thiết kế Giao diện: **Leica Titanium & Brass Optical Darkroom**
Toàn bộ giao diện tuân thủ nghiêm ngặt triết lý phòng tối quang học chuẩn màu (định nghĩa trong [`index.css`](file:///f:/Project/NKI%20v4.3/index.css), [`index.html`](file:///f:/Project/NKI%20v4.3/index.html) và [`App.tsx`](file:///f:/Project/NKI%20v4.3/App.tsx)):
- **Bề mặt trung tính chuẩn màu**: Dark mode dùng dải xám than quang học `#0B0B0C` → `#0F0F12` → `#131316` → `#18181C` → `#202025` (không ám xanh tím neon làm lệch nhận thức màu ảnh); hỗ trợ cả Light Mode phân cấp rõ ràng (`e5ef1cd`).
- **Vật liệu & Điểm nhấn**: Viền mảnh `1px` (`border-white/[0.08]`), bo góc cơ khí `8px–12px`, sắc nhấn **Brushed Champagne Brass** (`#C8A97E` / biến CSS `primary-*`), hỗ trợ 3 chất liệu thân máy trong `⌘K` / Settings: `Brass` (mặc định), `Titanium`, `Graphite` (`slate`).
- **Chấm đỏ Leica (`#D9232E`)**: Chỉ dành riêng cho nút chụp (Shutter), đèn báo sẵn sàng trên Header và chỉ báo phơi sáng. **Tuyệt đối không dùng đèn neon loè loẹt, bo tròn kiểu đồ chơi hay hiệu ứng nhún nhảy gây rối mắt.**

### 2.3. Lịch sử các đợt nâng cấp lớn gần đây (theo thứ tự thời gian tới `v4.8.0`)
1. **`b22a200` — Nâng cấp toàn diện UX-First 3 tầng trên nền Leica Titanium & Brass**:
   - **Tầng 1 (Xóa bỏ cú sốc JSON & Bàn chụp không khóa)**:
     - Tạo [`components/LeicaPromptCards.tsx`](file:///f:/Project/NKI%20v4.3/components/LeicaPromptCards.tsx) & tích hợp nút chuyển `[Thẻ Nhiếp Ảnh | { } JSON]` trong [`components/JsonPromptEditor.tsx`](file:///f:/Project/NKI%20v4.3/components/JsonPromptEditor.tsx) (mặc định mở `Thẻ Nhiếp Ảnh`, lưu `nki_leica_prompt_view`). Hỗ trợ ô nhập ý tưởng tự nhiên (hoặc dán thẳng JSON tự nhận diện), khóa nhân vật 1 chạm, thước tiêu cự khắc laser (`24mm`, `35mm`, `50mm`, `85mm`, `135mm`), chip Ánh sáng & Màu phim thật (*Kodak Portra 400*, *Leica Trung Tính*, *Điện Ảnh Trầm Ấm*, *Fuji Trong Trẻo*).
     - Mặc định vào thẳng bàn **Tạo ảnh (`AppMode.JSON_TO_IMG`)**; ghim **Nút Chụp Đỏ Leica** (`Ctrl + Enter`) cho phép bấm chụp nối hàng đợi (`Queue Next`) mà không khóa khung ngắm ảnh cũ; thêm thanh hành động nối luồng 1 chạm dưới ảnh và **Dải phim 35mm** [`components/LeicaFilmstripDock.tsx`](file:///f:/Project/NKI%20v4.3/components/LeicaFilmstripDock.tsx) dưới đáy màn hình.
   - **Tầng 2 (Photo Studio 4 giai đoạn & Rèm kéo Trước/Sau)** trong [`components/PhotoStudio/PhotoStudioWorkspace.tsx`](file:///f:/Project/NKI%20v4.3/components/PhotoStudio/PhotoStudioWorkspace.tsx):
     - Gom 16 nút công cụ thành 4 bước tuần tự: `01 Khung & Dáng`, `02 Da & Nét`, `03 Màu & Đèn`, `04 AI & Lớp`.
     - Thêm **Rèm kéo so sánh Trước/Sau trực tiếp** trên Canvas (nút `◧ Kéo Trước/Sau` hoặc phím tắt `\`) và **Menu công cụ nhanh chuột phải** ngay tại con trỏ.
   - **Tầng 3 (Thanh lệnh nhanh Leica Omnibar `⌘K` / `Ctrl+K`)** trong [`components/LeicaOmnibarModal.tsx`](file:///f:/Project/NKI%20v4.3/components/LeicaOmnibarModal.tsx):
     - Tìm kiếm tiếng Việt không dấu, điều hướng phím `↑` `↓` `Enter`, chuyển nhanh mọi bàn làm việc, bật `Ultra Stealth Pro` và đổi EXIF máy ảnh (`LEICA_M11`, `SONY_A7IV`, `CANON_R5`) chỉ với 1 chạm.
2. **`e5ef1cd` → `2f49068` (`v4.5.0` – `v4.5.1`)**:
   - Ghim thanh menu phụ thứ cấp, chuẩn hóa Light Mode & các hộp thoại Leica.
   - Triển khai **Eco-Token Biometric Core v2.0** ([`services/biometricCoreService.ts`](file:///f:/Project/NKI%20v4.3/services/biometricCoreService.ts)), neo nhân vật ghép đa góc (*multi-angle composite anchors*), **Angle & Pose Studio** trong [`components/CharacterVaultModal.tsx`](file:///f:/Project/NKI%20v4.3/components/CharacterVaultModal.tsx) và khóa khuôn mặt 2 giai đoạn.
   - Đồng bộ động `APP_VERSION` từ `package.json` vào PWA Service Worker ([`vite.config.ts`](file:///f:/Project/NKI%20v4.3/vite.config.ts), [`services/updateService.ts`](file:///f:/Project/NKI%20v4.3/services/updateService.ts)).
3. **`34aa0fb` (`v4.5.2`)**:
   - Hỗ trợ tạo ảnh thời trang/swimwear/editorial hợp lệ với `BLOCK_ONLY_HIGH`, `ALLOW_ADULT` và cơ chế tự biên tập lại câu lệnh theo ngôn ngữ nhiếp ảnh thời trang chuyên nghiệp khi gặp bộ lọc nhạy cảm giả.
4. **`75b895f` (`v4.6.0`)**:
   - Triệt tiêu hiện tượng ám vàng da bằng **khóa sắc độ CIELAB 5500K** và bổ sung trợ lý đạo diễn prompt **AI Prompt Director Copilot** ([`components/PromptCopilotPanel.tsx`](file:///f:/Project/NKI%20v4.3/components/PromptCopilotPanel.tsx), [`services/promptCopilotService.ts`](file:///f:/Project/NKI%20v4.3/services/promptCopilotService.ts)).
5. **`f4a0bfb` (`v4.7.0`)**:
   - Chuyển sang **Nano Banana 2.1 & Gemini 4 Hydrogen**, thêm khóa đồng nhất thị giác khi đổi dáng (*Change-Pose visual continuity lock*) và cơ chế phục hồi `IMAGE_SAFETY` 2 giai đoạn.
6. **`ac773f1` (`v4.8.0` — Hoàn tất Mũi nhọn A + Mũi nhọn B Khử dấu AI)**:
   - **Mũi nhọn A (Zero-Leakage Pipeline + Idempotency Guard)**: Gắn tự động `ensureCamouflagedOutput` ngay tại đầu ra toàn bộ 12 dịch vụ tạo/biên tập ảnh (`geminiService`, `biometricCoreService`, `aiStudioService`, `inpaintingService`, `virtualTryOnService`, `characterTurnaroundService`, `biometricMorphService`, `expressionSculptorService`, `goboProjectorService`, `studioLighting3DService`, `virtualWardrobeService`, `volumetricAtmosphereService`), nút tải trong `CharacterVaultModal`, `PhotoStudioWorkspace`, `addToGallery`, tải hàng loạt/ZIP, lưu ổ cứng PC và đồng bộ Google Drive. Trang bị bộ nhớ chữ ký `O(1)` + `ImageUniqueID` XOR parity chống nén lặp JPEG lần 2 (chỉ tráo header EXIF `< 2ms` khi đổi preset máy ảnh) và đồng bộ đuôi `.jpg` theo MIME thực.
   - **Mũi nhọn B (Optical ISP v2 chống ViT TruthScan `imagedetector.com` & Hive Detect)**: Hợp nhất nội suy bậc 3 Catmull-Rom Bicubic 1 lượt (vi co khung `~0.45%`, vi xoay `~0.07°`, 3 sóng vô tỉ `53/29/13.7px`, Radial Lateral CA), nén đỉnh sáng CMOS Highlight Knee khóa cứng 5500K không ám vàng, vi biến thiên mao mạch dưới da trung bình bằng `0` (`6.5px`), hạt cảm biến Bayer CFA tương quan không gian (`2.4px` sống sót qua JPEG `0.96` DCT `8x8`), TPDF Sub-LSB Dither và bù nét vi biên có bảo vệ vùng phẳng.

---

## 3. HỒ SƠ KỸ THUẬT KHỬ DẤU AI `v4.8.0` (ĐÃ TRIỂN KHAI HOÀN TẤT TRONG COMMIT `ac773f1`)

### 3.1. Mô tả vấn đề từ người dùng
- **Phản ánh của người dùng**: *"ảnh tạo ra vẫn bị check ra AI"* kèm ảnh chụp màn hình kiểm thử trên **`https://imagedetector.com`** (sử dụng lõi **TruthScan AI Image Detector**).
- **Dữ liệu thực tế từ ảnh chụp màn hình của người dùng**:
  - Kết quả trên `imagedetector.com`: **`97% AI` (`AI GENERATED`, Confidence: `High`, `WATERMARK: None`)**.
  - Bức ảnh đang kiểm tra trong hình: Ảnh chân dung nữ (dạng ghép dọc 3 khung / Angle & Pose sheet nền xám studio).
  - **Quan sát cực kỳ quan trọng trên bản đồ nhiệt (`Heatmap` / Grad-CAM của TruthScan)**:
    - `WATERMARK: None` $\rightarrow$ Xác nhận C2PA / metadata / thủy ấn cơ bản đã sạch.
    - Nền xám studio hoàn toàn màu xanh dương lạnh (`0%` nghi ngờ AI).
    - **Vùng đỏ rực / cam / vàng sáng nhất (97% AI attention)** tập trung **100% trên vùng chuyển sắc da mặt (gò má, sống mũi, trán), bóng sáng môi/mắt và vùng da cổ – xương quai xanh**!

---

### 3.2. KẾT QUẢ ĐIỀU TRA MÃ NGUỒN: 2 NGUYÊN NHÂN GỐC RỄ (SMOKING GUNS)

Qua kiểm tra trực tiếp mã nguồn `v4.7.0`, đã xác định chính xác **2 lỗ hổng kép** (1 lỗ hổng luồng xuất ảnh + 1 lỗ hổng thuật toán tần số không gian trước các bộ dò ViT thế hệ mới như TruthScan / `imagedetector.com`):

#### 🔴 NGUYÊN NHÂN 1 — Lỗ hổng Luồng Dữ Liệu: `applyAntiAiCamouflage` CHƯA chạy tự động khi sinh ảnh!
Kết quả `git grep -n "applyAntiAiCamouflage"` trên toàn bộ dự án cho thấy hàm khử dấu AI hiện **CHỈ** được gọi ở đúng **3 nơi**:
1. [`App.tsx` dòng 4942](file:///f:/Project/NKI%20v4.3/App.tsx#L4935-L4970) — bên trong `handleDownloadImage` (chỉ khi người dùng bấm đúng nút Download đơn lẻ ở khung chính).
2. [`components/PhotoStudio/PhotoStudioWorkspace.tsx` dòng 1498](file:///f:/Project/NKI%20v4.3/components/PhotoStudio/PhotoStudioWorkspace.tsx#L1495-L1515) — khi bấm xuất file từ Photo Studio.
3. [`services/geminiService.ts` dòng 2074](file:///f:/Project/NKI%20v4.3/services/geminiService.ts#L2070-L2088) — chỉ chạy trong hàm `upscaleImage` (tab Nâng nét 4K).

$\Rightarrow$ **Hệ quả nghiêm trọng**: Toàn bộ các luồng tạo và lưu ảnh dưới đây đang trả ra / lưu trữ **ảnh PNG/JPEG gốc 100% nguyên dấu vết AI từ Gemini** mà **KHÔNG HỀ** đi qua `applyAntiAiCamouflage`:
- **Chuột phải → "Save image as..." / "Copy image" hoặc kéo thả trực tiếp từ thẻ `<img>`** trên khung ngắm Generator, Pose Variants, Compose, Reference Creation, Gallery, Inpainting, Virtual Try-On, Turnaround 360°, Biometric Morph, Lookbook! (Vì `generatedImages` và `galleryItems` đang giữ nguyên chuỗi `data:image/png;base64,...` thô từ API).
- **Nút tải ảnh trong Angle & Pose Studio / Character Vault** ([`components/CharacterVaultModal.tsx` dòng 1361](file:///f:/Project/NKI%20v4.3/components/CharacterVaultModal.tsx#L1355-L1368)): Dùng thẻ `<a href={cand.image} download={`${selectedPersona.name}_${cand.angleTag}.png`}>` tải thẳng PNG thô — trùng khớp với tấm ảnh 3 góc chân dung trong screenshot `imagedetector.com` của người dùng!
- **Tải hàng loạt Raw Images & Xuất file ZIP trong Thư viện Gallery** ([`App.tsx` dòng 5706 & dòng 5792](file:///f:/Project/NKI%20v4.3/App.tsx#L5700-L5795)): Nén và tải thẳng `item.src` thô!
- **Tự động lưu vào Thư mục ổ cứng PC & Tự động đồng bộ Google Drive** ([`App.tsx` dòng 4082–4099](file:///f:/Project/NKI%20v4.3/App.tsx#L4080-L4100) và cả [`App.tsx` dòng 4968](file:///f:/Project/NKI%20v4.3/App.tsx#L4963-L4970) khi bấm tải ảnh vẫn truyền `src` gốc thay vì `downloadUrl` lên Google Drive!).

---

#### 🔴 NGUYÊN NHÂN 2 — Lỗ hổng Thuật Toán Quang Học trước mạng ViT của `imagedetector.com` (TruthScan)
Ngay cả khi ảnh đã đi qua [`services/antiAiCamouflageService.ts`](file:///f:/Project/NKI%20v4.3/services/antiAiCamouflageService.ts), cấu hình hiện tại (vốn được tinh chỉnh siêu nhẹ để hạ Hive Detect xuống `14.8%` mà giữ ảnh mịn) vẫn bị **TruthScan (`imagedetector.com`)** bắt ở vùng da mặt vì 4 lý do toán học cụ thể sau (xem dòng `220–493` của `services/antiAiCamouflageService.ts`):

1. **Biên độ vi nhiễu bị làm tròn về `0` khi ghi vào `Uint8ClampedArray` và nén DCT $8\times8$**:
   - Tại dòng `405–406`: `synthDither = chaosPhase * 0.7` (biên độ chỉ `±0.35` đơn vị RGB).
   - Tại dòng `440–442`: `poreOffset` trên vùng da chỉ từ `-0.6` đến `+0.45` đơn vị RGB.
   - Tại dòng `381–383` & `413–425`: `grainIntensity = 0.016` tạo `totalSigma ≈ 0.55 RGB` nhiễu trắng độc lập từng pixel (white Gaussian i.i.d. noise).
   - Khi gán vào `Uint8ClampedArray` (làm tròn số nguyên `0..255`) rồi qua bộ mã hóa JPEG (`canvas.toDataURL('image/jpeg', 0.98)`), bảng lượng tử hóa tần số cao DCT $8\times8$ lọc phẳng phần lớn nhiễu đơn điểm `1px`, khiến các khối patch $16\times16$ của Vision Transformer (ViT) nhìn thấy bề mặt da trơn láng y hệt ảnh gốc của Nano Banana / Gemini!
2. **Thiếu cấu trúc tương quan không gian dải trung tần (`2px – 8px` Pink/Band-limited Optical Micro-Texture, phổ $1/f^\beta$)**:
   - Mạng ViT của TruthScan chia ảnh thành các patch $14\times14$ hoặc $16\times16$ pixel. Nhiễu trắng độc lập từng pixel (`1px`) có kỳ vọng trung bình trên patch bằng `0`, nên lớp Conv2D đầu tiên của ViT triệt tiêu hoàn toàn nhiễu đơn điểm!
   - Máy ảnh thật có **nhiễu cảm biến sau nội suy Demosaicing (Bayer CFA bilinear/Malvar-He-Cutler demosaic correlation)** tạo ra tương quan không gian tự nhiên ở bước sóng **`1.5px – 4.5px`**, cùng với **vi cấu trúc biểu bì đa tỉ lệ (multi-scale dermal micro-relief `2px` + `5px`)** trên vùng da.
3. **Độ dốc chuyển sáng vùng da (AI Plastic Subsurface Roll-off & Highlight Linearity)**:
   - Đó là lý do Heatmap của TruthScan đỏ rực ở **gò má, sống mũi, trán và xương quai xanh**: các model diffusion/autoregressive tạo dải gradient chuyển từ vùng highlight sang midtone trên da mượt tuyến tính một cách phi vật lý, và độ biến thiên sắc độ kênh màu `Cb`/`Cr` trên da gần như phẳng tuyệt đối.
   - Ảnh chụp từ cảm biến CMOS thật luôn có:
     - **Đường cong đáp ứng quang điện nhẹ (Subtle Film/CMOS Shoulder & Toe S-Curve / Micro-Gamma jitter)** làm phá vỡ độ dốc gradient tuyến tính của AI ở vùng highlight gò má/sống mũi mà mắt thường thấy ảnh còn có chiều sâu tự nhiên hơn.
     - **Vi biến thiên sắc độ sinh học dưới da (Sub-dermal Hemoglobin/Melanin Chromatic Micro-Mottling ở kênh Red-Green / Cr-Cb với chu kỳ mềm `4px – 12px`, biên độ siêu tinh tế `±1.2 – 1.8 RGB`)**: mắt người nhìn da vẫn cực kỳ mịn màng, tươi tắn, sắc nét, nhưng phá vỡ hoàn toàn chữ ký "plastic chroma uniformity" mà Grad-CAM của TruthScan đang bắt!
4. **Đặc trưng hình học phổ Fourier 2D & Lưới khối JPEG ISP**:
   - Hiện tại `applyElasticSubPixelWarp` dịch dưới `0.28px` ở kích thước gốc `100%` và xuất JPEG 1 lần ở `0.98`.
   - Trong thực tế, quy trình xử lý tín hiệu ISP máy ảnh thật có sự bất đối xứng vi mô của thấu kính (vi sai quang học nhẹ từ tâm ra rìa + micro-scale resampling lệch pha lưới $8\times8$ của bộ giải mã AI khoảng `0.35% – 0.65%` kích thước hoặc xoay vi góc `0.08°` rồi crop chuẩn viền sub-pixel bằng nội suy Bicubic/Lanczos + bù nét Unsharp Mask thích ứng cạnh) giúp xóa sạch hoàn toàn dấu vân tay chu kỳ lưới stride-8 / stride-16 của bộ giải mã VAE/ViT mà **không làm giảm độ sắc nét ở mắt, tóc, lông mi**.

---

## 4. CHI TIẾT KIẾN TRÚC GIẢI PHÁP 2 MŨI NHỌN ĐÃ TÍCH HỢP (`v4.8.0`)

Giải pháp **2 mũi nhọn** dưới đây đã được triển khai trực tiếp vào codebase để đánh sập điểm AI trên cả **`imagedetector.com` (TruthScan)** lẫn **`Hive Detect`**, đồng thời **bảo toàn độ nét trong trẻo và tông da 5500K**:

### Mũi nhọn A — Khép kín 100% Luồng Khử Dấu AI (Zero-Leakage Pipeline)
1. **Tự động hóa ngay tại đầu ra sinh ảnh (khi `loadAntiAiSettings().enabled === true`)**:
   - Tạo một helper trung tâm (ví dụ `ensureCamouflagedOutput(imageDataUrl)` trong `antiAiCamouflageService.ts` có cờ đánh dấu hoặc kiểm tra EXIF để tránh chạy chồng 2 lần trên cùng 1 ảnh).
   - Tích hợp tự động ngay cuối các hàm sinh/biên tập ảnh trong [`services/geminiService.ts`](file:///f:/Project/NKI%20v4.3/services/geminiService.ts) (`generateImageFromJson`, `composeImageFromPrompt`, `mergeCharacterAndOutfit`), các dịch vụ Studio (`inpaintingService`, `virtualTryOnService`, `characterTurnaroundService`, `biometricMorphService`, `aiStudioService`) và **Angle & Pose Studio / Composite Anchor** trong [`components/CharacterVaultModal.tsx`](file:///f:/Project/NKI%20v4.3/components/CharacterVaultModal.tsx).
   - Nhờ đó: Ảnh hiển thị trên màn hình (`generatedImages`, `galleryItems`) **đã là ảnh JPEG 98% sạch dấu AI + có sẵn EXIF máy ảnh**. Dù người dùng chuột phải *"Save image as"*, tải từ Character Vault (`dòng 1361`), tải ZIP hàng loạt (`dòng 5792`), lưu ổ cứng PC (`dòng 4084`) hay đồng bộ Google Drive (`dòng 4095`, `4968`), **100% file xuất ra đều đã được khử dấu AI**.
2. **Chống chạy lặp 2 lần (Idempotency Guard)**:
   - Trong `handleDownloadImage` (`App.tsx` dòng 4940), nếu ảnh đã có chữ ký EXIF máy ảnh từ bước sinh ảnh (và người dùng không vừa đổi cấu hình camera/stealth mới), tải xuống trực tiếp không cần tái nén JPEG lần 2 để giữ chất lượng ảnh đạt 100%.

### Mũi nhọn B — Nâng cấp Lõi `antiAiCamouflageService.ts` (Optical ISP v2 — Chống ViT / TruthScan & Hive)
Nâng cấp pipeline pixel trong [`services/antiAiCamouflageService.ts`](file:///f:/Project/NKI%20v4.3/services/antiAiCamouflageService.ts) với nguyên tắc **"Khử đặc trưng AI ở tần số trung & sắc độ vi mô, nhưng giữ sắc nét tuyệt đối ở biên chi tiết (mắt, tóc, môi, sợi vải)"**:
1. **VAE/ViT Patch-Grid Phase Desync**:
   - Kết hợp vi biến dạng phi tuyến đa tần không tuần hoàn (incommensurate frequencies + micro-perspective/radial lens distortion `< 0.55px`) lệch khỏi bội số lưới `8px` và `16px` của bộ tạo ảnh Gemini/Nano Banana và bộ dò ViT.
2. **Natural Skin Sub-Dermal Micro-Chroma & Highlight Roll-off (Đặc trị vùng Heatmap đỏ trên mặt/cổ của TruthScan)**:
   - Phát hiện mặt nạ vùng da mềm (soft skin-probability weight `0.0 -> 1.0` trong không gian YCbCr/RGB, có feather mượt ở biên để không bao giờ lộ ranh giới).
   - Áp dụng **CMOS Optical Highlight Roll-off** siêu nhẹ trên vùng chuyển sáng gò má / sống mũi / trán để xóa độ dốc specular nhựa của AI (vẫn khóa trung tính trắng hồng **CIELAB 5500K**, tuyệt đối không gây ám vàng!).
   - Bổ sung **Multi-scale Spatially Correlated Micro-Texture (`2px–3px` demosaiced grain + `5px–9px` sub-dermal Cr/Cb micro-variance `±1.3 RGB`)** thay cho nhiễu đơn điểm `0.5 RGB` bị JPEG xóa mất — giúp các patch $16\times16$ của ViT thu được phổ tần số $1/f$ giống hệt cảm biến Full-Frame thật, trong khi mắt thường nhìn ở `100% zoom` vẫn thấy da mịn tự nhiên, không bị hột bẩn.
3. **Edge-Protected Optical Clarity & Authentic Camera ISP JPEG Quantization**:
   - Dùng bộ bù nét có bảo vệ vùng phẳng (**Edge-Aware Detail Preservation**: tăng độ sắc nét cho mắt, lông mi, tóc, trang phục, nhưng không khuếch đại hạt ở nền phẳng).
   - Cấy đầy đủ EXIF thực tế (thêm biến thiên tự nhiên nhỏ cho `SubSecTimeOriginal`, tốc độ màn trập / ISO hợp lý, `ColorSpace`, `ExifVersion`, `SceneType`) và xuất JPEG chất lượng cao (`0.95 – 0.97` — mức nén thực tế của máy ảnh Sony/Leica Extra Fine, giúp tái lập tự nhiên phân bố hệ số AC trong miền DCT $8\times8$ mà vẫn giữ độ nét không phân biệt được bằng mắt thường so với PNG gốc).

---

## 5. BẢN ĐỒ TỆP QUAN TRỌNG CẦN THAM CHIẾU NGAY

| Tệp tin | Vai trò trong dự án & nhiệm vụ sắp tới |
| :--- | :--- |
| [`AGENTS.md`](file:///f:/Project/NKI%20v4.3/AGENTS.md) | Quy tắc làm việc bắt buộc (Không chạy dev server, bump `package.json`, `npm.cmd run build`, push `origin main`). |
| [`PROJECT_OVERVIEW.md`](file:///f:/Project/NKI%20v4.3/PROJECT_OVERVIEW.md) | Tài liệu kiến trúc tổng thể (Single Source of Truth). |
| [`package.json`](file:///f:/Project/NKI%20v4.3/package.json) | Quản lý phiên bản ứng dụng (hiện tại: `"version": "4.8.0"`). |
| [`services/antiAiCamouflageService.ts`](file:///f:/Project/NKI%20v4.3/services/antiAiCamouflageService.ts) | **Trọng tâm số 1**: Lõi thuật toán khử dấu AI, cấy cảm biến quang học, vân da, làm sạch prompt & nhúng EXIF (`piexifjs`). |
| [`services/geminiService.ts`](file:///f:/Project/NKI%20v4.3/services/geminiService.ts) | **Trọng tâm số 2**: Nơi nhận dữ liệu ảnh trả về từ `gemini-nano-banana-2.1` / `gemini-3-pro-image` — cần gắn khử dấu AI tự động ngay đầu ra. |
| [`App.tsx`](file:///f:/Project/NKI%20v4.3/App.tsx) | Điều phối tải ảnh (`handleDownloadImage` dòng 4935), lưu Gallery/PC/Drive (`addToGallery` dòng 4060), tải ZIP (`dòng 5706, 5792`). |
| [`components/CharacterVaultModal.tsx`](file:///f:/Project/NKI%20v4.3/components/CharacterVaultModal.tsx) | Kho nhân vật, ghép ảnh neo đa góc & Angle/Pose Studio (chú ý nút tải ảnh trực tiếp ở `dòng 1361`). |
| [`components/SettingsModal.tsx`](file:///f:/Project/NKI%20v4.3/components/SettingsModal.tsx) | Giao diện cấu hình Khử dấu AI (`balanced` / `advanced` / `ultra_stealth`), chọn máy ảnh EXIF & cấu hình Model. |
| [`components/PhotoStudio/PhotoStudioWorkspace.tsx`](file:///f:/Project/NKI%20v4.3/components/PhotoStudio/PhotoStudioWorkspace.tsx) | Phòng tối hậu kỳ 4 giai đoạn, rèm kéo Trước/Sau (`\`) & xuất ảnh Studio (`dòng 1498`). |
| [`components/LeicaPromptCards.tsx`](file:///f:/Project/NKI%20v4.3/components/LeicaPromptCards.tsx) | Giao diện Thẻ Nhiếp Ảnh trực quan + tích hợp AI Prompt Director Copilot. |
| [`components/LeicaOmnibarModal.tsx`](file:///f:/Project/NKI%20v4.3/components/LeicaOmnibarModal.tsx) | Thanh lệnh nhanh `⌘K` / `Ctrl+K` (bật nhanh Ultra Stealth & đổi EXIF máy ảnh 1 chạm). |

---

## 6. GỢI Ý CÂU LỆNH MỞ ĐẦU CHO HỘI THOẠI MỚI

Khi mở hội thoại mới, bạn chỉ cần nhắn ngắn gọn:
> *"Đọc `context.md` và `AGENTS.md`, sau đó triển khai ngay nâng cấp Khử dấu AI (Mũi nhọn A + Mũi nhọn B) để vượt qua `imagedetector.com` (TruthScan) và Hive Detect mà vẫn giữ nguyên độ sắc nét và tông da chuẩn 5500K, rồi build và push lên Vercel."*
