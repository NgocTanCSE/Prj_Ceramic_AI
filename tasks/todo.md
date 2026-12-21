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
- [x] T6.2: `FE/src/motion/*` — hook reveal/parallax/magnetic + keyframes trong `index.css`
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

## Phase 8 — Ảnh thật → 3D (silhouette pipeline)
- [x] T8.1: `extractSymmetricLatheProfileFromMask` giữ đúng tỷ lệ khung ảnh (`SILHOUETTE_MAX_RADIUS`, profileSpace `absolute`)
- [x] T8.2: `isolateLargestComponent` — bỏ vật lạ nhỏ trong ảnh trước khi đo tiết diện
- [x] T8.3: Canvas đo ảnh dùng cạnh dài cố định (không kéo vuông 128×128) ở `AICoCreatorScreen` + `RightSidebar`
- [x] T8.4: Upload ảnh gọi `/api/ai/image-to-3d` (trước đó gọi nhầm `prompt-to-3d`), timeout 25s + fallback `parsePromptToConcept`
- [x] T8.5: Silhouette thắng nhãn dáng suy từ prompt; sửa `offCanvas` undefined ở nhánh free-form
- [x] T8.6: `describeProfileDimensions` — QUY CÁCH đo từ profile đã dựng (bình cao/thấp ra số đo khác nhau)
- [x] T8.7: `analyzeSilhouetteGeometry` — loại ảnh chụp từ trên xuống (`top-down`) và ảnh nhiều vật xếp chồng (`pile`), kèm toast nêu đúng lý do
- [x] T8.8: Decal tiêu bản cắt theo `objectMask` — hết vệt đen do nền/bóng đổ lọt vào họa tiết
- [x] T8.9: `tools/test_image_aspect_fidelity.mjs`, `tools/test_silhouette_geometry.mjs`

## Phase 9 — Dọn giao diện
- [x] T9.1: Gỡ marquee ticker ở `HomeScreen`, CSS liên quan và `useScrollVelocity.js`

