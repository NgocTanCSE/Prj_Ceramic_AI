# TODO — GỐM VIỆT

> **AI backend hiện tại:** Cloudflare Workers AI là provider **duy nhất**
> (`chat`, `prompt-to-3d`, `image-to-3d`). Không có key → rule-engine nội bộ (offline).
> Gradio Spaces / HuggingFace / Gemini **đã bị gỡ bỏ**.

## Phase 0 — Nền tảng (Foundation)
- [~] T0.1: ~~`npm install @gradio/client` trong API + `HF_TOKEN`, `GEMINI_API_KEY`~~ → **HUỶ** (dependency đã xoá khỏi `API/package.json`)
- [~] T0.2: ~~`API/lib/gradioClient.js` — wrapper callSpace + fetchBuffer + handleFile~~ → **HUỶ** (file đã xoá)
- [~] T0.3: ~~endpoints proxy `/api/ai/gradio/*`~~ → **HUỶ** (route đã xoá khỏi `API/server.js`)

## Phase 1 — Backend pipeline (Text→2D→3D)
- [~] T1.1: ~~`/api/ai/gradio/text-to-3d-full` → FLUX 2D → SF3D glb~~ → **HUỶ** (không còn FLUX/SF3D). Thay bằng `/api/ai/prompt-to-3d` (Cloudflare → concept `shapeParams`)
- [~] T1.2: ~~`/api/ai/gradio/image-to-3d-full` → SF3D glb~~ → **HUỶ**. Thay bằng `/api/ai/image-to-3d` (Cloudflare vision → concept `shapeParams`)
- [~] T1.3: ~~Caching local `.glb` trên `/api/ai/gradio/uploads`~~ → **HUỶ** (không còn `.glb` pipeline; FE dựng lathe geometry từ `shapeParams`)

## Phase 2 — FE: dựng hình 3D từ concept
- [x] T2.1: `CeramicCanvas3D` render lathe geometry từ `lathePoints` (parametric, không cần `.glb`)
- [x] T2.2: `ceramicExporter.js` đóng gói file 3D khi tải về
- [x] T2.3: vite build xanh

## Phase 3 — FE UI (AICoCreatorScreen)
- [x] T3.1: Text → concept (Cloudflare `prompt-to-3d`) → `shapeParams` → `paramsToLathePoints` (Catmull-Rom) → 3D
- [x] T3.2: Upload ảnh → concept (Cloudflare vision `image-to-3d`) → lathe inference
- [x] T3.3: Loading + elapsed timer + fallback `parsePromptToConcept` phía client khi API lỗi/timeout
- [x] T3.4: Chuyển sang `StudioScreen` giữ mô hình 3D (`customLathePoints`)

## Phase 4 — 6-view thật từ model 3D
- [x] T4.1: `generateOrthographicViewsFromObject` — 6 ortho camera chụp thật từ mesh 3D
- [x] T4.2: Tự cập nhật 6 góc chiếu vào Thumbnail Grid khi model 3D load xong

## Phase 5 — Newsroom (bảng tin làng nghề)
- [x] T5.1: `BE/server.js` — `GET /api/announcements` (limit/type filter) + `GET /api/announcements/:slug`
- [x] T5.2: `FE/src/data/newsroom.js` — 9 bài biên tập tiếng Việt (nghệ nhân, kỹ thuật, làng nghề) làm fallback offline
- [x] T5.3: `NewsroomScreen.jsx` — masthead, hero bài mới nhất, lọc theo loại, trang chi tiết
- [x] T5.4: `e2e/newsroom.spec.js` — masthead/hero, mở chi tiết, bộ lọc

## Phase 6 — Motion & de-AI giao diện
- [x] T6.1: `PageShell` / `PageHeader` dùng chung cho 5 màn hình
- [x] T6.2: `FE/src/motion/*` — hook reveal/marquee/parallax + keyframes trong `index.css`
- [x] T6.3: `PageTransition` trong `App.jsx`, có guard cho tab 3D full-bleed
- [x] T6.4: Dọn comment dạng banner + sửa heading trùng trong `LeftSidebar`

## Phase 7 — Dựng hình 3D
- [x] T7.1: `ceramicProfile.js` — profile chuẩn hoá dùng chung cho mọi dáng
- [x] T7.2: `ceramicHandle.js` — quai cốc dạng C-handle, gắn đúng 2 điểm trên thân
- [x] T7.3: `outerSilhouette()` + `buildClosedProfileFromOuter` tách `outerYs`/`wallYs` (đế phẳng, không bị cụt)
- [x] T7.4: Decal placement dùng `normalizeProfile` + `outerSilhouette` (bỏ heuristic ±15%)
- [x] T7.5: Framing camera: target = tâm model, fit theo đỉnh geometry + margin, có `setElevation`
- [x] T7.6: `Xem miệng` / `Xem đáy` orbit camera thay vì xoay model quanh gốc
- [x] T7.7: Slider kích thước dùng `setModelScale` (idempotent), không re-fit mỗi bước

## Việc đang mở
- [ ] Rate-limit + cache cho endpoint AI
- [ ] Test tự động `cloudflareService` (mock fetch: 410/429/5xx/timeout)
- [ ] Thêm dáng gốm mới vào `ceramicProfile.js`

## Checkpoints
- [x] `node --check` toàn bộ `API/` + `BE/` xanh
- [x] Health trả `aiBackend`
- [x] Chat fallback rule-engine trả lời khi không có key Cloudflare
- [x] `grep gradio|HF_|gemini` trong `API/` sạch (trừ `node_modules`)
- [x] `npx vite build` xanh
- [x] `tools/test_*.mjs` — 7/7 PASS (API phải chạy ở `:8001` cho `test_bowl_photo`)
- [x] Playwright e2e — 63/63 PASS
