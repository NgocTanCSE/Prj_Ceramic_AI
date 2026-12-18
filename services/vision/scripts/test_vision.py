import base64
import io
import math
import os
import sys

import cv2
import numpy as np
import trimesh
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import archetype, main, mesh as mesh_mod, silhouette

SAMPLES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "..", "..",
                       "FE", "src", "data", "processed")


def _synthetic_mask(anchors, true_aspect, model_type, elevation_deg, size=256):
    """Silhouette của vật biết trước H/D, chụp ở góc nâng cho trước.

    Dùng chính `archetype` + `mesh.build_mesh` của sản phẩm để hình chiếu có cùng
    phép chiếu trực giao `y' = y·cos e − z·sin e` với `fidelity.py`.
    """
    radius = 0.5
    height = true_aspect * 2.0 * radius
    spec = archetype.PROFILE_SPEC[model_type]
    xs = [a[0] for a in anchors]
    rs = [a[1] for a in anchors]
    outer = [{"y": (i / 128.0) * height,
              "r": float(np.interp(i / 128.0, xs, rs)) * radius}
             for i in range(129)]
    closed = archetype.build_closed_profile_from_outer(outer, {
        "model_type": model_type, "height": height, "max_radius": radius,
        "thickness_ratio": spec["thickness_ratio"], "foot_ratio": spec["foot_ratio"],
        "foot_height_ratio": spec["foot_height_ratio"],
        "rim_round_ratio": spec["rim_round_ratio"],
        "outer_samples": 128, "rim_segments": 12,
    })
    points = [{"x": round(p["x"], 5), "y": round(p["y"] - height / 2.0, 5)}
              for p in closed["points"]]
    mesh = mesh_mod.build_mesh(points, {"k": 0, "amplitude": 0, "phase": 0,
                                        "source": "none", "harmonics": []}, [], model_type)
    v = mesh.vertices
    e = math.radians(elevation_deg)
    pts = np.stack([v[:, 0], v[:, 1] * math.cos(e) - v[:, 2] * math.sin(e)], axis=1)
    lo, hi = pts.min(0), pts.max(0)
    span = np.maximum(hi - lo, 1e-9)
    canvas = 512
    margin = 30
    scale = (canvas - 2 * margin) / span.max()
    norm = (pts - lo) * scale + margin
    norm[:, 1] = (canvas - 1) - norm[:, 1]
    img = Image.new("L", (canvas, canvas), 0)
    draw = ImageDraw.Draw(img)
    for tri in norm[mesh.faces]:
        draw.polygon([tuple(map(float, p)) for p in tri], fill=255)
    return (np.asarray(img.resize((size, size), Image.BILINEAR)) > 127).astype(np.uint8)


def test_elevation_arc_fit_recovers_angle_and_height_on_synthetic():
    """Góc nâng đo từ CUNG ELLIPSE MIỆNG phải đo được trên hình tổng hợp có đáp án.

    R7d: phép đo cũ (chỗ biên "thôi nở") đọc thấp hơn thật: trụ e=30° đo ra
    13.0° và bù thiếu ½ hệ số hình chiếu → H/D phóng +17%. Hình tổng hợp dựng
    bằng chính archetype + mesh của sản phẩm nên đáp án biết chắc: e và H/D.
    """
    cases = [
        ("cyl", [(0.0, 1.0), (1.0, 1.0)], 1.0, "mug"),
        ("vase-001", [(0.0, 0.25), (0.25, 0.45), (0.5, 0.9),
                      (0.75, 1.0), (1.0, 0.99)], 1.304, "vase"),
    ]
    for name, anchors, true_aspect, mt in cases:
        for e_true in (10, 20, 30):
            mask = _synthetic_mask(anchors, true_aspect, mt, e_true)
            box = silhouette.bbox_of(mask)
            profile = silhouette.measure_profile(mask, box, mt)
            est = silhouette._rim_ellipse_elevation(mask)
            assert est is not None, f"{name} e={e_true}: không đo được góc nâng"
            err_deg = abs(math.degrees(est) - e_true)
            assert err_deg <= 2.0, (
                f"{name} e={e_true}: đo {math.degrees(est):.1f}°, lệch {err_deg:.1f}°"
            )
            prod_est = silhouette.estimate_view_elevation(profile, mt, mask)
            assert prod_est is not None, f"{name} e={e_true}: estimate trả None"
            lathe = silhouette.extract_lathe_profile(mask, box, mt, elevation=prod_est)
            got = lathe["meta"]["heightUnits"] / (2.0 * lathe["meta"]["maxRadius"])
            err_hd = abs(got / true_aspect - 1.0)
            assert err_hd <= 0.03, (
                f"{name} e={e_true}: H/D {got:.3f} so với thật {true_aspect:.3f} "
                f"(lệch {err_hd * 100:.1f}%)"
            )


