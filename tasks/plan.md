<!--
  Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)

  Licensed under the Apache License, Version 2.0 (the "License");
  you may not use this file except in compliance with the License.
  You may obtain a copy of the License at

      http://www.apache.org/licenses/LICENSE-2.0

  Unless required by applicable law or agreed to in writing, software
  distributed under the License is distributed on an "AS IS" BASIS,
  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  See the License for the specific language governing permissions and
  limitations under the License.
-->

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

## Decal tiêu bản (Phase 10)
Chuỗi lỗi cùng một triệu chứng — "một mảng/vệt tối dán trên thân 3D" — đã truy hết gốc:
- **Lệch pha 90°** trong `computeDecalPlacement`: `LatheGeometry` + `rotateY(Math.PI)` đặt đỉnh tại
  `(-r·sinφ, y, -r·cosφ)`, không phải `(-r·cosφ, y, -r·sinφ)`. Decal rơi lệch một phần tư vòng.
- **Hộp chiếu sâu bằng đường kính thân** ⇒ chiếu xuyên thành, sinh mảng trên mặt trong lòng gốm
  (nhìn qua miệng thành vết mực). Nay `depth = min(2r, 2·sagitta + 0.12)` + `cullInwardFaces()`.
- **Hai đường dựng hình dán khác nhau**: `orthographicRenderer` cuộn nguyên ảnh chụp quanh trục
  (cả nền + bóng đổ). Nay `attachCeramicDecals` dùng chung cho cả canvas 3D và 6 ảnh góc.
- **Tham chiếu men**: so với màu men trung bình cả phôi thì nửa thân khuất sáng "lệch men" và bị
  nhận là hoa văn → decal là cả mảng thân. Nay tham chiếu là men LÀM MỜ CỤC BỘ (`refRadius`), và
  blur lượt 2 loại ngoại lai để nét vẽ rộng không tự kéo tham chiếu về phía nó.
- **Rìa decal**: blur chỉ alpha giữ nguyên RGB ⇒ rìa mờ vẫn là (0,0,0) ⇒ viền đen. Nay blur
  premultiplied alpha rồi chia lại.
- **Mép silhouette anti-alias** và **lòng miệng** đều "lệch men" nên từng lọt vào decal; nay raster
  dùng mask ăn mòn 2px và loại pixel sáng-vô-sắc.
- **Vành miệng**: viền đã được lớp men vẽ theo `rimStyle`, nhưng dải da lươn/chỉ vàng trong ảnh
  (elip vắt ngang thân) cũng bị bóc vào decal. Nay bỏ pixel cùng tông viền khi `rimStyle !== 'none'`.
- **Khi nào bóc decal**: `decalMotifDecision.js` dùng `decalFill` (độ đặc trong khung bao). Đo 24 ảnh
  mẫu: motif rời 0.10–0.55, phủ kín 0.62–0.71, ngưỡng `WHOLE_SURFACE_FILL = 0.6` nằm giữa khoảng
  trống. Thay heuristic `dominantShare < 0.09` từng loại oan 15/24 ảnh.
- **Nền men quanh motif rộng**: tham chiếu blur bị chính nét RỘNG làm nhiễm (logo vàng vài chục pixel
  kéo tham chiếu quanh nó về phía vàng); với men tối, độ lệch sáng tương đối bị phóng đại nên cả nền
  men đen lọt vào decal. Nay thêm **veto trung vị khối** ở bước raster: pixel trùng màu men trội của
  vùng (lệch < 12 RGB) bị loại. Veto KHÔNG tham gia quyết định, nên kết luận phủ kín giữ nguyên; vệt
  men đen giảm 8/24 → 2/24 ảnh (mug-002 còn 1126px, vase-005 còn 98px — xem ghi chú giới hạn).
  Đã thử và **huỷ** hướng dùng trung vị khối làm tham chiếu CHÍNH: nó đổi kết luận của 5 bình phủ kín,
  vì `decalFill` đã hiệu chuẩn gắn với tham chiếu blur (motif rời ≤ 0.55 / phủ kín ≥ 0.62).
