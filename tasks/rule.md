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

# rule.md — Những sai lầm đã từng mắc (vision 2D → 3D)

Mỗi mục ghi: **triệu chứng → nguyên nhân gốc → luật để không tái phạm**.
Đọc file này trước khi sửa `services/vision`. Mỗi luật đều có test canh
(`services/vision/scripts/fidelity.py`) — sửa code mà test đỏ là đã tái phạm.

---

## R1. Không bao giờ ghi marker nền trùng nhãn seed

**Triệu chứng:** ảnh 6 chiếc lọ dựng ra 1 vật; ảnh 3 chiếc đĩa mất 1 chiếc;
`split_objects` trả về 1 region cho mọi ảnh chụp cả bộ.

**Nguyên nhân:** trong `silhouette.split_objects`:

```python
markers[m == 0] = 1        # 1 đã là nhãn của seed đầu tiên
for k in range(2, max+1)   # bỏ luôn region #1
```

Nền (background) bị gán cùng nhãn với vật đầu tiên, watershed ăn mất vật đó;
vòng lặp lại bắt đầu từ 2 nên region #1 không bao giờ được trả về.

**Luật:** marker nền phải là `n_seeds + 1`; vòng lặp thu region là
`range(1, n_seeds + 1)`. Trước khi dùng bất kỳ nhãn đặc biệt nào, kiểm tra nó
không nằm trong dải nhãn của seed.

---

## R2. `cropped=True` không phải giấy phép bỏ qua kiểm tra nhiều vật

**Triệu chứng:** người dùng khoanh 1 vùng rồi dựng 3D, hệ thống trả về một chiếc
"đĩa" không liên quan gì tới ảnh (vase-005 ra `modelType=plate`, 121 điểm).

**Nguyên nhân:** trong `pipeline.analyze`:

```python
if geometry["status"] == "rejected":
    geometry["status"] = "ok"     # ép ok dù vẫn là cả bộ 6 vật
    geometry["reason"] = "cropped"
```

Sau đó `classify_shape` thấy blob rất bè → `plate`. Không có bước nào xác nhận
vùng đã khoanh **chỉ còn một vật**.

**Luật:** crop chỉ được phép hạ yêu cầu về "một vật", không được phép biến
"nhiều vật" thành "một vật". Sau crop phải đếm lại số vật (đỉnh distance
transform); nếu > 1 thì vẫn trả `rejected/group` kèm `candidates` để FE mở lại
khung khoanh, **không** dựng dáng thay thế.

---

## R3. Đơn vị của `plan` trong `_deproject` — và một kết luận SAI đã từng ghi ở đây

**Tình trạng: đính chính.** Bản trước của mục này nói `_deproject` chia sai cho
`size/2` và đó là lý do texture đĩa phẳng lì. **Điều đó sai.** Tôi đã "sửa" theo
giả thuyết đó và làm hỏng thêm; sau đó phải revert.

**Sự thật:** `main._plate_plan` trả bán trục **đã nhân bề rộng ảnh gốc**:

```python
width = float(mask.shape[1])          # bề rộng ảnh, không phải 0..1
return (cx / width, cy / width, (major / 2.0) / width, ...)
```

rồi `build_texture` nhân lại `plan[k] * frame` để về pixel. Vì vậy chia cho
`size / 2.0` (nửa cạnh ảnh **đích**) là **đúng**: `rx = a_px / (size/2)`.

**Luật:** khi một phép biến đổi cho kết quả sai, phải chứng minh đơn vị bằng
cách in giá trị thật ở biên hàm (`plan` vào, `rx/ry` ra) trước khi kết luận.
Đừng suy đoán đơn vị từ tên biến. Mọi toạ độ phải ghi rõ `_px` / `_norm`.

---

## R4. Không bao giờ lấp miệng cốc bằng màu thân

**Triệu chứng:** miệng cốc đen có một "nắp" đen kịt (mug-002); trong khi ảnh gốc
miệng cốc trắng.

**Nguyên nhân:** `texture._opening_rows` tìm dải sáng ở phần trên rồi ghi đè
bằng `base` — mà `base` là **màu thân** do `_glaze_base` chọn theo histogram
(mug-002: `[40,41,41]`, gần đen).

**Luật:** vùng miệng phải lấy **màu thật của vùng đó trong ảnh** (trung vị các
pixel thuộc dải), không lấy màu thân. Nếu muốn làm phẳng để tránh nhiễu thì
trộn về trung vị của chính dải đó, không trộn về `base`.

---

## R5. Ngưỡng cắt hàng (`BODY_ROW_KEEP_RATIO`) không được ăn vào cổ/vai

**Triệu chứng:** cổ bình và vành cốc bị hụt bề rộng; đáy bát bị phình
(+0.13…+0.30 so với ảnh ở t=0).

**Nguyên nhân:** `measure_profile` cắt các hàng có bán kính < 35% bán kính lớn
nhất ở **cả hai đầu** dải. Với cổ bình (rTop ≈ 0.37-0.40) hàng cổ bị cắt mất;
với bát, hàng đáy thật bị cắt nên `build_closed_profile_from_outer` nội suy
đáy rộng ra.

**Luật:** ngưỡng cắt hàng chỉ để loại **nhiễu mask** (rất nhỏ, < ~10-12%),
không dùng để "làm gọn" dáng. Hạ `BODY_ROW_KEEP_RATIO` xuống 0.12; đo lại IoU
trước/sau mỗi lần đổi (0.897 → 0.912 với bộ 14 ảnh).

---

## R6. `_open_form_rim` chỉ đúng khi vành thật sự phẳng

**Triệu chứng:** vành bát bị cắt cụt thành mặt phẳng ngang; ảnh gốc vành cong.

**Nguyên nhân:** `_open_form_rim` thay toàn bộ phần sau đỉnh bằng `arr[peak]`
(giữ nguyên giá trị đỉnh) cho mọi bowl/plate — tức là luôn biến vành thành
mặt phẳng ở bán kính lớn nhất.

**Luật:** chỉ san phẳng khi `drop` (độ tụt từ đỉnh xuống hàng cuối) lớn **và**
phần đỉnh nằm sát hàng cuối. Nếu không, giữ nguyên đường cong đo được. Đo:
tắt hẳn cho mean IoU 0.897 → 0.908.

---

## R7. View đánh giá phải cùng góc với view người dùng thấy — và góc đó phải ĐO được

**Triệu chứng:** đĩa "ra không giống" nhưng khi kiểm tra bằng render thẳng trước
thì chỉ thấy một lát mỏng — kết luận sai là mô hình sai.

**Nguyên nhân:** `scripts/render_front.py` chiếu trực giao **thẳng trước**
(elevation 0), còn FE (`CeramicCanvas3D`) nhìn ở elevation 0.24 (dáng cao) tới
0.62 (dáng bè). Đĩa ở elevation 0 tất nhiên là một lát.

**Luật:** mọi so sánh "giống/không giống" phải render ở đúng elevation mà FE
dùng cho dáng đó. Không kết luận lỗi hình học từ một góc nhìn khác góc hiển thị.
`fidelity.py` và `shape_check.py` đều dùng `viewElevationDeg` do vision trả về.

### R7b. Đừng viết một phương trình mà hai vế là cùng một biến

**Triệu chứng:** `estimate_view_elevation` trả **0° cho mọi** ảnh không phải đĩa,
dù ảnh cốc/bình rõ ràng chụp hơi từ trên. Mô hình vì thế luôn bị dựng như nhìn
ngang hoàn toàn.

**Nguyên nhân:** hàm giải `f(e) = heightRatio·cos e + 0.5(rim+foot)·sin e − observed`,
nhưng `heightRatio` **được định nghĩa** đúng bằng `spanRows/(2·maxR)`, tức bằng
`observed`. Vậy `f(0) = observed − observed ≡ 0` → nghiệm luôn là `e = 0`.
Test cũ "cho e khác 0 thì IoU giảm" vẫn xanh, nên lỗi không bị phát hiện — vì
IoU gần như không phân biệt được góc nâng với vật cao.

**Luật:** phép đo góc nâng phải dùng thông tin **độc lập** với đại lượng đang
giải. Dùng cung ellipse miệng: vành bán kính R nhìn ở góc e chiếu thành ellipse
bán trục dọc `R·sin e`, nên hàng mà biên silhouette thôi nở ra cách đỉnh đúng
`B = R·sin e` hàng → `e = asin(B/R)` (`silhouette._rim_ellipse_elevation`).
Với đĩa (H≈0) thì bề dày/bề rộng silhouette chính là `sin e`.

**Hệ quả bắt buộc:** silhouette là **hình chiếu**, bề cao biểu kiến là
`H·cos e + (R_rim+R_foot)·sin e`. Nếu đo được e > 0 mà vẫn dựng vật cao bằng
đúng bề cao hình chiếu rồi lại chiếu ở e, phần vành bị cộng hai lần → vật quá
cao (bowl-002 8.6%, mug-003 8.4% sai số tỉ lệ). `extract_lathe_profile` phải
nhận `elevation` và chia lại bề cao cho `cos e`.

**Phép đo của test cũng phải trung thực:** `mouth_dark_share` từng làm mask
`uint8` nên `inside & photo_mask` vẫn là số nguyên, và `photo_rgb[sel]` bị hiểu
là **chỉ số hàng** → chỉ lấy hàng 0-1 của ảnh. Kết quả là đĩa vàng sáng bị báo
"lòng tối". Luôn ép mask về `bool` trước khi dùng làm chỉ số.

### R7c. Đừng "hoàn nguyên" một phép biến đổi chỉ vì kết quả nhỏ hơn số đo thô

**Triệu chứng:** vành bát còn **0.31–0.46** bán kính lớn nhất sau khi `_deproject_rim`
đã cắt đúng — tức cung ellipse phía trên hàng tiếp tuyến vẫn bị dùng làm "thân".

**Nguyên nhân:** trong `extract_lathe_profile`:

```python
if deproj_aspect < observed_aspect:      # "cắt xong thấy thấp quá" → bỏ cắt
    curve = base_curve
```

`observed_aspect` đo **cả** cung ellipse phía trên hàng tiếp tuyến, còn `curve` đã
cắt đúng ở hàng đó — **ngắn hơn là ĐÚNG**, không phải bằng chứng cắt sai. Lỗi này
bị che trước đây vì `_open_form_rim` luôn san phẳng phần đuôi; R6 bỏ san phẳng
đúng, nên phép hoàn nguyên lộ ra và ăn mất phép cắt của `_deproject_rim`.

**Luật:** chỉ giữ guard "đường cong suy biến" (`curve.size < 8`), không so sánh
aspect để quyết định có cắt hay không. Hai đại lượng phải tách bạch: `curve` quyết
định **hình dáng** thân, `span_rows` của cả silhouette quyết định **bề cao** H.

### R7d. Góc nâng và bán kính vành/chân phải lấy từ CUNG ELLIPSE, không từ tỉ lệ một hàng

**Triệu chứng:** `estimate_view_elevation` từng chỉ lấy điểm đầu/cuối silhouette;
trên hình tổng hợp biết trước cung ellipse, e = 10° đo ra 6.9° (sai 3.1°), kéo
theo H/D lệch 8–30% ở vật đứng.

**Nguyên nhân:** bán kính hàng `w(d)` của cung ellipse vành có dạng bậc hai
`w² = 2R·sin(e)·d − d²`; lấy một hàng (hoặc đỉnh cung) làm `R` là trộn hình
chiếu với bán kính thật.

**Luật:** fit `w² = a·d + b·d²` trên L hàng đầu (`_fit_rim_arc`),
`sin e = √(−1/b)`, `R_rim = a·sin e / 2`; chọn L có
`rms ≤ ELEVATION_ARC_TOL_REL·maxR = 0.03·maxR` và `d0 = −a/(2b)` sát L nhất,
`sin²e < ELEVATION_ARC_MAX_SIN2 = 0.88`. Đáy cũng là cung ellipse
(`β = −1/sin²e` cố định): `_fit_foot_arc` lấy trung vị `R_foot` qua ≥2 L khớp
`rms ≤ FOOT_ARC_TOL_REL·maxR = 0.03·maxR`; cắt hàng cung đáy khỏi `curve`
(`cut = round(foot_frac·maxR·sin e) − trim_rows`) và truyền `foot_radius` từ cung
khi có.

**Fallback legacy:** `_legacy_rim_elevation` khi fit fail hoặc
`rim_frac = R_rim/maxR < ELEVATION_ARC_MIN_RIM_FRAC = 0.70` (miệng hẹp/nắp trên
cốc; vase-003 rim=0.66, mug-003 0.13, vase-002 0.43 — tin cung thì capDark 60.8
> 60 và H/D hỏng).

**Bù H/D:** `A = span/(2·maxR) = (H/D)·cos e + ½·(rim_frac + foot_frac)·sin e`
(vành trên lùi `R_rim·sin e`, đáy dưới tiến `R_foot·sin e` — hai phía nên trung
bình ½) ⇒ `H/D = (A − ½·(rim+foot)·sin e)/cos e`. Nhánh fallback giữ công thức
cũ `(rimRatio + footR/maxR)·sin e` đã canh trên ảnh thật vì rim/foot đo không
đủ tin.

**Bằng chứng số** (`test_elevation_arc_fit_recovers_angle_and_height_on_synthetic`
— đỏ trước: e=10° → 6.9°; sau xanh): sau sửa trên hình tổng hợp cyl
e 10/20/30/40° → 9.1/20.0/30.3/40.6° (H/D lệch +2/+1/0/0%), tall
9.0/20.0/30.3/40.5°, bowl 9.1/19.0/31.2/40.6° (≤4%), mug 9.0/20.0/30.3/40.8°,
vase-001 9.0/19.6/30.1/40.5°; vase/narrown fallback legacy lệch ≤13% ở 40°
(không tin cung vì rim < 0.70 hoặc fit fail). Trên ảnh thật, cung nhận cho
bowl-002/004/005 và mug-001/002/005; còn lại fallback.

### R7e. Góc nghiêng đĩa phải là `asin(minor/major)`, không `acos`

**Bất biến:** `pipeline.plan_footprint.tiltDeg = degrees(asin(min(1, 1/aspect)))`
với `aspect = major/minor` của ellipse fit.

**Kiểm:** `test_plan_footprint_tilt_deg_uses_asin_of_minor_over_major` — đỏ với
code cũ: aspect=2 cho 60° (góc phụ) thay vì 30°; sau xanh 30°. plate-004 thật
aspect 1.7871 → 34.03° (cũ 55.97°).

**Lý do:** đĩa tròn nghiêng e chiếu thành ellipse có `minor/major = sin e` ⇒
`e = asin(minor/major)`.

---

## R8. `u` phải theo phép chiếu của ảnh (sin φ), không theo góc φ hay theo x

**Triệu chứng (bản đầu):** nửa sau của mô hình là một vệt màu dọc, có đường seam
rõ ở đường biên silhouette; nhìn từ trên thấy một mảng phẳng hình "mũi thuyền".

**Triệu chứng (bản sau, khi đã sửa thành hàm liên tục của φ):** mặt sau có hoa văn
nhưng phần chính diện bị **kéo ngang** — vase-006: chùm hoa hướng dương thành một
loạt vệt ngang, không còn nhận ra hình. Không có test nào đỏ, vì mọi cổng chỉ đo
silhouette và độ biến thiên cột.

**Nguyên nhân:** `glb._decal_uv`:

```python
back = front_frac + 0.5 * (1 - front_frac)
u = np.where((z >= 0) | inner, front, back)   # mọi z<0 → cùng một u
```

và ở bản sau, hàm `u` liên tục nhưng **tuyến tính theo φ** — một phép chiếu trực
giao thì không tuyến tính theo góc.

**Luật:** mặt sau phải có **hoa văn thật**, và `u` phải **liên tục tại cả hai
mép silhouette** chứ không chỉ một mép. Dùng hàm liên tục của góc quanh trục,
nhưng phải khớp **phép chiếu trực giao** của ảnh — tức theo `sin`, không theo góc:

```
φ = atan2(x, z)
u = ff·(0.5 + 0.5·sin φ)
```

Điểm ở góc φ có toạ độ màn hình `x = R·sin φ`, nên cột ảnh tương ứng đúng là
`(sin φ + 1)/2`. Công thức sin là **một** biểu thức cho cả vòng nên liên tục
sẵn: φ=−π/2→0, φ=0→0.5ff, φ=π/2→ff, φ=π→0.5ff, φ=3π/2→0 — mặt sau tự động là
ảnh lật gương của dải trước, có hoa văn thật, và khớp `u` ở cả hai mép silhouette.

Bốn công thức đã thử và đều SAI, ghi lại để không lặp:

| công thức | hỏng ở đâu |
| --- | --- |
| `back = hằng số` | vệt dọc phẳng |
| `back = ff·(1 − u_base)`, `u_base` theo **x** | nhảy 0.78 trên một tam giác ở mép trái |
| `u = ff·(0.5 + φ/π)` rồi `clip(0, 0.985)` | cả nửa sau dồn vào một cột → mảng phẳng |
| `u = ff·(0.5 + φ/π)` ghép hai nửa (liên tục nhưng **tuyến tính theo φ**) | hoa văn bị kéo ngang ở chính diện ~1.4×, dồn về hai mép |

**Hệ quả cho test:** cả bốn lỗi trên đều **không** làm cổng nào đỏ — silhouette
vẫn khớp, cột texture vẫn biến thiên theo độ cao. Đây là loại lỗi chỉ mắt người
bắt được, nên sau bất kỳ thay đổi nào vào `_decal_uv` phải mở `compare_sheet.py`
xem ảnh, nhất là một vật có hoa văn bất đối xứng (vase-006).

Mặt trong (lòng cốc/bình) dùng `u` **hằng** = giữa dải miệng. Quét `u` theo
`sin(φ)` ở đó biến các sọc dọc của dải miệng thành vệt nan hoa (vase-003), và
lòng vật vốn không nhìn thấy trong ảnh nên không có dữ liệu để tái tạo hoa văn.

---

## R9. Tay quai: reach đo được phải được tôn trọng, nhưng tiết diện phải thuôn

**Triệu chứng:** quai cốc là một ống tròn đều, trông như dây thép gắn vào thân;
ảnh gốc quai dẹt, thuôn.

**Nguyên nhân:** `mesh.build_handle_sweep` dùng `tube_base` không đổi × hệ số
1.2, tiết diện tròn; `reach` bị kẹp trong `[1.12, 2.30]` bất kể đo được gì.

**Luật:** tiết diện quai phải elip dẹt theo phương ngang (dày theo trục X, mỏng
theo trục còn lại), thu nhỏ ở hai đầu gắn; `reach` lấy từ số đo (chỉ kẹp khi
giá trị vô lý < 1.05 hoặc > 2.6).