def rasterize(vertices, faces, size=256):
    grid = np.zeros((size, size), dtype=bool)
    xy = vertices[:, [0, 1]]
    lo = xy.min(axis=0)
    hi = xy.max(axis=0)
    span = np.maximum(hi - lo, 1e-9)
    scale = (size - 1) / float(span.max())
    norm = (xy - lo) * scale
    norm[:, 0] += (size - 1 - span[0] * scale) / 2.0
    norm[:, 1] += (size - 1 - span[1] * scale) / 2.0
    norm[:, 1] = (size - 1) - norm[:, 1]
    tris = norm[faces]
    for tri in tris:
        x0 = int(max(0, np.floor(tri[:, 0].min())))
        x1 = int(min(size - 1, np.ceil(tri[:, 0].max())))
        y0 = int(max(0, np.floor(tri[:, 1].min())))
        y1 = int(min(size - 1, np.ceil(tri[:, 1].max())))
        if x1 < x0 or y1 < y0:
            continue
        (ax, ay), (bx, by), (cx, cy) = tri
        denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(denom) < 1e-12:
            continue
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                w1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / denom
                w2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / denom
                w3 = 1.0 - w1 - w2
                if w1 >= -1e-6 and w2 >= -1e-6 and w3 >= -1e-6:
                    grid[y, x] = True
    return grid


def fit_mask(mask, size=256):
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return np.zeros((size, size), dtype=bool)
    crop = mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1].astype(bool)
    h, w = crop.shape
    scale = (size - 1) / max(h, w)
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    ys2 = (np.arange(nh) / scale).astype(int).clip(0, h - 1)
    xs2 = (np.arange(nw) / scale).astype(int).clip(0, w - 1)
    small = crop[np.ix_(ys2, xs2)]
    out = np.zeros((size, size), dtype=bool)
    oy = (size - nh) // 2
    ox = (size - nw) // 2
    out[oy:oy + nh, ox:ox + nw] = small
    return out


def front_iou(result):
    scene = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(result["glbBase64"])),
        file_type="glb",
        force="mesh",
    )
    mesh_sil = rasterize(scene.vertices, scene.faces)
    from PIL import Image

    mask = np.asarray(Image.open(io.BytesIO(base64.b64decode(
        result["maskPng"].split(",", 1)[1])))) > 128
    photo_sil = fit_mask(mask)
    union = (mesh_sil | photo_sil).sum()
    return float((mesh_sil & photo_sil).sum() / union) if union else 0.0


def test_lathe_follows_photo_mask():
    raw = open(os.path.join(SAMPLES, "pottery-vase-006.png"), "rb").read()
    result = main._process(raw, "pottery-vase-006")
    assert result["status"] == "ok", result["status"]
    assert result["modelType"] == "vase", result["modelType"]
    assert result["mesh"]["watertight"] is True
    iou = front_iou(result)
    assert iou >= 0.85, f"front silhouette IoU {iou:.3f} < 0.85"


