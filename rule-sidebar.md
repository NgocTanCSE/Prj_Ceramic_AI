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

# rule.md — Right Sidebar / Studio: vì sao các cài đặt "không dùng được"

File này CHỈ nói về một lỗi: **bảng điều khiển bên phải (RightSidebar) áp men,
họa tiết, chữ khắc không có tác dụng lên mẫu đang mở.** Mọi luật ở đây đều có
test canh trong `FE/e2e/sidebar-controls.spec.js`.

Đọc file này trước khi sửa `FE/src/screens/StudioScreen.jsx`,
`FE/src/components/CeramicCanvas3D.jsx`, `FE/src/components/RightSidebar.jsx`,
`FE/src/contexts/DesignContext.jsx`.

Tiền đề: `rule.md` (gốc repo) nói về pipeline ảnh → 3D phía Python. File này chỉ
nói về phía React/Three.js.

---

## S1. Kiểm tra trên `npm run dev` không chứng minh được bản Docker

**Triệu chứng:** sửa xong, chạy test xanh, báo cáo "đã fix" — người dùng vẫn thấy
y hệt như trước khi feedback, không khác một chi tiết nào.

**Nguyên nhân:** người dùng xem bản **Docker** (`http://localhost:3000`, container
`ceramic_fe` phục vụ static bundle đã build), còn thao tác kiểm tra chạy
`npm run dev` trên cổng 3300 (Vite đọc thẳng nguồn). Hai thứ này là hai mã khác
nhau cho tới khi image được build lại. Bằng chứng đã đo được:

```
docker inspect -f '{{.Created}}' prj_ecom_design-fe   → 2026-12-12T03:05:00  (cũ)
docker exec ceramic_vision grep -c body_center /app/app/texture.py → MISSING
```

Tức là cả một loạt sửa ở `services/vision` lẫn `FE/src` chỉ nằm trên đĩa.

**Luật:** sau mỗi thay đổi ảnh hưởng tới người dùng thấy được, phải **build lại
image tương ứng** rồi kiểm tra trên cổng thật:

```bash
docker compose build fe vision && docker compose up -d fe vision
```

Và phải chứng minh mã trong container ĐÚNG là mã mới, bằng một phép kiểm tra
dương tính (grep một ký hiệu chỉ có ở bản mới) — không suy ra từ "tôi vừa sửa".

**Hệ quả cho quy trình test:** test E2E chạy trên 3300 (Vite) là đúng cho vòng
lặp phát triển, nhưng **không** thay thế được bước kiểm tra bản Docker. Coi
"xanh trên 3300" là bằng chứng về nguồn, không phải về sản phẩm.

---

## S2. StudioScreen tự dựng lại scene thay vì dùng `CeramicCanvas3D`

**Triệu chứng:** họa tiết và chữ khắc trong Xưởng hoàn toàn không hiện, dù chọn
được, dù lưu giỏ hàng vẫn ghi nhận. Đổi `pattern` hay `customText` không làm đổi
một pixel nào.

**Nguyên nhân:** `StudioScreen.jsx` có một bản sao đầy đủ của scene Three.js
(`new THREE.WebGLRenderer`, camera, key/fill/rim light, `rotationGroup`, bóng đổ,
`createStudioOrbitControls`, vòng `animate`) — khoảng 400 dòng, tách hẳn khỏi
`CeramicCanvas3D`. Bản sao đó **không hề gọi `attachCeramicDecals`**. Đếm được:

```
grep -c attachCeramicDecals FE/src/screens/StudioScreen.jsx        → 0
grep -c attachCeramicDecals FE/src/components/CeramicCanvas3D.jsx  → 1
```

Vì vậy mọi thứ đi qua decal (họa tiết vector, ảnh decal tải lên, chữ khắc) chỉ
chạy ở màn AI Co-Creator, không chạy ở Xưởng. Sidebar lại chính là thứ điều
khiển Xưởng → "cài đặt không dùng được".

**Luật:** chỉ có **một** đường dựng hình 3D tương tác. `StudioScreen` phải render
`<CeramicCanvas3D>` và điều khiển nó qua API (xem S3), không được tự dựng scene.