## Phase 10 — Decal tiêu bản: tách đúng NÉT VẼ khỏi thân gốm
Bối cảnh: sau T8.8 decal vẫn còn ba lỗi, cùng triệu chứng "một mảng/vệt tối dán trên thân 3D".
- [x] T10.1: `computeDecalPlacement` lệch pha 90° — `LatheGeometry` + `rotateY(Math.PI)` đặt đỉnh tại `(-r·sinφ, y, -r·cosφ)`, không phải `(-r·cosφ, y, -r·sinφ)`; sửa vị trí + pháp tuyến
- [x] T10.2: Hộp chiếu decal sâu bằng đường kính thân ⇒ chiếu xuyên thành, hiện mảng trên mặt trong lòng gốm. Độ sâu = `min(2r, 2·sagitta + 0.12)` và `cullInwardFaces()` bỏ tam giác quay lưng projector
- [x] T10.3: Gộp cơ chế decal: `ceramicDecals.attachCeramicDecals` dùng chung cho `CeramicCanvas3D` và `orthographicRenderer` (6 ảnh góc trước đây cuộn nguyên ảnh chụp quanh miệng)
- [x] T10.4: Men tham chiếu CỤC BỘ thay cho màu men trung bình cả phôi — nửa thân khuất sáng từng bị nhận là hoa văn
- [x] T10.5: Blur tham chiếu lượt 2 có loại ngoại lai (robust) — nét vẽ rộng không còn tự kéo tham chiếu về phía nó, hết mảng men be quanh nét
- [x] T10.6: Raster bằng mask ăn mòn 2px — mép silhouette anti-alias không còn bị nhận là nét vẽ (hết đường viền chạy quanh thân)
- [x] T10.7: Loại lòng miệng (sáng, gần như vô sắc) khỏi decal — hết mảng trắng lơ lửng khi cốc/bát chụp hơi cao
- [x] T10.8: Bỏ pixel cùng tông viền miệng khỏi decal khi `rimStyle !== 'none'` — vành miệng là elip vắt ngang thân ảnh, dán lên thân tròn xoay thành vệt vàng vô nghĩa (viền đã được lớp men vẽ sẵn)
- [x] T10.9: Feather rìa decal bằng blur premultiplied alpha rồi chia lại — hết viền/đốm đen do RGB vùng trong suốt là (0,0,0)
- [x] T10.10: `decalMotifDecision.js` — độ đặc `decalFill` thay heuristic "màu trội"; ngưỡng 0.6 nằm giữa 0.55 (motif rời) và 0.62 (phủ kín)
- [x] T10.11: Ảnh bị `analyzeSilhouetteGeometry` loại (nhìn từ trên / chồng vật) thì bỏ decal — không xác định được decal nằm đâu trên thân
- [x] T10.12: `tools/test_decal_motif_decision.mjs`, `tools/test_decal_raster.mjs`, `tools/test_decal_inner_wall.mjs`
- [x] T10.13: `e2e/studio.spec.js` — bỏ sleep cố định, chờ pixel đổi bằng `expect.poll`; lọc dòng men đang chọn (`ĐANG CHỌN`) và nâng test timeout lên 240s (trước đó tổng các wait nội bộ 60s+60s đã vượt timeout 60s của test)
- [x] T10.14: `e2e/schedule.spec.js` — nâng test timeout lên 120s cho `beforeEach` (tải SPA trên máy đang bận vượt 60s)
- [x] T10.15: Veto "màu men trội của vùng" theo TRUNG VỊ KHỐI ở bước raster (`glazeAt`/`isPlainGlaze`, lệch < 12 RGB) — tham chiếu blur bị nét RỘNG làm nhiễm nên nền men quanh logo lớn lọt vào decal. Không tham gia quyết định, nên 6/24 ảnh bị loại phủ kín giữ nguyên. Vệt men đen: 8/24 → 2/24 (mug-002 2464→1126px, vase-005 659→98px). Thử dùng trung vị khối làm tham chiếu CHÍNH đã bị huỷ: nó đổi kết luận của 5 bình phủ kín vì `decalFill` hiệu chuẩn gắn với tham chiếu blur.

## T11. Silhouette & quai dựng từ ảnh thật (2026-12-08)
- [x] T11.1: Trục = **trung vị trung điểm hàng** của các hàng thân (≥35% chiều rộng lõi) — trục theo khung bao bị quai kéo 13–21px (sai bán kính 24–40%)
- [x] T11.2: Bán kính hàng = **bên thon hơn** rồi lọc trung vị 5 + 2 lượt (1,2,1)/4; cắt hàng hai đầu < 35% maxR (hết mũi nhọn dưới đáy, hết miệng bị bóp)
- [x] T11.3: `footRadius` (trung vị 6% hàng thấp nhất) truyền vào `buildClosedProfileFromOuter`, kẹp [0.55, 1.35]×outerAt(0)
- [x] T11.4: `detectHandleHole` — chỉ ảnh có lỗ nền khép kín ≥300px mới là cốc (24 ảnh: cốc 412–1559px, bình 71–114px). Bình không còn bị gắn quai giả, cốc không mất quai
- [x] T11.5: `classifyLatheShape` — dáng suy từ mặt cắt (h/D, rim ratio, lỗ quai), không từ tỉ lệ khung bao; nối vào AICoCreatorScreen + RightSidebar
- [x] T11.6: Quai **đo từ ảnh** (`meta.handle`): phía + độ vươn thật (1.6–2.1R; quai generic ~1.5R). Đo thử: span/tube suy từ lỗ quai làm IoU giảm (0.84→0.79) nên đã loại — chỉ dùng phía + reach
- [x] T11.7: `fitScale` tính cả độ vươn quai — quai mug-006 (2.1R) từng bị camera ±1.65 cắt mất
- [x] T11.8: `tools/test_real_photo_shape.mjs` — cổng 24 ảnh thật: bám bán kính (21 mốc), đáy không mũi nhọn, tập quai, 8 ảnh top-down/pile vẫn bị loại
- [x] T11.9: Đo lại độc lập (render IoU pixel): **mean 0.812 → 0.858**; mug-006 0.49→0.79, mug-001 0.84→0.88, mug-004 0.83→0.88, mug-005 0.77→0.84. Cao/rộng cốc khớp ảnh trong 1% (trừ mug-003 10%)
- [x] T11.10: Đóng nghi vấn "gợn sóng ngang": render **màu phẳng** có |2nd diff| độ sáng hàng = 0 (không gờ geometry); biến thiên mạnh chỉ ở vành miệng/chân (design) — do texture men, không phải profile. Không sửa smoothing

