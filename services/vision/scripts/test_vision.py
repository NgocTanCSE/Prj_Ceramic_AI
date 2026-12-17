import base64
import io
import os
import sys

import cv2
import numpy as np
import trimesh

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import main, mesh as mesh_mod, silhouette

SAMPLES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "..", "..",
                       "FE", "src", "data", "processed")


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
    assert result["modulation"]["source"] == "none", result["modulation"]

    canvas = np.zeros((256, 256), np.uint8)
    cv2.ellipse(canvas, (128, 128), (90, 70), 12, 0, 360, 255, -1)
    ellipse = (canvas > 127).astype(np.uint8)
    mod = pipeline.estimate_modulation(ellipse)
    assert mod["source"] == "none", mod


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
