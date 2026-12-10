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


def _ray_radii(mask, cx, cy, rays):
    h, w = mask.shape
    thetas = np.linspace(0.0, 2.0 * np.pi, rays, endpoint=False)
    steps = np.arange(0.0, float(np.hypot(w, h)), 0.5)
    xi = np.clip((cx + np.cos(thetas)[:, None] * steps[None, :]).astype(np.int32), 0, w - 1)
    yi = np.clip((cy + np.sin(thetas)[:, None] * steps[None, :]).astype(np.int32), 0, h - 1)
    inside = mask[yi, xi] > 0
    radii = np.zeros(rays)
    for i in range(rays):
        outside = np.nonzero(~inside[i])[0]
        radii[i] = steps[outside[0]] if outside.size else steps[-1]
    return thetas, radii


def _ellipse_radius(thetas, a, b, theta):
    phi = thetas - theta
    c2 = np.cos(phi) ** 2
    s2 = np.sin(phi) ** 2
    return (a * b) / np.sqrt(np.maximum(b * b * c2 + a * a * s2, 1e-12))


def _dominant_harmonic(signal, rays):
    spec = np.fft.rfft(signal)
    amps = np.abs(spec) * 2.0 / rays
    upper = min(C.MODULATION_MAX_HARMONIC, len(amps) - 1)
    best_k = 0
    best_a = 0.0
    for k in range(C.MODULATION_MIN_HARMONIC, upper + 1):
        if amps[k] > best_a:
            best_a = float(amps[k])
            best_k = k
    return best_k, best_a, spec


def estimate_modulation(mask, center=None, rays=C.MODULATION_RAYS):
    primary = _modulation_at(mask, center, rays)
    if primary["source"] == "none":
        return primary
    alt_rays = 256 if rays != 256 else 120
    alternate = _modulation_at(mask, center, alt_rays)
    stable = (
        alternate["source"] == "measured"
        and alternate["k"] == primary["k"]
        and abs(alternate["amplitude"] - primary["amplitude"]) <= 0.35 * primary["amplitude"]
    )
    if not stable:
        return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none",
                "aspect": primary.get("aspect"), "unstable": True}
    return primary


def _modulation_at(mask, center, rays):
    plan = _ellipse_params(mask)
    center = center or _plan_center(mask)
    if center is None:
        return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none"}

    thetas, radii = _ray_radii(mask, center[0], center[1], rays)
    valid = radii > 0
    if valid.sum() < rays * 0.5:
        return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none"}

    if plan is not None:
        _, _, a, b, theta, _ = plan
        predicted = _ellipse_radius(thetas, a, b, theta)
        predicted = np.maximum(predicted, 1e-6)
        signal = (radii - predicted) / predicted
        aspect = a / max(b, 1e-6)
    else:
        mean_r = float(radii[valid].mean())
        if mean_r <= 1e-6:
            return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none"}
        signal = (radii - mean_r) / mean_r
        aspect = 1.0

    best_k, best_a, spec = _dominant_harmonic(signal * valid, rays)
    if best_k == 0 or best_a < C.MODULATION_MIN_AMPLITUDE:
        return {"k": 0, "amplitude": 0.0, "phase": 0.0, "source": "none", "aspect": round(aspect, 3)}
    return {
        "k": int(best_k),
        "amplitude": round(min(best_a, C.MODULATION_MAX_AMPLITUDE), 4),
        "phase": round(float(np.angle(spec[best_k])), 4),
        "source": "measured",
        "aspect": round(aspect, 3),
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