## T12. Nạp phôi thư viện từ chính ảnh sản phẩm (2026-12-09)
- [x] T12.1: `FE/src/utils/productPhoto3D.js` — ảnh sản phẩm → `extractSilhouetteMaskFromCanvas` → `classifyLatheShape` → `extractSymmetricLatheProfileFromMask`; trả `ok` / `rejected(top-down|pile)` / `empty`
- [x] T12.2: `selectProductForDesign` gọi nó → `setCustomLathePoints`, nên mọi bình trong thư viện không còn ra cùng một khối mẫu
- [x] T12.3: Đo 24 ảnh thư viện: **16 dựng được, 8 bị loại đúng** (3 pile + 5 top-down). IoU render-vs-ảnh **0.742 → 0.861**; sai lệch màu **132.6 → 95.5**
- [x] T12.4: Màu men báo cáo lấy ở dải sát miệng (0.22–0.36) và **tách hẳn** khỏi `avgBodyR/G/B` (tham chiếu blur) — gộp lại sẽ đổi kết luận decal 18/24 thành 20/24
- [x] T12.5: `allowWholeSurface` cho đường nạp phôi: bóc tranh phủ kín thành decal (24/24), mặc định vẫn 18/24
- [x] T12.6: Vị trí decal cho dáng từ ảnh: `yPercent 60 / scale 0.75` — đo IoU vùng họa tiết 0.113 → 0.135; 76/1.0 và 60/0.62 đều thấp hơn
- [x] T12.7: `createMugHandleGeometry` tự đọc `profile.meta.handle` → quai đo từ ảnh dùng ở mọi đường render, không cần truyền options
- [x] T12.8: `tools/test_product_photo3d.mjs` — chốt 16/24, IoU ≥ 0.80, tốt hơn mẫu, decal 24/24 khi nạp phôi, mặc định 18/24 không đổi

## T13. Hết gờ ngang + eo giả trên thân dựng từ ảnh (2026-12-09)
- [x] T13.1: Xác nhận gờ là **geometry**, không phải texture: render màu phẳng cùng geometry vẫn có gờ
- [x] T13.2: Gốc 1 — bán kính hàng lấy `min(trái, phải)` ⇒ bên hẹp đổi qua lại mỗi hàng do nhiễu biên ±1px. Gốc 2 — bán kính lượng tử theo pixel nên curve là bậc thang
- [x] T13.3: **Bỏ** luật "chọn một bên cố định": bên đó bị bóng đổ làm hụt ⇒ bình trắng bị **eo giả** + loe chân giả (vase-001/004/006 render thành "hũ" méo)
- [x] T13.4: Bán kính hàng = **trung bình hai bên** (nhiễu trái/phải độc lập nên triệt nhau), trừ hàng trong dải lỗ quai (ở đó bên hẹp mới là thân)
- [x] T13.5: Gaussian σ=9 trước resample (phản xạ hai đầu) để khử lượng tử 1px
- [x] T13.6: Đo 4 phương án khác đều **tệ hơn** trên ≥2/3 thước đo: lọc trung vị từng bên trước, loại hàng nhiễm bóng theo độ lệch, Savitzky–Golay bậc 2 (giữ miệng tốt nhưng thêm gợn), kẹp cung ellipse miệng (phá vase-006 có cổ thật)
- [x] T13.7: Kết quả 16 ảnh dựng được: gợn thân **8.20% → 1.41%**, IoU **0.829 → 0.832**, gãy khúc lớn nhất **0.72% → 0.56%**. vase-004 7.89→1.35, mug-003 9.44→3.78, vase-001 3.41→1.17