**Điểm mút của quai là BÁN KÍNH NGOÀI, không phải tâm ống.** `reach` đo từ trục
tới **mép ngoài** của quai trong ảnh, nhưng `build_handle_sweep` đặt **tâm** ống
tại `reach·R`. Với ống bán kính `tube_base`, mép ngoài bị đẩy ra `reach·R +
tube_base` — mug-001 thành 1.675·R trong khi ảnh là 1.606·R, và vì quai là phần
rộng nhất của cốc nên sai số tỉ lệ H/D của cả mô hình thành ~8% (đúng bằng ngưỡng
fail), dù thân cốc đúng. Tâm ống phải là `max_radius·reach − tube_base`.

---

## R10. Test phải khẳng định hình học, không chỉ nhãn

**Triệu chứng:** `golden24.py` xanh 24/24 trong khi đĩa có IoU 0.11 và quai cốc
lơ lửng — bộ test không hề bắt được lỗi người dùng thấy.

**Nguyên nhân:** test chỉ so `status`, `modelType`, `reason`.

**Luật:** mọi thay đổi hình học phải được canh bằng `fidelity.py`:
IoU ≥ 0.75 cho mọi ảnh `ok`, sai số aspect ≤ 8%, đĩa phải có H/D trong
khoảng hợp lý, cốc có quai phải có quai trong mesh, texture không được có cột
màu hằng ở mặt sau. Test chỉ so nhãn **không** được coi là bằng chứng pass.

## R11. Mặt trong (lòng cốc/bình) phải lấy màu từ DẢI MIỆNG, không phải dải thân

**Triệu chứng:** nhìn cốc từ trên, lòng cốc trắng hiện một mảng đen; bát/bình
có lòng bị tối dù ảnh gốc lòng sáng.

**Nguyên nhân:** `glb._decal_uv` phân loại mặt trong bằng pháp tuyến
(`inward < -0.15`) rồi gán một dải `v` riêng, nhưng dải đó (`inner_low…high`)
lại nằm trong vùng thân của texture → lòng cốc hút đúng mảng thân đen. Ngoài ra
vành phẳng trên cùng (`normals[:,1] > 0.55`, `t > 0.85`) không được xếp vào
"mặt trong", nên nó lấy hàng texture `v = 1.0` — hàng viền tối của ảnh — tạo
một **vòng đen quanh miệng**.

**Luật:** `build_lathe_texture` phải trả về **dải `v` của chính vùng miệng** mà
`_opening_rows` đã phát hiện (`mouth_band`, toạ độ v), và `_decal_uv` dùng nó
cho cả thành trong, đáy lòng, **và** vành phẳng trên cùng. Không đoán bằng hằng
số như `0.90`: `rim_v` do `_texture_band` trả về là `1.0` (hàng trên cùng của
ảnh) — đó là viền tối, không phải lòng.

Đo: `fidelity.py` kiểm tra "miệng/lòng giữ màu thật của ảnh (Δ < 60)" bằng cách
render nhìn từ trên và so trung vị màu lòng với ellipse lòng trong ảnh.

**Ngưỡng phát hiện miệng phải co theo ĐỘ SÁNG của men.** `_opening_rows` đòi
dải miệng sáng hơn men ít nhất `lift_min = 55` — con số đúng cho men tối, nhưng
một cốc men trắng (`base ≈ [209,201,187]`) chỉ sáng hơn thân ~26, nên bị coi là
"không có miệng" và `mouth_band = None`. Lòng khi đó rơi về dải `v` mặc định
`0.90–0.96`, đúng chỗ có **đường viền vàng ở mép miệng** → nhìn từ trên thành
một đĩa nâu (mug-004, Δ = 153, fail). Ngưỡng phải là
`min(55, max(12, 0.10·mean(base)))`.

**Một "cửa miệng" không thể cao quá ~45% mô hình.** vase-006 (men tối, hoa vàng)
cho một run `15→822` = 79% chiều cao (nền trắng phía trên bình), run đó được nhận
rồi **ghi đè toàn dải ảnh bằng màu trung vị** của nó — texture thành một cột vàng
phẳng, hoa biến mất. Chặn trên `max_rows_frac=0.45` là đủ, không cần siết ngưỡng.

---

## R12. Phần texture ngoài dải ảnh không được là mảng phẳng màu men

**Triệu chứng:** nhìn từ trên, miệng cốc có một **cung đen** chạy quanh nửa sau
(mug-002), trong khi nửa trước cùng độ cao lại sáng.

**Nguyên nhân:** `build_lathe_texture` lấp phần `out[:, photo_w:, :] = base`.
Bevel/vành ở **mặt sau** lấy màu men phẳng, còn mặt trước cùng độ cao lấy màu
miệng sáng → chênh màu theo góc, thấy thành cung.

**Luật:** phần ngoài dải ảnh phải **biến thiên theo độ cao** giống dải ảnh. Nhân
bản cột cuối của dải ảnh (cột đã fade về màu men ở thân và đã mang màu miệng ở
vành) sang toàn bộ phần còn lại. Khi `u` mặt sau là ảnh lật gương của dải trước
(R8) thì vùng này thực tế không còn được lấy mẫu — nhưng vẫn phải đúng, vì nó là
lưới an toàn nếu công thức `u` thay đổi.

---

## R13. `count_objects` phải dùng CÙNG bộ tách vật với `split_objects`

**Triệu chứng:** `split_objects` tách đúng (vase-005 → 2 vùng, plate-001 → 3)
nhưng `count_objects` lại trả 1, và ngược lại vase-001 (một vật) trả 3.

**Nguyên nhân:** hai bộ đếm độc lập. `count_objects` đếm đỉnh distance-transform
với ngưỡng tự chọn; cùng một ảnh, đỉnh phụ trên thân/thành cho kết quả khác.

**Luật:** một nguồn sự thật duy nhất — `count_objects = len(split_objects(mask))`
(kẹp tối thiểu 1). Hai thuật toán khác nhau cho hai câu trả lời khác nhau là lỗi
thiết kế, không phải lỗi ngưỡng.

### R13b. Ngưỡng họ lá đo bằng biên độ sau khử phối cảnh, ngưỡng 0.20 không 0.07

**Triệu chứng:** sau khi khử phối cảnh dọc trục y (R16b), plate-003 (đĩa vuông)
bị gọi `plate-leaf` và làm `test_top_down_plate_is_partial_with_measured_rim` đỏ.

**Nguyên nhân:** đường viền lá thật đo 0.576 nhưng đĩa vuông plate-003 đo
0.075 và aspect fit ellipse 1.159 ≥ 1.15 (fit ellipse của hình vuông nghiêng
cũng dài hơn rộng) — ngưỡng cũ 0.07 đủ để plate-003 lọt vào họ lá. Vuông có
`k4 = 0.050 ≥ 0.030`, lá có hài bậc 2/4 lớn và biên độ gấp 7.7 lần.

**Luật:** `LEAF_MIN_AMPLITUDE = 0.20` (2.7× trên vuông 0.075, 2.9× dưới lá
0.576), giữ `aspect ≥ 1.15` để loại đĩa tròn nhiễu.

**Kiểm:** `families/__init__.py` — đỏ trước (plate-003 = plate-leaf), xanh sau
(plate-003 = plate-square — `test_top_down_plate_is_partial_with_measured_rim`).

---

## R14. Dải ảnh dùng cho texture là BỀ MẶT TRÒN XOAY, không phải cả bbox

**Triệu chứng:** mặt sau cốc có quai hiện một **phiến xám phẳng** (mug-001), và
53% texture là một màu nền duy nhất. Sửa một chỗ thì phiến xám biến mất nhưng
lại xuất hiện dải vàng/nâu khác.

**Nguyên nhân:** `build_texture` crop ảnh theo **bounding box của mask**. Với cốc
có quai, bbox rộng hơn thân ~24% (mug-001: bbox 166px, thân 127px). Quai và nền
giữa quai–thân nằm ngay trong dải, nên:

1. `u` của thân bị **nén** vào 78% bề rộng dải;
2. 534/1024 hàng texture là màu nền phẳng → mọi mặt rơi vào đó thành mảng xám.

**Luật:** dải ảnh phải là **đoạn thân quanh trục xoay**, đo từ chính silhouette:
tâm `axisX`, nửa rộng `maxRowRadius`. Hai giá trị này phải truyền vào dưới dạng
**TỈ LỆ theo bề rộng ảnh** (`body_center`, `body_half`), không phải pixel:

```python
body_center = axisX / mask_w
body_half   = maxRowRadius * 1.02 / mask_w
```

`axisX` bên `silhouette` đo trên mask 256px còn ảnh gốc 750px. Trộn hai đơn vị
này từng làm dải bị cắt lệch hẳn sang một bên (texture gần như toàn màu nền,
`motifShare` 0.07). Trước khi crop phải in `motifShare` và kiểm tra ảnh texture
bằng mắt — một texture 75% màu phẳng là dấu hiệu crop sai, không phải "men trơn".

**Kéo theo:** hệ số `fade` của `build_lathe_texture` phải là `0.0`. Bản cũ fade
14% mỗi bên = 28% dải ảnh bị thay bằng màu men phẳng. Từ R8 (`u` liên tục chạm
đúng `ff` ở hai mép silhouette) cả dải đều là bề mặt nhìn thấy, nên fade không
còn lý do tồn tại — và nó chính là thứ biến quai cốc thành phiến xám (quai là vật
không tròn xoay, `u` trải theo x nên rơi đúng vào vùng bị fade).

### R14b. Đơn vị `body_center`/`body_half` là bề rộng ẢNH GỐC trước crop

**Triệu chứng:** với vật lệch tâm (cốc có quai), dải texture bị cắt lệch hẳn sang
một bên; đo trên ảnh tổng hợp thân xanh/đỏ tâm 180/400 (bề rộng ảnh gốc 400px):
texture chỉ còn 1.6% xanh (mất nửa trái thân).

**Nguyên nhân:** `main` truyền `body_center = axisX / mask_w`, `body_half =
maxRowRadius·1.02/mask_w` với `mask_w` là bề rộng ẢNH GỐC. `texture.build_texture`
crop bbox mask rồi còn nhân `body_center` với `(x1 − x0 + 1)` của bbox rồi cộng
`x0` — trộn hai đơn vị. Gốc toạ độ đổi sau crop nên phải nhân với bề rộng ảnh
TRƯỚC khi crop rồi trừ `x0`:

```python
cx_img   = body_center * photo_w_orig - x0
half_img = body_half   * photo_w_orig
```

**Kiểm:** `test_texture_crop_uses_photo_width_units` — ảnh tổng hợp tâm 180/400:
code cũ 1.6% xanh; sau sửa 41.9% xanh / 57.5% đỏ (đúng hai nửa thân).

---

## R15. Một họ dáng = một module; số dùng chung chỉ một nguồn

**Bất biến:** hình học riêng của họ nào nằm trong `services/vision/app/families/<họ>.py`;
số dùng chung nằm duy nhất ở `shape_specs.py`; `archetype.PROFILE_TARGETS` và
`PROFILE_META` phải **suy ra** từ đó, không khai báo lại.

**Kiểm:** `grep -c "PROFILE_TARGETS = {" services/vision/app/archetype.py` → phải là
1 lần khai báo dạng comprehension; không có dict literal thứ hai chứa cùng các khoá
(`height`, `radius`, `height_mm`).

**Lý do:** bản trước có hai bảng song song; sửa một bên thì bên kia giữ số cũ, nên
chỉnh đĩa lá làm lệch đĩa sóng.

---

## R16. Đĩa phẳng: bán kính theo góc phải lấy từ đường viền ĐO ĐƯỢC

**Bất biến:** với mọi đĩa, `shapeSource["rim"] == "outline"` và
`abs(mesh_radius(θ) − photo_radius(θ)) ≤ 0.020` tại mọi θ (trung bình), đỉnh
≤ 0.060.

**Kiểm:** `scripts/outline_check.py` (trung bình + đỉnh), `compare` + `direct_top_compare`.
Sau sửa: 6 đĩa trung bình 0.0004–0.0078, đỉnh 0.002–0.041.

**Lý do:** dựng từ 4 hài FFT với biên độ kẹp `0.08` thì đĩa vuông/sóng/lá đều ra tròn.

### R16b. Khử phối cảnh đĩa: kéo DỌC TRỤC Y 1/sin e, không xoay theo trục dài ellipse

**Bất biến:** `outline._polar_outline(contour, cx, cy, stretch_y = 1/sin e, bins)`
với `sin e = min(b/a)` của ellipse fit, **thông xoay theta** (`theta = 0`); bin
i ứng với góc ẢNH TUYỆT ĐỐI `θ = 2πi/bins` (`x` phải, `y` xuống), không cộng `π`.
`mesh.apply_plan_outline` tra bin theo `atan2(-y_revolve, x) = atan2(y_ảnh, x)`
— trùng đúng góc ảnh. `outline_check.direct_top_compare` đo mesh top-view với
mask ảnh TRỰC TIẾP (shift 0°), không dùng chung quy ước với bên dựng.

**Red-proof:** thêm `+π`: 6/6 đĩa FAIL, plate-001 lệch 0.0824 và chỉ khớp khi
xoay 180°; bỏ `+π` + kéo dọc trục y: plate-001 0.0078@0° (trước đây 0.0102
nhưng phép khử cũ xoay theo trục dài ellipse nên IoU ảnh thật của plate-001 chỉ
0.627; kéo dọc trục y cho IoU 0.936). Trên hình vuông tổng hợp xoay 0/30/45/60°:
mesh-vs-ảnh trung bình 0.0138–0.0151 (cùng phép đo). Các đĩa khác: plate-002
0.0010, plate-003 0.0021, plate-004 0.0010, plate-005 0.0004, plate-006 0.0008.

**Ngoại lệ R50d — `plate-leaf`:** hình lá dài SẴN nên ellipse aspect không phân
biệt được độ dài lá với phối cảnh; lá KHÔNG kéo dọc trục y `1/sin e`.
`outline.plan_outline(mask, deproject=False)` giữ `stretch_y=1` (mặt bằng = đúng
silhouette ảnh nhìn từ trên), trả `deprojected=False`, `elevationDeg=90`, và
pipeline đặt `viewElevationDeg=90`. Xem R50d.

### R16c. Bin `radii[i]` là bin ĐẶT GIỮA tại `θ = 2πi/bins`

**Bất biến:** mọi bên bin theo cùng quy ước
`idx = floor(ang/(2π)·bins + 0.5) mod bins` (`outline._polar_outline`,
`outline_check.photo_top_radial`, `mesh_top_radial`, `mesh_outline`); `radii[i]`
là bán kính tại góc `i·2π/bins`, `apply_plan_outline`/`sample_outline` nội suyến
tại `pos = θ/(2π)·bins` (trùng tâm bin).

**Triệu chứng:** bản cũ `floor(ang/(2π)·bins)` (bin bắt đầu tại `i·step`, tâm
lệch nửa bin ≈ 1.9°) trong khi mesh nội suyến `radii` tại đúng `i·step` — đỉnh
lá plate-001 lệch nửa bin: `direct_top_compare` trung bình **0.0203** (> 0.020
FAIL), đỉnh **0.129**. Đặt giữa: 0.0127 (còn đỉnh 0.069) → sau R16d 0.0078/0.041.

**Kiểm:** `test_plate_mesh_top_view_matches_photo_without_rotation` (assert trung
bình ≤ 0.020 — đỏ với bin cũ).

### R16d. Làm mượt ĐỐI XỨNG hai vế với cùng kernel trước khi so bán kính

**Bất biến:** `outline.plan_outline` lọc `radii` bằng kernel [1,2,3,2,1]/9 trên
96 hướng (≈19°); `outline_check.photo_top_radial` phải lọc ĐÚNG kernel đó trước
khi chuẩn hoá (đây là phép đo, không phải nới ngưỡng: giữ nguyên 0.020/0.060).

**Triệu chứng:** chỉ outline được lọc còn ảnh lấy max thô: đỉnh lá plate-001 hụt
3.5% ở bin 24 — peak **0.069** > 0.060 (FAIL); lọc cả hai vế: peak **0.041**.

**Kiểm:** `test_plate_mesh_top_view_matches_photo_without_rotation` (assert đỉnh
≤ 0.060 — đỏ khi bỏ lọc ảnh).

---

## R17. Độ sâu đĩa từ một ảnh: chưa có phép đo, không được bịa

**Bất biến:** độ sâu lòng đĩa (`depth_ratio`) là **hằng số theo họ** trong
`families/base.py`; kết quả phải mang `shapeSource["section"] == "reference"`.
Không được suy độ sâu từ silhouette.

**Chứng minh hình học** (thuần, không qua detector): đĩa vành bán kính R, lòng sâu d,
camera góc nâng e, `y_screen = Y·cos e − Z·sin e`:

```
vành xa:  Y=0, Z=−R  →  y = +R·sin e
vành gần: Y=0, Z=+R  →  y = −R·sin e
chiều cao silhouette = 2R·sin e        (không chứa d)
```

Kiểm với d ∈ {0.05, 0.15, 0.30, 0.50} × e ∈ {30°, 60°, 80°}: đều đúng `2R·sin e`.
Một phương trình, hai ẩn ⇒ silhouette ngoài không mang thông tin độ sâu.

**Điều KHÔNG được làm:** ghi "không đo được" rồi coi là xong. Bốn nguồn có thể mở
bài toán này: (1) ảnh thứ hai → tam giác hoá; (2) bóng đổ/phản xạ; (3) detector
đường bao LÒNG đĩa thật (không phải Canny mép — đã thử và bắt nhầm vệt men);
(4) người dùng khai độ sâu.

---

## R18. Nhãn thư viện thắng phỏng đoán; thiếu nhãn thì hỏi, không đoán

**Bất biến:** khi `modelTypeHint` hợp lệ, `result["modelType"] == modelTypeHint`.
Khi không có nhãn, kết quả phỏng đoán phải mang `confidence == "low"`; giao diện
không được dựng 3D mà phải hỏi người dùng chọn loại.

**Kiểm:** `test_vision.py::test_pile_photo_with_hint_builds_reference_form` (hint
thắng) + e2e `photo-objects.spec.js` (không nhãn ⇒ hiện "Đây là loại gốm nào?").

**Đo được:** xoay ảnh plate-001 đi 45°/90°, cùng một đĩa lá ra `bowl`→`vase`→`vase`
(heightRatio 0.565→1.437→1.697). plate-005 (đĩa tròn từ trên) 0.467 so với vase-002
(bình tròn từ trên) 0.473 — lệch 0.006. Không có đặc trưng bất biến xoay nào tách nổi.