Khi thêm tính năng 3D mới, thêm vào `CeramicCanvas3D` rồi cả hai màn đều có. Hai
bản sao scene sẽ luôn lệch nhau, và bản bị bỏ quên chính là bản người dùng dùng.

---

## S3. Điều khiển camera phải đi qua API, không qua biến nội bộ

**Triệu chứng:** khi gộp về một scene, các nút "Chính diện / Xem miệng / Xem đáy",
"Vừa khung", "Chụp ảnh" ở Xưởng mất chỗ bám — trước đây chúng gọi trực tiếp
`controlsRef.current` của bản sao trong `StudioScreen`.

**Nguyên nhân:** camera, renderer, controls nằm trong `useEffect` đóng kín của
`CeramicCanvas3D`; không có cách nào từ ngoài bấm nút.

**Luật:** `CeramicCanvas3D` nhận `apiRef` và gán một đối tượng lệnh:

```js
apiRef.current = {
  toggleAutoRotate, resetCamera, fitCamera, viewTop, viewBottom, captureSnapshot,
};
```

`captureSnapshot()` **trả về** dataURL (để `onGetSnapshot` của sidebar dùng lại
được), không chỉ gọi callback. Trạng thái hiển thị (`isRotating`, `zoomLevel`,
`isAltPressed`) báo ra ngoài bằng callback (`onRotateChange`, `onZoomChange`,
`onAltChange`) để thanh công cụ ở `StudioScreen` vẽ đúng.

Đừng export `controlsRef` ra ngoài: nó là chi tiết nội bộ, và một khi lộ ra sẽ
lại có người gọi nó trước khi scene kịp khởi tạo (`null`).

---

## S4. Men không áp được lên GLB có texture ảnh thật

**Triệu chứng:** mở một mẫu từ Thư viện (đi qua `photoToModel` → GLB có
`baseColorTexture` do vision nướng sẵn), bấm bất kỳ men nào trong bảng màu:
mô hình không đổi. Kéo "Độ bóng men" cũng không đổi.

**Nguyên nhân:** có ba tầng chồng lên nhau, phải sửa cả ba:

1. `fd8474b` cố ý giữ texture nướng của GLB (đúng — nếu thay bằng men phẳng thì
   mất hoa văn thật). Nhưng hệ quả là `mat.color = 0xffffff` và `glazeColor`
   **không được dùng ở đâu cả**.
2. Nhánh có `map` gán `mat.roughness = computePhotoSurface().roughness` — một
   **hằng số 0.32**. Thanh trượt độ bóng ghi vào `glazeRoughness` nhưng nhánh này
   không đọc, nên kéo slider không có tác dụng.
3. `textureCanvasCache` / `buildGlazeTexture` chỉ được gọi ở nhánh **không** có
   `map`, tức nhánh phôi tham số.

**Luật:** khi người dùng chọn một men, áp men đó lên texture ảnh thật bằng cách
**giữ độ sáng, thay sắc**: lấy luminance của ảnh gốc rồi tô lại theo `glazeColor`,
giữ nguyên hệ số tương phản để logo/vân/hoa văn của ảnh vẫn đọc được.

```js
// L = 0.299R + 0.587G + 0.114B của ảnh gốc
// ra = glaze + (L − L_mean) · k,  k giữ chi tiết
```

Không được thay texture ảnh bằng men phẳng (mất hoa văn — đúng như `fd8474b` đã
sửa), và không được bỏ qua men (người dùng bấm màu mà không thấy gì).

`roughness` của nhánh có `map` phải đọc **`glazeRoughness` đang chọn**, không
dùng hằng số. `computePhotoSurface()` chỉ được dùng cho các thông số mà ảnh thật
sự không cho biết (sheen), không được dùng để chặn slider.

Thêm một trạng thái "men thật từ ảnh" (mặc định) để không phá fidelity: khi chưa
chọn men nào, giữ nguyên texture; khi người dùng chủ động chọn, mới tô lại.

---

## S5. Test phải đo PIXEL, không chỉ đo state React

**Triệu chứng:** `studio.spec.js` xanh 6/6 trong khi họa tiết và chữ khắc hoàn
toàn không render, và men không áp được lên mẫu từ Thư viện.