def test_bowl_rim_stays_the_widest_part():
    raw = open(os.path.join(SAMPLES, "pottery-bowl-004.png"), "rb").read()
    result = main._process(raw, "pottery-bowl-004",
                           options=main.Options(wantGlb=False, wantProfile=True))
    assert result["modelType"] == "bowl", result["modelType"]
    profile = result["outerProfile"]
    assert profile, "bowl build should expose its outer profile"
    radii = np.asarray([p["r"] for p in profile], dtype=float)
    rim = float(radii[-max(2, len(radii) // 10):].mean())
    assert rim >= 0.85 * radii.max(), f"bowl rim pinched to {rim / radii.max():.2f} of max"


def test_top_down_plate_is_partial_with_measured_rim():
    raw = open(os.path.join(SAMPLES, "pottery-plate-003.png"), "rb").read()
    result = main._process(raw, "pottery-plate-003")
    assert result["status"] == "partial", result["status"]
    # Đĩa PHẲNG dựng từ đường viền MẶT BẰNG đo trên ảnh (`rim: 'outline'`), không
    # còn từ 4 hài Fourier (`measured`) — cách cũ làm mọi đĩa ra tròn.
    assert result["shapeSource"] == {"rim": "outline", "section": "reference"}, result["shapeSource"]
    assert result["family"] == "plate-square", result["family"]
    outline = result["planOutline"]
    assert outline and outline["amplitude"] >= 0.03, outline and outline["amplitude"]
    assert result["uvMode"] == "planar-top", result["uvMode"]
    assert result["mesh"]["watertight"] is True


def test_flower_plate_reports_measured_petals():
    raw = open(os.path.join(SAMPLES, "pottery-plate-004.png"), "rb").read()
    result = main._process(raw, "pottery-plate-004")
    assert result["status"] == "partial", result["status"]
    # Đĩa mép sóng: đường viền đo được phải có hài bậc 6 (6 thuỳ), và hình dạng
    # phải được lấy từ outline chứ không bị làm tròn.
    outline = result["planOutline"]
    assert outline["harmonics"]["k6"] >= 0.008, outline["harmonics"]
    assert result["family"] == "plate-scalloped", result["family"]
    assert result["shapeSource"]["rim"] == "outline", result["shapeSource"]


def test_noise_amplitude_is_not_reported_as_petals():
    from app import pipeline

    raw = open(os.path.join(SAMPLES, "pottery-plate-005.png"), "rb").read()
    result = main._process(raw, "pottery-plate-005")
    assert result["status"] == "partial", result["status"]
    # R28: đĩa tròn không có họa tiết vành ⇒ modulation phải là `none`.
    assert result["modulation"]["source"] == "none", result["modulation"]

    canvas = np.zeros((256, 256), np.uint8)
    cv2.ellipse(canvas, (128, 128), (90, 70), 12, 0, 360, 255, -1)
    ellipse = (canvas > 127).astype(np.uint8)
    mod = pipeline.estimate_modulation(ellipse)
    assert mod["source"] == "none", mod


def test_plate_modulation_measures_scalloped_and_square_outline():
    """R28: `estimate_modulation` phải được GỌI trong `analyze` cho đĩa — không
    phải dead code. Trước đây `analyze` trả literal `source: none` nên mọi đĩa
    mất thông tin múi đã đo được (plate-003 vuông k=4, plate-002/004/006 sóng
    k=6), trong khi MỌI cổng khác vẫn xanh.
    """
    expected = {
        "plate-003": (4, 0.030, 0.080),
        "plate-002": (6, 0.010, 0.080),
        "plate-004": (6, 0.010, 0.080),
        "plate-006": (6, 0.010, 0.080),
    }
    for name, (k, lo, hi) in expected.items():
        raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
        result = main._process(raw, "pottery-" + name, options=main.Options(autoIsolate=True))
        mod = result["modulation"]
        assert mod["source"] == "measured", (name, mod)
        assert mod["k"] == k, (name, mod)
        assert lo <= mod["amplitude"] <= hi, (name, mod)
        # Đường viền thực (`planOutline`) vẫn là nguồn hình dạng chính; cờ
        # `rim` không đổi.
        assert result["shapeSource"]["rim"] == "outline", result["shapeSource"]
        assert mod["harmonics"], (name, mod)


def test_round_plate_and_vase_do_not_invent_modulation():
    """R28: chỉ đĩa/bát mới đo modulation; thân tròn và bình không bịa múi."""
    for name in ("plate-005", "vase-006", "bowl-002", "mug-002"):
        raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
        result = main._process(raw, "pottery-" + name, options=main.Options(autoIsolate=True))
        mod = result["modulation"]
        if name == "plate-005":
            assert mod["source"] == "none", (name, mod)
        else:
            assert mod["source"] in ("none", "measured"), (name, mod)
            if mod["source"] == "measured":
                assert name in ("bowl-002",), f"{name} không được bịa múi: {mod}"


def test_group_photo_without_hint_is_rejected():
    """THẬT SỰ không có nhãn + ảnh hợp nhiều vật ⇒ KHÔNG được dựng.

    Chú ý cách gọi: phải truyền `product_id=None`. Nếu truyền id sản phẩm thì
    `_process` tự suy hint từ tên (`pottery-vase-005` → `vase`) — đó là nhãn thư
    viện, không phải "không biết loại". Bản trước của test này truyền id và vì
    vậy nó đang kiểm hành vi "có hint", không phải "không hint".
    """
    raw = open(os.path.join(SAMPLES, "pottery-vase-005.png"), "rb").read()
    result = main._process(raw, None, None, options=main.Options(autoIsolate=True))
    assert result["status"] == "rejected", result["status"]
    assert result["reason"] == "group", result["reason"]
    assert result["glbBase64"] is None


def test_pile_photo_with_hint_builds_reference_form():
    """Có nhãn thư viện + ảnh xếp chồng ⇒ dựng DÁNG MẪU, nhãn nguồn trung thực.

    Vì sao phải dựng thay vì từ chối: người dùng upload một bộ bát và KHÔNG có
    đường nào đi tiếp — panel bảo "chụp riêng một chiếc" nhưng không có nút nào.
    Upload lại ảnh khác cũng cùng kết quả. Đó là ngõ cụt, không phải thông báo.

    Nhưng dáng mẫu này KHÔNG dựa vào silhouette của chồng: một MẢNH của chồng
    không phải một chiếc (đo được: dựng mảnh đó ra H/D 1.006 cho bowl-001 và
    2.647 cho bowl-003, trong khi bát thật 0.49–0.73). Nên `section` phải là
    `reference`, `rim` phải là `none`, và phải đánh dấu `fromPile` để giao diện
    nói rõ "đây là dáng mẫu".
    """
    raw = open(os.path.join(SAMPLES, "pottery-bowl-001.png"), "rb").read()
    result = main._process(raw, "pottery-bowl-001", "bowl",
                           options=main.Options(autoIsolate=True))
    assert result["status"] == "partial", result["status"]
    assert result["modelType"] == "bowl", result["modelType"]
    assert result["shapeSource"] == {"rim": "none", "section": "reference"}, \
        result["shapeSource"]
    assert result["metrics"].get("fromPile") is True, result["metrics"]
    assert result["glbBase64"], "phải dựng được dáng mẫu"

    scene = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(result["glbBase64"])),
        file_type="glb", force="mesh",
    )
    v = scene.vertices
    aspect = float(np.ptp(v[:, 1]) / max(np.ptp(v[:, 0]), np.ptp(v[:, 2])))
    # Dáng mẫu của bát phải nằm trong dải bát thật, KHÔNG phải H/D 1.0–2.6 mà
    # một mảnh của chồng từng cho ra.
    assert 0.25 <= aspect <= 0.90, f"H/D {aspect:.3f} ngoài dải bát thật"


def test_pile_reference_form_uses_lathe_texture_not_planar_top():
    """Dáng mẫu của bát/bình là vật TRÒN XOAY ⇒ texture phải là lathe-decal.

    Trước đây `main._process` chọn `planar = (status == "partial")`, và nhánh
    dáng mẫu cũng trả `partial`, nên bát dựng đứng bị UV chiếu phẳng từ trên
    (u=x, v=z) — hoa văn nằm sai chỗ (hoa ở đáy thay vì miệng) và biến dạng.
    `partial` không đồng nghĩa với "nhìn từ trên": đĩa/chén nhìn từ trên mới là
    planar; còn dáng mẫu đứng từ `fromPile` phải dùng lathe.
    """
    raw = open(os.path.join(SAMPLES, "pottery-bowl-001.png"), "rb").read()
    result = main._process(raw, "pottery-bowl-001", "bowl",
                           options=main.Options(autoIsolate=True))
    assert result["status"] == "partial", result["status"]
    assert result["metrics"].get("fromPile") is True, result["metrics"]
    assert result["uvMode"] == "lathe-decal", result["uvMode"]


def test_pile_plate_reference_stays_planar():
    """Dáng mẫu của ĐĨA thì vẫn phải planar-top — nó là mặt phẳng nhìn từ trên."""
    raw = open(os.path.join(SAMPLES, "pottery-bowl-001.png"), "rb").read()
    result = main._process(raw, "pottery-bowl-001", "plate",
                           options=main.Options(autoIsolate=True))
    assert result["status"] == "partial", result["status"]
    assert result["metrics"].get("fromPile") is True, result["metrics"]
    assert result["family"], "dáng mẫu đĩa phải có họ dáng"
    assert result["uvMode"] == "planar-top", result["uvMode"]


def test_pile_photo_without_hint_still_rejected():
    """Không có nhãn thì vẫn phải hỏi người dùng, không tự chọn loại hộ.

    `product_id=None` mới là "không nhãn": truyền id `pottery-bowl-001` thì
    `_process` tự suy `bowl` từ tên.
    """
    raw = open(os.path.join(SAMPLES, "pottery-bowl-001.png"), "rb").read()
    result = main._process(raw, None, None, options=main.Options(autoIsolate=True))
    assert result["status"] == "rejected", result["status"]


def test_dimensions_never_claim_measured_millimetres():
    raw = open(os.path.join(SAMPLES, "pottery-mug-003.png"), "rb").read()
    result = main._process(raw, "pottery-mug-003")
    assert result["dimensions"]["source"] == "reference", result["dimensions"]
    assert result["wallThickness"]["source"] == "assumed", result["wallThickness"]


def test_handle_only_for_mug():
    mug = main._process(open(os.path.join(SAMPLES, "pottery-mug-001.png"), "rb").read(), "pottery-mug-001")
    vase = main._process(open(os.path.join(SAMPLES, "pottery-vase-001.png"), "rb").read(), "pottery-vase-001")
    assert mug["handles"], "mug phải có quai"
    assert not vase["handles"], "bình không được gắn quai"


def test_glb_has_texture_uv_and_roughness():
    raw = open(os.path.join(SAMPLES, "pottery-bowl-002.png"), "rb").read()
    result = main._process(raw, "pottery-bowl-002")
    mesh = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(result["glbBase64"])),
        file_type="glb",
        force="mesh",
    )
    assert mesh.visual.uv is not None, "GLB thiếu UV"
    material = mesh.visual.material
    assert abs(float(material.roughnessFactor) - 0.15) < 1e-6, material.roughnessFactor
    assert material.baseColorTexture is not None, "GLB thiếu texture"


