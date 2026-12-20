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


def _process_lathe_glb(product_id):
    """Dựng `pottery-<product_id>` qua main._process, trả GLB mesh + texture nhúng."""
    raw = open(os.path.join(SAMPLES, f"pottery-{product_id}.png"), "rb").read()
    result = main._process(raw, f"pottery-{product_id}")
    assert result.get("uvMode") == "lathe-decal", (
        f"{product_id}: uvMode={result.get('uvMode')} status={result.get('status')}"
    )
    assert result.get("glbBase64"), f"{product_id}: không có GLB"
    mesh = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(result["glbBase64"])),
        file_type="glb",
        force="mesh",
    )
    assert mesh.visual.uv is not None, f"{product_id}: GLB thiếu UV"
    texture = np.asarray(
        mesh.visual.material.baseColorTexture.convert("RGB"), dtype=np.float64
    )
    return result, mesh, texture


def _sample_embedded_texture(mesh, texture_rgb, vertex_mask):
    """Lấy màu texture tại UV đỉnh (trimesh đã lật v so với raw glTF)."""
    uv = np.asarray(mesh.visual.uv, dtype=np.float64)[vertex_mask]
    h, w, _ = texture_rgb.shape
    col = np.clip((uv[:, 0] * w).astype(int), 0, w - 1)
    # Loaded trimesh v=1 tương ứng hàng 0 của ảnh (glTF v=0 là mép trên).
    row = np.clip(((1.0 - uv[:, 1]) * h).astype(int), 0, h - 1)
    return texture_rgb[row, col], uv


def _geometry_radial_inward(mesh):
    """Phân loại hướng kính vào trong độc lập với UV/code _decal_uv."""
    verts = np.asarray(mesh.vertices, dtype=np.float64)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float64)
    radius = np.hypot(verts[:, 0], verts[:, 2])
    safe = np.where(radius > 1e-9, radius, 1.0)
    inward = (normals[:, 0] * verts[:, 0] + normals[:, 2] * verts[:, 2]) / safe
    # Thành trong thật: normal hướng kính vào trong, loại đáy lõm phía dưới (ny<-0.35).
    inner_wall = (inward < -0.15) & (normals[:, 1] > -0.35)
    # Đáy lõm phía dưới của vỏ ngoài: hướng kính vào trong nhưng normal.y hướng xuống.
    underside = (inward < -0.15) & (normals[:, 1] < -0.35)
    return inner_wall, underside


def test_lathe_inner_wall_uses_flat_source_glaze_not_outer_stripe():
    """Lòng bình lathe-decal phải là một màu phẳng lấy từ ảnh/men, không phải dải
    màu ngoài (u hằng, v quét qua nhiều hàng ảnh) tạo các vòng vàng/xanh trong lòng."""
    product_id = "vase-004"
    result, mesh, texture = _process_lathe_glb(product_id)
    inner_wall, _ = _geometry_radial_inward(mesh)
    assert int(inner_wall.sum()) >= 100, (
        f"{product_id}: chỉ có {int(inner_wall.sum())} đỉnh thành trong theo hình học"
    )
    colors, uv = _sample_embedded_texture(mesh, texture, inner_wall)
    median_rgb = np.median(colors, axis=0)
    dist_median = np.abs(colors - median_rgb).sum(axis=1)
    p95_median = float(np.percentile(dist_median, 95))
    glaze = np.asarray(
        (result.get("texture") or {}).get("baseColor") or [0, 0, 0], dtype=np.float64
    )
    dist_glaze = np.abs(colors - glaze.reshape(1, 3)).sum(axis=1)
    frac_outer_from_glaze = float((dist_glaze > 48.0).mean())
    u_span = [float(uv[:, 0].min()), float(uv[:, 0].max())]
    v_span = [float(uv[:, 1].min()), float(uv[:, 1].max())]
    assert p95_median <= 12.0 and frac_outer_from_glaze <= 0.02, (
        f"{product_id}: lòng không phẳng/màu nguồn: n={int(inner_wall.sum())}, "
        f"p95 RGB-L1 tới median={p95_median:.1f} (ngưỡng <=12), "
        f"median={median_rgb.round(1).tolist()}, "
        f"tỉ lệ lệch >48 so với màu men {glaze.round(1).tolist()}"
        f"={frac_outer_from_glaze * 100:.1f}% (ngưỡng <=2%), "
        f"mean={colors.mean(axis=0).round(1).tolist()}, "
        f"UV u={np.round(u_span, 4).tolist()} v={np.round(v_span, 4).tolist()}"
    )


