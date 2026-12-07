# Plan — trạng thái hiện tại (AI Cloudflare-only)

## Tóm tắt
Backend AI của dự án **GỐM VIỆT** giờ chỉ còn **một provider: Cloudflare Workers AI**.
Gradio Spaces / HuggingFace / Gemini đã bị gỡ khỏi codebase. Khi không có key Cloudflare,
hệ thống trả lời bằng **rule-engine gốm sứ nội bộ (offline)**.

## Kiến trúc hiện tại (verified)
- **`API/cloudflareService.js`** — provider duy nhất:
  - Chat: LLaMA `@cf/meta/llama-3.1-8b-instruct-fp8`
  - Fallback: `@cf/meta/llama-3.2-3b-instruct` → `@cf/meta/llama-3.2-1b-instruct` (khi 410/429)
  - Vision: `@cf/meta/llama-3.2-11b-vision-instruct` (ảnh→concept)
  - Timeout bằng `AbortController` (`CLOUDFLARE_TIMEOUT_MS`, mặc định 25s); retry 1 lần cho lỗi mạng/5xx; không retry 4xx khác.
  - Rule-engine: `ruleEngineChat` + `fallbackPromptToConcept` + `fallbackImageToConcept`.
- **`API/aiService.js`** — adapter mỏng, chỉ delegate 4 hàm sang `cloudflareService.js`.
- **`API/server.js`** — routes AI còn sống: `chat`, `prompt-to-3d`, `image-to-3d`, `concept-6views`, `clean-and-deconstruct`, `feasibility`. `/api/health` trả `aiBackend` + `aiEndpoints`.
- **FE** — `AICoCreatorScreen` gọi `/api/ai/prompt-to-3d` (timeout 5s) và fallback `parsePromptToConcept` phía client; `shapeParams` → `paramsToLathePoints` (Catmull-Rom) → Three.js lathe geometry. Không còn phụ thuộc `.glb` từ HF.
- **Shape response** (giữ nguyên cho FE): `{ success, title, modelType/archetype, dimensions, shapeParams, suggestedGlaze{hex,name,roughness}, pattern, customText, story, lathePoints }`.

## Đã hoàn thành (đợt refactor này)
- [x] **Newsroom**: tab biên tập trong FE + `GET /api/announcements` (list/detail, `limit`, `type`),
  9 bài tiếng Việt trong `FE/src/data/newsroom.js` làm fallback offline.
- [x] **Motion**: `PageShell`/`PageHeader` dùng chung, hook reveal/parallax/magnetic trong `FE/src/motion/`,
  `PageTransition` trong `App.jsx` (bỏ qua tab 3D full-bleed), tôn trọng `prefers-reduced-motion`.
- [x] **3D profile**: `ceramicProfile.js` (profile chuẩn hoá + `outerSilhouette`),
  `ceramicHandle.js` (C-handle), decal placement bám đúng mặt ngoài thay vì heuristic ±15%.
- [x] **Framing camera**: target theo tâm model, fit theo đỉnh geometry của thân + quai,
  `Xem miệng`/`Xem đáy` orbit camera, slider kích thước không tự re-fit.

## Ảnh thật → 3D
- `meshInflator.js`: `extractSymmetricLatheProfileFromMask` đo tiết diện trong không gian
  `absolute` (bán kính pixel → bán kính world, `SILHOUETTE_MAX_RADIUS = 1.30`) nên tỷ lệ
  cao/rộng của phôi khớp ảnh; `isolateLargestComponent` bỏ vật lạ nhỏ.
- `analyzeSilhouetteGeometry`: chặn trước khi dựng khối — `top-down` (ellipseIoU ≥ 0.90) và
  `pile` (widestAt < 0.40 & topRatio < 0.40) → caller dùng dáng tham số + toast nêu lý do.
- `describeProfileDimensions`: QUY CÁCH (đường kính × cao) đo từ profile đã dựng, không lấy
  từ text parser, nên bình cao và bình thấp ra số đo khác nhau.
- `ceramicSpecimenAnalyzer.js`: `objectMask` được dựng cùng vòng quét bbox; pixel họa tiết chỉ
  được nhận khi nằm trong thân gốm, decal cũng bị cắt theo mask → hết vệt đen do nền/bóng đổ.
- FE: ảnh upload gọi `/api/ai/image-to-3d` (timeout 25s, fallback `parsePromptToConcept`),
  canvas đo dùng cạnh dài cố định thay vì ép 128×128 (giữ tỷ lệ ảnh).
- Home: gỡ marquee ticker cùng `useScrollVelocity.js` và CSS liên quan.

## Hạng mục đang mở
- [ ] Rate-limit + cache cho endpoint AI (tránh gọi Cloudflare lặp lại cùng prompt).
- [ ] Test tự động cho `cloudflareService` (mock fetch: 410/429/5xx/timeout).
- [ ] Thêm dáng gốm mới vào `ceramicProfile.js`.

## Đã huỷ
- **Gradio Spaces pipeline (Text→2D FLUX → 2D→3D SF3D/TRELLIS)** — huỷ.
  Lý do: HF Space free tier **queue/quota không ổn định** (chờ 30s–1p, fail ngẫu nhiên),
  **phụ thuộc GPU ngoài** (ZeroGPU) không kiểm soát được, và `.glb` trả về là link tạm phải
  mirror về local. Đã xoá `API/routes/gradio.js`, `API/lib/gradioClient.js`, dependency
  `@gradio/client`, các env `HF_TOKEN` / `HF_FLUX_*` / `HF_SF3D_*` / `GRADIO_MOCK`.
- **Gemini backend** — huỷ trước đó; `geminiService.js` không còn tồn tại.
- **Colab GPU layer (Zero123++)** — huỷ trước đó; 6-view + lathe + feasibility chạy CPU-only.

## Lệnh verify
- `node --check API/server.js API/aiService.js API/cloudflareService.js`
- `cd API && PORT=8077 node server.js` → `curl localhost:8077/api/health`
- `curl -X POST localhost:8077/api/ai/chat -H 'Content-Type: application/json' -d '{"message":"men xanh đồng"}'`