def test_capacity_is_integrated_not_constant():
    bowl = main._process(open(os.path.join(SAMPLES, "pottery-bowl-002.png"), "rb").read(), "pottery-bowl-002")
    mug = main._process(open(os.path.join(SAMPLES, "pottery-mug-003.png"), "rb").read(), "pottery-mug-003")
    assert bowl["volumeMl"] != mug["volumeMl"], "dung tích phải tính từ mesh, không dùng hằng số"
    assert 50 < mug["volumeMl"] < 1000, mug["volumeMl"]
    assert 100 < bowl["volumeMl"] < 2000, bowl["volumeMl"]


def test_texture_crop_uses_photo_width_units():
    """R14b: `body_center`/`body_half` tính theo bề rộng ẢNH GỐC, không theo bbox.

    Ảnh tổng hợp 400×300: thân tròn tâm x=180 bán kính 60 (nửa trái xanh, nửa
    phải đỏ) + quai kéo sang x=320 (bbox rộng 201px, lệch tâm). Texture phải
    thấy cả nửa trái xanh lẫn nửa phải đỏ của thân. Lỗi cũ nhân tỉ lệ theo bề
    rộng bbox (sau crop) → cắt lệch sang phải → chỉ còn 1.6% xanh.
    """
    from app import texture as texture_mod

    width, height = 400, 300
    img = Image.new("RGB", (width, height), (128, 128, 128))
    draw = ImageDraw.Draw(img)
    draw.ellipse((120, 90, 240, 210), fill=(30, 160, 60))
    draw.rectangle((180, 90, 240, 210), fill=(200, 40, 40))
    draw.rectangle((235, 120, 320, 180), fill=(200, 40, 40))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    raw = buf.getvalue()
    mask_img = Image.new("L", (width, height), 0)
    md = ImageDraw.Draw(mask_img)
    md.ellipse((120, 90, 240, 210), fill=255)
    md.rectangle((235, 120, 320, 180), fill=255)
    mask = np.asarray(mask_img) > 0
    tex, _meta = texture_mod.build_texture(
        raw, mask, size=128,
        body_center=180.0 / width, body_half=60.0 * 1.02 / width,
    )
    arr = np.asarray(tex.convert("RGB"), dtype=np.float64)
    band = arr[40:120]
    green = float(((band[:, :, 1] > band[:, :, 0] + 30)).mean())
    red = float(((band[:, :, 0] > band[:, :, 1] + 30)).mean())
    assert green > 0.35, f"mất nửa trái thân: green={green:.3f} red={red:.3f}"
    assert red > 0.35, f"mất nửa phải thân: green={green:.3f} red={red:.3f}"