- **Giới hạn còn lại**: phần đen trên mug-002 là BÓNG ĐỔ trên mặt cốc, tối hơn hẳn màu men trung bình nên
  không khớp veto; vase-005 vẽ nét mực xanh rất đậm (gần đen) thành từng chấm rời, 0.4% pixel. Một ảnh
  chụp không tách được hoàn toàn "motif vẽ" khỏi "men + bóng đổ"; mức này là tốt nhất làm trung thực từ nguồn.
- **Ảnh không dựng được silhouette ngang** (`top-down`/`pile`) thì bỏ decal: không biết nó nằm đâu trên thân.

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

## Silhouette & quai dựng từ ảnh thật — kết quả đo (2026-12-08)

Ảnh đơn chỉ cho một *surface of revolution*: mọi chi tiết không tròn xoay (quai) phải là mesh
riêng, và mọi thứ đọc từ silhouette phải đọc trên **thân**, không trên khung bao.

- **Trục**: trung vị trung điểm hàng của các hàng thân. Khung bao bị quai kéo lệch 13–21 px
  (tương đương 24–40 % bán kính) trên 5 cốc.
- **Bán kính hàng**: bên thon hơn (thân tròn xoay luôn là bên hẹp), lọc trung vị 5 rồi 2 lượt
  (1,2,1)/4, cắt hàng hai đầu dưới 35 % maxR. Trước đây trung bình hai bên ⇒ quai bơm phồng thân;
  hàng cuối suy biến ⇒ mũi nhọn dưới đáy và miệng bị bóp.
- **Vành chân**: trung vị 6 % hàng thấp nhất (`footRadius` của `buildClosedProfileFromOuter`),
  không dùng outer[0] (thường chỉ là vệt bóng đổ).
- **Phân loại**: `classifyLatheShape` từ mặt cắt + lỗ quai khép kín (≥300 px). 24 ảnh: lỗ cốc
  412–1559 px, bình 71–114 px. Tỉ lệ khung bao không phân biệt được bình cổ cao với cốc.
- **Quai**: đo phía + độ vươn ngoài cùng từ mask. Quai thật vươn 1.6–2.1R, quai generic ~1.5R.
  Chỉ truyền `outward` + `reachRatio`: span/tube suy từ bề rộng lỗ quai làm IoU **giảm**
  (0.84→0.79) vì lỗ không phải thân quai. `fitScale` tính cả độ vươn để quai không bị camera
  ±1.65 cắt.

Đo độc lập bằng pixel render (không dùng lại logic của thuật toán), 16 ảnh dựng được:

| | cũ | subagent (chưa có quai đo) | + quai đo từ ảnh |
|---|---|---|---|
| **IoU trung bình** | 0.812 | 0.827 | **0.858** |
| mug-006 (xấu nhất) | 0.49 | 0.49 | **0.79** |
| mug-001 / 003 / 004 / 005 | — | 0.838 / 0.756 / 0.830 / 0.770 | **0.883 / 0.791 / 0.877 / 0.837** |

Cao/rộng render vs ảnh: mug-001/004/005/006 lệch **1 %** (trước 16–29 %); mug-003 còn 10 %.
8 ảnh top-down/pile giữ nguyên kết luận loại. Ghi chú: "gợn sóng ngang" từng bị coi là hồi quy
hoá ra là texture men + vành miệng/chân — render màu phẳng có |2nd diff| độ sáng hàng = 0.

## Nạp phôi thư viện từ ảnh sản phẩm (2026-12-09)

Nút "Nạp vào 3D" trước đây chỉ đọc `product.category` → `buildLatheProfile`, nên cả 6 bình trong
thư viện ra cùng một khối. Nay nó gọi `buildProfileFromProductPhoto(product.image)`.

| | trước | sau |
|---|---|---|
| dựng được dáng | 0/24 (luôn dùng mẫu) | **16/24** (8 ảnh pile/top-down bị loại đúng) |
| IoU render vs ảnh | 0.742 | **0.861** |
| sai lệch màu | 132.6 | **95.5** |
| decal | 0 | **24/24** khi nạp phôi (mặc định 18/24 giữ nguyên) |

Hai bẫy đã đo và tránh:
- Đổi `avgBodyR/G/B` để lấy màu men sát miệng **làm đổi kết luận decal 18→20**. Phải tách
  biến báo cáo khỏi biến tham chiếu blur.