**Nguyên nhân:** test chỉ kiểm tra `canvas.nonEmpty > 500` và "đổi men thì trung
bình màu đổi". Cả hai đều đúng với một khối men phẳng duy nhất — chúng không
phân biệt được "có vẽ họa tiết" với "không vẽ gì". Và test đi qua mẫu đầu tiên
của Thư viện, trên cổng 3300, nơi CORS của vision bị chặn → rơi về phôi tham số,
tức là **không bao giờ chạm tới nhánh GLB có texture ảnh**.

**Luật:** mỗi cài đặt trong sidebar phải có một test đo **hiệu số pixel** trên
canvas sau khi thao tác, và phải chạy trên **cả hai** nhánh dựng hình:

| cài đặt | phép đo |
| --- | --- |
| men | ΔRGB trung bình > 8 khi đổi sang men khác |
| độ bóng | **Δ diện tích highlight > 600 px** khi kéo 0.05 → 0.55 (đo được 8465 → 4093; trung bình màu chỉ nhích 2 nên không dùng được) |
| kích thước | ΔRGB > 0 + Δ số pixel thân (khung nhìn đổi) |
| họa tiết | **Δ số pixel mực đậm > 800** so với `pattern='none'` |
| chữ khắc | Δ pixel mực đậm ở band tới 95% chiều cao (chữ nằm ở 82%) |
| nút revert | ΔRGB < 10 so với màu gốc ban đầu |

Bổ sung cho nhánh GLB (S10–S11): decal phải đo được khi phôi **là GLB thật**
(chạy `E2E_PORT=3002` với Vite, hoặc `:3000` với Docker — chỉ hai cổng này được
API cho CORS), và độ bóng phải đo bằng `changedPixels` giữa hai frame.

Nếu một phép đo không thể tách khỏi nhiễu, phải đo **vùng** (ví dụ đếm pixel
khác nền trong bounding box của decal) chứ không lấy trung bình toàn canvas:
trung bình toàn canvas pha loãng tín hiệu tới mức không phân biệt được.

**Cạm bẫy đã mắc:** `page.locator('input[type=range]').evaluate(...)` gán
`el.value` rồi bắn `input`/`change` **không** đi qua React (React dùng setter riêng
trên prototype). Phải dùng `locator.fill('0.55')` của Playwright, hoặc
`nativeInputValueSetter` + dispatch. Nếu không, slider "không đổi gì" là do phép
đo, không phải do sản phẩm.

**Cạm bẫy thứ hai — đợi bằng số giây:** `await page.waitForTimeout(12000)` để chờ
vision dựng GLB làm test **flaky**: 2/7 test pass khi chạy riêng, fail trong lượt
đầy đủ (máy tải hơn ⇒ 12s không đủ, scene còn đang xoay/zoom). Phải chờ theo
**tín hiệu thật**: đọc hash pixel canvas hai lần liên tiếp, chờ đến khi không đổi
(`waitForStableCanvas`). Chờ theo thời gian là đoán; chờ theo pixel là chứng minh.

---

## S6. `DecalGeometry` xuất WORLD SPACE nhưng decal lại được gắn làm con của body

**Triệu chứng:** đếm được mesh decal (`decalMeshes: 1`, `decal-patternVector`,
7836 tam giác) — tức là họa tiết **có được tạo ra** — nhưng chọn họa tiết chỉ làm
`coreAvg` nhích 4 và `coreStd` nhích 0.3. Nhìn ảnh chụp: thân gốm trơn, không có
hoa văn nào.

**Nguyên nhân:** `DecalGeometry` biến đổi mọi đỉnh về **world space** bằng
`vertex.applyMatrix4(mesh.matrixWorld)` rồi chiếu vào không gian projector. Sau đó
`attachCeramicDecals` làm `body.add(mesh)` — nên `matrixWorld` của body (gồm scale
của `rotationGroup` và góc xoay hiện tại) được áp **lần thứ hai**. Mesh tồn tại
nhưng nằm lệch khỏi mặt thành, thường lệch ra ngoài hoặc chui vào trong.

Chẩn đoán dễ nhầm: nếu chỉ đo pixel, "mesh tồn tại nhưng vô hình" trông giống hệt
"không tạo mesh". Đã phải thêm `getDiagnostics()` trả `decalNames/tris/world bbox`
mới tách được hai khả năng này.

**Luật:** sau khi `DecalGeometry` trả geometry, phải đưa nó về **local space của
body** trước khi `body.add(mesh)`:

```js
body.updateMatrixWorld(true);                       // trước khi chiếu
geometry = new DecalGeometry(body, position, orientation, size);
cullInwardFaces(geometry, normal);                  // lọc khi còn toạ độ world
geometry.applyMatrix4(new THREE.Matrix4().copy(body.matrixWorld).invert());
```

Cùng lý do: phải `body.updateMatrixWorld(true)` **trước** khi gọi `DecalGeometry`.
Nếu ma trận còn cũ (mesh vừa thêm vào group, hoặc group vừa xoay bằng animate
loop), hộp chiếu lệch khỏi bề mặt thật ngay từ bước chiếu.

---

## S7. `DecalGeometry` phủ TOÀN BỘ canvas lên hộp chiếu ⇒ méo theo tỉ lệ

**Triệu chứng:** sau khi sửa S6, họa tiết hiện nhưng bị kéo dài/tràn; chữ khắc có
5148 pixel mực trong canvas mà chỉ đổi luma vùng thân 0.3 — chữ cao ~100px bị bóp
thành vệt mờ.

**Nguyên nhân:** `DecalGeometry` tính `uv = 0.5 + position/size` — nó ánh xạ **toàn
bộ** canvas lên hộp chiếu. Canvas decal vốn **vuông** 512×512, còn hộp chiếu được
tính từ bbox mực (chữ "An Nhien" ≈ 380×100, tỉ lệ 3.8:1). Canvas vuông phủ lên hộp
dẹt ⇒ nội dung bị bóp dọc đúng 3.8 lần.

Lỗi thứ hai cùng bản chất: decal được vẽ trên canvas 512 nhưng toạ độ vẽ (bán kính
motif, `fontSize`, `maxWidth` của chữ) là pixel tuyệt đối của hệ texture 1024. Vẽ
trên 512 rồi quy đổi ×2 khi trả footprint ⇒ mọi họa tiết phình 2× và bị cắt mép.

**Luật:** decal phải được vẽ trên canvas **cùng hệ toạ độ** với texture men
(`opts.width × opts.height`), và **cắt về đúng khung mực** trước khi tạo texture.
Sau khi cắt, footprint = kích thước canvas thật, không cần hệ số quy đổi:

```js
const crop = cropToContent(canvas);   // { canvas, dx, dy }
decals.push({
  canvas: crop.canvas,
  cx: pl.cx + crop.dx, cy: pl.cy + crop.dy,
  footprintW: crop.canvas.width, footprintH: crop.canvas.height,
});
```

Kích thước hộp chiếu trong world phải theo **tỉ lệ canvas**, không theo thang
texture: ngang đi theo cung chu vi (`2πr`), dọc theo `footprintH/footprintW` của
canvas. Nếu suy dọc từ `yRange/texH` thì hai thang lệch ~3.5 lần (chu vi 8.8 vs
chiều cao profile 2.45) ⇒ hoa sen tròn bị bẹp ngang.

---

## S8. Màu mực decal phải chọn theo độ sáng SAU RENDER, không theo mã HEX

**Triệu chứng:** chọn họa tiết hoặc nhập chữ, mesh đúng chỗ, canvas có mực — nhưng
trên màn hình vẫn không đọc được gì. Ảnh chụp: chữ trắng mờ trên thân men sáng.

**Nguyên nhân:** `isDark` được tính từ mã HEX thô:

```js
const isDark = (r*0.299 + g*0.587 + b*0.114) < 130;   // SAI
```

Nhưng HEX là màu *albedo*; mắt người thấy màu đã qua ánh sáng studio + clearcoat +
tone mapping. Đo thực tế trên 20 men của catalog:

| men | HEX luma | luma sau render |
| --- | --- | --- |
| Men Xanh Đồng Trổ `#2A6B5C` | 86 | **171** |
| Men Hắc Diệu Thiên Mục | 30 | **133** |
| Men Ngọc Celadon | 158 | 192 |
| Men Bạch Định | 247 | 210 |

Ngưỡng `< 130` trên HEX thô coi Xanh Đồng là men tối ⇒ vẽ chữ **trắng**; thân gốm
render ra 171 ⇒ trắng trên sáng, tương phản ≈ 0. Tệ hơn: **không men nào** trong
catalog render xuống dưới 133, nên nhánh "men tối ⇒ mực sáng" gần như luôn sai.