def test_lathe_underside_is_not_classified_as_inner():
    """Đáy lõm phía dưới (normal hướng kính vào nhưng y hướng xuống) không được
    dùng chung vùng UV swatch lòng trong; lỗi hiện tại xếp 384 đỉnh underside là
    inner nên u/v rơi đúng vùng lòng và tạo mặt mixed kéo giãn UV.
    Dùng vase-004 (miệng mở); vase-001 từ R47 là đỉnh vòm bo kín (không lòng)."""
    product_id = "vase-004"
    _result, mesh, _texture = _process_lathe_glb(product_id)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float64)
    inner_wall, underside = _geometry_radial_inward(mesh)
    assert int(underside.sum()) >= 50, (
        f"{product_id}: chỉ có {int(underside.sum())} đỉnh đáy lõm theo hình học"
    )
    uv = np.asarray(mesh.visual.uv, dtype=np.float64)
    inner_uv = uv[inner_wall]
    under_uv = uv[underside]
    # Vùng swatch lòng: bbox UV của thành trong + dung sai nhỏ cho nội suy texel.
    pad = 0.02
    u0, u1 = float(inner_uv[:, 0].min()) - pad, float(inner_uv[:, 0].max()) + pad
    v0, v1 = float(inner_uv[:, 1].min()) - pad, float(inner_uv[:, 1].max()) + pad
    inside = (
        (under_uv[:, 0] >= u0) & (under_uv[:, 0] <= u1)
        & (under_uv[:, 1] >= v0) & (under_uv[:, 1] <= v1)
    )
    overlap_frac = float(inside.mean())
    inner_box = [float(inner_uv[:, 0].min()), float(inner_uv[:, 0].max()),
                 float(inner_uv[:, 1].min()), float(inner_uv[:, 1].max())]
    under_box = [float(under_uv[:, 0].min()), float(under_uv[:, 0].max()),
                 float(under_uv[:, 1].min()), float(under_uv[:, 1].max())]
    assert overlap_frac <= 0.05, (
        f"{product_id}: {int(underside.sum())} đỉnh đáy lõm bị đưa vào vùng UV lòng: "
        f"{overlap_frac * 100:.1f}% nằm trong bbox lòng (ngưỡng <=5%), "
        f"inner_uv_bbox={np.round(inner_box, 4).tolist()}, "
        f"underside_uv_bbox={np.round(under_box, 4).tolist()}"
    )


def _photo_mouth_rgb(raw, mask_png, elevation_deg):
    """Màu vùng miệng/lòng nhìn thấy trong ảnh gốc: ellipse đầu bình trong mask."""
    mask = np.asarray(
        Image.open(io.BytesIO(base64.b64decode(mask_png.split(",", 1)[1])))
    ) > 128
    ys, xs = np.nonzero(mask)
    assert xs.size > 0, "mask rỗng"
    h, w = mask.shape
    photo = np.asarray(
        Image.open(io.BytesIO(raw)).convert("RGB").resize((w, h), Image.LANCZOS),
        dtype=np.float64,
    )
    ytop = int(ys.min())
    half_w = (xs.max() - xs.min() + 1) / 2.0
    axis_x = (xs.max() + xs.min()) / 2.0
    elev = math.radians(max(0.0, float(elevation_deg or 0.0)))
    rim_rise = half_w * math.sin(elev)
    cy_p = ytop + max(1.0, rim_rise)
    rx = max(1.5, 0.55 * half_w)
    ry = max(1.5, 0.55 * rim_rise)
    yy, xx = np.mgrid[0:h, 0:w]
    inside = (((xx - axis_x) / rx) ** 2 + ((yy - cy_p) / ry) ** 2) <= 1.0
    sel = inside & mask
    assert int(sel.sum()) >= 12, f"ellipse miệng quá nhỏ: {int(sel.sum())} px"
    return np.median(photo[sel], axis=0)