def test_plan_footprint_tilt_deg_uses_asin_of_minor_over_major():
    """R7e: đĩa tròn nghiêng góc e có ellipse mặt bằng minor/major = sin e.

    `tiltDeg` phải là asin(minor/major) = asin(1/aspect); bản cũ dùng
    acos(1/aspect) — góc phụ (aspect=2 → 60° thay vì 30°).
    """
    from app import pipeline

    canvas = np.zeros((300, 300), np.uint8)
    cv2.ellipse(canvas, (150, 150), (80, 40), 0, 0, 360, 255, -1)
    mask = (canvas > 127).astype(np.uint8)
    footprint = pipeline.plan_footprint(mask, silhouette.bbox_of(mask))
    assert footprint["ellipse"]["aspect"] > 1.5, footprint["ellipse"]
    expected = math.degrees(math.asin(min(1.0, 1.0 / footprint["ellipse"]["aspect"])))
    got = footprint["tiltDeg"]
    assert got is not None, "tiltDeg phải có giá trị"
    assert abs(got - expected) <= 0.5, f"tiltDeg={got} nhưng đúng là {expected:.2f}°"


def test_outline_bin_angle_follows_image_axis_without_pi_flip():
    """R16b: `radii[i]` ứng với góc ảnh TUYỆT ĐỐI θ_fit + 2πi/bins (không +π)."""
    from app import outline as outline_mod

    canvas = np.zeros((300, 300), np.uint8)
    cv2.ellipse(canvas, (150, 150), (80, 40), 0, 0, 360, 255, -1)
    cv2.circle(canvas, (150 + 82, 150), 14, 255, -1)  # bug ở phía +x ảnh
    out = outline_mod.plan_outline(canvas > 127, bins=96)
    assert out is not None
    radii = np.asarray(out["radii"])
    theta = float(out["theta"])
    bins = int(out["bins"])
    expected_idx = int(round(((0.0 - theta) % (2 * math.pi)) / (2 * math.pi) * bins)) % bins
    got_idx = int(np.argmax(radii))
    diff = min((got_idx - expected_idx) % bins, (expected_idx - got_idx) % bins)
    assert diff <= 1, f"đỉnh outline ở bin {got_idx}, phải ở {expected_idx} (θ_fit={math.degrees(theta):.1f}°)"