**Luật:** chọn màu mực theo luma **sau render**, dùng một hàm duy nhất cho cả
texture men lẫn decal (`estimateRenderedLuma` / `isGlazeDark` trong
`ceramicTextureGenerator.js`). Ngưỡng đặt ở 122 — điểm mực đen và mực trắng cân
bằng tương phản; thực tế mọi men của catalog đều nhận mực đậm (tương phản 5.1:1
trên men tối nhất, 12.4:1 trên men sáng nhất).

Đừng tính `isDark` hai nơi với hai công thức khác nhau: texture men và decal phải
dùng chung một nguồn, nếu không chữ sẽ tương phản với nền men theo hai cách khác
nhau.

---

## S9. Trạng thái "ghi đè" phải khôi phục được giá trị cũ, không chỉ tắt cờ

**Triệu chứng:** bấm "Men thật từ ảnh gốc" không đổi một pixel nào (đo được Δ 97
còn nguyên).

**Nguyên nhân:** nút chỉ gọi `setGlazeOverride(false)`. Với phôi **tham số**
(không có GLB), cờ `glazeOverride` không được đọc ở đâu cả — tắt cờ là no-op.
Màu men đã bị đổi trước đó thì vẫn nguyên.

**Luật:** mọi trạng thái "ghi đè" phải lưu snapshot giá trị trước khi ghi đè và
khôi phục đúng snapshot đó khi tắt. Cụ thể: `rememberGlazeForRevert()` được gọi
**trước** lần đổi men đầu tiên; `setGlazeOverride(false)` khôi phục
`color/name/roughness` từ snapshot rồi mới hạ cờ.

Kiểm chứng bằng pixel, không bằng state: test revert phải đo ΔRGB trước/sau khi
bấm nút và yêu cầu Δ nhỏ (< 10) — tức là đã thật sự trở về màu ban đầu.

---

## S10. Hộp chiếu decal đặt theo profile LÝ THUYẾT ⇒ ngoài thân GLB

**Triệu chứng:** trên phôi tham số, họa tiết và chữ hiện bình thường. Mở một mẫu
từ Thư viện (vision trả GLB) và chọn họa tiết: không hiện gì. `getDiagnostics()`
trả `decalMeshes: 0` — mesh không hề được tạo.

**Nguyên nhân:** `attachCeramicDecals` đặt hộp chiếu theo `computeDecalPlacement`,
mà hàm đó suy bán kính từ profile **lý thuyết** (`buildSurfaceProfile`). Với phôi
tham số hai bên cùng một profile nên khớp tuyệt đối; với GLB, vision đã tự chuẩn
hoá kích thước theo ảnh thật nên bán kính khác hẳn. Đo được:

```
hộp chiếu đặt ở r = 1.10   |   thân GLB thật chỉ tới 0.935
⇒ hộp nằm ngoài thân, không cắt được tam giác nào → 'empty-geometry'
```

và phía sau nó là `catch (_) { continue; }` — decal biến mất hoàn toàn, im lặng.

**Luật:** vị trí decal phải tìm bằng **tia chiếu vào chính mesh** (`Raycaster`),
không tin profile lý thuyết. Tia bắn trong local space (nơi `u = φ/2π` có nghĩa,
vì `LatheGeometry` dựng ở local rồi `rotateY(PI)`), lấy giao điểm xa nhất theo
hướng chiếu để chắc chắn là mặt ngoài, rồi đổi sang world. Co giãn kích thước
hộp theo tỉ lệ `r_thật / r_lý_thuyết` để họa tiết không bị phóng to.

**Đừng nuốt lỗi im lặng.** Mọi nhánh `catch (_) { continue; }` quanh việc dựng
hình phải báo ra ngoài (`onDiagnostic`) — chính chỗ này đã làm mất hàng giờ vì
"mesh không tồn tại" và "mesh bị bỏ vì lỗi" trông giống hệt nhau.

---

## S11. `MeshStandardMaterial` của GLB không có `clearcoat` ⇒ slider độ bóng là no-op

