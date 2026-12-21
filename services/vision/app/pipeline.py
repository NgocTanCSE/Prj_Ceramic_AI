# Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import math

import cv2
import numpy as np

from . import archetype
from . import constants as C
from . import families
from . import outline as outline_mod
from . import pile
from . import silhouette


def _plan_center(mask):
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return None
    return float(xs.mean()), float(ys.mean())


def _ellipse_params(mask):
    contours, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return None
    contour = max(contours, key=cv2.contourArea)
    if len(contour) < 5:
        return None
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(contour)
    a = max(d1, d2) / 2.0
    b = min(d1, d2) / 2.0
    theta = np.radians(ang if d1 >= d2 else ang + 90.0)
    return float(cx), float(cy), float(a), float(b), float(theta), contour


def _ellipse_radius(thetas, a, b, theta):
    phi = thetas - theta
    c2 = np.cos(phi) ** 2
    s2 = np.sin(phi) ** 2
    return (a * b) / np.sqrt(np.maximum(b * b * c2 + a * a * s2, 1e-12))


def _none_modulation(aspect=None, unstable=False):
    out = {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none", "harmonics": []}
    if aspect is not None:
        out["aspect"] = round(aspect, 3)
    if unstable:
        out["unstable"] = True
    return out


def _bin_radii(contour, cx, cy, bins):
    pts = contour.reshape(-1, 2).astype(np.float64)
    ang = np.arctan2(pts[:, 1] - cy, pts[:, 0] - cx)
    rad = np.hypot(pts[:, 0] - cx, pts[:, 1] - cy)
    idx = ((ang % (2.0 * np.pi)) / (2.0 * np.pi) * bins).astype(int) % bins
    radii = np.zeros(bins)
    np.maximum.at(radii, idx, rad)
    seen = np.zeros(bins, dtype=bool)
    seen[np.unique(idx)] = True
    return radii, seen, bins


def _image_spectrum(mask, bins):
    plan = _ellipse_params(mask)
    if plan is None:
        return None
    cx, cy, a, b, theta, contour = plan
    radii, seen, bins = _bin_radii(contour, cx, cy, bins)
    if seen.sum() < max(8, int(bins * 0.75)):
        return None
    grid = np.arange(bins, dtype=np.float64)
    radii = np.interp(grid, grid[seen], radii[seen])
    angles = np.linspace(0.0, 2.0 * np.pi, bins, endpoint=False)
    predicted = np.maximum(_ellipse_radius(angles, a, b, theta), 1e-6)
    signal = (radii - predicted) / predicted
    spec = np.fft.rfft(signal)
    amps = np.abs(spec) * 2.0 / bins
    return {"spec": spec, "amps": amps}


def _deprojected_spectrum(mask, bins):
    plan = _ellipse_params(mask)
    if plan is None:
        return None
    cx, cy, a, b, theta, contour = plan
    stretch = a / max(b, 1e-6)
    pts = contour.reshape(-1, 2).astype(np.float64)
    ca, sa = math.cos(-theta), math.sin(-theta)
    rel = pts - np.array([cx, cy])
    rx = rel[:, 0] * ca - rel[:, 1] * sa
    ry = (rel[:, 0] * sa + rel[:, 1] * ca) * stretch
    ang = np.arctan2(ry, rx)
    rad = np.hypot(rx, ry)
    idx = ((ang + np.pi) / (2.0 * np.pi) * bins).astype(int) % bins
    radii = np.zeros(bins)
    np.maximum.at(radii, idx, rad)
    seen = np.zeros(bins, dtype=bool)
    seen[np.unique(idx)] = True
    if seen.sum() < max(8, int(bins * 0.75)):
        return None
    grid = np.arange(bins, dtype=np.float64)
    radii = np.interp(grid, grid[seen], radii[seen])
    mean_r = float(radii.mean())
    if mean_r <= 1e-6:
        return None
    signal = (radii - mean_r) / mean_r
    spec = np.fft.rfft(signal)
    amps = np.abs(spec) * 2.0 / bins
    return {"spec": spec, "amps": amps, "aspect": stretch}


def estimate_modulation(mask, center=None, rays=C.MODULATION_RAYS):
    primary = _modulation_at(mask, center, rays)
    if primary["source"] == "none":
        return primary
    alt_rays = C.MODULATION_ALT_RAYS if rays != C.MODULATION_ALT_RAYS else 180
    alternate = _modulation_at(mask, center, alt_rays)
    stable = (
        alternate["source"] == "measured"
        and alternate["k"] == primary["k"]
        and abs(alternate["amplitude"] - primary["amplitude"]) <= 0.35 * primary["amplitude"]
    )
    if not stable:
        return _none_modulation(primary.get("aspect"), unstable=True)
    return primary


def _modulation_at(mask, center, rays):
    deproj = _deprojected_spectrum(mask, rays)
    if deproj is None:
        return _none_modulation()
    amps_de = deproj["amps"]
    aspect = deproj["aspect"]
    upper = min(C.MODULATION_MAX_HARMONIC, len(amps_de) - 1)
    if upper < C.MODULATION_MIN_HARMONIC:
        return _none_modulation(aspect)

    best_k = max(range(C.MODULATION_MIN_HARMONIC, upper + 1), key=lambda k: amps_de[k])
    best_a = float(amps_de[best_k])
    if best_a < C.MODULATION_MIN_AMPLITUDE:
        return _none_modulation(aspect)

    image = _image_spectrum(mask, rays)
    if image is None:
        return _none_modulation(aspect)
    phases = np.angle(image["spec"])

    floor = max(C.MODULATION_SERIES_MIN_AMPLITUDE, C.MODULATION_SERIES_RATIO * best_a)
    terms = [(k, float(amps_de[k])) for k in range(C.MODULATION_MIN_HARMONIC, upper + 1)
             if amps_de[k] >= floor]
    terms.sort(key=lambda item: -item[1])
    terms = terms[:C.MODULATION_SERIES_MAX_TERMS]
    harmonics = [{
        "k": int(k),
        "amplitude": round(min(amp, C.MODULATION_MAX_AMPLITUDE), 4),
        "phase": round(float(phases[k]), 4),
    } for k, amp in terms]

    return {
        "k": int(best_k),
        "amplitude": round(min(best_a, C.MODULATION_MAX_AMPLITUDE), 4),
        "phase": round(float(phases[best_k]), 4),
        "source": "measured",
        "aspect": round(aspect, 3),
        "harmonics": harmonics,
    }


def plan_footprint(mask, bbox):
    bw = bbox["maxX"] - bbox["minX"] + 1
    bh = bbox["maxY"] - bbox["minY"] + 1
    half_width = max(1.0, max(bw, bh) / 2.0)
    scene_scale = C.SILHOUETTE_MAX_RADIUS / half_width
    plan = _ellipse_params(mask)
    ellipse = None
    if plan is not None:
        cx, cy, a, b, theta, _ = plan
        ellipse = {
            "center": [round(cx, 2), round(cy, 2)],
            "major": round(2.0 * a, 2),
            "minor": round(2.0 * b, 2),
            "angleDeg": round(math.degrees(theta), 2),
            "aspect": round(a / max(b, 1e-6), 4),
        }
    tilt_deg = None
    if ellipse is not None and ellipse["aspect"] > 1e-6:
        # R7e: đĩa tròn nghiêng góc e ⇒ ellipse mặt bằng có minor/major = sin e,
        # nên góc nghiêng = asin(minor/major) = asin(1/aspect). Bản cũ dùng acos
        # → góc PHỤ (aspect=2: 60° thay vì 30°).
        tilt_deg = round(math.degrees(math.asin(min(1.0, 1.0 / ellipse["aspect"]))), 2)
    return {
        "halfWidth": half_width,
        "sceneScale": scene_scale,
        "ellipse": ellipse,
        "tiltDeg": tilt_deg,
        "note": "footprint đo trên ảnh; khối dựng tròn nên méo nghiêng không được bù",
    }


def reference_section(model_type, half_width, scene_scale):
    spec = archetype.PROFILE_SPEC.get(model_type) or archetype.PROFILE_SPEC["vase"]
    scene_fit = 0.92
    budget = (4.2 if model_type == "plate" else 3.3) * scene_fit
    max_radius = half_width * scene_scale
    height = spec["height"] / (2.0 * spec["radius"]) * 2.0 * max_radius
    fit = min(1.0, budget / max(1e-6, max(height, max_radius * 2.0)))
    height *= fit
    max_radius *= fit
    closed = archetype.build_lathe_profile(model_type, {
        "height": height,
        "max_radius": max_radius,
        "samples": C.PROFILE_SAMPLES,
        "outer_samples": C.PROFILE_SAMPLES,
        "rim_segments": 14,
    })
    bottom_y = -height / 2.0
    points = [
        {"x": round(p["x"], 4), "y": round(p["y"] + bottom_y, 4)}
        for p in closed["points"]
    ]
    return {
        "points": points,
        "meta": dict(closed["meta"], heightUnits=height, fitScale=fit, source="archetype"),
    }


def _reference_section_for(family, half_width, scene_scale):
    """Dựng tiết diện theo HỌ DÁNG (mỗi họ neo riêng), không dùng bảng chung."""
    return families.build_dish(family, half_width, scene_scale)


def describe_objects(mask, model_type_hint=None):
    """Đếm vật, tách từng vật, và phân loại TỪNG vật riêng.

    Trả danh sách theo thứ tự diện tích giảm dần. Mỗi phần tử có `box` (toạ độ
    chuẩn hoá 0..1 của ảnh) để FE cắt đúng vùng, `modelType`, `family` và
    `confidence`. Đây là dữ liệu cho bước "chọn vật nào để dựng 3D", thay vì
    đoán một vật duy nhất rồi báo `rejected/group` mà không nói được có mấy vật.

    KHÔNG cắt ảnh ở đây: cắt ảnh là việc của FE (nó có ảnh gốc độ phân giải
    đầy đủ); vision chỉ trả toạ độ. Cắt bằng mask 256px rồi phóng lại sẽ mất nét.
    """
    regions = silhouette.split_objects(mask)
    if len(regions) <= 1:
        # Một vật: vẫn trả 1 phần tử để phía gọi không phải xử lý hai trường hợp.
        box = silhouette.bbox_of(mask)
        w = float(np.asarray(mask).shape[1])
        h = float(np.asarray(mask).shape[0])
        # `family` (round/square/scalloped/leaf) chỉ có nghĩa với ĐĨA. Một chiếc
        # bát không có "họ đĩa": trước đây `FLAT_TYPES` gồm cả bowl nên bát được
        # gán family='plate-leaf' — nhãn vô nghĩa với người dùng.
        family = None
        if model_type_hint == "plate":
            family = families.classify_dish(outline_mod.plan_outline(mask), model_type_hint)
        geometry = silhouette.analyze_geometry(mask, box)
        return [{
            "index": 0,
            "box": [round(box["minX"] / w, 4), round(box["minY"] / h, 4),
                    round((box["maxX"] + 1) / w, 4), round((box["maxY"] + 1) / h, 4)],
            "areaShare": 1.0,
            "modelType": model_type_hint,
            "family": family,
            "confidence": "metadata" if model_type_hint else "none",
            # Một vật thì luôn dựng được (không có chuyện "mảnh của chồng").
            "selectable": True,
            "status": geometry["status"],
        }]

    total_area = float(sum(int(r.sum()) for r in regions)) or 1.0
    w = float(np.asarray(mask).shape[1])
    h = float(np.asarray(mask).shape[0])
    # Tách SẠCH hay không: nếu có vùng nào rejected thì các vùng còn lại chỉ là
    # MẢNH của một chồng, không phải những chiếc rời. Đo được: plate-001 (3 đĩa
    # rời) cho 3 vùng đều ok; bowl-001/bowl-003/vase-005 cho rejected + ok.
    # Mời người dùng bấm vào một mảnh chồng sẽ dựng ra bát cao 1.05 (thật 0.49).
    clean_split = all(
        silhouette.analyze_geometry(reg, silhouette.bbox_of(reg))["status"] == "ok"
        for reg in regions
    )
    out = []
    for i, reg in enumerate(regions):
        box = silhouette.bbox_of(reg)
        geometry = silhouette.analyze_geometry(reg, box)
        # Nhãn thư viện (hint) là METADATA, không phải phỏng đoán — phải thắng.
        # Vì sao: một chiếc đĩa LÁ nằm trên bàn với trục dài thẳng đứng trong ảnh
        # có silhouette giống hệt một chiếc bình thon: đo được "vase-002" (bình
        # tròn chụp từ trên, heightRatio 0.473) và "plate-005" (đĩa tròn,
        # heightRatio 0.467) lệch nhau 0.006 — KHÔNG thể phân biệt bằng hình học.
        # Trước đây `classify_shape` ghi đè hint nên plate-001 (3 đĩa lá) ra 3
        # cái "bình". Khi không có hint mới được phép đoán.
        if model_type_hint in FLAT_TYPES:
            model_type = model_type_hint
            confidence = "metadata"
        else:
            model_type = silhouette.classify_shape(reg, box, model_type_hint or "vase")["type"]
            # Không có nhãn thư viện thì đây chỉ là PHỎNG ĐOÁN từ silhouette, và
            # phép đo hình học chứng minh nó không đáng tin: xoay chính ảnh
            # plate-001 đi 45°/90° thì cùng một chiếc đĩa lá lần lượt ra
            # bowl/vase/vase (heightRatio 0.565 → 1.437 → 1.697). Vì vậy phải
            # nói rõ độ tin cậy thấp để phía gọi không trình bày nó như sự thật.
            confidence = "low"
        # Chỉ ĐĨA mới có họ dáng mặt bằng; bát/cốc/bình không có.
        family = None
        if model_type == "plate":
            family = families.classify_dish(outline_mod.plan_outline(reg), model_type)
        out.append({
            "index": i,
            "box": [round(box["minX"] / w, 4), round(box["minY"] / h, 4),
                    round((box["maxX"] + 1) / w, 4), round((box["maxY"] + 1) / h, 4)],
            "areaShare": round(float(int(reg.sum())) / total_area, 3),
            "modelType": model_type,
            "family": family,
            "confidence": confidence,
            # `selectable` = dựng riêng vật này có ra đúng một chiếc không.
            # Ảnh tách sạch thì mọi vùng chọn được; ảnh chồng thì KHÔNG vùng nào
            # chọn được (kể cả vùng trông "ok"), vì mọi vùng đều là mảnh của chồng.
            "selectable": bool(clean_split and geometry["status"] == "ok"),
            "status": geometry["status"],
            "reason": geometry.get("reason"),
        })
    out.sort(key=lambda o: -o["areaShare"])
    for rank, obj in enumerate(out):
        obj["index"] = rank
    return out


def families_elevation(dish_outline, model_type, mask):
    """Góc nâng của ảnh: đo từ ellipse vành (đĩa) hoặc cung miệng (dáng đứng)."""
    if model_type in FLAT_TYPES:
        # R50d: lá không deproject ellipse (hình dài sẵn) → nhìn thẳng mặt trên.
        if dish_outline and dish_outline.get("deprojected") is False:
            return 90.0
        deg = families.base.elevation_from_ellipse(dish_outline)
        if deg is not None:
            return deg
    measured = silhouette.measure_profile(mask, silhouette.bbox_of(mask), model_type)
    rad = silhouette.estimate_view_elevation(measured, model_type, mask)
    return None if rad is None else math.degrees(rad)


def dish_outline_with_family(mask, model_type):
    """R50d: outline mặt bằng + họ dáng, đồng bộ hình học với cách suy góc nâng.

    Lá (`plate-leaf`) được phân loại trên outline đã khử phối cảnh (ngưỡng R13b
    đo trên outline đó), nhưng hình học dùng lại đúng silhouette ảnh nhìn từ
    trên (deproject=False) — xem `outline.plan_outline`.
    """
    dish_outline = outline_mod.plan_outline(mask)
    family = families.classify_dish(dish_outline, model_type)
    if family == "plate-leaf":
        raw_outline = outline_mod.plan_outline(mask, deproject=False)
        if raw_outline is not None:
            dish_outline = raw_outline
    return dish_outline, family


FLAT_TYPES = ("plate", "bowl")


def _best_region(regions):
    """Chọn region 'một vật' tốt nhất: ưu tiên region hợp lệ, lớn nhất."""
    best = None
    best_score = -1.0
    for reg in regions:
        box = silhouette.bbox_of(reg)
        geometry = silhouette.analyze_geometry(reg, box)
        if geometry["status"] == "rejected":
            continue
        score = float(reg.sum()) * (1.0 if geometry["status"] == "ok" else 0.5)
        if score > best_score:
            best, best_score = reg, score
    return best


def _isolate_object(mask):
    """Tách đúng MỘT vật. Trả (region, nguồn) hoặc (None, lý do)."""
    total = int(mask.sum())
    regions = silhouette.split_objects(mask)
    if len(regions) >= 2:
        # Chỉ tách được khi MỌI vùng đều là một vật hợp lệ. Đo được: 3 đĩa rời
        # (plate-001) cho 3 vùng đều `ok` — tách đúng. Còn chồng bát (bowl-001)
        # cho 1 rejected(group) + 1 ok: vùng "ok" đó vẫn là MỘT MẢNH của chồng,
        # không phải một chiếc nguyên vẹn. Trước đây `_best_region` chọn nó và
        # dựng thành bình. Một mảnh của chồng không có góc nâng xác định (đo ra
        # 48–77°), nên `1/cos(e)` thổi nó thành cái ống (H/D 2.6 với bát thật 0.49).
        all_valid = all(
            silhouette.analyze_geometry(reg, silhouette.bbox_of(reg))["status"] == "ok"
            for reg in regions
        )
        if not all_valid:
            return None, "group"
        best = _best_region(regions)
        return (best, "watershed") if best is not None else (None, "group")
    comp = silhouette.isolate_largest_component(mask)
    if int(comp.sum()) < total:
        if silhouette.count_objects(comp) <= 1:
            return comp, "component"
    return None, "group"


def analyze(mask, model_type_hint=None, want_modulation=True, cropped=False, auto_isolate=False):
    box = silhouette.bbox_of(mask)
    geometry = silhouette.analyze_geometry(mask, box)
    texture_mask = None
    isolated = False
    if geometry["status"] == "rejected" and geometry["reason"] in ("pile", "group"):
        # R2: crop/autoIsolate cho phép TÁCH một vật, không cho phép biến
        # nhiều vật thành một vật. Tách xong vẫn phải kiểm tra lại.
        if cropped or auto_isolate:
            split, source = _isolate_object(mask)
            if split is not None and int(split.sum()) < int(mask.sum()):
                mask = split
                box = silhouette.bbox_of(mask)
                geometry = silhouette.analyze_geometry(mask, box)
                texture_mask = split
                isolated = source
    if geometry["status"] == "rejected" and cropped:
        # Vẫn còn nhiều vật sau khi tách: báo đúng lý do để FE mở lại khung
        # khoanh, KHÔNG dựng dáng thay thế (trước đây ép 'ok' gây ra đĩa giả).
        geometry = dict(geometry)
        geometry["reason"] = geometry["reason"] or "group"

    hint = model_type_hint if model_type_hint in archetype.PROFILE_SPEC else None
    # BẤT BIẾN: pile/group + có nhãn thư viện ⇒ dựng DÁNG MẪU của nhãn đó, không
    # đo gì từ silhouette.
    #
    # Vì sao phải dựng thay vì từ chối: người dùng upload ảnh một bộ bát và
    # KHÔNG có đường nào đi tiếp — giao diện bảo "chụp riêng một chiếc" nhưng
    # không có nút nào để dựng cả bộ. Đó là ngõ cụt.
    #
    # Vì sao KHÔNG được đo từ mảnh: một MẢNH của chồng không phải một chiếc.
    # Đo được: dựng mảnh của bowl-001 ra H/D 1.006, bowl-003 ra 2.647, trong khi
    # bát thật trong chính hai ảnh đó là 0.49–0.73. Nên mọi phép đo (góc nâng,
    # tiết diện, vành) đều vô nghĩa với ảnh chồng vật. Chỉ dùng DÁNG MẪU.
    pile_reference = (
        geometry["status"] == "rejected"
        and geometry.get("reason") in ("pile", "group")
        and hint is not None
    )
    metrics = dict(geometry["metrics"])
    if isolated:
        metrics["isolated"] = str(isolated)
    if pile_reference:
        metrics["fromPile"] = True
    status = geometry["status"]
    metrics_now = geometry.get("metrics") or {}
    # Vật phẳng nhìn TỪ TRÊN chỉ khi ảnh thật sự cho thấy mặt bằng: silhouette
    # gần khớp ellipse fit (>= ELLIPSE_TOP_DOWN_IOU) — hoặc sản phẩm được khai là
    # đĩa trong thư viện. Trước đây điều kiện chỉ là "đã tách được một vật và
    # hint thuộc nhóm phẳng", nên một chiếc BÁT chụp NGANG lấy ra từ đống bát
    # (bowl-001, ellipseIoU 0.869) bị dựng như đĩa nhìn từ trên — và khi có
    # outline của đĩa, nó bị ép thành hình chiếc lá. Ảnh ngang không có dữ liệu
    # mặt bằng, không được dùng outline mặt bằng cho nó.
    top_down = float(metrics_now.get("ellipseIoU") or 0.0) >= C.ELLIPSE_TOP_DOWN_IOU
    # Danh mục sản phẩm khai là ĐĨA thì mặt bằng của nó chính là hình dạng cần
    # dựng — kể cả khi ảnh chỉ chứa MỘT chiếc và silhouette đã "ok" (không còn
    # trạng thái partial). Trước đây điều kiện `status == 'partial'` làm việc cắt
    # một chiếc đĩa lá khỏi ảnh bộ (plate-001) rơi vào nhánh dáng ĐỨNG, nên chiếc
    # đĩa lá bị dựng thành BÌNH dù danh mục nói rõ là đĩa.
    #
    # Nhưng phải là MỘT vật: ảnh chụp cả bộ 3 chiếc đĩa (plate-001 nguyên ảnh)
    # cũng mang hint 'plate', và ép mặt bằng cho nó sẽ dựng đường viền HỢP của cả
    # ba thành một chiếc đĩa khổng lồ (fidelity bắt được: IoU 0.143).
    single_object = len(silhouette.split_objects(mask)) <= 1
    flat_isolated = (hint == "plate" and single_object) or (
        isolated and hint in FLAT_TYPES and top_down
    )
    plan_view = (
        status == "partial"
        and (model_type_hint in FLAT_TYPES if model_type_hint else True)
    ) or flat_isolated
    if status == "partial" and not plan_view:
        status = "ok"
        geometry["reason"] = "ok"
    if flat_isolated:
        status = "partial"

    result = {
        "status": status,
        "reason": geometry["reason"] if status == "rejected" else None,
        "modelType": None,
        "shapeSource": {"rim": "none", "section": "measured"},
        "lathePoints": None,
        "outerProfile": None,
        "latheMeta": None,
        "modulation": {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none", "harmonics": []},
        "handles": [],
        "metrics": metrics,
    }
    if texture_mask is not None:
        result["textureMask"] = texture_mask
    # Mask ĐÃ DÙNG để dựng dáng (có thể là một vật đã tách, không phải toàn ảnh).
    # `main` dùng lại chính mask này cho `maskPng` và cho texture; trước đây nó
    # trả mask gốc nên với ảnh nhiều vật, mask xuất ra là cả 3 chiếc trong khi
    # dáng chỉ dựng một chiếc — mọi phép đo/kiểm tra sau đó đều lệch.
    result["mask"] = mask

    if status == "rejected" and not pile_reference:
        return result

    if pile_reference:
        # Dáng mẫu của loại trong thư viện. `section: "reference"` là nhãn trung
        # thực: hình dạng thân lấy từ mẫu, KHÔNG đo từ ảnh.
        #
        # Ảnh chồng bát/bình: dùng spec RIÊNG cho pile (bát tròn thường, bình/
        # cốc trụ cao) thay vì spec bát nông/bình bầu cổ thắt mặc định.
        result["modelType"] = hint
        result["status"] = "partial"
        result["shapeSource"] = {"rim": "none", "section": "reference"}
        result["viewElevationDeg"] = None
        pile_spec_name = {"bowl": "bowl-pile", "vase": "vase-tumbler"}.get(hint, hint)
        if pile_spec_name not in archetype.PROFILE_SPEC:
            pile_spec_name = hint
        pile_spec = archetype.PROFILE_SPEC[pile_spec_name]
        reference = archetype.build_lathe_profile(
            pile_spec_name, {"height": pile_spec["height"],
                             "max_radius": pile_spec["radius"]})
        result["lathePoints"] = reference["points"]
        # `build_lathe_profile` trả khoá `height`/`maxRadius`; `main` đọc
        # `heightUnits`/`maxRadius`. Ghi cả hai tên để không phải sửa hai nơi —
        # nếu chỉ có một tên thì `describe_dimensions` nhận 0 và trả aspect=None.
        reference_meta = dict(reference["meta"])
        reference_meta["modelType"] = hint
        reference_meta["profileSpec"] = pile_spec_name
        reference_meta["heightUnits"] = reference_meta.get("height")
        result["outerProfile"] = None

        # Chọn MỘT vùng đại diện (hoặc mẩu men nhỏ) cho texture, không dùng cả
        # pile. `textureMask` cũng là nguồn cho dải hàng `trim`/`axisX`.
        sel = pile.select_region(mask, hint)
        texture_region = None
        if sel is not None:
            texture_region = sel["mask"]
            result["textureMask"] = texture_region
            result["metrics"]["textureRegion"] = pile.describe_selection(
                sel, int(mask.sum())
            )
            if hint != "plate":
                region_meta = pile.texture_region_meta(texture_region, hint)
                if region_meta.get("axisX") is not None:
                    reference_meta["axisX"] = region_meta["axisX"]
                if region_meta.get("trim"):
                    trim_meta = dict(region_meta["trim"])
                    # R45: hàng trên cùng của silhouette cốc là CUNG ELLIPSE
                    # miệng nhìn từ trên (phần lòng/viền), không phải thân.
                    # Map các hàng đó lên mặt ngoài làm mất hoa văn đỉnh thành
                    # dải xám phẳng (vase-005). Cắt cung trên khỏi vband mặt
                    # ngoài để chạm khắc chạy tới sát miệng; vành/lòng nhận
                    # swatch màu miệng riêng.
                    if hint == "vase":
                        try:
                            tf = silhouette._fit_foot_local(
                                np.ascontiguousarray(texture_region[::-1])
                            )
                        except Exception:
                            tf = None
                        if tf is not None:
                            arc_rows = int(round(min(
                                float(tf.get("L") or 0.0),
                                float(tf.get("d0") or 0.0),
                                float(tf.get("radius") or 0.0) * float(tf.get("sin") or 0.0),
                            )))
                            arc_rows = max(0, min(arc_rows, int(0.18 * trim_meta.get("spanRows", 0))))
                            if arc_rows > 0:
                                trim_meta["topArcRows"] = arc_rows
                                trim_meta["endRow"] = int(round(trim_meta["endRow"] + arc_rows))
                    reference_meta["trim"] = trim_meta
                reference_meta["textureSource"] = sel["source"]
                if sel.get("fallback"):
                    # Không tách được vật đơn: dùng men phẳng lấy màu từ mẩu men
                    # nhỏ (main dùng cờ này để không phóng to hoa văn mảnh vụn).
                    result["flatGlaze"] = True

        result["latheMeta"] = reference_meta
        if hint == "plate":
            # Đĩa chồng/nhiều lá: KHÔNG đo outline/footprint trên toàn mask
            # (contour gộp 3 lá thành một chiếc đĩa khổng lồ). Dùng mask MỘT
            # lá đã tách cho cả footprint, outline và texture.
            work_mask = mask
            if texture_region is not None and int(texture_region.sum()) < int(mask.sum()):
                work_mask = texture_region
            work_box = silhouette.bbox_of(work_mask)
            footprint = plan_footprint(work_mask, work_box)
            dish_outline, family = dish_outline_with_family(work_mask, hint)
            section = _reference_section_for(
                family, footprint["halfWidth"], footprint["sceneScale"])
            result["family"] = family
            result["footprint"] = footprint
            result["lathePoints"] = section["points"]
            result["latheMeta"] = section["meta"]
            elevation = families_elevation(dish_outline, hint, work_mask)
            result["viewElevationDeg"] = None if elevation is None else round(elevation, 1)
            if dish_outline is not None:
                result["planOutline"] = dish_outline
                result["shapeSource"]["rim"] = "outline"
            if work_mask is not mask:
                result["metrics"]["plateLeafBBox"] = {
                    "minX": int(work_box["minX"]), "minY": int(work_box["minY"]),
                    "maxX": int(work_box["maxX"]), "maxY": int(work_box["maxY"]),
                    "width": int(work_box["maxX"] - work_box["minX"] + 1),
                    "height": int(work_box["maxY"] - work_box["minY"] + 1),
                }
        return result

    if plan_view:
        model_type = hint if hint in FLAT_TYPES else "plate"
        footprint = plan_footprint(mask, box)
        # Họ dáng quyết định TIẾT DIỆN và ĐỘ SÂU. Trước đây mọi ảnh đĩa đều gọi
        # `reference_section('plate')` — một profile duy nhất — nên đĩa vuông,
        # đĩa sóng và đĩa lá đều ra cùng một dáng, H/D luôn 0.1032.
        dish_outline, family = dish_outline_with_family(mask, model_type)
        section = _reference_section_for(family, footprint["halfWidth"], footprint["sceneScale"])
        result["modelType"] = model_type
        result["family"] = family
        result["lathePoints"] = section["points"]
        result["latheMeta"] = section["meta"]
        result["shapeSource"] = {"rim": "none", "section": "reference"}
        result["footprint"] = footprint
        if dish_outline is not None:
            # Đường viền mặt bằng là nguồn sự thật cho hình dạng đĩa. Giữ nó
            # trong kết quả để `build_mesh` ép bán kính theo góc, và để FE/script
            # kiểm tra được mà không phải đoán lại.
            result["planOutline"] = dish_outline
            result["shapeSource"]["rim"] = "outline"
        # R28: đo lại chuỗi hài vành từ silhouette mặt bằng (k=4 vuông, k=6 sóng).
        # `analyze` từng trả literal `source: none` khiến `estimate_modulation`
        # thành dead code: mọi đĩa mất thông tin múi mà không cổng nào đỏ.
        # Chỉ đo cho đĩa/bát; luôn giữ `rim: outline` (outline là nguồn hình dạng).
        if want_modulation and model_type in ("plate", "bowl"):
            result["modulation"] = estimate_modulation(mask)
        elevation = families_elevation(dish_outline, model_type, mask)
        result["viewElevationDeg"] = None if elevation is None else round(elevation, 1)
        return result

    shape = silhouette.classify_shape(mask, box, hint or "vase")
    # R18: nhãn thư viện (hint) THẮNG phỏng đoán hình học. Trước đây dòng này lấy
    # thẳng `shape["type"]`, nên ảnh chồng bát (bowl-001, bowl-003) mang hint
    # 'bowl' vẫn bị dựng thành BÌNH: silhouette của một chiếc bát nằm nghiêng
    # trong chồng đo ra heightRatio 0.83–1.13 nên `classify_shape` gọi nó là
    # vase. Không có phép đo nào tách nổi "bát nghiêng" khỏi "bình" (R18 đã
    # chứng minh bằng phép xoay ảnh), nên hint phải được tôn trọng.
    model_type = hint if hint in archetype.PROFILE_SPEC else shape["type"]
    # R7: đo góc nâng TRƯỚC khi dựng profile, vì bề cao silhouette là hình chiếu
    # (H·cos e + R·sin e) và phải được bù lại lúc dựng vật 3D.
    measured = silhouette.measure_profile(mask, box, model_type)
    elevation = silhouette.estimate_view_elevation(measured, model_type, mask)
    lathe = silhouette.extract_lathe_profile(mask, box, model_type, elevation=elevation)
    if lathe is None:
        result["status"] = "rejected"
        result["reason"] = "degenerate"
        return result

    if lathe.get("mask") is not None:
        result["mask"] = lathe["mask"]
    result["modelType"] = model_type
    result["lathePoints"] = lathe["points"]
    result["outerProfile"] = lathe["outerProfile"]
    result["latheMeta"] = lathe["meta"]
    result["shapeSource"] = {"rim": "none", "section": "measured"}
    result["viewElevationDeg"] = None if elevation is None else round(math.degrees(elevation), 1)

    handle = lathe["meta"].get("handle")
    if model_type == "mug" and handle:
        result["handles"] = [{
            "attachY": round(handle["attachY"], 4),
            "reach": round(handle["reachRatio"], 4),
            "side": "right" if handle["outward"] > 0 else "left",
            "holeHeight": round(handle["holeHeight"], 4),
        }]
        result["handleShape"] = {
            "outward": handle["outward"],
            "reachRatio": handle["reachRatio"],
        }
    return result