---

## R19. Ép mặt bằng chỉ khi ảnh có ĐÚNG MỘT vật

**Bất biến:** `plan_view` (dùng outline mặt bằng) chỉ bật khi
`len(split_objects(mask)) <= 1`, hoặc khi đã tách được một vật rời.

**Kiểm:** `fidelity.py` — ảnh 3 đĩa rời phải không bị dựng thành một đĩa khổng lồ.
Đo được: ép mặt bằng cho cả ảnh plate-001 từng cho IoU **0.143**.

---

## R20. Vùng cắt đem dựng phải bao sát vật: `pad = 0`

**Bất biến:** `boxToCrop(box)` mặc định `pad = 0`. Đệm chỉ dùng khi hiển thị.

**Kiểm:** e2e `photo-objects.spec.js` — request dựng mang `crop` bằng đúng box.
Đo được: cùng một box, cắt sát → `partial/plate-leaf/plate`; nới 4% → `ok/None/vase`.

---

## R21. Field mới của vision phải đi đủ ba tầng

**Bất biến:** field mà vision trả (`services/vision/app/main.py`) phải có mặt ở
`API/visionClient.js`; nếu FE đọc thì phải có ở `FE/src/utils/visionApi.js`.

**Kiểm:** gọi **qua proxy** (`http://localhost:8000/api/ai/...`) rồi in field đó ra.
Gọi thẳng vision sẽ không thấy lỗi (đã mất `family`/`planOutline` đúng kiểu này).

**Kèm:** dùng state trong JSX mà quên destructure `useDesign()` là `ReferenceError`
lúc render, `vite build` không bắt. Kiểm bằng e2e của chính màn hình đó.

---

## R22. Cổng đo phải gọi ĐÚNG tham số sản phẩm gọi

**Bất biến:** mọi script cổng phải gọi `_process` với cùng `modelTypeHint` và
`options` như FE (`DesignContext` gửi `autoIsolate: true`).

**Kiểm:** **làm đỏ được.** Quy trình bắt buộc mỗi lần thêm cổng: phá cố ý một dòng
→ cổng phải đỏ → khôi phục → cổng xanh. Ghi lại dòng đã phá.

**Lý do:** `fidelity.py` từng gọi `_process(raw, "pottery-"+name)` không hint,
không `autoIsolate`. Ảnh chồng bát bị `rejected` ngay trong cổng nên cổng không có
gì để chấm, trong khi sản phẩm dựng ra H/D 2.647. Cổng xanh, sản phẩm hỏng.

---

## R23. Góc nâng tin được ≤ 45°; vượt là silhouette KHÔNG phải một vật

**Bất biến:** `estimate_view_elevation` trả `None` khi góc > `MAX_TRUSTED_ELEVATION_DEG`
(45°). Khi `None`, dựng thẳng từ silhouette, không bù `1/cos(e)`.

**Kiểm:** `fidelity.py` cổng "tỉ lệ 3D nằm trong dải gốm thật".

**Đo được:** ảnh sản phẩm gốm thật ở 0–40°. bowl-003 đo ra 77.3° → `1/cos = 4.55`
→ H/D **2.647** (bát thật 0.49). bowl-001 48.6° → phồng 1.64x.

---

## R24. Tách vật chỉ hợp lệ khi MỌI vùng đều là một vật

**Bất biến:** `_isolate_object` chỉ trả vùng khi
`all(analyze_geometry(reg)["status"] == "ok")`. Ngược lại trả `rejected/group`.

**Kiểm:** `fidelity.py` + e2e `photo-objects.spec.js` (`selectable` phải `false`
cho ảnh chồng vật).

**Đo được:**

| ảnh | các vùng | nghĩa |
|---|---|---|
| plate-001 | `ok ok ok` | 3 đĩa rời → tách đúng |
| bowl-001/003 | `rejected(group) ok` | vùng "ok" vẫn là MẢNH của chồng |

Một mảnh của chồng không có góc nâng xác định — chính là nguồn của H/D 2.647.

---

## R25. Ảnh chồng vật + có nhãn ⇒ dựng DÁNG MẪU, nhãn `reference`

**Bất biến:** `pile`/`group` + `modelTypeHint` hợp lệ ⇒
`status == "partial"`, `shapeSource == {"rim": "none", "section": "reference"}`,
`metrics["fromPile"] is True`, và **không** dùng bất kỳ phép đo nào từ silhouette mảnh.
Không có nhãn ⇒ vẫn `rejected`.

**Kiểm:** `test_pile_photo_with_hint_builds_reference_form` (có assert H/D trong dải
loại) + `test_pile_photo_without_hint_still_rejected` + `fidelity.py` cổng
"không ảnh nào có nhãn mà không dựng được".

**Lý do:** người dùng upload ảnh một bộ bát và không có đường nào đi tiếp — giao diện
bảo "chụp riêng một chiếc" nhưng không có nút. Đo được: dựng mảnh chồng cho
H/D 1.006 (bowl-001) và 2.647 (bowl-003); dáng mẫu cho 0.429.

---

## R26. Bốn phép so, dùng đúng cái cho đúng câu hỏi

| câu hỏi | phép đo | dùng ở |
|---|---|---|
| hình khớp ảnh ở góc chụp? | IoU sau chiếu ở `viewElevationDeg` | `fidelity.py` |
| tỉ lệ 3D có hợp lý vật lý? | mesh H/D trong dải loại | `fidelity.py`, e2e |
| thân có bám đường bao ảnh? | sai số profile r(t) theo cao độ, 21 mốc | `fidelity.py` (dáng đứng) |
| silhouette từng hàng khớp ảnh? | chiếu mesh ở góc nâng rồi so bề rộng hàng, 21 mốc | `fidelity.py` (dáng đứng) |

**Bẫy đã mắc (ghi lại để không lặp):**
1. So **mesh H/D với bbox ảnh** cho ảnh có quai (mug-001): bbox gồm quai 166px, thân
   127px → lệch 31% trông như lỗi dựng nhưng là lỗi phép so. Dùng `profile.maxR`.
2. Xoay mesh rồi đưa cho hàm chiếu phẳng → ra "hình nón" không có thật.
3. Chấm IoU sau khi chuẩn hoá bbox từng bên → mô hình cao gấp đôi vẫn "khớp".
4. Dùng profile theo HÀNG cho đĩa nhìn nghiêng → lệch 0.19 dù hình khớp.
5. So **bán kính 3D theo cao độ** với **bề rộng hàng ảnh** cho câu hỏi "vành loe" →
   lệch 0.076 trên vase-001 nên bị nghi mesh hỏng, nhưng khi chiếu mesh ở đúng góc
   nâng (14.3°) rồi so hàng thì lệch 0.037, IoU 0.920. Đó là hai đại lượng khác
   bản chất — phải chiếu trước khi so. Mục "vành loe còn mở" trước đây là kết luận
   sai từ phép so thiếu phép chiếu.

**Bằng chứng số cho cổng silhouette từng hàng (14 ảnh dáng đứng):** sai số 0.020–
0.118 (tệ nhất mug-003 0.118); vase-001 0.037, vase-003 0.025, vase-006 0.045;
IoU vase-001/003/006 = 0.920/0.915/0.905. Đã chứng minh cổng đỏ được: phá
`curve = curve.max()` (thân thành ống) → 6 cổng đỏ, trong đó cổng này báo 0.207–
0.233.

---

## R27. Dáng mẫu đứng phải map texture theo thân, không planar-top

**Bất biến:** với ảnh chồng vật (`fromPile`), dáng mẫu của `bowl`/`mug`/`vase` có
`uvMode == "lathe-decal"`; chỉ dáng mẫu `plate` (có `footprint`) mới `"planar-top"`.
`status == "partial"` không đồng nghĩa "nhìn từ trên".

**Kiểm:** `test_pile_reference_form_uses_lathe_texture_not_planar_top` +
`test_pile_plate_reference_stays_planar` + `fidelity.py` cổng "dáng mẫu đứng map
texture theo thân".

**Lý do:** `main._process` chọn `planar = (status == "partial")`, và nhánh dáng mẫu
trả `partial`, nên bát đứng bị UV chiếu phẳng từ trên (u=x, v=z) → hoa văn lộn
ngược, hoa ở đáy thay vì miệng. Đã chứng minh cổng đỏ được: bỏ điều kiện
`footprint is not None` → cổng đỏ cả 4 ảnh bowl-001/003/006, vase-005.

---

## R28. `estimate_modulation` phải được gọi, và mesh chỉ ép MỘT trong hai (outline hặc modulation)

**Bất biến 1:** với `model_type in ("plate", "bowl")`, `pipeline.analyze` phải
gọi `estimate_modulation(mask)` và trả `modulation.source == "measured"` khi
đường viền có hài thật (`k ≥ 3`, `0.010 ≤ amplitude ≤ 0.08`), `"none"` khi tròn
(plate-005). Trước đây nhánh đĩa trả literal `source: none` nên
`estimate_modulation` là dead code — mọi đĩa mất thông tin múi mà không cổng nào
đỏ (`test_plate_modulation_measures_scalloped_and_square_outline` đỏ trước:
plate-003 source none; sau xanh: plate-002 k=6 a=0.0139, plate-003 k=4 a=0.0527,
plate-004 k=6 a=0.0127, plate-006 k=6 a=0.0134; plate-001/005 none —
`test_round_plate_and_vase_do_not_invent_modulation`).

**Bất biến 2:** `mesh.build_mesh`: `if plan_outline: apply_plan_outline(mesh,
points, plan_outline) else: apply_modulation(mesh, points, modulation)` — KHÔNG
cộng cả hai. Cả hai đều là cùng biên độ bán kính theo góc lấy từ cùng một đường
viền ảnh; cộng lại thành nhân đôi.

**Bằng chứng số:** trước gating, plate-003 top-view lệch **0.0357** (> 0.02),
`meshAmp` 0.104 so với ảnh 0.069; sau gating plate-003 top 0.0021/đỉnh 0.006
(`outline_check.py`). Các đĩa khác giữ ≤ 0.0078.

**Lý do:** `analyze` trả `"none"` từng che lỗi nhân đôi này cho tới khi R28 bật
`estimate_modulation` — hai sửa phải đi cùng nhau.

---

## R29. `fidelity.py` chấm IoU trên ĐÚNG mask đường sản phẩm dựng từ đó

**Bất biến:** với ảnh mà `autoIsolate` tách được một vật, `fidelity.py` phải lấy
mask tham chiếu từ `res["maskPng"]` (mask `main` đã thay bằng `shape["mask"]` và
người dùng thấy), chỉ fallback `alpha_mask` gốc khi API không trả mask. Đồng
thời cổng "đĩa/bát khớp silhouette" phải in **IoU** (r[3]), không in H/D (r[5]).

**Bằng chứng số:** plate-001 là 3 đĩa lá rời: `alpha_mask` gốc = 11128 px (cả ba
đĩa), mesh là MỘT đĩa giữa (mask sản phẩm 3972 px). So mesh đơn với mask ba đĩa:
IoU **0.417** (FAIL giả); với mask sản phẩm: **0.936**. Sau sửa `fidelity.py`
PASS 0 lỗi (trước đây báo FAIL plate-001 `('plate-001', 0.156)` — con số 0.156
là H/D in nhầm chỗ, IoU thật 0.652).

**Lý do:** cổng phải đo đúng đường sản phẩm đi: `main` dựng dáng từ mask đã tách
và trả nó ra `maskPng`; chấm một mesh đơn với mask của bộ ba vật là câu hỏi vô
nghĩa. Số IoU giả 0.417 → 0.936 cũng cho thấy vì sao phải sửa cổng chứ không
phải sửa hình học.

---

## R30. Sửa xong trong repo chưa phải là xong — phải build lại container và kiểm qua API thật

**Triệu chứng:** mọi cổng local (`test_vision.py`, `fidelity.py`,
`outline_check.py`, `golden24.py`) đều xanh sau commit `70c3df7`, nhưng mở app
vẫn thấy mẫu cũ: `vase-001` bị kéo giãn ngang, hoa sen bị cắt mất nửa bên phải,
dải màu kéo thành vệt ngang ở rìa texture — đúng lỗi crop R14b trước sửa.

**Nguyên nhân:** `ceramic_vision` (`docker compose` service `vision`) vẫn là image
build ngày 15/12 (trước `855b9f2`/`70c3df7`). `ceramic_api` gọi
`http://vision:8100` trong mạng Docker, nên mọi request của FE đi vào code cũ;
các cổng Python chạy code trong working tree nên không bao giờ thấy.

**Luật:** sau mỗi thay đổi trong `services/vision/app`, phải

```bash
docker compose up -d --build vision
```

rồi kiểm **qua cổng API thật** (`FE/e2e/photo-3d-real.spec.js` +
`render-fidelity.spec.js`) hoặc gọi `POST http://localhost:8000/api/ai/image-to-3d`
và so GLB trả về với code hiện tại. Không kết luận "đã sửa" chỉ dựa vào cổng
local.

**Bằng chứng số:** trước rebuild, GLB `vase-001` API trả (`1839040` byte, texture
kéo ngang — cột phải 1024 px chỉ còn vệt màu lặp); sau rebuild, texture API trả
trùng code local tới **mean|Δ| = 0.024/255** (cùng model, cùng `maskPng`), ảnh app
chụp lại bằng Playwright cho hoa sen đủ, đúng vị trí như ảnh gốc. `photo-3d-real`
24/24 pass, `render-fidelity` 3/3 pass, `outline_check.py`/`fidelity.py` vẫn
PASS. (Khác biệt nhỏ giữa host Python 3.14/NumPy 2.5/OpenCV 5.0 và container
Python 3.12/NumPy 2.2/OpenCV 4.10 chỉ là nhiễu mask ≤ 60 px, không đổi hình.)

**Bổ sung R30 (FE):** cùng lý do với `vision`, `fe` là container nginx phục vụ
bundle production đã build sẵn. Sửa `FE/src` mà không `docker compose up -d --build fe`
thì `http://localhost:3000` vẫn chạy bundle cũ (E2E Playwright dùng Vite dev
:3300 nên vẫn xanh). Luật: sửa FE → build lại container `fe`, rồi kiểm trên
:3000; bằng chứng bundle mới là `window.__ceramicDiag().cameraElevationDeg`
xuất hiện (bundle cũ không có field này).

---

## R31. Lòng trong phải là MỘT MÀU PHẲNG lấy từ ảnh/men, không quét dọc theo cột ảnh ngoài

**Triệu chứng:** bấm "Xem miệng" hoặc nhìn bình nằm nghiêng lộ lòng, lòng trong
hiện các vòng/dải vàng-xanh đồng tâm (vase-001: 11.4% pixel vàng, 0.85% xanh;
thành trong RGB trung bình [173,175,156], lệch chroma `(R+G)/2−B = 17.9`).

**Nguyên nhân:** `_decal_uv` đặt `u` hằng cho `inner` nhưng vẫn cho `v` chạy
`0.90..0.96`; khi `_opening_rows` không tìm thấy dải miệng (trả `None`), v quét
qua các hàng ảnh ngoài 41..96 — đúng vùng lá sen vàng/xanh — nên lòng thành một
dải màu ngoài. Khi sửa thành swatch phẳng lại lấy `base_color` làm fallback:
vase-001/mug-003 đúng, nhưng bình nền tối (vase-002/006) lấy màu thân đen
[25,23,24]/[23,25,23] trong khi miệng/lòng nhìn thấy trong ảnh là sáng/hồng/vàng.

**Luật:**
1. Mọi đỉnh `inner` (thành trong + đáy lòng + vành miệng) dùng **đúng một cặp
   `(u,v)` hằng** trỏ vào một swatch phẳng trong vùng texture mà mặt ngoài không
   dùng (sau `photo_w + margin`), không quét `v`.
2. Màu swatch: nếu có `mouth_band` → median dải miệng; nếu không → ước lượng
   `photo_mouth_color` từ ellipse miệng/lòng nhìn thấy trong ảnh gốc (mask sản
   phẩm + `viewElevationDeg`). Nếu L1 giữa `base_color` và màu ước lượng ≤ 80/255
   thì giữ `base_color`; ngược lại dùng màu ước lượng. Không hardcode theo tên mẫu.
3. Kiểm bằng số: trên đỉnh thành trong phân loại hình học độc lập
   (`inward < −0.15`, `normal.y > −0.35`), p95 RGB-L1 tới median ≤ 12/255 và tỉ lệ
   lệch >48 so với màu nguồn ≤ 2%; `fidelity.py` capDark của mọi bình ≤ 60.

**Bằng chứng số** (test đỏ trước sửa `test_lathe_inner_wall_uses_flat_source_glaze_not_outer_stripe`:
n=7552, p95=69.0, 74.6% lệch >48, UV v=[0.905,0.960]; sau sửa p95=0.0, 0.0%,
UV=[0.8936,0.5]; test đỏ `test_lathe_inner_color_matches_photo_mouth_on_dark_glaze`:
vase-002 lòng [25,23,24] vs miệng ảnh [249,231,241] Δ=216.3, vase-006 Δ=147.7;
sau sửa Δ=0.0/0.0). `fidelity.py`: vase-002 216.3→0.0, vase-003 94.3→0.0,
vase-006 147.7→0.0, vase-001 24.3→24.3 (giữ men [228,229,217]). App thật :3000
sau rebuild: `view_mouth` còn 0.00% vàng/xanh trong lòng, chroma dev 17.86→4.19;
live API vase-001 lòng [228,229,217] p95=0.0, vase-002 [249,231,241], vase-003
[143,149,118], vase-006 [209,191,113].

---

## R32. Đáy lõm hướng xuống KHÔNG phải mặt trong

**Triệu chứng:** đáy lõm phía dưới của vỏ ngoài (normal hướng kính vào nhưng
`normal.y` hướng xuống) bị xếp `inner`; UV lòng kéo giãn thành 640 mặt mixed
(0.17% diện tích), nhìn đáy thấy vệt UV lạ.

**Nguyên nhân:** điều kiện `inner` chỉ xét `inward < −0.15`; đáy lõm có
`inward < −0.15` và `normal.y < −0.35` nên lọt vào nhánh inner.

**Luật:** nhánh inward của `inner` phải kèm `normals[:, 1] > −0.35`; giữ nguyên
nhánh đáy lòng/vành (`normal.y > 0.55`). Kiểm: số đỉnh đáy lõm rơi vào bbox UV
lòng ≤ 5%, và tổng đỉnh inner không giảm quá 384 (không mất thành trong thật).