## T14. Cứu 8 ảnh bị loại (2026-12-10) — đo xong, KHÔNG có hướng nào đạt
- [x] T14.1: Đo lại ước góc nhìn bằng `rowsBelow/R` trên chính ảnh: ảnh 0° → ước 17°; bát sâu 53–59° ở MỌI góc thật (0→80°); bình/cốc luôn 76°. Sai hệ thống, không dùng để đảo hình chiếu
- [x] T14.2: Mô hình tham số đĩa ở góc ước được: 0.935–0.975, nhưng **profile mẫu ở cùng góc** đã 0.914–0.984 ⇒ lợi ích ≈ 0.01, là nhiễu chứ không phải dữ liệu ảnh
- [x] T14.3: Khớp đường viền mặt bằng bằng harmonics k=3..10: IoU 0.886 → **0.885** (không đổi). "Scallop" 0.15–0.60 hoá ra là nhiễu raster, không phải mép có múi
- [x] T14.4: Cắt bát trên cùng của đống rồi lật thành bát đứng: 0.694/0.610/0.446 (mẫu bát 0.573/0.575/0.314). **Không ổn định**: hàng cắt = 0.41 / 0.60 / 1.00 ở 3 độ phân giải
- [x] T14.5: Đếm cực trị biên trên/dưới để nhận "nhiều vật": bắt được plate-001 + vase-005 nhưng gán sai 4 ảnh MỘT vật (mug-002/005/006, vase-001) ⇒ **đã revert**, không đưa vào code
- [x] T14.6: Chốt: 5 ảnh đĩa chỉ có mặt bằng (không có chiều sâu), 3 ảnh đống bát là hợp nhiều vật. Là **giới hạn dữ liệu**, không phải lỗi thuật toán
- [x] T14.7: Đo lại toàn bộ 24 ảnh qua đúng đường app: **24/24 ra mô hình hợp lệ, 100% đúng LOẠI** (16 dựng từ ảnh, 8 rơi về mẫu đúng loại). Ảnh bị loại không còn ra khối rác
- [x] T14.8: Cổng xanh sau khi revert: `node --check`, `vite build`, 14/14 tool test, Playwright 63/63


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
- [x] `tools/test_*.mjs` — 14/14 PASS (API phải chạy ở `:8001` cho `test_bowl_photo`; `test_decal_raster` + `test_real_photo_shape` + `test_product_photo3d` cần dev server `:3101`)
- [x] Playwright e2e — 63/63 PASS

## Giới hạn đã biết của silhouette 1 ảnh
Ảnh đơn chỉ cho một **surface of revolution** xấp xỉ:
- Ảnh chụp thẳng từ trên xuống chỉ có mặt bằng (không có chiều cao) → `analyzeSilhouetteGeometry` trả `top-down`, app dùng dáng chuẩn (đúng loại).
- Ảnh nhiều vật xếp chồng có viền là hợp nhiều vật → trả `pile`, app dùng dáng chuẩn (đúng loại).
- Ảnh chụp ngang một vật, nền sáng, không tay che → khớp tốt nhất (IoU 0.85 trung bình 16 ảnh).

**5 hướng cứu 8 ảnh bị loại đã đo và đều thất bại** (T14.1–T14.5). Đây là giới hạn THÔNG TIN
của một ảnh đơn: đĩa chụp từ trên không có chiều sâu; đống bát là hợp nhiều vật. Muốn vượt cần
thêm ảnh nhìn ngang, ảnh 3/4 thấy miệng + chân, hoặc người dùng chọn dáng.
