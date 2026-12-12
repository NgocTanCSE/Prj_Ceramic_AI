import math

import cv2
import numpy as np

from . import archetype
from . import constants as C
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
        tilt_deg = round(math.degrees(math.acos(min(1.0, min(1.0, 1.0 / ellipse["aspect"])))), 2)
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
        "rim_segments": 8,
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


FLAT_TYPES = ("plate", "bowl")


def _isolate_object(mask):
    total = int(mask.sum())
    comp = silhouette.isolate_largest_component(mask)
    if int(comp.sum()) < total:
        geometry = silhouette.analyze_geometry(comp, silhouette.bbox_of(comp))
        if geometry["status"] != "rejected":
            return comp
    regions = silhouette.split_objects(mask)
    if len(regions) < 2:
        return mask
    best = None
    for reg in regions:
        geometry = silhouette.analyze_geometry(reg, silhouette.bbox_of(reg))
        if geometry["status"] == "rejected":
            continue
        if best is None or int(reg.sum()) > int(best.sum()):
            best = reg
    return best if best is not None else mask


def analyze(mask, model_type_hint=None, want_modulation=True, cropped=False, auto_isolate=False):
    box = silhouette.bbox_of(mask)
    geometry = silhouette.analyze_geometry(mask, box)
    texture_mask = None
    isolated = False
    if (
        not cropped
        and auto_isolate
        and geometry["status"] == "rejected"
        and geometry["reason"] in ("pile", "group")
    ):
        split = _isolate_object(mask)
        if int(split.sum()) < int(mask.sum()):
            mask = split
            box = silhouette.bbox_of(mask)
            geometry = silhouette.analyze_geometry(mask, box)
            texture_mask = split
            isolated = True
    if (
        cropped
        and geometry["status"] == "rejected"
        and geometry["reason"] in ("pile", "group")
    ):
        split = _isolate_object(mask)
        if int(split.sum()) < int(mask.sum()):
            mask = split
            box = silhouette.bbox_of(mask)
            geometry = silhouette.analyze_geometry(mask, box)
            texture_mask = split
        isolated = True
        if geometry["status"] == "rejected":
            geometry = dict(geometry)
            geometry["status"] = "ok"
            geometry["reason"] = "cropped"
    metrics = dict(geometry["metrics"])
    status = geometry["status"]
    if cropped:
        isolated = True

    hint = model_type_hint if model_type_hint in archetype.PROFILE_SPEC else None
    flat_isolated = isolated and hint in FLAT_TYPES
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

    if status == "rejected":
        return result

    if plan_view:
        model_type = hint if hint in FLAT_TYPES else "plate"
        footprint = plan_footprint(mask, box)
        section = reference_section(model_type, footprint["halfWidth"], footprint["sceneScale"])
        result["modelType"] = model_type
        result["lathePoints"] = section["points"]
        result["latheMeta"] = section["meta"]
        result["shapeSource"] = {"rim": "none", "section": "reference"}
        result["footprint"] = footprint
        if want_modulation and model_type in ("plate", "bowl"):
            modulation = estimate_modulation(mask)
            result["modulation"] = modulation
            if modulation["source"] == "measured":
                result["shapeSource"]["rim"] = "measured"
        return result

    shape = silhouette.classify_shape(mask, box, hint or "vase")
    model_type = shape["type"]
    lathe = silhouette.extract_lathe_profile(mask, box, model_type)
    if lathe is None:
        result["status"] = "rejected"
        result["reason"] = "degenerate"
        return result

    result["modelType"] = model_type
    result["lathePoints"] = lathe["points"]
    result["outerProfile"] = lathe["outerProfile"]
    result["latheMeta"] = lathe["meta"]
    result["shapeSource"] = {"rim": "none", "section": "measured"}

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