**Bằng chứng số** (test đỏ trước sửa `test_lathe_underside_is_not_classified_as_inner`:
384 đỉnh đáy lõm, 100.0% nằm trong bbox UV lòng [0.3901,0.3901,0.9054,0.96];
sau sửa 0.0%, UV đáy lõm [0.0–0.7803, 0.0357–0.0829], tổng inner 8705→8321
đỉnh, mất đúng 384 đỉnh đáy lõm; live API vase-001 xác nhận lại 0.0%.

---

## R33. Kéo dọc trên canvas = orbit camera, KHÔNG nghiêng object

**Triệu chứng:** người dùng kéo chuột để xoay bình, bình lật nằm ngang miệng
hướng phải, chỉ còn một mảng sen nhỏ trên thân trắng và lộ lòng có vệt; ảnh
giống "lỗi texture cũ" dù texture mặt trước đã đúng. Tái hiện trên app thật:
kéo `dx=+120, dy=+200` → `rotation.x=+88.18°`, `rotation.y=+55°`, silhouette
h/w=0.80 (nằm ngang); tổ hợp `dx=+240, dy=+200` cũng lật 88.18°.

**Nguyên nhân:** `CeramicCanvas3D` có biến `elevation` cho camera (các nút
"Xem miệng/Xem đáy/Chính diện" đổi biến này), nhưng kéo dọc lại cộng `dy` vào
`group.rotation.x`; kéo ngang cộng vào `group.rotation.y`. Hai trục Euler kết
hợp làm bình lật ngang, không còn là orbit quanh trục đứng.

**Luật:** kéo dọc và quán tính dọc cập nhật `elevation = clamp(elevation + dy·speed,
minPolar, maxPolar)` rồi `applyCameraDistance()`; `group.rotation.x` phải luôn = 0.
Kéo ngang vẫn đổi `group.rotation.y`. `getDiagnostics()` phải trả
`cameraElevationDeg` để đo được. Test canh: `FE/e2e/vase001-controls.spec.js`
(load đúng sản phẩm đầu qua UI, kéo dọc +160px: `|rotation.x| < 0.2`,
`cameraElevationDeg` tăng ≥15°, silhouette cao/rộng >1.05; kéo ngang +90px:
`rotation.y` đổi >0.2, `rotation.x` vẫn <0.2).

**Bằng chứng số** (đỏ trước sửa `/tmp/opencode/red_controls.txt`: sau kéo dọc
`rotation.x=1.440`, `rotation.y` sau kéo ngang 0.84, ratio 1.299→1.160; xanh sau
sửa `/tmp/opencode/green_controls.txt`: `rotation.x=0`, elevation 15.1°→88.18°,
ratio 1.299→1.299). App thật :3000 sau rebuild bundle
`/assets/index-DwPlzoVz.js` (có `cameraElevationDeg`): cả 10 state
`bodyParentRot.x=0`; `drag_vertical_plus160` elevation +88.18°, `user_old_combo`
(cũ là bình nằm ngang) nay elevation +88.18° và vẫn đứng; `yaw_plus90/+180/-110`
vẫn h/r=1.26 (bình đứng).

---

## R34. Trích profile đứng: cắt cung ellipse cục bộ hai đầu, không cắt theo đỉnh maxR toàn thân

**Thay thế R7c/R7d** (`_deproject_rim` cắt cap theo `maxR` và công thức
`apparent` legacy). Triệu chứng: 5 bình bị cắt phẳng đỉnh, mất loe miệng/chân,
H/D thấp hơn ảnh 5–11%; vase-001 bị cắt 27 hàng, mug-001 35, mug-004 17;
SMOOTH_SIGMA=9 làm nhoè mất cung miệng (vase-002 top .34R thay vì .46R,
vase-006 .42R thay vì .97R).

**Luật:**
1. Bỏ cắt cap theo đỉnh `maxR`. Ở mỗi đầu `curve` (bottom→top), cắt đúng số
   hàng cung ellipse `k` thoả `k = R(k)·sin(e)` (điểm cố định, tối đa 3 hàng
   với vase, 1.0·R_foot·sin e với mug), không cắt quá 30% chiều cao.
2. Giảm smoothing: `SMOOTH_SIGMA=1.5` (thay 9.0); median nhẹ trong measure_profile.
3. Chỉ áp asym heuristic (narrow thay vì trung bình hai bên) cho **mug** để trừ
   quai; vase/bowl dùng `width/2` (vase-001 footR 7.4px→19.25px).
4. Chiều cao 3D từ chính phần curve đã cắt cung: `H_px = len(curve)/cos(e)`; bỏ
   công thức legacy `apparent=(rim+foot)·sin(e)` thiếu ½. Không cần gate
   `rimFrac≥0.70` cho H/D. Từ chối fit cung có `R > 1.0001·maxR` (vase-001 fit
   ảo 23.8° → về legacy 14.3°).

**Bằng chứng số** (`shape_truth.py` trước→sau): vase-001 H/D 1.304→1.350,
rim5 18.7→1.6pp, foot10 7.3→0.0pp, L1 2.76→1.06; vase-002 H/D .931→.972,
aspect 5.1→0.8%; vase-003 1.371→1.435, aspect 6.0→0.5%, rim5 6.4→0.2pp,
foot10 7.9→0.2pp; vase-004 0.988→1.047; vase-006 1.910→2.013, rim5 20.1→2.8pp,
foot10 11.9→0.9pp. bowl-004 L1 4.45→2.96pp.

---

## R35. Quai mug dựng theo đường tâm/bề dày ĐO TỪ MASK, không phải cung sin cố định

**Triệu chứng:** quai dính/nhoè, dày quá mức (mug-006 +108%), mỏng/ngắn
(mug-004/005 reach −19..−21%), lỗ quai nhỏ hơn ảnh ~50%, UV quai kéo hoa văn
thân thành vệt.

**Nguyên nhân:** `build_handle_sweep` dùng `tube_base=.10R`, cung sin đối xứng,
tâm ống cắm sâu `.3 tube` vào thân, không theo contour/hole thật; `_decal_uv`
gán UV thân cho mọi vertex kể cả quai.

**Luật:**
1. `silhouette.measure_handle_centerline` đo path `{x,t,r}` từ mask thật: tâm
   ống giữa contour ngoài và mép lỗ, bán kính từ distance transform, nhánh bám
   thân; truyền qua `handle["path"]`/`branches` tới `mesh.build_handle_sweep`.
2. Sweep ống theo polyline/PCHIP, bán kính thay đổi, đầu đóng kín, bám mặt thân
   không cắm sâu; fallback code cũ chỉ khi không có path.
3. `glb._decal_uv`: component không phải thân (quai/nhánh) gán MỘT UV phẳng
   `u=0.005, v=0.5` (màu base glaze), thân giữ UV cũ → không streak.

**Bằng chứng số** (trước→sau): reach err mug-001 8.9→9.5%, mug-003 16.9→0.1%,
mug-004 19.2→9.5%, mug-005 21.4→6.0%, mug-006 13.8→3.0%; dày 9.4→10.0%,
19.6→2.1%, 10.9→9.1%, 18.8→7.3%, 21.0→1.2%; lỗ quai 49.2→15.4%, 49.9→9.0%,
54.0→15.7%, 44.3→10.9%, 51.5→4.3%; tâm lỗ dy mug-006 .052→.0035. Cả 5 mug
PASS toàn bộ mục quai trong `shape_truth.py`.

---

## R36. Mug có nắp/núm: đừng cắt hàng núm/lid, nhận diện bằng hình học và đóng đỉnh

**Triệu chứng:** mug-003 mất nắp+núm; top15 IoU .460, rim5 25.9pp, L1 9.88,
elevation đo nhầm 29.5° (fit mặt nắp thành cung miệng).

**Luật:** `detect_lid_knob(mask)` nhận diện tiền tố trên cùng hẹp rồi phình ra
mặt nắp (không theo tên mẫu); khi có lid: không cắt cung top, không trim hàng
núm/lid, đặt `solid_top=True` trong `build_closed_profile_from_outer` để thân
ngoài đi đúng silhouette tới đỉnh núm và đóng kín mặt trên; đo elevation bằng
cung đáy fit rms nhỏ nhất.

**Bằng chứng số:** mug-003 elevation 29.5→11.6°; IoU .801→.918; top15
.460→.793 (raw), rim5 25.9→1.3pp, rim10 32.5→1.0pp, widest 16.5→1.0pp, L1
9.88→1.65pp; toàn bộ 6 mug PASS cổng hình dạng.

---

## R37. Pile/group: texture phải là MỘT vật, plate lá phải tách MỘT lá, dáng reference riêng

**Triệu chứng:** bowl pile bị dán texture cả chồng thành "cánh hoa nổi" giả;
vase-005 thành bình bầu cổ thắt có vành ngang; plate-001 dùng outline gộp 3 lá
thành 1 đĩa khổng lồ khuyết.

**Luật:**
1. `pile.select_region` chọn vùng MỘT vật (split_objects / đỉnh DT + Voronoi;
   fallback glaze-patch nhỏ) làm `textureMask` + `axisX`/`trim`; không bao giờ
   dùng cả mask pile cho texture. Nếu không tách được, `flatGlaze` dùng màu men
   trội từ mẩu nhỏ (không phóng to hoa văn mảnh vụn).
2. `vase` pile → `shape_specs.vase-tumbler` (H/D 2.182, thân trụ, không vành
   ngang); `bowl` pile → `bowl-pile` (H/D 0.611, bát tròn chân nhỏ, không
   pedestal/lobes). Vẫn `modelType=vase/bowl`, `status=partial`,
   `shapeSource.section=reference`.
3. `plate` pile: dùng mask MỘT lá đã tách cho `plan_footprint`/`plan_outline`/
   `textureMask`; giữ `rim=outline`, family `plate-leaf`.

**Bằng chứng số:** texMask/mask trước→sau: plate-001 11128/11128→3972/11128
(lá phải bbox 65×87px), bowl-001 9703→2101 (21.6%), bowl-003 7422→1660
(22.4%), bowl-006 10933→593 (5.4%, glaze-patch), vase-005 11566→2692 (23.3%);
mesh H/D vase-005 1.065→2.182, bowl pile 0.429→0.611; 5/5 group PASS
`shape_truth.py`; golden24 giữ 14 ok + 10 partial + 0 rejected.

---

## R38. Fit camera phải dùng toạ độ ĐÃ QUA TRANSFORM của mọi mesh con, fit một lần an toàn mọi yaw (không refit mỗi frame)

**Triệu chứng:** vật chỉ chiếm ~26–52% khung (vase-001 0.507, mug-001 0.586
chính diện / 0.477 xoay 90°, plate-001 0.290), do `setFrameGeometry` lấy toạ
độ local chưa scale/translate, `fitDistance` trộn `framePoints*modelScale` với
target sphere, margin 1.28 cộng dồn. Bản sửa refit per-frame khi xoay làm zoom %
đổi liên tục → toolbar rung, Playwright `studio.spec.js` "Bật/Tắt xoay tự động
360 độ" treo ở `waiting for element to be visible, enabled and stable`.

**Luật:** sau khi GLB scale/position/center/ground, `collectFramePoints` duyệt
mọi mesh con, áp `matrixWorld` về hệ rotationGroup, lấy bbox đỉnh thật + điểm
cực trị hướng ngang/đỉnh/đáy; `target`/`radius`/`framePoints` cùng hệ;
`computeFitDistance` tính đủ NDC ngang/dọc, `FIT_MARGIN=1.16`.
- auto-rotate bật: `computeFitDistance({ sweep: true })` quét silhouette đủ
  360°/72 bước quanh trục Y và fit **một lần**; camera/zoom đứng yên tuyệt đối
  khi vật quay.
- auto-rotate tắt: `Chính diện`/fit theo hướng hiện tại; kéo ngang không refit
  trong lúc kéo, chỉ refit **một lần** khi quán tính dừng hẳn.
- wheel/pinch tắt `autoFit` để giữ zoom tay; kéo dọc = orbit camera (R33).

**Bằng chứng số** (`FE/e2e/framing.spec.js`, đỏ→xanh; `studio.spec.js` đỏ→xanh):
vase-001 0.507→0.848 cả hai hướng (min margin 0.074); mug-001 0.586/0.477→
0.863/0.826 (min margin 0.064); plate-001 0.290→0.712 chính diện, xoay 90°
0.500→0.865 (min margin 0.063); mọi mép ≥5% canvas. Trong lúc auto-rotate,
zoom giữ nguyên 93% qua 8 mẫu ~2.4s, `rotation.y` vẫn tăng 1.656→1.696 rad.
E2E "Bật/Tắt xoay tự động 360 độ" PASS (`/tmp/opencode/fe_studio_rotate_r40.txt`).
Bundle :3000 sau rebuild `index-BcCqXIAt.js` (có `computeFitDistance`).

**Cập nhật R50/R50d:** `FIT_MARGIN=1.16` và fit hai trục ở trên đã được thay
bằng fit theo khung vuông tham chiếu `tanRef = tanV·min(aspect,1)` với
`PHOTO_FILL=0.73` (`computeFitDistance` trả `needed`, không còn `FIT_MARGIN`);
xem R50d. Việc bỏ `autoFit`/refit khi xoay/reset/chọn diện trên cây làm việc
hiện tại là thay đổi FE của user, không thuộc commit R50.

---

## R39. Cổng `shape_truth.py`: đo toạ độ hình dạng thật trên 24 mẫu, không chỉ "chạy được"

**Luật:** mỗi lần sửa hình học phải chạy `python3 services/vision/scripts/shape_truth.py`
(đã gọi trong `test_vision.py`). Cổng chiếu GLB orthographic ở đúng
`viewElevationDeg`, so với mask sản phẩm:
- mẫu đơn: aspect ≤5%, IoU ≥0.90, top15/bot15 ≥0.78, rim5/rim10/foot10 ≤5pp,
  widest ≤4pp, profile L1 ≤3.5pp. Với dải top/bottom, IoU được chia cho trần
  đối xứng của chính mask (`area(a)/area(a∪mirror(a))`) để không phạt ảnh
  nghiêng (vase-001 trần đáy 0.791; IoU thô .730 → chuẩn hoá .932); các dải
  đối xứng vẫn đo chặt như cũ.
- mug: phía/reach ≤12%, dày ống ≤15% (trung vị 2*DT 50% hàng giữa của phần
  quai tách khỏi thân — đo đoạn ống thẳng, bỏ blob khuỷu/chân quai/tag treo),
  lỗ quai ≤35% & ≤2pp, tâm lỗ ≤0.05; độ trơn path (R40): max/min bán kính
  15–85% ≤1.35, góc quay lớn nhất giữa hai đoạn liên tiếp ≤20°.
- pile: fromPile/section đúng, texture crop một vật (<0.9 mask), aspect trong
  dải loại.

**Bằng chứng số:** trước sửa **55 mục FAIL / 17/24 mẫu**; sau R34–R38 **0 mục
FAIL / 24 mẫu** (`/tmp/opencode/shape_truth_before.txt` →
`/tmp/opencode/shape_truth_after_all.txt`); sau R40 vẫn **0 mục FAIL / 24 mẫu**
(`/tmp/opencode/shape_truth_after_r40.txt`). Test canh: `test_shape_truth_gate_all_24_samples`
trong `test_vision.py`; E2E `framing.spec.js`, `vase001-controls.spec.js`.

---

## R40. Quai mượt đo từ mask: tâm/bán kính trơn + tách tag treo khỏi silhouette + cổng đo đúng ống

**Triệu chứng:** quai 6 mug bị gợn cục/gãy khúc rõ trên app thật (mug-001,
mug-004, mug-005, mug-006: các đoạn phình như hạt, khuỷu gấp ở đầu bám thân,
nhánh phụ lòi ra như cành gãy). Nguyên nhân: `measure_handle_centerline` lấy
tâm/bán kính từng hàng thô, gán bán kính đầu bám từ 3 hàng sát biên lỗ (~0.4×
giữa) và nối nhánh rời tại biên lỗ; mask sản phẩm mug-005 còn dính tag/ribbon
treo từ ảnh chụp làm reach/profile/thickness đo cả tag.

**Luật:**
1. `measure_handle_centerline` chỉ lấy hàng quai tách rời trong lòng lỗ có khe
   hở nền đủ rộng (`gap ≥ 0.35·median(gap)`), lọc outlier tâm bằng trung vị cửa
   sổ 5, nội suy + Gaussian (`sigma ≥ 1.5`, `0.05·len`), bán kính ống **trung vị**
   DT trên lõi giữa lỗ (không max/p75), 2 đầu bám thân lùi vào thân `0.25r`,
   **bỏ nhánh rời**; mẫu 36 điểm PCHIP (bỏ dedup theo `t` để giữ các đoạn bar
   ngang có cùng `t`).
2. `mesh.build_handle_sweep` sweep ống bán kính trơn theo path; UV quai phẳng
   màu men (R35).
3. Sau khi dựng shape mug, `extract_lathe_profile` tạo mask sạch: giữ thân tròn
   xoay quanh trục + dải ống quanh đường tâm quai (bán kính max(r)+3px); tag
   treo nằm ngoài cả hai bị loại. An toàn: nếu mất lỗ quai (<0.65 diện tích)
   hoặc cắt >15% diện tích thì giữ mask gốc. Không theo tên mẫu.
4. Cổng `shape_truth.py` sửa 2 lỗi phép đo (ngưỡng giữ nguyên 15%/12%/…):
   - DT bề dày quai đệm 1px nền quanh tight crop trước khi tính (trước không
     đệm: mép crop bị coi như vô cực → cột quai chạm biên bị phóng 1.4–1.75×:
     mug-001 17.6px thật 14.4; mug-004 14 thật 10).
   - bề dày = trung vị `2·DT` trên 50% hàng giữa phần quai tách khỏi thân
     (đo đoạn ống thẳng, không bị blob khuỷu/chân quai/tag treo kéo max).
   - thêm cổng độ trơn path: `max/min r` trên 15–85% ≤1.35; góc quay lớn nhất
     giữa hai đoạn path liên tiếp (vùng giữa) ≤20°.

**Red-proof (đỏ trước sửa, cùng cổng):** `/tmp/opencode/shape_truth_red_handle_smooth.txt`
— **9 mục FAIL / 5 mug**: `handle_path_radius` max/min r = 2.20 (mug-001),
1.13 (mug-003), 2.00 (mug-004), 1.95 (mug-005), 1.98 (mug-006) (ngưỡng 1.35);
`handle_path_turn` max = 52.6°, 37.5°, 52.7°, 66.2°, 39.7° (ngưỡng 20°).

**Xanh sau sửa** (`/tmp/opencode/shape_truth_after_r40.txt`, 0 FAIL/24 mẫu):
- Trơn path: max/min r = 1.00 cả 5 mug; max turn = 6.3° (mug-001), 5.1°
  (mug-003), 6.0° (mug-004), 9.7° (mug-005), 10.6° (mug-006).
- Quai (src/mesh, err): reach mug-001 0.422/0.387 (8.1%), mug-003
  0.287/0.285 (0.8%), mug-004 0.286/0.260 (9.1%), mug-005 0.278/0.260 (6.6%),
  mug-006 0.312/0.308 (1.5%); dày 0.137/0.134 (2.1%), 0.053/0.054 (2.3%),
  0.052/0.054 (3.2%), 0.058/0.066 (12.7%), 0.056/0.058 (5.2%); lỗ quai 7.1%,
  16.5%, 3.8%, 2.3%, 1.8%; tâm lỗ lệch ≤0.023.
- Mask sạch mug-005 bỏ 596px tag (16533→15937px), lỗ quai còn 84.0%/85.9%
  diện tích; trước→sau: prof_L1 6.74→1.83pp, reach err 16.4→6.6%, thickness
  err 27.5→12.7% (với r_tube trung vị; max cũ làm ống dày quá 27.5%).
- Cả 6 mug PASS toàn bộ silhouette + quai; `shape_truth.py` 0 FAIL/24; pytest
  26 passed; fidelity 0 lỗi; golden24 14 ok + 10 partial + 0 rejected.
- Ảnh đối chiếu silhouette nguồn (trái) ↔ GLB chiếu (phải):
  `/tmp/opencode/handle_fix12_mug-001..006.png`.

---

## R41. Đế 3D = bán kính cung ellipse đáy thật + cắt đúng cung; cổng đo đế độc lập

**Triệu chứng:** đế/chân 24 mẫu gốm bị hụt/lệch rõ ở các kiểu đế mỏng-loe-đĩa:
vase-006 đế đĩa bị khoét còn ~0.49 bán kính thật, bowl-005 chân loe bị cắt quá tay
(0.494 thay vì 0.335), vase-002/003/004 và bowl-002/004 thiếu 19–39% bán kính đế.
Nguyên nhân: `_trim_ellipse_caps` cắt cung đáy theo hệ số kinh nghiệm 0.45×
điểm cố định `R_foot·sin(e)` (mà `R_foot` còn lấy từ profile đã cắt), nên phần
cung ellipse đáy còn sót lại bị dựng thành sườn; bán kính đế 3D lấy từ đoạn
curve còn lại thay vì từ cung ellipse thật. Cổng cũ không có phép đo đế nên
không bắt được.

**Thuật toán (không hardcode theo tên mẫu):**
1. `_bottom_row_half_widths(mask)` đo nửa bề rộng THÔ từng hàng từ đáy lên
   (không median hoá để không mất hàng đáy); `_fit_foot_local(mask)` fit
   `w² = a·d + b·d²` trên `d = 1..L` (d = hàng cách đáy): `sin(e)=√(−1/b)`,
   `R = a·sin(e)/2`, `d0 = R·sin(e)`. Chọn L có `d0/L ∈ [0.70, 1.50]`, rms
   ≤ 2.5% maxR, ưu tiên L≥6; trả `radius`, `L`, `sin`, `rms`. Dùng cho cả đáy
   (mask) và đỉnh (mask lật).
2. `extract_lathe_profile`: vase dùng `foot_cut = L − bottom_trim − 2`; bowl
   dùng đủ cung `L` khi L<10, `round(0.65·L)` khi L≥10 (thành bát che sớm);
   bán kính đế truyền vào profile là `foot_fit["radius"]` (bowl: nếu fit cố
   định sin(e) của `footArc` nhỏ hơn thì lấy giá trị nhỏ hơn). Mug giữ phép
   đo cũ (đáy/quai bo tròn làm fit cung đáy không đại diện).
3. Góc nâng vase: `rim_arc + 0.48·(foot_e − rim_arc)` chỉ khi fit cung đáy
   có `L ≥ FOOT_ELEV_MIN_L = 8`; cung quá ngắn (L=6, vase-001) bị nhiễu bởi
   chân loe nên giữ `rim_arc` (14.3°). Nhờ vậy nguồn màu lòng R31 không đổi
   (ngưỡng L1≤80 giữ nguyên, không nới).
4. Cắt cung trên vase: `top_fit` phía đỉnh (mask lật) có L≥12 → giữ vai bo
   `top_cap=3`; cung ngắn và miệng loe rộng (`radius ≥ 0.70·maxR`, như
   vase-006 0.93) → `top_extra=+2` cho vành không hụt; còn lại `top_extra=−2`.
5. Cổng `shape_truth.py`: với vase/bowl đo được (`section=measured`), thêm
   `mask_foot_truth(mask)` (fit cung ellipse đáy độc lập, không dùng mesh) so
   `mesh_foot_measure(mesh)` (bán kính lớn nhất các đỉnh ở sát `y=min` trong
   dải `1e-4·H`); sai lệch tương đối `|meshR/max − maskR/max| / maskR/max
   ≤ FOOT_RADIUS_REL_MAX = 15%`.

**Red-proof (đỏ trước sửa):**
- `shape_truth.py` với cổng đế mới (`/tmp/opencode/red_foot_r41.txt`):
  **12 mục FAIL** — 8 vase/bowl: bowl-002 22.1%, bowl-004 28.2%, bowl-005 47.5%,
  vase-001 31.5%, vase-002 57.2%, vase-003 44.9%, vase-004 42.2%, vase-006
  49.6% (4 mug 36.8–65.2% khi cổng thử gồm cả mug; sau đó mug được miễn vì
  đáy/quai bo tròn làm fit cung đáy sai — mug đã có cổng foot10/prof_L1/quai).
- 2 test đỏ R41 (`/tmp/opencode/pytest_two.txt`):
  `test_lathe_follows_photo_mask` vase-006 `front_iou = 0.8443 < 0.85`;
  `test_lathe_inner_wall_uses_flat_source_glaze_not_outer_stripe` vase-001
  lòng phẳng p95=0.0 nhưng median `[202,205,183]` vs base `[228,229,217]`
  L1=84>48 (100% lệch) do R41 đẩy elevation 14.34°→16.4° làm L1 ước lượng
  màu miệng 73→84 vượt ngưỡng R31 80.

**Xanh sau sửa** (`/tmp/opencode/tryL.txt`, pytest 26 passed,
`/tmp/opencode/fidelity_r41.txt`, `/tmp/opencode/golden24_r41.txt`,
`/tmp/opencode/outline_r41.txt`):
- Cổng đế R41 0 FAIL/24; err% (maskR/max → meshR/max): bowl-002 0.446→0.405
  (9.2%), bowl-004 0.382→0.340 (11.1%), bowl-005 0.335→0.333 (0.6%),
  vase-001 0.346→0.307 (11.3%), vase-002 0.447→0.430 (3.7%), vase-003
  0.707→0.692 (2.2%), vase-004 0.438→0.429 (2.1%), vase-006 0.972→0.951 (2.1%).
- `shape_truth.py`: 0 mục FAIL/24 mẫu; vase-006 silhouette IoU 0.953,
  rim5 4.6pp, foot10 4.6pp, L1 1.88pp; vase-001 elev 14.3° IoU 0.934,
  aspErr 3.1%, foot10 1.7pp, L1 1.20pp.
- `front_iou` vase-006 = 0.8500 (≥0.85); vase-001 lòng median
  `[228,229,217]` = base, p95=0.0, 0% lệch >48; test men tối vase-002/006
  vẫn xanh.
- `fidelity.py`: PASS 0 lỗi; `golden24.py`: 14 ok + 10 partial + 0 rejected;
  `outline_check.py`: PASS; pytest full 26 passed.
- Rebuild `docker compose up -d --build vision`; sha256 host↔container của
  `silhouette.py`/`constants.py`/`texture.py` khớp. Live API :8000 sau rebuild:
  vase-001 elev 15.1 base `[228,229,217]`, vase-002 base `[25,23,24]`,
  vase-003 base `[233,233,230]`, vase-004 `[250,246,249]`, vase-006
  `[23,25,23]`, bowl-002/004/005 có GLB; app :3000 HTTP 200.
- E2E (`framing`, `studio`, `vase001-controls`, `photo-3d-real`,
  `render-fidelity`): 37/37 passed (photo-3d-real đủ 24 mẫu; vase001-controls
  chạy riêng sau khi nhóm 5 spec vượt budget 30 phút do SwiftShader chậm).

**Chưa làm:** phần khuất 360° (hông ±90° / mặt sau) — chờ ảnh/hint từ người dùng.

---

## R42. Bề mặt đo từ ảnh (nhẵn/bóng vs chạm khắc) + vị trí hoa văn bám góc nâng; FE tôn trọng men đã nướng

**Người dùng báo:** nhiều mẫu sai tỉ lệ; có chỗ cần nhẵn/bóng nhưng không có,
có chỗ cần lồi lõm nhưng không có; hoa văn in lệch thấp/cao.

### Bất biến kỹ thuật (có cổng canh)
1. **Bề mặt suy từ ảnh, không hằng số:** `texture.analyze_surface(rgba, alpha)`
   đo chi tiết tần số cao ít sắc (`achromaticDetail`) → `relief =
   clip((detail-6)/6, 0, 1)`; `roughness = clip(0.15 + 0.45·relief, 0, 1)`.
   `build_surface_maps(texture, relief)` sinh normal map tangent-space khi
   `relief ≥ 0.35` và metallic-roughness map (G=255, B=255). `build_texture`
   trả `meta["surface"]`; `main._process` trả `result["surface"]` và đưa
   `roughness`, `normalTexture`, `metallicRoughnessTexture` vào GLB.
   `flatGlaze` (men trơn) ép `relief=0 / roughness=0.15`.
2. **Không phá ảnh gốc:** `build_texture` giữ nguyên pixel ảnh trong mask
   (`motif | alpha`) thay vì kéo về màu nền; `build_lathe_texture` KHÔNG ghi đè
   dải miệng bằng màu trung vị phẳng (chỉ dùng dải để lấy `inner_color`/`mouth_band`).
3. **Hoa văn bám phép chiếu thật:** `glb._decal_uv(..., elevation_deg)` map `v`
   mặt ngoài theo `S = y·cos(e) − z·sin(e)` chuẩn hoá theo min/max `S` của mesh
   (trước đây map theo `y` nên lệch dọc −2.7%..−54% tuỳ mẫu); `apply_texture`
   nhận `elevation_deg`, `normal_texture`, `roughness_texture`.
4. **FE tôn trọng men đã nướng:** `applyGlazeMaterials` + loader GLB giữ
   `mat.roughness`/normalMap/roughnessMap từ GLB khi `!glazeOverride`; slider
   "Độ bóng men" bật `glazeOverride=true` mới ghi đè; `upgradeToPhysicalMaterial`
   chép `userData` để giữ `bakedRoughness`.
5. **Cổng `services/vision/scripts/surface_check.py` (24 mẫu qua `main._process`):**
   - `surface` khớp material GLB (`roughnessFactor`, `normalTexture`,
     `metallicRoughnessTexture`);
   - dải đỉnh texture giữ ảnh gốc (L1 ≤ ngưỡng, trừ planar/pile phẳng);
   - hàng texture `1 − uv.v` trùng hàng chiếu trực giao `S` của đỉnh: lệch
     trung vị ≤ 2%, p90 ≤ 3% chiều cao bbox (chỉ đo mẫu lathe không pile/men phẳng);
   - phân biệt bề mặt: spread roughness giữa mẫu chạm khắc (vase-005) và men
     bóng (mug-001, vase-001/003, bowl-002/003) ≥ 0.45.
6. **Test:** `test_glb_surface_maps_follow_photo_not_constant`,
   `test_surface_gate_all_24_samples` trong `test_vision.py`.

### Red-proof (đỏ trước sửa)
- `/tmp/opencode/surface_red_full.txt`: **90 mục FAIL / 24 mẫu** — thiếu
  `surface` 24×, GLB roughness cố định 0.15, dải đỉnh bị ghi đè L1 15–51,
  lệch dọc nhiều mẫu tới ±15%, corr thấp.

### Xanh sau sửa
- `/tmp/opencode/surface_green1.txt`: **PASS — 0 mục FAIL / 24 mẫu**.
  vase-005 `relief=1.00 rough=0.60 normal=yes`; mug-001/vase-001/vase-003/
  bowl-002/003 `relief=0.00 rough=0.15 normal=no`; vase-004 `relief=0.31
  rough=0.29 normal=no`; bowl-005 `relief=0.83 rough=0.53 normal=yes`;
  spread roughness 0.45; mọi mẫu lathe shift trong [−0.6%, +0.0%], p90 ≤ 0.7%,
  topL1=0 (trừ planar/pile).
- `pytest -q scripts/test_vision.py`: **28 passed** (`/tmp/opencode/pytest_r42_full.txt`).
- `fidelity.py` PASS 0 lỗi; `shape_truth.py` PASS — 0 mục FAIL/24; `golden24.py`
  PASS — 14 ok + 10 partial + 0 rejected; `outline_check.py` PASS
  (`/tmp/opencode/{fidelity,shape_truth,golden24,outline}_r42.txt`).
- Live API :8000: vase-005 `glbR=0.5349 normal=True mr=True`; mug-001
  `glbR=0.15 normal=False mr=True`; vase-004 `glbR=0.29`; bowl-002 `glbR=0.15`.
- App :3000 (Playwright, ảnh `/tmp/opencode/fe_r42b.json`): vase-005
  `roughness=0.5349 clearcoat=0.0302 env=0.4576 hasNormalMap=true
  hasRoughnessMap=true`; mug-001 `roughness=0.15 clearcoat=0.8 env=0.65
  hasNormalMap=false hasRoughnessMap=true`.
- E2E `sidebar-controls.spec.js`: **7/7 passed** (`/tmp/opencode/e2e_sidebar_r42.txt`).

**Chưa làm:** phần khuất 360° (hông ±90° / mặt sau) — chờ ảnh/hint từ người dùng.

---

## R43. Tỉ lệ pile sát vật thật, đỉnh/vai bo tròn không bị cắt, quai dựng từ silhouette ảnh

**Người dùng báo:** vase-005 (pile) vẫn sai tỉ lệ + đầu như bị cắt; vase-001 sen, cốc có quai
không mịn; quai cốc sai hình dạng; bát pile và các ảnh nhiều vật bị kéo dài nhẹ.

### Bất biến kỹ thuật (có cổng canh)
1. **Dáng pile theo vật thật, không kéo dài**
   - `shape_specs.py`: `vase-tumbler` H/D 2.15/(2·0.55)=1.955 (cũ 2.18), thân thẳng hơn (đáy 0.82),
     thành/vành dày bo tròn (thickness_ratio 0.105, rim_round_ratio 0.115);
     `bowl-pile` H/D 1.05/(2·1.0)=0.525 (cũ 0.611), thân tròn đều (neo 0.48→1.0), vành bo.
   - `pipeline.py`: nếu vùng texture chọn được là MỘT vật đơn hợp lệ (fill≥0.70, aspect vùng
     1.55–2.80 cho vase) thì suy H/D thật từ aspect silhouette ảnh (bù góc nâng mặc định FE
     0.24 rad, trừ bán kính đáy·sin e) rồi dựng lại dáng tham chiếu; ngoài dải thì dùng spec
     đã hiệu chuẩn. `pile._pick` tăng trọng số aspect (0.10+0.90·fit) để chọn đúng 1 vật,
     không lệch khi mask rembg xê dịch 3px giữa host/container.
2. **Đỉnh/vai không bị cắt phẳng, mịn hơn**
   - `silhouette.py`: với vase có cung trên dài (L≥12, vai/đỉnh vòm như vase-001) đặt
     `top_cap = 0` (giữ toàn bộ vai cong) thay vì cắt 3 hàng tạo nắp phẳng. `top cliff`
     của vase-001 giảm 0.204R → 0.051R.
   - `constants.py`: `PROFILE_SAMPLES` 56 → 112 (nội suy PCHIP mịn vai/vành);
     `SMOOTH_SIGMA` 1.5 → 2.2 (giảm gợn răng cưa mask 256px, vẫn giữ loe miệng/chân).
3. **Quai cốc dựng từ silhouette ảnh thay vì ống C generic**
   - `silhouette.py` lưu `handle_info["silhouette"]`: mask 2D phần quai nhô khỏi thân
     (mép thân phía quai = mirror mép đối diện qua trục — không phụ thuộc profile đã làm trơn),
     kèm thông số map x/y/height + `tubeRadiusPx` + `elevationRad`.
   - `mesh.build_handle_from_silhouette`: dựng khối đùn có cạnh bo tròn bằng signed-distance
     (Gaussian σ=1.8 trên lưới up×2 rồi marching cubes) + Taubin 25 vòng, bù độ sâu
     `height -= depth·tan(e)` để silhouette chiếu khớp mask 2D, giữ component chính, vá lỗ
     nếu hở → GLB watertight. `glb._handle_vertex_mask` chọn thân theo y-span lớn nhất
     (không theo số đỉnh) để gán swatch lòng đúng.
4. **Texture ngoài mask không tạo dải màu phẳng/kéo vệt**
   - `texture.build_texture`: ngoài alpha được phản chiếu gương liên tục từ mép mask theo hàng
     (trong phần bán kính cắt), lỗ trong mask lấy pixel mask gần nhất, hàng trống lấy hàng kề.
     Trước đây phủ base color phẳng làm vase-005/bát pile có dải men trơn hai bên; replicate
     kiểu kéo ngang lại tạo vệt sọc ngang — gương cho hoa văn liền mạch hơn.
5. **Cổng mới `services/vision/scripts/detail_check.py`**
   - Pile: H/D trong dải vật thật (`bowl` 0.42–0.56; `vase` 1.75–2.05) và khi vùng texture là
     một vật đơn thì aspect silhouette mesh chiếu ở góc mặc định FE khớp ảnh ≤5%.
   - Đỉnh: bước nhảy bán kính ngoài ở mẫu cuối (r_top) ≤ 10% maxR (không cắt phẳng).
   - Quai: profile độ nhô theo hàng (source mask vs GLB chiếu đúng elevation) maxDiff ≤ 0.32.
   - Test mới: `test_detail_gate_r43_pile_top_handle`, `test_pile_reference_forms_not_stretched`,
     `test_vase_shoulder_not_cut_and_handle_silhouette` (tổng 31 test).

### Red-proof (đỏ trước sửa)
`/tmp/opencode/r43_red.txt`: **7 mục FAIL** — bowl-001/003/006 H/D 0.611 ngoài dải bát;
vase-005 H/D 2.182 ngoài dải + vùng đơn vật aspect 2.154 vs mesh chiếu 2.321 (lệch 7.8%);
vase-001 top cliff 0.204 > 0.10; quai mug-001 maxDiff 0.551, mug-003 0.785 > 0.32.

### Xanh sau sửa
- `/tmp/opencode/r43_last_detail.txt`: **PASS — 0 FAIL**; bowl pile H/D=0.525; vase-005 host
  H/D=1.996 (vùng 2.154 vs mesh chiếu 2.149, lệch 0.2%); vase-001 top cliff 0.051;
  quai maxDiff: mug-001 0.121, mug-003 0.035, mug-004 0.138, mug-005 0.198, mug-006 0.060.
- `/tmp/opencode/r43_last_shape.txt`, `r43_last_surf.txt`, `r43_last_fid.txt`,
  `r43_last_gold.txt`, `r43_last_outline.txt`: shape_truth 0 FAIL/24; surface_check 0 FAIL/24;
  fidelity PASS 0 lỗi; golden24 = 14 ok + 10 partial + 0 rejected; outline PASS.
- `/tmp/opencode/r43_last_pytest.txt`: **31 passed**.
- Live API :8000 sau rebuild (sha256 host↔container khớp cả 6 file vision):
  vase-005 H/D 1.940 (vùng container 40×84 aspect 2.10 → target 1.939), bowl-001/003/006
  H/D 0.525, vase-001 1.342, mug-001/003/005 H/D 0.580/1.032/0.919 — tất cả watertight.
- App :3000: ảnh `/tmp/opencode/r43_app_{vase-001,vase-005,bowl-001,mug-003,mug-005}.png`;
  `photo-3d-real.spec.js` qua API thật **24/24 passed** (`/tmp/opencode/r43_last_photo3d.txt`).

**Chưa làm:** phần khuất 360° (hông ±90° / mặt sau) — chờ ảnh/hint từ người dùng.

---

## R44. Sửa tiếp phản hồi "không thấy thay đổi": bình pile thấp đúng kích cỡ, chạm khắc có gờn, bình trơn hết đường cắt ngang

**Người dùng báo:** bình màu đen (pile vase-005) vẫn cao; mặt gốm cái cần có gờn (chạm khắc)
thì vẫn phẳng/mịn, cái không cần gờn (bình trơn vase-001) lại có đường gờ/cắt ngang.

**Nguyên nhân tính toán (đã đo):**
- `vase-tumbler` H/D 1.955 (R43) dựa trên aspect ô Voronoi 39×84 = 2.15, nhưng ô Voronoi
  bị vật kề cắt mất bề ngang (~114px thay vì ~130px). Đo bề ngang cốc thật trong ảnh
  (vách trái/phải) cho silhouette ~1.8–1.9 ⇒ H/D thật ≈1.65 khi chiếu ở elev 13.8°.
  Kết quả R43 vì vậy vẫn còn cao; container vs host còn lệch chọn ô Voronoi.
- Normal map R42 quá yếu: blur σ=4px + gain 0.85/255 ⇒ slope rms nx=0.010, ny=0.013,
  p95=0.030 (~0.6–1.7°) nên gần như không thấy chạm khắc dưới đèn (nhìn phẳng).
- `glb._decal_uv` xếp mọi đỉnh có `normal.y > 0.55 & t > 0.85` là "vành/lòng" → với vai vòm
  vase-001, 100% đỉnh ngoài t=0.90–0.975 bị gán swatch phẳng, tạo đường cắt ngang rõ trên
  vai (đỉnh ngoài bị cắt thành nắp phẳng).

**Bất biến R44 (có cổng canh):**
1. `shape_specs.py`: `vase-tumbler` H/D 1.815/(2·0.55)=1.65 (không còn suy H/D từ ô Voronoi
   bị cắt; bỏ nhánh `_measured_aspect` trong `pipeline.py`). Cửa sổ `detail_check.py` cho
   pile vase là [1.45, 1.80] (đo từ bề ngang cốc thật), bát pile giữ [0.42, 0.56].
2. `texture.build_surface_maps`: blur σ=size/768 (≈1.2px), gain `relief*6.2`, kẹp slope ≤1.4
   → vase-005 slope rms nx=0.107, ny=0.168, p95=0.428 (gấp ~10× bản cũ), chạm khắc hiện rõ
   dưới đèn; men phẳng (relief<0.35) vẫn không gắn normal map.
3. `glb._decal_uv`: quy tắc vành/thân trên chỉ áp khi `inward <= 0.15` (mặt trên/vành thật),
   vai vòm hướng kính ra ngoài giữ texture mặt ngoài. vase-001: inner_frac ở t=0.85–0.975
   giảm 1.00 → **0.00** (chỉ t=1.0 còn 1.0), hết đường cắt ngang trên vai.

**Bằng chứng:**
- Docker: rebuilt `vision`, health 200, sha256 host↔container khớp (`shape_specs.py`,
  `pipeline.py`, `glb.py`, `texture.py`, `mesh.py`, `silhouette.py`, `pile.py`, `constants.py`).
- `/tmp/opencode/r44_detail.txt`: 0 FAIL; vase-005 H/D=1.651 (band 1.45–1.80); bowl pile
  0.525; vase-001 top cliff 0.051; quai maxDiff 0.035–0.198.
- `/tmp/opencode/r44_surf.txt`: 0 FAIL/24; `/tmp/opencode/r44_shape.txt` 0 FAIL/24;
  `/tmp/opencode/r44_fid.txt` PASS; `/tmp/opencode/r44_gold.txt` 14 ok + 10 partial + 0 rejected;
  `/tmp/opencode/r44_out.txt` PASS; `/tmp/opencode/r44_pytest.txt` 31 passed.
- Live API :8000: vase-005 H/D 1.650 watertight; vase-001 1.342; bowl-001 0.525;
  mug-003 1.032 watertight; `photo-3d-real.spec.js` 24/24 passed (`/tmp/opencode/r44_photo3d.txt`).
- App :3000 ảnh mới `/tmp/opencode/r43_app_{vase-005,vase-001,mug-003}.png`.

**Ghi chú vận hành:** nếu tab Studio đang mở sẵn mô hình cũ, phải bấm "Nạp vào 3D" lại từ
Thư viện mẫu (hoặc reload trang) để gọi API mới; mô hình đang giữ trong state không tự đổi.

---

## R45. Texture lathe theo hàng silhouette (hết vệt gương/sóng và dải men phẳng) + cắt cung miệng khỏi vband mặt ngoài

**Người dùng báo:** bình sen vase-001 còn bị các dải lượn sóng/lặp gương; vase-005 nhìn từ trên
vẫn thiếu phần chạm khắc ở đầu (dải xám phẳng ở miệng).

**Nguyên nhân:**
- R44 phủ ngoài mask bằng phản chiếu gương theo hàng → trên vật thuôn, phần ngoài silhouette bị
  map lên sườn 3D thành các dải hoa văn lặp đối xứng (vase-001) / nền phẳng (vase-005 trước đó).
- Hàng trên cùng của vùng cốc pile là **cung ellipse miệng** (nhìn từ trên), không phải thành
  ngoài; `_texture_band` map luôn từ hàng 0 lên vành làm dải chạm khắc trên cùng bị thay bằng
  màu xám của lòng/viền.

**Bất biến R45:**
1. `texture.build_texture` (planar giữ nguyên): mỗi hàng silhouette `[left, right]` được kéo
   giãn đều ra đúng bề rộng texture; biên trái/phải làm trơn Gauss σ=3.5% chiều cao rồi mới kéo
   để biên mask 256px không gây hoa văn lượn sóng. Hàng ngoài mask lấy hàng kề; lỗ trong mask lấy
   pixel mask gần nhất. Nhờ `u=ff·(0.5+0.5·sinφ)` nên mép mỗi hàng trùng đúng mép silhouette 3D,
   không còn dải men phẳng hay vệt gương lặp.
2. `pipeline.py` (pile vase): ước lượng số hàng cung miệng bằng `_fit_foot_local` trên vùng lật
   ngược (vase-005: 8 hàng), cộng vào `trim.endRow` (`topArcRows`) để vband mặt ngoài bắt đầu
   dưới cung miệng — chạm khắc chạy tới sát miệng; vành/lòng dùng swatch màu miệng.
3. Giữ các bất biến R43/R44: pile vase H/D 1.65, normal map chạm khắc p95 ≈0.43, vai vase-001
   không bị gán swatch nội thất (`inward <= 0.15`), quai silhouette từ ảnh.

**Bằng chứng:**
- `/tmp/opencode/r45_final_detail.txt` 0 FAIL; `r45_final_surf.txt` 0 FAIL/24; `r45_final_shape.txt`
  0 FAIL/24; `r45_final_fid.txt` PASS; `r45_final_gold.txt` 14 ok + 10 partial + 0 rejected;
  `r45_final_out.txt` PASS; `r45_final_pytest.txt` **31 passed**.
- Docker rebuilt vision, sha256 host↔container khớp `texture.py`/`pipeline.py` (và các file R44).
  Live API :8000: vase-005 H/D 1.651 watertight, normal map yes; vase-001 H/D 1.342 watertight;
  bowl-001 0.525; mug-003 1.032.
- App :3000 ảnh mới `/tmp/opencode/r43_app_vase-005.png`, `r43_app_vase-001.png` (không còn
  vệt lượn sóng trên vase-001; vase-005 chạm khắc kín tới miệng, thân thấp đúng tỉ lệ).

---

## R46. Đế bình không bị gán swatch lòng + camera sản phẩm gần trực giao (FOV 8°) để thấy miệng bình

**Người dùng báo:** "cái bình hoa màu đen mà đi cả cụm ấy… đang bị sai tỉ lệ và mất phần miệng bình"
(vase-006 — bình hoa hướng dương nền đen, có đế loe). Trước đó cốc cũng "bị phình ra ở phần miệng".

**Nguyên nhân (2 lỗi độc lập):**
1. **Vision — `glb._decal_uv`:** tiêu chí nhận diện lòng `(normal.y > 0.55) & (r < 0.90·wall) & (t < 0.62)`
   so với bán kính lớn nhất toàn thân nên bắt nhầm **mặt loe của đế** (mặt ngoài, pháp tuyến hướng
   kính RA + hướng lên, r 0.55–0.75R). Đo trên vase-006: **77.8%** đỉnh mặt ngoài đế bị gán UV
   swatch lòng (vàng nhạt) thay vì texel mặt ngoài → đế đen thành đế nhựa vàng, trông sai dáng/tỉ lệ.
2. **FE — `CeramicCanvas3D.jsx`:** PerspectiveCamera FOV 38° ở khoảng cách vừa khung đặt camera
   ngang đúng cao độ **miệng** của bình cao (H/D≈1.93: camera y 1.019 ≈ đỉnh 1.0). Vì vậy phép
   chiếu ở miệng có góc nâng hiệu dụng ≈ 0° (ellipse miệng dẹt còn **1.8px** thay vì ~44px trực
   giao) → mất hẳn miệng/lòng bình; trong khi đế bị nhìn từ ~28° nên phình to quá mức. Ảnh gốc
   chụp bằng lens dài gần trực giao (mọi độ cao cùng góc nâng `viewElevationDeg`), nên FE lệch phép chiếu.

**Bất biến R46 (có test canh):**
1. `glb._decal_uv`: `outer_r_at_y` = bán kính mặt ngoài lớn nhất theo dải y (160 dải) tính từ **đỉnh
   THÂN** (bỏ component quai bằng `_handle_vertex_mask`). Đáy lòng chỉ nhận khi
   `normal.y > 0.55 & r < 0.94·outer_r_at_y & t < 0.62` → mặt loe của đế nằm TRÊN vỏ (r ≈ outer_r)
   nên trả về texture mặt ngoài (đen), lòng/đáy lòng vẫn swatch miệng. Test
   `test_foot_outer_slope_not_inner_swatch` (đỏ 77.8% → xanh 0.0%).
2. FE `CeramicCanvas3D.jsx`: `CAMERA_FOV = 8` + `FOV_DISTANCE_SCALE` giữ nguyên khung hình/giới hạn
   zoom/nhãn zoom (nhân `DEFAULT_DISTANCE`, `min/maxDistance` theo cùng hệ số); near/far 0.5/200.
   Phép chiếu gần trực giao như ảnh: miệng bình hiện cung ellipse, đế không còn bị nhìn chếch quá
   rộng. Cổng `FE/e2e/photo-camera.spec.js` đo sag đỉnh silhouette tại tâm ±0.8·nửa rộng:
   **đỏ FOV 38° sag = 0.0px (đỉnh phẳng) → xanh FOV 8° sag = 16.6px** (ngưỡng ≥12px).

**Bằng chứng:**
- Test đỏ trước sửa: `pytest -k foot_outer_slope` → 77.8% đỉnh đế trong swatch lòng (>2% FAIL).
- Test xanh sau sửa: `pytest -q scripts/test_vision.py` **32 passed** (`/tmp/opencode/r46_pytest.txt`).
- Cổng vision: `detail_check` 0 FAIL; `surface_check` 0 FAIL/24; `shape_truth` 0 FAIL/24;
  `fidelity` PASS; `golden24` 14 ok + 10 partial + 0 rejected; `outline_check` PASS
  (`/tmp/opencode/r46_*.txt`).
- Docker rebuilt `vision` + `fe`; sha256 host↔container khớp `glb.py`/`texture.py`/`pipeline.py`.
  Live API :8000: vase-006 H/D **1.929** watertight (elev 15°); vase-005 1.651 watertight normal;
  vase-001 1.342; mug-002 1.473; bowl-001 0.525.
- App :3000 (FE rebuild): `/tmp/opencode/r46_default_vase-006.png` — miệng bình mở rõ (cung
  ellipse + lòng vàng kem), đế đen bóng đúng màu, dáng khớp ảnh; `r46_default_vase-005.png`
  (miệng cốc hết phình), `vase-001`, `mug-002`, `vase-002` đều hiện miệng đúng.
- E2E: `photo-camera.spec.js` PASS; `photo-3d-real.spec.js` 24/24 PASS; `framing.spec.js`
  vase-001/mug-001 PASS (plate-001 front fail đã có sẵn với FOV 38° do thay đổi FE chưa commit
  của người dùng — reset không refit; không liên quan R46, không đụng/commit phần FE đó).

---

## R47. Vase-001 đỉnh vòm kín đúng dải rộng + cốc pile đúng tỉ lệ + texture theo biên subpixel + quai mịn

**Người dùng báo (sau R46):**
- "quai của ly này vẫn chưa mịn" — quai mug-001 sần/lồi lõm.
- "cây cốc này vẫn đang bị sai tỉ lệ" — cốc pile vase-005 trông lùn/mập hơn cốc trong ảnh.
- "cái này vẫn chưa mịn… như cái bình bị sai tỉ lệ" — vase-001 còn nhoè/vệt và đỉnh bị dựng thành vòng cổ nhỏ trên vai vòm (sai dáng, lùn ~5%).

**Nguyên nhân & bất biến R47:**
1. **Vase-001 (silhouette.py):** R43 coi mọi `top_fit["L"] >= 12` là "vai vòm" và giữ cả cung trên (`top_cap=0`)
   nhưng vẫn dựng miệng hở nhỏ 0.26R → vòng cổ lạ; đồng thời bề cao trừ nhầm bán kính điểm tiếp
   tuyến 0.9R (51.96px) thay vì bán kính đỉnh (15–16px) → H/D 1.348 (thiếu 4.8% so ảnh 1.448).
   - Phân biệt vai vòm vs cung ellipse vành rộng bằng tỉ số: cung vành rộng cao ≈ `R·sin e`
     (synthetic L/(R·sin e)=0.76–1.01); vai vòm bo dài ≈ 2 lần (vase-001 L=29 vs R·sin e=14.3
     → 2.02). `is_dome_shoulder = L>=12 and L >= 1.5·radius·sin_e`.
   - Vai vòm: `top_cap=0` + `solid_top=True` (đóng kín mặt trên bo, không khoét miệng hở nhỏ);
     `r_top_ref = max(arr[-1], arr[-2])` khi `k_top==0` → bề cao đúng. Vành rộng thật vẫn cắt
     cung như R34/R41.
   - Kết quả: H/D 1.429; chiếu ở 15.1° ra 1.452 vs mask 1.448 (+0.3% thay vì −4.8%);
     shape_truth rim_top5/10, widest_pos (1.9pp), IoU all PASS; synthetic test 10–30° PASS.
   - `test_lathe_inner_wall…`/`test_lathe_underside…` chuyển mẫu minh hoạ sang vase-004 (miệng
     mở) vì vase-001 từ nay là đỉnh vòm kín, không có lòng — ngưỡng giữ nguyên.
2. **Cốc pile vase-005 (shape_specs.py):** R44 để H/D 1.65 → mesh chiếu ở góc FE mặc định
   (0.24 rad) ra 1.814, trong khi cốc đơn trong ảnh đo trên mask 256px cao/rộng ≈ 1.87 (cốc trái)
   và 1.90 (cốc trước) → lùn/mập. `vase-tumbler` height 1.815 → **1.915** (H/D 1.742); chiếu ra
   **1.903**. Cổng mới `detail_check` mục 5 yêu cầu chiếu pile vase ∈ [1.84, 2.00].
3. **Texture lathe (texture.py):** R45b làm trơn Gauss σ=3.5% chiều cao cho biên L/R rồi lấy mẫu
   trên `rows_work` đã replicate pixel mép → nơi biên trơn lệch ra ngoài mask tạo dải màu phẳng
   (nhoè ngang) ở vai/hông vase-001. Thay bằng **giao mức alpha=0.5 dưới pixel** (nội suy tuyến
   tính giữa 2 pixel từ mask mềm nội suy) cho từng hàng, không làm trơn rộng/replicate; giữ nguyên
   phần còn lại của R45 (u=ff·(0.5+0.5 sinφ) khớp mép silhouette 3D).
4. **Quai cốc (mesh.py):** σ trường khoảng cách 1.8 → 2.0 mask px và Taubin 25 → 160 vòng (quai
   vẫn watertight, chi tiết silhouette `detail_check` giữ ≤0.32); độ nhám dihedral quai mug-001
   p95 5.82°→5.36°, mean 2.39°→2.30°; ảnh app quai tròn/mượt hơn, hết gợn cục.
5. **Cổng tỉ lệ chiếu mới (detail_check mục 4):** với mọi mẫu không phải pile, chiếu orthographic
   GLB ở đúng `viewElevationDeg` (FE) phải khớp H/W mask ảnh trong ±4% — trước R47 vase-001
   −4.8% FAIL; sau sửa +0.3% PASS (các mẫu khác lệch ≤2.2%).

**Bằng chứng (đỏ → xanh):**
- `detail_check.py` trước sửa: FAIL vase-001 −4.8%, vase-005 pile 1.814 (`r47_red_detail.txt`);
  sau sửa **0 FAIL**. `pytest` **34 passed** (`r47_done_pytest.txt`).
- Cổng: `surface_check` 0 FAIL/24; `shape_truth` 0 FAIL/24; `fidelity` PASS; `golden24`
  14 ok + 10 partial + 0 rejected; `outline_check` PASS (`r47_done_*.txt`).
- Docker rebuilt `vision`; sha256 host↔container khớp `glb.py`, `texture.py`, `pipeline.py`,
  `silhouette.py`, `mesh.py`, `shape_specs.py`.
- Live API :8000: vase-001 H/D **1.429** watertight; vase-005 **1.742** watertight; mug-001 0.580;
  vase-006 1.929; bowl-001 0.525.
- E2E: `photo-3d-real` 24/24 + `photo-camera` PASS (**25 passed**, `r47_e2e.txt`).
- Ảnh app :3000: `r46_default_vase-001.png` (vòm kín, không vòng cổ, dáng cao đúng ảnh, nét hơn),
  `r46_default_vase-005.png` (cốc cao đúng tỉ lệ), `r46_default_mug-001.png` (quai mượt).

---

## R48. Render + hình: quai ống trục-giữa có hạt men, lọc dị hướng texture, đỉnh vòm phẳng màu không xoắn

**Người dùng báo (sau R47):** đã rebuild chưa / vẫn thấy như cũ; quai mug-001 vẫn chưa mịn;
nghi ngờ "không phải do tính toán mà do render". Rà lại đúng là có cả hai phía:

**Bất biến R48:**
1. **Quai cốc (mesh.py + glb.py):** thay marching-cubes đùn mask 256px (bề mặt gợn theo biên
   mask) bằng **ống tròn sweep từ trục giữa**: skeletonize mask quai (upsample ×4, lọc gai mảnh
   DT <0.5 trung vị, chọn component chính, đường trục dài nhất), bán kính = distance-transform,
   làm trơn trục/bán kính theo chiều dài cung (σ≈2.0/1.8 mask px), nối 2 đầu vào thân bằng
   **Bezier tiếp tuyến liên tục** (đầu trong thân nằm ngang, lún sâu r+8px, bán kính ≥0.85 trung
   vị), resample + làm trơn nhẹ sau nối, 40 cạnh vòng. Fallback marching-cubes R43 khi silhouette
   tái tạo lệch mask (IoU<0.80 hoặc sai biên ngoài >0.22 — đúng mug-005).
   - UV quai: thay 1 texel phẳng bằng vùng men có hạt ở dải trái texture (u 0.03–0.16,
     v = 0.22+0.56·t theo chiều cao, tránh viền vàng v>.85) → std màu quai mug-001 0 → **9.16**.
   - `surface_check._alignment` loại đỉnh quai khỏi phép đo hoa văn thân (thân mới là mặt in);
     ngưỡng giữ nguyên.
2. **Render FE (CeramicCanvas3D.jsx):** `texture.anisotropy = renderer.getMaxAnisotropy()` cho
   map/normalMap/roughnessMap/metalnessMap của GLB — mặc định anisotropy=1 làm hoa văn mờ ở
   hông/mặt cong (trông "chưa mịn") dù texture nguồn nét. Đã rebuild lại `fe`.
3. **Texture (texture.py):** unsharp nhẹ (σ=1.1, gain 0.55) sau chuẩn hoá hàng để bù phóng
   2–4× từ ảnh 750px; pha mềm 3% hàng cực đỉnh về màu trung bình vùng đỉnh (hết xoắn tít ở cực
   của vòm lathe). `topL1` vase-001 1.1 (ngưỡng 15).
4. **Đỉnh vòm kín (glb.py `_decal_uv`):** vành/mặt trên cùng (`t>0.985 & normal.y>0.15`) dùng
   swatch men phẳng thay vì hoa văn bị UV dồn về điểm cực (vase-001 hết "cuộn quế" ở đỉnh);
   lòng/miệng vẫn swatch thật.
5. **Test mới:** `test_handle_is_smooth_tube_with_glaze_speckle` (quai watertight, std màu hạt ≥3,
   UV trong dải men trái).

**Bằng chứng:** `detail_check` 0 FAIL (handle mug-001 maxDiff 0.163, mug-003 0.080, mug-004 0.146,
mug-005 0.198, mug-006 0.133); `surface_check` 0 FAIL/24; `shape_truth` 0 FAIL/24; `fidelity` PASS;
`golden24` 14 ok + 10 partial + 0 rejected; `outline_check` PASS; `pytest` **35 passed**;
E2E `photo-3d-real` 24/24 + `photo-camera` PASS (**25 passed**). Docker rebuilt `vision` + `fe`
(compose restarted `api`); sha256 host↔container khớp 6 file vision. Live API :8000: vase-001
H/D 1.429; vase-005 1.742; mug-001 0.584; vase-006 1.929 — watertight. Ảnh app :3000:
`r46_default_mug-001.png` (quai ống tròn mượt có hạt men), `r46_default_vase-001.png` (đỉnh
liền phẳng màu, nét hơn), `r46_default_vase-005.png` (cốc đúng tỉ lệ).

---

## R49. Hình + texture + màu: miệng rộng vase-001, cốc pile đúng tỉ lệ/miệng, quai hết thắt cổ, màu Neutral

**Người dùng báo (sau R48):** vẫn thấy 3 vấn đề cũ (quai cốc chưa mịn; chiều cao + miệng bình hoa
vase-001 & pile vase-005); "màu sắc nếu fix không có vấn đề thì cứ fix nhẹ".

**Bất biến R49:**
1. **Silhouette vase miệng rộng (silhouette.py):**
   - Ngưỡng từ chối fit cung trên `max_r*1.0001` → `1.02`: vase-001 fit R=1.0077·maxR là cung
     ellipse thật (L=29); trước bị từ chối nên góc nâng rơi về legacy 14.3° → H/D 1.43, đỉnh bị
     dựng thành vòm hẹp. Nay e=**23.8°** (đúng cung ellipse), H/D **1.301**.
   - `is_dome_shoulder` dùng `top_fit["sin"]` và không xếp vành rộng `radius ≥ 0.70·maxR` là vai
     vòm kín → vase-001 hết "nắp lồng".
   - Vành rộng + cung dài `L≥12`: giữ đầu cung `top_cap = 0.42·L` làm vai bo; đỉnh 0.881R loe ra
     maxR, thành trong mở (13568 đỉnh hướng vào tâm), không `solidTop`.
2. **Pile vase-tumbler (shape_specs.py + detail_check.py):** height 1.915→**2.165** (H/D 1.970),
   thickness_ratio 0.105→**0.22** (lòng ≈77–81% đường kính ngoài, vành dày như ảnh). Bbox Voronoi
   MỘT cốc trong ảnh vase-005 là 39×84 px → tỉ lệ 2.154 (dải cũ [1.45,1.80] dựa số đo 1.90 sai
   của R47); `detail_check` mục 1 → [1.85,2.10], mục 5 bỏ hardcode [1.84,2.00], so trực tiếp
   `textureRegion.sizePx` ±4% như mục 4. Đo được H/D 1.970, chiếu FE 2.118 vs cốc ảnh 2.154 (−1.6%).
3. **Lòng/viền miệng pile (texture.py + main.py):** `estimate_pile_mouth_color` lấy median nhóm
   tối nhất (luma ≤ p15) của 15% hàng trên vùng MỘT vật (`tex_mask`), truyền `inner_color_override`
   khi `fromPile` → lòng/viền vase-005 [47,48,35] (luma 45), trước là xám nhạt [178,182,170] do
   `_opening_rows` bắt nhầm dải sáng đỉnh.
4. **Texture thân cốc có quai (texture.py + main.py):** `symmetric_body=True` khi mug có handle —
   mask thân cắt đối xứng quanh trục (bỏ phần quai nhô ra) trước row-normalize → hết vệt "khoét"
   cạnh quai trên thân. Test tổng hợp quai đỏ: 1378 px lọt vào → 0.
5. **Quai cốc (mesh.py):** kiểm tra tái tạo silhouette (IoU/prof_err) trên bán kính DT gốc TRƯỚC
   khi kẹp (kẹp làm mug-006 rơi oan 0.809→0.790 dù prof_err 0.073), rồi kẹp bán kính ống
   `[0.92,1.12]·median` + smooth, cắt đuôi skeleton mảnh `0.8r`, nối vào thân bằng Bezier tiếp
   tuyến từ điểm M (chôn ngang `r+10px`), resample + smooth + kẹp lại. p7/p93 bán kính: mug-001
   0.901, mug-003 0.869, mug-004 0.839, mug-006 0.823 (trước ~0.49 thắt cổ); mug-005 vẫn fallback
   có chủ đích (prof_err 0.318 > 0.22 do mask dị dạng). `last_radius_ratio` làm guard test.
6. **Màu FE (CeramicCanvas3D.jsx — 1 dòng):** `ReinhardToneMapping` → `NeutralToneMapping`
   (Khronos PBR Neutral) giữ men trắng/vàng đúng ảnh hơn; mean vùng trung tâm mug-001
   [188,187,183]→[208,206,200], vase-001 [157,164,134]→[183,194,144] (`color_cmp_*`).
7. **Test mới:** `test_wide_rim_vase_keeps_round_shoulder_and_open_top`,
   `test_pile_tumbler_mouth_is_narrow_and_dark`, `test_mug_body_texture_excludes_handle_root`,
   `test_handle_tube_radius_uniform_no_neck_at_roots`; cập nhật test pile dùng `textureRegion.sizePx`.

**Bằng chứng (đỏ → xanh):**
- `detail_check` 0 FAIL: vase-001 projected 1.430 vs ảnh 1.448 (−1.3%), top cliff 0.029; vase-005
  H/D 1.970 và projected 2.118 vs cốc ảnh 2.154 (−1.6%); handle maxDiff mug-001 0.163, mug-003
  0.089, mug-004 0.146, mug-005 0.198, mug-006 0.111 (≤0.32).
- `shape_truth` 0 FAIL/24: vase-001 rim5 **4.3pp ≤5** (trước 7.6pp), rim10 2.3, IoU 0.974, H/D
  chiếu khớp; `surface_check` 0 FAIL/24; `fidelity` PASS; `golden24` 14 ok + 10 partial + 0 rejected;
  `outline_check` PASS; `pytest` **39 passed**.
- E2E `photo-3d-real` 24/24 + `photo-camera` + `mug-handle`: **26 passed**. Docker rebuilt `vision`
  (build_r49_final) + `fe` (Neutral); sha256 host↔container khớp 5 file vision
  (main/mesh/shape_specs/silhouette/texture).
- Live API :8000: mug-001 H/D **0.584** watertight; vase-001 H/D **1.302** watertight, elev 23.6;
  vase-005 H/D **1.970** watertight (textureRegion 40×84 ở longEdge 256). Ảnh app :3000:
  `color_after_mug-001.png`, `color_after_vase-001.png`, `color_after_vase-005.png`,
  `cmp_r49b_*.png`, `mug_r49b_zoom.png`.

---

## R50. Hình + texture + FE: lòng bình có chiều sâu, cốc pile đúng tỉ lệ, nối cốc mượt, nắp có rãnh, quai đúng men, khung 3D đồng nhất

**Người dùng báo (6 ảnh):** (1–2) "mất cái miệng rồi bạn, mấy cái bình khác cũng bị như vậy";
(3) "còn cái bình này thì cao quá, không giống mẫu" (vase-005 pile); (4) "chỗ nối của mấy cái
cốc bị như này, và còn chưa được cong hoàn hảo lắm" (vết vân ngang quanh gốc quai + thân cốc);
(5) "mấy cái có nắp thì bị không có khía nên kỳ kỳ" (mug-003); (6) "để ý mấy cái bình đó thì
có cái to hơn mẫu nhưng cũng có cái nhỏ hơn mẫu" + "lớp men chỉnh lại nhé nó đang bị sai sai
kiểu nhìn như bị lỗi".

**Bất biến R50:**
1. **Lòng/miệng bình có chiều sâu (texture.py + glb.py):** swatch lòng là dải gradient một cột
   theo độ sâu (`factor = 1 − 0.22·depth^0.85`, u cố định trong swatch, v từ `depth_bottom 0.08`
   → `depth_top 0.92`), cùng sắc men/miệng nguồn. Thay bất biến R31 "lòng phẳng 1 màu" (lòng phẳng
   chính là thứ làm miệng giống nắp). Test mới
   `test_lathe_inner_wall_uses_depth_gradient_of_source_glaze_not_outer_stripe`: u nằm trọn trong
   swatch (span ≤0.02), residual so `k·glaze` p95 ≤12, k∈[0.74,1.03], biên độ p95−p5 ≥0.14,
   tương quan k~t ≥0.9 — vẫn cấm cột ảnh ngoài lọt vào lòng.
2. **Vase-005 pile đúng tỉ lệ một cốc (shape_specs.py + pile.py + detail_check.py):** R49 đo nhầm
   ô Voronoi 39×84 (gộp miệng cốc hàng sau) ra 2.154 → H/D 1.970, cao hơn cốc thật ~10%.
   `single_cup_aspect(mask)` đo cốc biên trái/phải (25% bề rộng mask mỗi rìa, không theo tên mẫu)
   = 1.744/1.814 → 1.779; `vase-tumbler` height 2.165→**1.760**, radius 0.55, thickness 0.22;
   dải pile vase (1.52,1.72); detail_check mục 5 so trực tiếp `single_cup_aspect` ±4%. Kết quả
   H/D **1.602**, chiếu FE **1.761** vs 1.779 (**−1.0%**).
3. **Chỗ nối cốc mượt + hết vân ngang gốc quai (archetype.py + silhouette.py + texture.py):**
   - vành cốc nối bằng Bezier bậc 3 tiếp tuyến cả nhánh trong/ngoài (`rim_segments` 8→14);
     `sample_curve` chuyển từ nội suy tuyến tính từng hàng sang PCHIP → hết gấp khúc ngang trên
     thân; test `test_mug_rim_join_is_tangent_smooth` (góc gãy ≤28°).
   - bán kính hàng cốc có quai lấy đúng phía THÂN SẠCH (ngược hướng quai), ngưỡng lệch
     `min(ASYM_RATIO, 0.02)` cho cốc: hết nhảy bán kính giữa phía quai/thân; độ gồ ghề bậc 2
     r/R: mug-001 0.00059→0.00035, mug-004 0.00097→0.00062, mug-006 0.00119→0.00061.
   - texture thân cốc `symmetric_body`: mask đối xứng quanh trục theo bán kính sạch đã lọc Gauss
     dọc; dải ngoài phía QUAI được gương từ phía sạch; sửa nhầm phía R50b (gương nhầm lên phía
     sạch → vệt gốc quai còn nguyên): gương kín 22% ngoài cùng (`d/ch ≥ 0.78`, chuyển 0.64–0.78),
     replicate pixel sạch ngoài mask. Test tổng hợp
     `test_mug_handle_root_mirrors_clean_side_on_handle_side` cho cả quai phải/trái (đã kiểm đỏ
     khi đảo phía gương, xanh sau sửa).
4. **Nắp mug-003 có rãnh + chi tiết ảnh (archetype.py + glb.py + main.py + silhouette.py):**
   `solidTop` không gán swatch lòng nữa; mặt trên nắp chiếu planar ngang theo x vào ảnh (giữ viền
   nâu/núm), vẫn dùng phép chiếu S cho v; profile nắp lấy mẫu dày gấp đôi + khoét rãnh Gauss dưới
   mép nắp (`groove_y = y_peak − 0.030·H`, `σ = 0.016·H`, dip 3.5%). Test
   `test_solid_top_lid_uses_photo_projection_not_flat_swatch` (u span ≥0.35, std RGB ≥12, núm
   R−B ≥20) và `test_lid_profile_has_groove_under_lid_edge` (drop ≥2%).
5. **Quai cốc dùng đúng men quai từ ảnh (texture.py + main.py + glb.py):** R48 lấy men thân dải
   trái (u 0.03–0.16) nên quai vàng kim mug-004/005/006 thành trắng nhựa. `build_handle_swatch`
   cắt vùng quai (mask ngoài bán kính thân, phía quai) thành swatch 16×96 theo độ cao;
   `build_lathe_texture` đặt swatch ở biên phải (u 0.78–0.88, trái swatch lòng), `apply_texture`
   nhận `handle_uv` để map quai vào đó. Test `test_handle_swatch_keeps_real_handle_color`:
   median R−B quai mug-004 ≥40 (đo 84) vs mug-001 ≤20 (đo 4), std ≥3 cả hai; cập nhật
   `test_handle_is_smooth_tube_with_glaze_speckle` (UV quai trong swatch 0.78–0.88).
6. **FE khung 3D cùng tỉ lệ mẫu (CeramicCanvas3D.jsx — computeFitDistance):** fit riêng từng trục
   (ngang/dọc) làm bình cao chiếm ~1.03–1.07 cạnh ngắn canvas còn bình rộng ~0.95 → so ảnh mẫu
   (mọi vật max = 0.656 khung vuông) có cái to hơn/cái nhỏ hơn. Fit theo
   `max(lateralX, lateralY) / (tanV·min(aspect,1)·0.73)` trong khung vuông tham chiếu: mọi mô hình
   chiếm cùng 0.73 cạnh ngắn canvas (R50d nâng từ 0.70; lý do + số đo ở R50d). Test E2E mới trong
   `framing.spec.js` (vase-001 cao vs vase-002 rộng: max pixel/cạnh ngắn ∈ [0.62,0.82], lệch hai
   mẫu <1.10×).
7. **FE lớp men ảnh không còn nhựa ướt/bạc trắng (CeramicCanvas3D.jsx):**
   `computePhotoGlazeSurface(bakedR)` cho GLB ảnh: `roughness = clamp(bakedR, 0, 1)`,
   `gloss = clamp((0.55 − roughness)/0.5, 0, 1)`, `specularIntensity = clamp(1 − 1.125·gloss, 0.05, 1)`
   (roughness 0.15 → 0.10; roughness ≥0.55 → 1.0), clearcoat `0.10·gloss`, clearcoatRoughness
   `0.30 + roughness·0.45`, envMapIntensity `0.10 + 0.05·gloss`, sheen `0.01·gloss`;
   `upgradeToPhysicalMaterial` copy `specularIntensity` từ nguồn (mặc định 1.0); `mat.specularIntensity`
   gán ở 3 nơi (glazeOverride ~1437, baked ~1450, GLTFLoader load ~2035); `normalScale` 0.55 cho
   normalMap ảnh. Root cause bạc trắng plate-001: three r173 dùng `scene.environmentIntensity` thay cho
   `material.envMapIntensity` khi `material.envMap === null` + `scene.environment !== null`
   (`WebGLRenderer.js:2114-2116`) → envMapIntensity 0.10–0.15 là no-op; nguồn sáng chính là IBL
   RoomEnvironment (environmentIntensity=0: pixel tâm 217→17), phản xạ gương trên men phẳng r=0.15
   hướng camera; `specularIntensity=0` hết bạc [133,175,209], còn clearcoat/sheen/metalness/envMapIntensity
   không đổi pixel. Số đo A2: plate-001 core shrink 0.30 whiteFrac **1.0000→0.0000**, lumaStd
   **1.45→19.63**, contrast 3.70→51.18, meanLuma 229.4→164.4; vase-001 meanAbs 1.140, mug-004 meanAbs
   1.076, plate-002 (rough 0.6) không đổi; slider GLB plate-001 r 0.05/0.15/0.40/0.55 →
   specInt 0.05/0.10/0.6625/1.0, không nấc nào chết — chi tiết + test E2E washout ở R50d.

**Bằng chứng (đỏ → xanh; ghi nhận R50 gốc — số cuối R50d xem mục R50d bên dưới):**
- `pytest` **44 passed** (từ 42 test + 2 test mới/đổi R50c); `detail_check` 0 FAIL (vase-005 H/D
  1.602, proj 1.761 vs 1.779 −1.0%; handle maxDiff mug-001 0.163, mug-003 0.082, mug-004 0.150,
  mug-005 0.150, mug-006 0.111); `shape_truth` 0 FAIL/24; `surface_check` 0 FAIL/24; `fidelity`
  PASS; `golden24` 14 ok + 10 partial + 0 rejected; `outline_check` PASS.
- Docker rebuilt `vision` + `fe`; sha256 host↔container khớp 8 file vision
  (main/texture/glb/silhouette/archetype/pile/shape_specs/pipeline). Live API :8000: vase-001 H/D
  1.302 watertight (inner 14080 đỉnh, gradient lòng 139..176), vase-002 0.937 (inner 11264),
  vase-006 1.929; vase-005 partial H/D 1.602 watertight; mug-001 0.584 watertight (handle R−B 4),
  mug-004 0.918 watertight (handle R−B 85), mug-003 1.035.
- Ảnh app :3000 sau rebuild: `r50b_vase-001.png`, `r50b_vase-003.png`, `r50b_vase-004.png`,
  `r50b_vase-002.png`, `r50b_vase-006.png` (miệng mở có chiều sâu, khung đồng nhất, men dịu),
  `r50b_vase-005.png` (cốc thấp đúng mẫu), `r50b_mug-001.png` (hết vệt ngang gốc quai),
  `r50b_mug-003.png` (nắp có rãnh/mặt ảnh/núm nâu), `r50b_mug-004.png` (quai vàng kim),
  `r50b_mug-005.png`, `r50b_mug-006.png`.

---

## R50d. Lá `plate-leaf`: plan = silhouette ảnh (không deproject ellipse), texture planar-top phủ đúng bbox lá (hết lẫn lá đồng), phân loại scalloped bền vững host/live, material hết bạc trắng (specularIntensity), khung FE 0.73

**Vấn đề người dùng báo:** plate-001 (đĩa lá) nhìn từ trên bị bạc trắng mặt trong và hình lá bị kéo dài 2:1;
texture lá xanh còn lẫn vệt màu lá đồng bên cạnh; khung 3D các mẫu chưa đồng nhất.

**Bất biến R50d:**
1. **`plate-leaf` KHÔNG deproject ellipse (outline.py + pipeline.py + main.py):** hình lá dài SẴN nên
   ellipse aspect không phân biệt được độ dài lá với phối cảnh. `outline.plan_outline(mask,
   deproject=False)` giữ `stretch_y=1` (`deprojected=False`, `elevationDeg=90`); pipeline
   `dish_outline_with_family` vẫn phân loại lá trên outline deproject (ngưỡng R13b) nhưng dùng lại
   silhouette ảnh `plan_outline(mask, deproject=False)` cho hình học, `families_elevation` trả
   `90.0` nên `viewElevationDeg=90`. Plan = silhouette ảnh nhìn từ trên. Test mới
   `test_leaf_plate_plan_matches_silhouette_not_ellipse_stretched`: mesh plan aspect khớp mask bbox
   ±5% (đo plate-001: projected H/W **1.341** vs ảnh **1.338** = **+0.2%** trong `detail_check` ±4%;
   mesh extents **2.360×3.176** → z/x **1.346** vs mask aspect **1.359** = −1.0%, trong ±5%).
2. **Texture planar-top phủ đúng bbox lá, `theta=0` (main.py):** `main._plate_plan` cho `plate-leaf`
   lấy bbox (`metrics.plateLeafBBox`, fallback bbox mask) trả `(cx/w, cy/w, a/w, b/w, 0.0)` —
   không xoay/kéo theo ellipse fit 1.49×. Test trên khẳng định `theta=0` (≤1e-6) và texture plan
   aspect lệch silhouette ≤3%. plate-001 `uvMode="planar-top"`.
3. **`outline_check`/`direct_top_compare` dùng tham chiếu raw cho lá, CÙNG ngưỡng:**
   `outline_check.compare` và `photo_top_radial`/`direct_top_compare` truyền
   `deproject = family != "plate-leaf"` (lá dùng silhouette ảnh, không kéo ellipse), giữ nguyên
   ngưỡng `MAX_MEAN_ERR=0.020`, `MAX_PEAK_ERR=0.060` — không nới ngưỡng. Đo plate-001:
   mean **0.005**, peak **0.027**; top0 **0.0048**, tPeak **0.027** tại +0°.
4. **FE framing R50d (CeramicCanvas3D.jsx):** `PHOTO_FILL` **0.70→0.73**. Lý do: canvas 768×900
   (dọc) nên cạnh dài của lá nằm dọc canvas, `maxRatio = PHOTO_FILL·768/900`; 0.70 chỉ đạt
   **0.579 < 0.58** (FAIL ngưỡng E2E), 0.73 đạt **0.603** đo thật. Bằng chứng
   `/tmp/opencode/r50g_framing_all.txt`: **4/4 PASS** — vase-001 front/rot90 **0.650/0.650**,
   mug-001 **0.810/0.810**, plate-001 front **0.603** (log `r50g_plate_mat2.txt`: 0.602) / rot90
   **0.720**, margins mọi mẫu **≥0.095**. R50 shared: vase-001 **0.762** vs vase-002 **0.793**,
   spread **1.041 < 1.10**, cả hai trong **[0.62, 0.82]**. Chạy lại cuối trên code hoàn chỉnh
   (`/tmp/opencode/r50d_final_framing.txt`, 4/4 PASS): vase-001 0.650, mug-001 0.810, plate-001
   front **0.604** / rot90 **0.720** (minMargin 0.135/0.193), vase-001 0.762 vs vase-002 0.793
   spread 1.041; `front.core` plate-001 whiteFrac **0**, lumaStd **19.69**, contrast 51.21,
   meanLuma 164.2.
5. **Texture planar không lẫn vật kề — hết sliver lá đồng (texture.py):** mask watershed plate-001
   (256px, 3972 px) dính **92 px** lá đồng (`x=147..152, y=117..147`) → texture 1024 có **7709 px
   nâu** (khối lớn **7582 px**). Fix generic `_strip_neighbor_bleed(rgba, mask, chroma_min=0.18,
   ring_px=2)` gọi trong `build_texture` nhánh `plan is not None` **trước resize**: chỉ lọc thành
   phần lệch sắc độ mạnh so với men chủ đạo, chạm biên mask, phía ngoài mask sát nó là vật màu khác
   nền và trùng sắc độ; giữ viền/hoa văn thật cạnh nền. Kết quả texture plate-001 local/live:
   brown px **7709→10** (khối lớn **7582→8 px**, còn lại viền vàng thật), mask lọc 92 px, men xanh
   **97.8%→99.3%**; plate-002..006 bị lọc **0 px**. Test mới
   `test_planar_mask_filter_strips_neighbor_bleed_but_keeps_own_rim` và
   `test_leaf_plate_texture_has_no_neighbor_leaf_bleed`.
6. **Phân loại `plate-scalloped` bền vững host/live (families/__init__.py):** live plate-004 có
   **k6=0.0097 < 0.010** (ngưỡng tuyệt đối cũ) dù k6 vẫn là harmonic trội (k2=0.0061, k5=0.0044) →
   bị xếp nhầm `plate-round`, projected aspect lệch **+8.28% > 4%**; host mask lệch 13 px cho
   k6=0.0101 nên test host che lỗi. Sửa `SCALLOP_MIN_K6 = 0.008` + `_k6_is_dominant()` (k6 ≥ mọi
   harmonic khác): scalloped ⇔ `k6 ≥ 0.008 and _k6_is_dominant`; giữ thứ tự leaf→square→scalloped→
   round. Bằng số: round plate-005 k2 trội **0.0192–0.0204**, k6 **0.0010–0.0013** (cách sàn ~6×);
   scallop plate-002/004/006 k6 **0.0097–0.0127** trội; case k6=0.0110>0.010 nhưng k2=0.0192 vẫn
   phải `plate-round` (chứng minh không phải chỉ hạ ngưỡng). Test mới
   `test_dish_family_requires_dominant_k6_at_live_boundary` (`test_vision.py:212`); live sau sửa
   plate-004 là `plate-scalloped`, watertight, extents **[2.56673, 0.39, 2.60355]**, H/D **0.1498**,
   projected err **+1.50%**; các đĩa khác giữ nguyên nhãn (`r50d_C_fix_live_check.txt`).
7. **Material plate-001 hết bạc trắng — giảm `specularIntensity`, giữ roughness
   (CeramicCanvas3D.jsx + framing.spec.js):** root cause đã chứng minh: three r173 `WebGLRenderer`
   dùng `scene.environmentIntensity` thay cho `material.envMapIntensity` khi `material.envMap === null`
   và `scene.environment !== null` (`node_modules/three/src/renderers/WebGLRenderer.js:2114-2116`) →
   `envMapIntensity` 0.10–0.15 trong `computePhotoGlazeSurface` là **no-op** (ghi chú để sau này không
   hiểu nhầm tác dụng của envMapIntensity; nó không phải nguyên nhân đã sửa). Nguồn sáng chính là IBL
   RoomEnvironment (`environmentIntensity=0`: pixel tâm 217→17), phản xạ gương trên men phẳng roughness
   0.15 hướng camera; `specularIntensity=0` hết bạc [133,175,209], còn clearcoat/sheen/metalness/
   envMapIntensity không đổi pixel. Fix: giữ `roughness = raw` (clamp 0..1, bỏ sàn 0.40),
   `gloss = clamp((0.55 − roughness)/0.5, 0, 1)`, thêm
   `specularIntensity = clamp(1 − 1.125·gloss, 0.05, 1)` (roughness 0.15 → 0.10; roughness ≥0.55 →
   1.0); clearcoat `0.10·gloss`, clearcoatRoughness `0.30 + roughness·0.45`, envMapIntensity
   `0.10 + 0.05·gloss`, sheen `0.01·gloss`; `upgradeToPhysicalMaterial` copy `specularIntensity` từ
   material nguồn mặc định 1.0 (~dòng 265-267); gán `mat.specularIntensity` tại 3 nơi: glazeOverride
   (~1437), baked (~1450), GLTFLoader load (~2035). Giảm F0 dielectric giữ Fresnel góc xiên highlight
   viền, không đổi roughness semantics/slider.
   - **Số đo A2** (cùng pose; `/tmp/opencode/r50d_A2_compare.txt`, ảnh `r50d_A2_*`): plate-001 disk
     40×40 trước avg **[219.6, 232.3, 246.1]**, min>200 **100%**, luma>230 **671** → sau avg
     **[139.3, 170.4, 199.5]**, min>200 **0%**, luma>230 **0**. Core metric (shrink 0.30): trước
     whiteFrac **1.0000**, lumaStd **1.45**, contrast **3.70**, meanLuma **229.4** → sau whiteFrac
     **0.0000**, lumaStd **19.63**, contrast **51.18**, meanLuma **164.4**. vase-001 mean
     [196.5, 197.3, 176.0]→[195.1, 196.5, 173.4] (meanAbs **1.140**); mug-004 mean
     [195.7, 188.8, 179.7]→[194.7, 187.7, 178.2] (meanAbs **1.076**); plate-002 (rough 0.6, gloss 0)
     không đổi.
   - **Slider GLB plate-001** (`glazeOverride=true`): r 0.05/0.15/0.40/0.55 → specInt
     **0.05/0.10/0.6625/1.0**; changed px: 0.05→0.15 **60,548**; 0.15→0.40 **143,507**;
     0.40→0.55 **135,223** (không nấc nào chết).
   - **Test E2E washout** trong `FE/e2e/framing.spec.js`: `measurePlateCore` (~dòng 383–439) đo vùng lõi
     40% giữa bbox silhouette front (co 30% mỗi phía), gọi cho plate-001 sau front (~dòng 500–502),
     assert `whiteFrac(min(r,g,b)>200) < 0.10` và `lumaStd > 6` (~dòng 581–589); log `[framing]` cuối có
     trường `front.core`. Đỏ→xanh: `/tmp/opencode/r50d_A2_test_red.txt` (whiteFrac **1.0**, lumaStd
     **1.45** FAIL) → `/tmp/opencode/r50d_A2_test_green.txt` (whiteFrac **0.0**, lumaStd **19.63** PASS).

**Bằng chứng cổng (code cuối sau A, lead verify):**
- `pytest`: **48 passed** (53 warnings, 194.70s) — `/tmp/opencode/r50d_lead_pytest.txt` (trước C:
  47 passed `/tmp/opencode/r50d_B_pytest.txt`; trước B: 45 passed `/tmp/opencode/r50g_pytest_local.txt`).
- **B đỏ→xanh:** `/tmp/opencode/r50d_B_test_red.txt` (2 failed: `test_planar_mask_filter...`,
  `test_leaf_plate_texture...`; plate-001 còn 7709 px nâu) → `/tmp/opencode/r50d_B_test_green.txt`
  (2 passed, 45 deselected in 4.60s); live texture sau fix brown total **10 px**, largest
  component **8 px**, blueShare **0.9929** (`r50d_B_live_check.txt`).
- **C đỏ→xanh:** `/tmp/opencode/r50d_C_fix_red.txt` (1 failed: `test_dish_family_requires_dominant_k6_at_live_boundary`,
  live plate-004 trả `plate-round`; 47 passed) → `/tmp/opencode/r50d_C_fix_pytest.txt` (**48 passed**).
- **6 cổng lead final** (`/tmp/opencode/r50d_lead_{detail_check,shape_truth,surface_check,fidelity,golden24,outline_check}.txt`,
  repo root, exit 0, **0 FAIL**): `detail_check` PASS 0 FAIL (plate-001 projected H/W 1.341 vs 1.338
  +0.2%; plate-004 **0.581 vs 0.572 +1.5%** ≤4%; vase-005 pile H/D 1.602; handles PASS);
  `shape_truth` **PASS 0 FAIL/24**; `surface_check` **PASS 0 FAIL/24**; `fidelity` **PASS 0 lỗi**
  (plate-001 IoU **0.963**, aspErr **0.0%**, mesh H/D **0.131**); `golden24` **14 ok + 10 partial +
  0 rejected**; `outline_check` **PASS** mọi đĩa (plate-001 mean 0.005 / peak 0.027 / top0 0.0048 /
  tPeak 0.027 tại +0°). (C-fix logs trước đó: `/tmp/opencode/r50d_C_fix_*` vẫn PASS.)
- **Audit 24 live API final:** `/tmp/opencode/r50d_audit24_report.md` + `/tmp/opencode/r50d_audit24/summary.json`
  (log `/tmp/opencode/r50d_lead_audit.log`) → **14 ok + 10 partial + 0 rejected**, watertight **24/24**,
  đúng type/family **24/24**, **0 flag**; plate-001 −0.99%, plate-004 +1.50% `plate-scalloped`
  (trước fix `plate-round` +8.28% → +1.50%); report chi tiết `/tmp/opencode/r50d_C_fix_report.md`.
- **Rebuild final:** `vision` + `fe` healthy; sha256 host↔container khớp; bundle FE
  `index-B2slc_AB.js` có `specularIntensity:1-1.125*e`; grep sạch `__ceramicDebug`/`__ceramicSetMat`;
  `git diff --check` sạch.

**E2E final (subagent E + lead, code cuối, log `/tmp/opencode/r50d_final_*.txt`):**
- **12/12 suite, 76/76 test PASS, exit 0** (chạy tuần tự trên `E2E_PORT=3300`; lưu ý API `:8000`
  allowlist CORS origin 3300 — chạy browser ở port khác như 3320 bị chặn fetch vision, log lỗi
  `/tmp/opencode/r50d_final_port3320_cors/`, không phải lỗi sản phẩm trên app :3000):
  `framing` **4/4** (786s, `/tmp/opencode/r50d_final_framing.txt`), `sidebar-controls` **7/7**
  (691s), `studio` **7/7** (375s), `photo-camera` **1/1** (40s, `sag=12.0px` ≥12),
  `vase001-controls` **1/1** (94s), `render-fidelity` **3/3**, `photo-objects` **5/5**,
  `shape-accuracy` **2/2**, `mug-handle` **1/1**, `photo-3d-real` **24/24**, `gallery` **4/4**,
  `parser-accuracy` **17/17**.
- `framing.spec.js` mới PASS cả assertion chống bạc trắng: plate-001 `front.core.whiteFrac=0`
  (<0.10), `lumaStd=19.69` (>6), `lumaContrast=51.21`, `meanLuma=164.2`; front 0.604 / rot90 0.720;
  vase-001 0.650; mug-001 0.810; shared vase-001 0.762 vs vase-002 0.793 spread 1.041 <1.10.
- **App thật `:3000` sau rebuild `fe` final (lead):** `/tmp/opencode/r50d_lead_app3000.log` +
  ảnh `r50d_lead_app3000_{plate-001,plate-004,vase-001,mug-004}.png`: cả 4 mẫu `isGlb=true`,
  `hasBody=true`; plate-001 elev 88.18°, material `roughness=0.15` (không bị clamp — slider giữ
  đúng), clearcoat 0.08, core80 whiteFrac **0**, lumaStd **18.40**, meanLuma 165.2; plate-004 elev
  34°, roughness 0.6, clearcoat 0 (scalloped H/D 0.15); vase-001 elev 23.6°, mug-004 elev 3.7°,
  quai vàng kim/hoa văn rõ.