def test_lathe_inner_color_matches_photo_mouth_on_dark_glaze():
    """Với bình nền tối, lòng phải lấy màu vùng miệng/lòng thật trong ảnh,
    không fallback về màu thân tối (vase-002/006) làm lệch >100/255 so ảnh."""
    failures = []
    for product_id in ("vase-002", "vase-006"):
        raw = open(os.path.join(SAMPLES, f"pottery-{product_id}.png"), "rb").read()
        result, mesh, texture = _process_lathe_glb(product_id)
        inner_wall, _ = _geometry_radial_inward(mesh)
        assert int(inner_wall.sum()) >= 100
        colors, _uv = _sample_embedded_texture(mesh, texture, inner_wall)
        inner_rgb = np.median(colors, axis=0)
        mouth_rgb = _photo_mouth_rgb(
            raw, result.get("maskPng"), result.get("viewElevationDeg")
        )
        delta = float(np.abs(inner_rgb - mouth_rgb).mean())
        if delta > 60.0:
            failures.append(
                f"{product_id}: lòng={inner_rgb.round(1).tolist()} vs miệng ảnh="
                f"{mouth_rgb.round(1).tolist()} Δ={delta:.1f} (>60)"
            )
    assert not failures, "; ".join(failures)


def test_glb_surface_maps_follow_photo_not_constant():
    """R42: bề mặt đo từ ảnh — chạm khắc có normal map + matte, men bóng nhẵn."""
    carved = main._process(
        open(os.path.join(SAMPLES, "pottery-vase-005.png"), "rb").read(),
        "pottery-vase-005", options=main.Options(autoIsolate=True),
    )
    glossy = main._process(
        open(os.path.join(SAMPLES, "pottery-mug-001.png"), "rb").read(),
        "pottery-mug-001", options=main.Options(autoIsolate=True),
    )
    for res, is_carved in ((carved, True), (glossy, False)):
        mesh = trimesh.load(
            trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
            file_type="glb", force="mesh",
        )
        mat = mesh.visual.material
        surf = res.get("surface") or {}
        assert abs(float(mat.roughnessFactor) - float(surf["roughness"])) < 0.02
        assert getattr(mat, "metallicRoughnessTexture", None) is not None
        if is_carved:
            assert surf["relief"] >= 0.45, surf
            assert surf["roughness"] >= 0.40, surf
            assert surf["normalMap"] is True, surf
            assert getattr(mat, "normalTexture", None) is not None
        else:
            assert surf["relief"] <= 0.25, surf
            assert surf["roughness"] <= 0.30, surf
            assert surf["normalMap"] is False, surf
            assert getattr(mat, "normalTexture", None) is None


def test_surface_gate_all_24_samples():
    """Cổng bề mặt + vị trí hoa văn (surface_check.py) trên 24 mẫu thật."""
    from scripts import surface_check

    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
    cwd = os.getcwd()
    os.chdir(repo_root)
    try:
        code = surface_check.main_entry()
    finally:
        os.chdir(cwd)
    assert code == 0, "surface_check.py còn mục FAIL"


def test_detail_gate_r43_pile_top_handle():
    """R43: cổng chi tiết pile aspect / đỉnh không cắt / quai khớp silhouette."""
    from scripts import detail_check

    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
    cwd = os.getcwd()
    os.chdir(repo_root)
    try:
        code = detail_check.main_entry()
    finally:
        os.chdir(cwd)
    assert code == 0, "detail_check.py còn mục FAIL"


def test_pile_reference_forms_not_stretched():
    """R43: dáng mẫu pile theo vật thật (bát 0.42–0.56; vase-tumbler 1.75–2.05)."""
    raw_bowl = open(os.path.join(SAMPLES, "pottery-bowl-001.png"), "rb").read()
    bowl = main._process(raw_bowl, "pottery-bowl-001", options=main.Options(autoIsolate=True))
    scene = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(bowl["glbBase64"])),
        file_type="glb", force="mesh",
    )
    ext = scene.bounds[1] - scene.bounds[0]
    bowl_aspect = float(ext[1] / max(ext[0], ext[2]))
    assert 0.42 <= bowl_aspect <= 0.56, f"bowl pile H/D {bowl_aspect:.3f} bị kéo dài"

    raw_vase = open(os.path.join(SAMPLES, "pottery-vase-005.png"), "rb").read()
    vase = main._process(raw_vase, "pottery-vase-005", options=main.Options(autoIsolate=True))
    scene = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(vase["glbBase64"])),
        file_type="glb", force="mesh",
    )
    ext = scene.bounds[1] - scene.bounds[0]
    vase_aspect = float(ext[1] / max(ext[0], ext[2]))
    # R49: vùng một cốc 39×84 px (ảnh 2.154) → H/D thật ≈1.97 (dải cũ 1.45–1.80
    # dựa trên số đo 1.90 sai của R47).
    assert 1.85 <= vase_aspect <= 2.10, f"vase pile H/D {vase_aspect:.3f} lệch ảnh"
    # R44: không dùng aspect ô Voronoi (bị vật kề cắt hẹp) để suy H/D nữa.
    assert (vase.get("latheMeta") or {}).get("pileAspect") is None


