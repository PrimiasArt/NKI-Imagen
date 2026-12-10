---
description: Quy trình làm việc và deploy cho dự án NKI Imagen (Vercel workflow, không chạy local dev server)
---

# Quy Tắc Làm Việc Dự Án NKI Imagen

1. **Không khởi chạy Local Dev Server**:
   - **KHÔNG** tự động chạy `npm run dev`, `vite`, hoặc bất kỳ máy chủ ảo local nào (`localhost:3000`), vì người dùng kiểm thử trực tiếp trên bản web deploy tại **https://nki-imagen.vercel.app**.

2. **Quy trình Kiểm tra & Triển khai (Build & Push to Vercel)**:
   - Sau khi chỉnh sửa mã nguồn TypeScript/React, luôn chạy lệnh kiểm tra biên dịch:
     ```powershell
     npm.cmd run build
     ```
   - Khi `npm.cmd run build` hoàn tất với exit code `0`, thực hiện `git commit` (theo chuẩn Conventional Commits) và `git push origin main` lên GitHub để Vercel tự động build & deploy.

3. **Tài liệu Kiến trúc**:
   - Tham khảo `PROJECT_OVERVIEW.md` làm nguồn thông tin kiến trúc chuẩn (Single Source of Truth) trước khi phân tích hoặc mở rộng tính năng.