**Triệu chứng:** trên GLB, kéo "Độ bóng men" từ 0.05 lên 0.55 không làm ảnh đổi
đáng kể (so hai ảnh: trung bình lệch 2.54/765). Đọc material thì thấy
`roughness` **đã** đổi đúng 0.15 → 0.55.

**Nguyên nhân:** `GLTFLoader` sinh `MeshStandardMaterial`. Loại này **không có**
`clearcoat`/`sheen`; gán `mat.clearcoat = 0.8` chỉ tạo một property chết mà shader
bỏ qua. Độ bóng men gốm chủ yếu đến từ clearcoat, nên slider ghi đúng số mà hình
không đổi.

Đo được trước khi sửa:

```
material.type = MeshStandardMaterial  | clearcoat = 0.8 (bị bỏ qua)  | hasMap = true
```

**Luật:** trước khi gán men, nâng mọi material của GLB lên `MeshPhysicalMaterial`
(`upgradeModelMaterials`). Chú ý **không** dùng
`MeshPhysicalMaterial.prototype.copy` — nó đọc `source.clearcoat`,
`source.sheenColor`, `source.iridescence…` mà `MeshStandard` không có, nên
`sheenColor.copy(undefined)` ném lỗi và làm mất cả `map`. Phải chép tường minh
các trường thực dùng (`map`, `color`, `normalMap`, `roughness`, `metalness`,
`envMap`, …) rồi đặt mặc định clearcoat.

Sau khi sửa, đo lại: `material.type = MeshPhysicalMaterial`, `hasMap = true`,
`clearcoat` 0.8 → 0 khi kéo slider, và ảnh đổi thật.

**Kiểm chứng của S11 cần một phép đo riêng:** độ bóng không đổi trung bình màu
(Δ≈2) và với texture ảnh đã nướng sẵn ánh sáng thì diện tích highlight cũng gần
như không đổi. Phải so **từng cặp pixel giữa hai frame** (`changedPixels`) — đó là
phép đo duy nhất bắt được thay đổi phân bố phản xạ.

---

## S12. Test đỏ ngẫu nhiên vì `enterStudio` chờ 1.2s rồi vision thay mô hình

**Triệu chứng:** `studio.spec.js` "Đổi màu men" và "Nhập chữ khắc" pass khi chạy
riêng, fail trong lượt chạy đầy đủ. Không có lỗi sản phẩm nào.

**Nguyên nhân:** helper chỉ chờ 1.2s sau khi canvas hiện. Phôi tham số dựng ngay,
rồi bị **GLB thay** khi vision trả về (dưới tải có thể mất 20–60s). Thao tác của
test (đổi men, nhập chữ) xảy ra trên phôi tham số, rồi bị reset khi GLB nạp xong.

**Luật:** chờ **loại phôi đã ổn định** (`isGlb` không đổi trong ~4s), không chờ
số giây cố định. Không thể chờ "pixel đứng yên" vì camera tự xoay 360° mặc định.

**Cạm bẫy layout:** bảng bên phải cao hơn viewport (scrollHeight ≈ 1358 với
viewport 900) và **không tự cuộn**. `locator.fill()`/`locator.click()` trên phần
tử ngoài viewport sẽ timeout 15s dù phần tử "visible". Phải
`scrollIntoViewIfNeeded()` trước — xem `clickInSidebar`/`fillInSidebar`.

**Cạm bẫy thứ hai của cùng chỗ này:** bảng bên phải có hiệu ứng chuyển động
(không bao giờ đứng yên), nên Playwright không bao giờ coi phần tử là `stable`
và `fill()` vẫn timeout **sau khi** đã cuộn tới. Với controlled input của React,
cách ổn định là đặt giá trị qua native setter rồi bắn `input`:

```js
await input.evaluate((el, v) => {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, 'An Nhien');
```

Gán thẳng `el.value = v` thì React bỏ qua (nó theo dõi setter trên prototype);
native setter + `input` thì React nhận. Đây là hai chiều của cùng một cạm bẫy —
`fill` không đi qua React khi animate, `el.value` không đi qua React bao giờ.

---

## S13. Kéo & căn chỉnh họa văn/chữ khắc phải tương đối theo điểm chạm, không chặn xoay gốm