def test_vase_shoulder_not_cut_and_handle_silhouette():
    """R43: đỉnh vase-001 không bị cắt phẳng; quai cốc theo silhouette ảnh."""
    raw = open(os.path.join(SAMPLES, "pottery-vase-001.png"), "rb").read()
    res = main._process(raw, "pottery-vase-001", options=main.Options(wantProfile=True))
    op = res["outerProfile"]
    R = res["latheMeta"]["maxRadius"]
    cliff = abs(op[-1]["r"] - op[-2]["r"]) / R
    assert cliff <= 0.10, f"vase-001 đỉnh bị cắt phẳng: cliff={cliff:.3f}"

    raw_mug = open(os.path.join(SAMPLES, "pottery-mug-005.png"), "rb").read()
    mug = main._process(raw_mug, "pottery-mug-005", options=main.Options(wantProfile=True))
    scene = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(mug["glbBase64"])),
        file_type="glb", force="mesh",
    )
    assert scene.is_watertight is True


def test_shape_truth_gate_all_24_samples():
    """Cổng hình học thật (shape_truth.py): silhouette, đỉnh/chân, quai, pile."""
    from scripts import shape_truth

    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
    cwd = os.getcwd()
    os.chdir(repo_root)
    try:
        code = shape_truth.main_entry()
    finally:
        os.chdir(cwd)
    assert code == 0, "shape_truth.py còn mục FAIL"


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


def test_foot_outer_slope_not_inner_swatch():
    """R46: đế loe của bình (mặt ngoài hướng kính RA + hướng lên) không được
    xếp là lòng/miệng. Trước R46 tiêu chí lòng `r < 0.90*wall` bắt luôn mặt
    loe của đế vase-006 (77.8% đỉnh đế lấy swatch vàng thay vì texel đen của
    đế) → đế nhựa vàng bóng thay vì đế đen. Ngưỡng: <=2% đỉnh mặt ngoài đế
    rơi vào swatch lòng; màu median mặt đế phải tối (đế đen), không phải vàng."""
    product_id = "vase-006"
    _result, mesh, _texture = _process_lathe_glb(product_id)
    v = np.asarray(mesh.vertices, dtype=np.float64)
    n = np.asarray(mesh.vertex_normals, dtype=np.float64)
    radial = np.stack([v[:, 0], np.zeros(len(v)), v[:, 2]], axis=1)
    r = np.linalg.norm(radial, axis=1)
    inward = (n * radial).sum(axis=1) / np.maximum(r, 1e-9)
    t = (v[:, 1] - v[:, 1].min()) / max(1e-9, float(np.ptp(v[:, 1])))
    uv = np.asarray(mesh.visual.uv, dtype=np.float64)
    inner_wall = (inward < -0.15) & (n[:, 1] > -0.35)
    assert int(inner_wall.sum()) >= 100
    swatch = np.median(uv[inner_wall], axis=0)
    foot = (t < 0.12) & (n[:, 1] > 0.4) & (inward > 0.3)
    assert int(foot.sum()) >= 100, f"chỉ có {int(foot.sum())} đỉnh mặt đế"
    in_swatch = float((np.abs(uv[foot] - swatch).max(axis=1) < 0.02).mean())
    assert in_swatch <= 0.02, (
        f"{product_id}: {in_swatch * 100:.1f}% đỉnh mặt ngoài đế (n={int(foot.sum())}) "
        "bị gán swatch lòng/miệng thay vì texture mặt ngoài"
    )


