import numpy as np

from . import archetype
from . import constants as C
from . import silhouette


def _plan_center(mask):
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return None
    return float(xs.mean()), float(ys.mean())


def estimate_modulation(mask, center=None, rays=C.MODULATION_RAYS):
    h, w = mask.shape
    center = center or _plan_center(mask)
    if center is None:
        return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none"}
    cx, cy = center

    thetas = np.linspace(0.0, 2.0 * np.pi, rays, endpoint=False)
    steps = np.arange(0.0, float(np.hypot(w, h)), 0.5)
    xs = cx + np.cos(thetas)[:, None] * steps[None, :]
    ys = cy + np.sin(thetas)[:, None] * steps[None, :]
    xi = np.clip(xs.astype(np.int32), 0, w - 1)
    yi = np.clip(ys.astype(np.int32), 0, h - 1)
    inside = mask[yi, xi] > 0

    radii = np.zeros(rays, dtype=np.float64)
    for i in range(rays):
        row = inside[i]
        if not row.any():
            continue
        outside = np.nonzero(~row)[0]
        radii[i] = steps[outside[0]] if outside.size else steps[-1]

    valid = radii > 0
    if valid.sum() < rays * 0.5:
        return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none"}
    mean_r = float(radii[valid].mean())
    if mean_r <= 1e-6:
        return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none"}

    signal = (radii - mean_r) / mean_r
    spec = np.fft.rfft(signal * valid)
    amps = np.abs(spec) * 2.0 / rays
    upper = min(C.MODULATION_MAX_HARMONIC, len(amps) - 1)
    best_k = 0
    best_a = 0.0
    for k in range(C.MODULATION_MIN_HARMONIC, upper + 1):
        if amps[k] > best_a:
            best_a = float(amps[k])
            best_k = k
    if best_k == 0 or best_a < C.MODULATION_MIN_AMPLITUDE:
        return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none"}
    return {
        "k": int(best_k),
        "amplitude": round(min(best_a, C.MODULATION_MAX_AMPLITUDE), 4),
        "phase": round(float(np.angle(spec[best_k])), 4),
        "source": "measured",
    }


def plan_footprint(mask, bbox):
    bw = bbox["maxX"] - bbox["minX"] + 1
    bh = bbox["maxY"] - bbox["minY"] + 1
    half_width = max(1.0, max(bw, bh) / 2.0)
    scene_scale = C.SILHOUETTE_MAX_RADIUS / half_width
    return half_width, scene_scale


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


def analyze(mask, model_type_hint=None, want_modulation=True):
    box = silhouette.bbox_of(mask)
    geometry = silhouette.analyze_geometry(mask, box)
    metrics = dict(geometry["metrics"])
    status = geometry["status"]

    plan_view = (
        status == "partial"
        and (model_type_hint in FLAT_TYPES if model_type_hint else True)
    )
    if status == "partial" and not plan_view:
        status = "ok"
        geometry["reason"] = "ok"

    result = {
        "status": status,
        "reason": geometry["reason"] if status == "rejected" else None,
        "modelType": None,
        "shapeSource": {"rim": "none", "section": "measured"},
        "lathePoints": None,
        "outerProfile": None,
        "latheMeta": None,
        "modulation": {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none"},
        "handles": [],
        "metrics": metrics,
    }

    if status == "rejected":
        return result

    if status == "partial":
        model_type = model_type_hint if model_type_hint in archetype.PROFILE_SPEC else "plate"
        half_width, scene_scale = plan_footprint(mask, box)
        section = reference_section(model_type, half_width, scene_scale)
        result["modelType"] = model_type
        result["lathePoints"] = section["points"]
        result["latheMeta"] = section["meta"]
        result["shapeSource"] = {"rim": "none", "section": "reference"}
        if want_modulation and model_type in ("plate", "bowl"):
            modulation = estimate_modulation(mask)
            result["modulation"] = modulation
            if modulation["source"] == "measured":
                result["shapeSource"]["rim"] = "measured"
        return result

    shape = silhouette.classify_shape(mask, box, "vase")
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
            "attachY": 0.55,
            "reach": round(handle["reachRatio"], 4),
            "side": "right" if handle["outward"] > 0 else "left",
        }]
        result["handleShape"] = {
            "outward": handle["outward"],
            "reachRatio": handle["reachRatio"],
        }
    return result