def test_plate_mesh_top_view_matches_photo_without_rotation():
    """R16b: nhìn mesh TỪ TRÊN (y_world = +z) phải khớp bán kính ảnh ở shift 0°.

    Phép đo trực tiếp trên đỉnh mesh, không đi qua `plan_outline` — nên không
    thể "hai vế cùng sai cùng hướng" như `outline_check.compare` cũ (nó dùng
    chung `_polar_outline` nên che lỗi lật 180°). Đo được khi còn `+π`:
    plate-001 mean 0.0824, best khớp ở shift 180°; bỏ `+π`: 0.0102 ở 0°.
    """
    from scripts.outline_check import DISH_FAMILIES, MAX_MEAN_ERR, MAX_PEAK_ERR, direct_top_compare

    for name in ("plate-001", "plate-003", "plate-004"):
        raw = open(os.path.join(SAMPLES, f"pottery-{name}.png"), "rb").read()
        result = main._process(raw, "pottery-" + name, options=main.Options(autoIsolate=True))
        assert result.get("family") in DISH_FAMILIES, result.get("family")
        mask = np.asarray(Image.open(io.BytesIO(
            base64.b64decode(result["maskPng"].split(",", 1)[1])))) > 128
        stat = direct_top_compare(result, mask)
        assert stat is not None, name
        assert stat["mean"] <= MAX_MEAN_ERR, (
            f"{name}: top-view lệch {stat['mean']:.4f} > {MAX_MEAN_ERR}")
        assert stat["peak"] <= MAX_PEAK_ERR, (
            f"{name}: đỉnh top-view lệch {stat['peak']:.4f} > {MAX_PEAK_ERR}")
        assert stat["bestShiftBins"] == 0 or stat["bestShiftBins"] == -4, (
            f"{name}: best shift {stat['bestShiftBins']} bin (lệch 180°?)")


def test_corner_mask_fallback_matches_rembg_verdict():
    from PIL import Image

    raw = open(os.path.join(SAMPLES, "pottery-vase-006.png"), "rb").read()
    rgba = np.array(Image.open(io.BytesIO(raw)).convert("RGBA"))
    mask = main._segmenter._corner_mask(rgba)
    assert mask.sum() > 1000, int(mask.sum())
    geometry = silhouette.analyze_geometry(mask, silhouette.bbox_of(mask))
    assert geometry["status"] == "ok", geometry["status"]


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    failed = 0
    for fn in tests:
        try:
            fn()
            print(f"  PASS  {fn.__name__}")
        except AssertionError as exc:
            failed += 1
            print(f"  FAIL  {fn.__name__} — {exc}")
    print()
    if failed:
        print(f"FAIL — {failed}/{len(tests)}")
        sys.exit(1)
    print(f"PASS — {len(tests)} tests")