- Decal mặc định bọc **295°** vòng ⇒ mép bị nén tới 4.8×. `yPercent 60 / scale 0.75` cho IoU
  vùng họa tiết cao nhất (0.135); tranh nằm ở bụng, không tràn lên cổ.

Giới hạn còn lại: vẫn là surface of revolution. Ảnh chụp từ trên / chồng nhiều vật, quai phía sau,
tiết diện không tròn, chạm lộng thủng — không dựng được từ 1 ảnh.

## Gờ ngang & eo giả trên thân dựng từ ảnh (2026-12-09)

Triệu chứng người dùng thấy: bình trắng dựng từ ảnh bị "chồng vòng" (gờ ngang) và bị **eo** ở
thân dù ảnh là hũ gần trụ. Hai nguyên nhân đo được, cả hai đều ở bước đọc bán kính:

1. `min(trái, phải)` theo từng hàng — nhiễu biên mask ±1px làm bên hẹp đổi qua lại mỗi hàng,
   bán kính nhảy 2–11% hàng này sang hàng kia; Lathe chia 128 lát dọc nên mỗi nhảy thành một gờ.
2. Bán kính đo bằng pixel nguyên ⇒ curve là bậc thang tự thân; lọc trung vị *giữ* cạnh bậc thang.

Đã sửa: **trung bình hai bên** (nhiễu độc lập triệt nhau), riêng hàng trong dải lỗ quai vẫn lấy
bên hẹp (bên kia là quai); **Gaussian σ=9** trước resample, phản xạ ở hai đầu để không bẹt
vành miệng/vành chân.

Một phương án trung gian từng thử và **phải bỏ**: "chọn một bên cố định cho cả ảnh". Nó hết gợn
nhưng bên được chọn bị bóng đổ studio làm hụt, nên bình trắng ra **eo giả + chân loe giả**.

Đo trên 16 ảnh thư viện dựng được:

| | gợn thân | IoU render | gãy khúc lớn nhất |
|---|---|---|---|
| min(trái,phải) mỗi hàng | 8.20 % | 0.829 | 0.72 % |
| **trung bình hai bên + σ9** | **1.41 %** | **0.832** | **0.56 %** |

Theo ảnh: vase-004 7.89→1.35 %, mug-003 9.44→3.78 %, vase-001 3.41→1.17 %.

Các phương án đã đo và loại (tệ hơn trên ≥2/3 thước đo): lọc trung vị từng bên trước khi lấy
trung bình; loại hàng nhiễm bóng theo ngưỡng lệch; Savitzky–Golay bậc 2 (giữ miệng chính xác
hơn nhưng thêm gợn); kẹp cung ellipse miệng về hàng rộng nhất (phá vase-006 vì cổ thật của nó
cũng hẹp dần đơn điệu — không phân biệt được với ellipse miệng).

## Lệnh verify
- `node --check API/server.js API/aiService.js API/cloudflareService.js`
- `cd API && PORT=8077 node server.js` → `curl localhost:8077/api/health`
- `curl -X POST localhost:8077/api/ai/chat -H 'Content-Type: application/json' -d '{"message":"men xanh đồng"}'`
- `for f in tools/test_*.mjs; do node "$f" || break; done` — 14/14 PASS
  (`test_bowl_photo` cần API `:8001`; `test_decal_raster` + `test_real_photo_shape` + `test_product_photo3d` cần dev server `:3101`)
- `cd FE && npx playwright test` — 63/63 PASS

## 8 ảnh bị loại: đã đo 5 hướng cứu, cả 5 đều không dựng được dáng thật (2026-12-10)

Mục tiêu người dùng: *"bất kỳ mô hình nào vẫn sẽ phải đều được chuyển thành mô hình"*. 8 ảnh còn
lại bị loại: bowl-001/003/006 (đống bát úp), plate-002..006 (chụp từ trên). Đã đo từng hướng trên
chính 8 ảnh thật, dùng IoU render (64 lưới) làm thước đo:

| Hướng | Kết quả đo | Kết luận |
|---|---|---|
| Ước góc nhìn từ ellipse miệng rồi đảo hình chiếu | Ước 17° khi ảnh 0°; bát sâu 53–59° ở mọi góc thật; đĩa 17→76° lệch 16–30° | sai hệ thống, không dùng được |
| Mô hình tham số đĩa (chân × độ cong) ở góc ước được | tốt nhất 0.935–0.975 **nhưng** profile mẫu cùng góc đã 0.914–0.984 | lợi ích ≈ 0.01 = nhiễu, không phải dữ liệu ảnh |
| Khớp đường viền mặt bằng (harmonics k=3..10) | IoU 0.886 → 0.885 (không đổi); "scallop" 0.15–0.60 chỉ là nhiễu raster | không có thông tin dạng sóng thật |
| Cắt "bát trên cùng" của đống rồi lật úp thành bát đứng | 0.694 / 0.610 / 0.446 (mẫu bát 0.573 / 0.575 / 0.314) | đường cắt không ổn định: 0.41, 0.60, 1.00 ở 3 độ phân giải |
| Đếm cực trị biên trên/dưới để nhận "nhiều vật" | thêm `group` bắt được plate-001 + vase-005 **nhưng** gán sai 4 ảnh MỘT vật (mug-002/005/006, vase-001) | đã thử và **revert** — làm hỏng ảnh tốt |

Kết luận đo được: 5 ảnh đĩa chụp từ trên chỉ có **mặt bằng**, không có chiều sâu; 3 ảnh đống bát
là **hợp nhiều vật**. Không hướng nào trong 5 hướng dựng lại đúng dáng như silhouette nhìn ngang
(0.85). Cái đang làm đúng: ảnh bị loại vẫn ra **đúng LOẠI** (bowl/plate) qua profile mẫu — đã đo
8/8, xem `fbtype.mjs`. Nên đây là **giới hạn dữ liệu**, không phải lỗi thuật toán.

Muốn vượt giới hạn này cần ảnh thứ hai (nhìn ngang) hoặc ảnh chụp 3/4 thấy được cả miệng và chân.

## plate-001 & vase-005: bộ dò "khe hở thông xuống đáy" (2026-12-10)

Hai ảnh này KHÔNG bị loại mà bị dựng SAI LOẠI: plate-001 (3 đĩa lá) → "bowl",
vase-005 (6 cốc đứng cạnh nhau) → "plate". Đây là lỗi nặng hơn 8 ảnh bị loại,
vì người dùng thấy một khối bịa hình mà vẫn tưởng là dáng thật của sản phẩm.

Bốn phép dò "nhiều vật" đã đo và loại:
- đếm cực trị biên trên/dưới: quai cốc cũng tạo cực trị → gán sai mug-002/005/006, vase-001
- đếm số "run" sáng mỗi hàng: quai + lỗ quai + phản quang → mug-006 tới 7 run/hàng, vô dụng
- độ đặc theo bao lồi (solidity): bát lòng sâu 0.79–0.85, trùng nhóm nhiều vật
- harmonics đường viền mặt bằng: IoU 0.886 → 0.885, không có tín hiệu

Phép dò được chọn — **khe hở thông xuống đáy**: trên mỗi hàng lấy các đoạn mask
liên tục rộng ≥ 0.22·bw; nếu có ≥ 2 đoạn và khe giữa chúng trống liên tục từ hàng
đó **xuống tận đáy khối** (≥ 85% số hàng) thì đó là hai vật đặt cạnh nhau.

Điểm mấu chốt: vệt phản quang trong lòng bát cũng là "lỗ" nhưng **kín** — bên dưới
vẫn có thành bát. Chỉ khe giữa hai vật mới thông xuống đáy.

| ảnh | tỉ lệ hàng khe-thông-đáy (max qua 192/256/320) |
|---|---|
| 16 ảnh MỘT vật (6 cốc có quai, bowl-002/004/005 lòng sâu) | **0.00** mọi ảnh |
| vase-005 (6 cốc) | 0.22 |
| bowl-001 (8 bát úp) | 0.21 |
| bowl-003 / bowl-006 | 0.14 / 0.11 |
| plate-001 (3 đĩa lá) | 0.10 |

Ngưỡng 0.04 nằm giữa 0.00 và 0.10 trong **toàn bộ** vùng tham số minRun 0.18–0.28,
closeFrac 0.70–0.95 ⇒ không phải chỉnh cho vừa.

Kết quả: 24/24 mô hình hợp lệ, 14 dựng từ ảnh (IoU 0.865 vs mẫu 0.750),
10 ảnh rơi về profile mẫu ĐÚNG loại theo `product.category`.