def test_vase001_projected_aspect_matches_photo():
    """R47: mesh chiếu ở góc nâng FE (gần trực giao) phải khớp silhouette ảnh.
    Trước R47 đỉnh vai vòm bị trừ nhầm bán kính cung ellipse (51.96px thay vì
    bán kính miệng 15.2px) → vase-001 chiếu ra 1.379 trong khi ảnh 1.448 (-4.8%),
    bình bị lùn/mập. Ngưỡng ±4%."""
    raw = open(os.path.join(SAMPLES, "pottery-vase-001.png"), "rb").read()
    res = main._process(
        raw, "pottery-vase-001",
        options=main.Options(wantGlb=True, wantMask=True, wantProfile=True, autoIsolate=True),
    )
    mesh = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
        file_type="glb", force="mesh",
    )
    v = np.asarray(mesh.vertices, dtype=np.float64)
    er = math.radians(float(res.get("viewElevationDeg") or 0.0))
    proj = float(np.ptp(v[:, 1] * math.cos(er) - v[:, 2] * math.sin(er))) / float(np.ptp(v[:, 0]))
    mask = np.asarray(
        Image.open(io.BytesIO(base64.b64decode(res["maskPng"].split(",", 1)[1]))).convert("L")
    ) > 128
    ys, xs = np.nonzero(mask)
    src = float(ys.max() - ys.min() + 1) / float(xs.max() - xs.min() + 1)
    err = abs(proj - src) / src
    assert err <= 0.04, (
        f"vase-001: tỉ lệ chiếu {proj:.3f} lệch ảnh {src:.3f} ({err * 100:.1f}% > 4%)"
    )


def test_pile_vase_reference_aspect_matches_single_cup():
    """R49: cốc mẫu pile (vase-005) chiếu ở góc mặc định FE phải khớp tỉ lệ
    vùng MỘT cốc thật trong ảnh (bbox textureRegion 39×84 px → 2.154). Trước
    R49 H/D 1.742 → chiếu 1.93 lệch -10% (cốc lùn) vì R47 so với số đo 1.90
    sai. Ngưỡng ±4% như các mẫu đơn."""
    raw = open(os.path.join(SAMPLES, "pottery-vase-005.png"), "rb").read()
    res = main._process(
        raw, "pottery-vase-005",
        options=main.Options(wantGlb=True, wantMask=True, wantProfile=True, autoIsolate=True),
    )
    mesh = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(res["glbBase64"])),
        file_type="glb", force="mesh",
    )
    ext = mesh.bounds[1] - mesh.bounds[0]
    aspect = float(ext[1]) / max(1e-9, float(max(ext[0], ext[2])))
    t = min(1.0, max(0.0, aspect / 1.2))
    elev = 0.62 + (0.24 - 0.62) * t
    v = np.asarray(mesh.vertices, dtype=np.float64)
    proj = float(np.ptp(v[:, 1] * math.cos(elev) - v[:, 2] * math.sin(elev))) / float(
        np.ptp(v[:, 0])
    )
    region = (res.get("metrics") or {}).get("textureRegion") or {}
    w_px, h_px = region["sizePx"]
    src = float(h_px) / float(w_px)
    err = abs(proj - src) / src
    assert err <= 0.04, (
        f"vase-005 pile: chiếu ở góc FE ra {proj:.3f} (H/D {aspect:.3f}) "
        f"lệch cốc ảnh {src:.3f} ({err * 100:.1f}% > 4%)"
    )



def test_handle_is_smooth_tube_with_glaze_speckle():
    """R48: quai mug dựng từ ống trục-giữa (skeleton+DT) thay marching-cubes
    đùn mask; và UV quai lấy vùng men có hạt (không còn 1 texel phẳng như nhựa).
    Trước R48: quai flat màu (std 0) + bề mặt gợn theo biên mask 256px."""
    result, mesh, texture = _process_lathe_glb("mug-001")
    from app import glb as glb_mod

    assert mesh.is_watertight
    handle_mask = glb_mod._handle_vertex_mask(mesh)
    assert int(handle_mask.sum()) >= 200
    uv = np.asarray(mesh.visual.uv, dtype=np.float64)[handle_mask]
    h, w, _ = texture.shape
    px = np.clip((uv[:, 0] * w).astype(int), 0, w - 1)
    py = np.clip(((1.0 - uv[:, 1]) * h).astype(int), 0, h - 1)
    colors = texture[py, px]
    col_std = float(colors.std(axis=0).mean())
    assert col_std >= 3.0, (
        f"mug-001: quai vẫn 1 màu phẳng (std={col_std:.2f}); phải lấy vùng men có hạt"
    )
    assert float(uv[:, 0].min()) >= 0.02 and float(uv[:, 0].max()) <= 0.20, (
        f"mug-001: UV quai ngoài dải men trái texture: {uv[:, 0].min():.3f}..{uv[:, 0].max():.3f}"
    )