**Triệu chứng (phản hồi người dùng):** thêm họa văn/chữ vào mô hình 3D rất khó
dùng — kéo bị nhảy, muốn xoay gốm phải thoát chế độ kéo, nút "Đáy Chân Mộc"
không làm gì, họa văn chỉ có thanh trượt kích cỡ chứ không có căn chỉnh.

**Nguyên nhân gốc (4 lỗi chồng nhau):**

1. `applyDecalFromPointer(..., snap=true)` đặt tâm decal **trùng toạ độ con trỏ**
   ngay khi vừa nhấn chuột, rồi dùng `uv.x/uv.y` tuyệt đối. Với phôi GLB từ ảnh,
   trục `v` bị ngược dọc ⇒ kéo lên thì họa văn đi xuống, và mỗi lần nhấn là một
   lần "teleport".
2. Ở chế độ `drag-pattern`/`drag-text`, mọi cú kéo trên canvas (kể cả ngoài thân
   gốm) đều bị chặn để kéo decal ⇒ không thể xoay sang mặt khác mà không bấm tắt
   chế độ.
3. `placement: 'bottom'` chỉ đổi `defaultTextCy`, nhưng `yPercent` luôn có giá
   trị (82) nên `textCy` không bao giờ đọc `defaultTextCy` ⇒ nút Mặt Khắc no-op.
4. Bảng Họa Tiết không có nút bật kéo trực tiếp/không có thanh trượt vị trí,
   còn thanh trượt số của chữ bị giấu sau một cú bấm phụ.

**Luật:**

- Kéo decal phải **cộng phần dịch chuyển tương đối** vào vị trí hiện tại
  (`decalDrag` giữ giá trị float, chỉ làm tròn khi ghi state) — nhấn giữ không
  làm decal nhảy. Vị trí điểm chạm suy từ **điểm raycast thật**:
  - `yPercent = (1 − (localY − box.min.y)/(box.max.y − box.min.y)) · 100`
    (bbox local của chính mesh, đúng cho cả phôi tham số lẫn GLB),
  - `rotationAngle = atan2(groupLocalX, groupLocalZ)` (đúng quy ước
    `computeDecalPlacement`: u=0.5 → +Z chính diện, tăng góc → sang phải).
  Không dùng `uv.x/uv.y` để suy vị trí kéo.
- Ở chế độ kéo, chỉ **raycast vào mesh decal** (`getDecalMeshes`, lọc theo
  `decal-text` / còn lại) mới bắt đầu kéo; nhấn-ra-vùng-khác vẫn orbit gốm như
  thường. `Shift + kéo` luôn orbit. `Alt + kéo` (chế độ thường) vẫn kéo được từ
  bất kỳ đâu trên thân. Con trỏ đổi `grab` / `move` (trên decal) / `grabbing`.
- Mọi thao tác căn chỉnh phải có trong bảng, không giấu sau nút phụ:
  Họa tiết và Chữ đều có nút **Kéo ... trên 3D**, thanh trượt Vị trí dọc / Xoay
  quanh thân / Kích cỡ (chữ: Cỡ chữ + Độ nghiêng), cụm nút mũi tên tinh chỉnh
  (±5° ngang, ±2% dọc) và nút **Giữa** + **Về mặc định**.
- Nút chọn mặt khắc phải ghi thẳng `yPercent` mặc định (thân trước 82, đáy 92)
  để bấm là thấy đổi; trạng thái active suy từ `placement` **hoặc** ngưỡng
  `yPercent ≥ 88`.
- Lớp nền tối của banner dùng opacity hợp lệ của Tailwind (`/95`, không phải
  `/92` — `/92` không được sinh CSS nên banner trắng chữ trắng, không đọc được).

**Bằng chứng đo được (R13, trên `:3300`):** kéo họa văn lên-phải: y 40 → 40
(không nhảy khi nhấn) → 36, góc 0° → 15°; kéo chữ: y 82 → 82 → 77, góc 0° → 10°;
kéo vùng trống trong chế độ kéo vẫn xoay gốm (yaw 0 → 1.78 rad); bấm Đáy Chân
Mộc → y 92, Thân Trước → y 82. Test canh: `studio.spec.js` → "Căn chỉnh họa văn
& chữ khắc: thanh trượt, nút mũi tên, chế độ kéo"; các test cũ
"chọn họa tiết.../nhập chữ khắc..." vẫn xanh.