def test_wide_rim_vase_keeps_round_shoulder_and_open_top():
    """R49: vase-001 là bình VAI BO + MIỆNG RỘNG mở (không phải vòm hẹp kín
    như R47, cũng không phải ống vành sắc 1.0R). Trước R49:
    - cung ellipse miệng bị xếp nhầm là vai vòm kín → top radius 0.28R,
      H/D 1.43, có nắp phẳng "nắp lồng" (ring);
    - hoặc cắt sát tuyến → đỉnh 1.0R sắc, shape_truth rim_top5 lệch 7.6pp.
    Đo trên kết quả thật: e=23.8° (cung ellipse thật), H/D≈1.30, đỉnh
    0.88R loe ra maxR, có thành trong (mở miệng)."""
    raw = open(os.path.join(SAMPLES, "pottery-vase-001.png"), "rb").read()
    result = main._process(
        raw, "pottery-vase-001",
        options=main.Options(wantGlb=True, wantMask=True, wantProfile=True, autoIsolate=True),
    )
    mesh = trimesh.load(
        trimesh.util.wrap_as_stream(base64.b64decode(result["glbBase64"])),
        file_type="glb", force="mesh",
    )
    el = float(result.get("viewElevationDeg") or 0.0)
    assert 20.0 <= el <= 27.0, f"vase-001: góc nâng {el:.1f}° không phải cung ellipse thật (~23.8°)"
    assert not (result.get("latheMeta") or {}).get("solidTop"), (
        "vase-001: đỉnh bị đóng kín (solidTop) — ảnh là bình miệng rộng mở"
    )
    ext = mesh.bounds[1] - mesh.bounds[0]
    aspect = float(ext[1]) / max(1e-9, float(max(ext[0], ext[2])))
    assert 1.27 <= aspect <= 1.33, f"vase-001: H/D {aspect:.3f} ngoài [1.27,1.33] (dáng thạp)"
    op = result["outerProfile"]
    R = float(result["latheMeta"]["maxRadius"])
    rs = np.asarray([p["r"] for p in op], dtype=np.float64) / R
    assert 0.84 <= float(rs[-1]) <= 0.94, (
        f"vase-001: bán kính đỉnh {rs[-1]:.3f}R phải là vai bo ~0.88R, không sắc 1.0R hay hẹp 0.28R"
    )
    inner_wall, _ = _geometry_radial_inward(mesh)
    assert int(inner_wall.sum()) >= 200, "vase-001 phải có miệng mở/thành trong"


def test_pile_tumbler_mouth_is_narrow_and_dark():
    """R49: cốc pile vase-005 — tỉ lệ H/D ~1.97 khớp cốc ảnh 2.154; miệng
    rộng ≈81% đường kính ngoài (thickness 0.22R, trước R48 0.105R → lòng hở
    89.5% như chậu) và lòng/viền tối lấy từ phễu miệng thật (trước đây lấy
    median dải sáng của _opening_rows → xám nhạt [178,182,170])."""
    result, mesh, texture = _process_lathe_glb("vase-005")
    lm = result["latheMeta"]
    assert abs(float(lm["thickness"]) / float(lm["maxRadius"]) - 0.22) < 0.01
    v = np.asarray(mesh.vertices, dtype=np.float64)
    y = v[:, 1]
    rad = np.hypot(v[:, 0], v[:, 2])
    top_rad = rad[y > float(y.max()) - 0.03]
    assert top_rad.size > 0
    ratio = float(top_rad.min() / top_rad.max())
    assert 0.70 <= ratio <= 0.88, (
        f"vase-005: miệng/lòng tỉ lệ bán kính {ratio:.3f} ngoài [0.70,0.88] (miệng quá rộng/hẹp)"
    )
    inner_wall, _ = _geometry_radial_inward(mesh)
    assert int(inner_wall.sum()) >= 100
    colors, _uv = _sample_embedded_texture(mesh, texture, inner_wall)
    luma = float((np.median(colors, axis=0) * np.array([0.299, 0.587, 0.114])).sum())
    assert luma <= 90.0, (
        f"vase-005: lòng/viền quá sáng (luma {luma:.1f} > 90) — phải lấy nhóm tối của phễu miệng"
    )


def test_mug_body_texture_excludes_handle_root():
    """R49: texture thân cốc có quai phải bỏ phần quai nhô ra khi row-normalize
    (mask đối xứng quanh trục). Trước R49 vùng gốc/bóng quai lọt vào mép phải
    texture thân → render có vết "khoét" ngay cạnh quai. Test tổng hợp: thân
    xám hẹp dần ở vai + quai ĐỎ nhô ra trong dải thân; texture đối xứng không
    được còn pixel đỏ nào."""
    import io as _io

    from PIL import Image as _Image

    from app import texture as texture_mod

    W = 256
    base = np.full((W, W, 3), 255, dtype=np.uint8)
    mask = np.zeros((W, W), dtype=np.uint8)
    ax = W / 2.0
    for yy in range(48, 208):
        # thân thuôn: nửa rộng 40px ở giữa, co còn ~18px ở vai/đáy
        f = (yy - 48) / 160.0
        half = 18 + 22 * math.sin(math.pi * f) ** 0.6
        l, r = int(round(ax - half)), int(round(ax + half))
        base[yy, l:r + 1] = (205, 205, 205)
        mask[yy, l:r + 1] = 1
    # quai đỏ nhô ra bên phải tại đoạn vai (nơi thân hẹp hơn bán kính max):
    # bắt đầu ngay ngoài mép thân (không đè lên thân) và vẫn nằm trong dải crop
    for yy in range(56, 120):
        xs_row = np.nonzero(mask[yy])[0]
        body_r = int(xs_row.max())
        l2 = body_r + 1
        r2 = min(W - 1, int(ax + 60))
        if r2 >= l2:
            base[yy, l2:r2 + 1] = (255, 0, 0)
            mask[yy, l2:r2 + 1] = 1
    buf = _io.BytesIO()
    _Image.fromarray(base, mode="RGB").save(buf, format="PNG")
    max_half = 40.0
    out_a, _ = texture_mod.build_texture(
        buf.getvalue(), mask, size=128, body_center=0.5, body_half=(max_half * 1.02) / W,
        symmetric_body=False,
    )
    out_b, _ = texture_mod.build_texture(
        buf.getvalue(), mask, size=128, body_center=0.5, body_half=(max_half * 1.02) / W,
        symmetric_body=True,
    )
    a = np.asarray(out_a.convert("RGB"), dtype=np.int16)
    b = np.asarray(out_b.convert("RGB"), dtype=np.int16)
    red_a = int(((a[:, :, 0] - a[:, :, 1]) > 60).sum())
    red_b = int(((b[:, :, 0] - b[:, :, 1]) > 60).sum())
    assert red_a > 0, "test tổng hợp phải tái hiện được lỗi (quai lọt vào texture thân)"
    assert red_b == 0, f"R49: quai vẫn lọt vào texture thân ({red_b} px đỏ) — mask chưa đối xứng"


def test_handle_tube_radius_uniform_no_neck_at_roots():
    """R49: ống quai không được thắt cổ ở 2 đầu nối (R48: bán kính tụt từ
    6.3px giữa quai xuống 3.3px ở đầu skeleton → quai thắt cổ + cục lồi ở
    khớp). Đo tỉ lệ p7/p93 bán kính dọc trục ống sau khi kẹp/smooth."""
    from app import mesh as mesh_mod

    result, mesh, _texture = _process_lathe_glb("mug-001")
    assert mesh.is_watertight
    assert getattr(mesh_mod._handle_tube_from_mask, "last_metrics", None) is not None, (
        "mug-001 phải dùng ống trục-giữa (không fallback marching cubes)"
    )
    ratio = float(getattr(mesh_mod._handle_tube_from_mask, "last_radius_ratio", 0.0))
    assert ratio >= 0.78, (
        f"mug-001: ống quai bị thắt cổ (p7/p93 bán kính {ratio:.2f} < 0.78)"
    )
