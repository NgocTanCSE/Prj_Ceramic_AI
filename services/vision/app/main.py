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

import base64
import hashlib
import math
import os
import time
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import constants as C
from . import glb as glb_mod
from . import mask as mask_mod
from . import mesh as mesh_mod
from . import pipeline
from . import texture as texture_mod

MODEL_DIR = Path(os.environ.get("VISION_MODEL_DIR", "/tmp/vision-models"))
MODEL_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Ceramic Vision", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["POST", "GET"],
    allow_headers=["*"],
)

_segmenter = mask_mod.Segmenter(os.environ.get("VISION_MODEL", "u2netp"))


class Options(BaseModel):
    wantGlb: bool = True
    wantMask: bool = True
    wantProfile: bool = False
    bakeTexture: bool = True
    wallThicknessMm: float = C.WALL_THICKNESS_MM
    roughness: float = C.GLB_ROUGHNESS
    longEdge: int = C.MEASURE_RESOLUTION
    crop: list[float] | None = None
    autoIsolate: bool = False


class PhotoRequest(BaseModel):
    imageBase64: str = Field(min_length=16)
    productId: str | None = None
    modelTypeHint: str | None = None
    options: Options = Field(default_factory=Options)


def _decode(data_url):
    if data_url.strip().lower().startswith("data:") and "," in data_url:
        data_url = data_url.split(",", 1)[1]
    try:
        return base64.b64decode(data_url, validate=False)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"invalid base64: {exc}") from exc


def _digest(raw):
    return hashlib.sha256(raw).hexdigest()[:16]


def _apply_crop(raw, crop):
    if not crop or len(crop) != 4:
        return raw
    import io

    from PIL import Image

    try:
        image = Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception:
        return raw
    width, height = image.size
    left, top, right, bottom = (float(v) for v in crop)
    left, right = sorted((max(0.0, min(1.0, left)), max(0.0, min(1.0, right))))
    top, bottom = sorted((max(0.0, min(1.0, top)), max(0.0, min(1.0, bottom))))
    x0, x1 = int(round(left * width)), int(round(right * width))
    y0, y1 = int(round(top * height)), int(round(bottom * height))
    if x1 - x0 < 8 or y1 - y0 < 8:
        return raw
    box = image.crop((x0, y0, x1, y1))
    buffer = io.BytesIO()
    box.save(buffer, format="PNG")
    return buffer.getvalue()


def _empty_result(seg_source, timings):
    return {
        "success": True,
        "status": "rejected",
        "reason": "degenerate",
        "modelType": None,
        "shapeSource": {"rim": "none", "section": "reference"},
        "viewElevationDeg": None,
        "lathePoints": None,
        "outerProfile": None,
        "modulation": None,
        "handles": [],
        "metrics": {"ellipseIoU": 0.0, "widestAt": 0.0, "topRatio": 0.0, "openGapShare": 0.0},
        "warnings": ["degenerate"],
        "segmentation": seg_source,
        "maskPng": None,
        "glbUrl": None,
        "glbBase64": None,
        "surface": None,
        "timings": timings,
    }


def _plate_plan(shape, mask):
    if shape.get("family") == "plate-leaf":
        # R50d: plan của lá là đúng silhouette ảnh nhìn từ trên (không kéo
        # ellipse). Texture planar-top vì vậy phải phủ đúng bbox lá, trục
        # thẳng (theta=0), không xoay/kéo theo ellipse fit 1.49×.
        box = (shape.get("metrics") or {}).get("plateLeafBBox")
        width = float(np.asarray(mask).shape[1])
        if box:
            x0, y0 = float(box["minX"]), float(box["minY"])
            x1, y1 = float(box["maxX"]), float(box["maxY"])
        else:
            m = np.asarray(mask) > 0
            rows = np.nonzero(m.any(axis=1))[0]
            cols = np.nonzero(m.any(axis=0))[0]
            if rows.size == 0 or cols.size == 0 or width <= 1e-9:
                return None
            x0, x1 = float(cols.min()), float(cols.max())
            y0, y1 = float(rows.min()), float(rows.max())
        cx = (x0 + x1) / 2.0
        cy = (y0 + y1) / 2.0
        a = (x1 - x0 + 1.0) / 2.0
        b = (y1 - y0 + 1.0) / 2.0
        if a <= 1e-9 or b <= 1e-9 or width <= 1e-9:
            return None
        return (cx / width, cy / width, a / width, b / width, 0.0)
    footprint = shape.get("footprint") or {}
    ellipse = footprint.get("ellipse")
    if not ellipse:
        return None
    width = float(mask.shape[1])
    return (
        ellipse["center"][0] / width,
        ellipse["center"][1] / width,
        (ellipse["major"] / 2.0) / width,
        (ellipse["minor"] / 2.0) / width,
        math.radians(ellipse["angleDeg"]),
    )


def _texture_band(shape, mask):
    trim = ((shape.get("latheMeta") or {}).get("trim") or {})
    if not trim or mask is None:
        return None
    rows = np.nonzero(np.asarray(mask).any(axis=1))[0]
    if rows.size == 0:
        return None
    top = float(rows.min())
    height_px = max(1.0, float(rows.max()) - top + 1.0)
    try:
        rim_row = float(trim["endRow"])
        foot_row = float(trim["startRow"])
    except (KeyError, TypeError, ValueError):
        return None
    rim_v = 1.0 - (rim_row - top) / height_px
    foot_v = 1.0 - (foot_row - top) / height_px
    return (foot_v, rim_v)


def _process(raw, product_id=None, model_type_hint=None, options=None):
    options = options or Options()
    timings = {"segmentMs": 0, "shapeMs": 0, "meshMs": 0, "glbMs": 0}

    cropped = bool(options.crop)
    raw = _apply_crop(raw, options.crop)

    started = time.time()
    mask, seg_source = _segmenter.alpha_mask(raw)
    timings["segmentMs"] = int((time.time() - started) * 1000)

    if int(mask.sum()) < 50:
        return _empty_result(seg_source, timings)

    started = time.time()
    hint = model_type_hint or (product_id or "").replace("pottery-", "").split("-")[0] or None
    shape = pipeline.analyze(mask, hint, cropped=cropped, auto_isolate=bool(options.autoIsolate))
    timings["shapeMs"] = int((time.time() - started) * 1000)
    # Mask mà pipeline THẬT SỰ dùng để dựng dáng. Với ảnh nhiều vật, nó là một
    # vật đã tách — dùng mask gốc ở đây sẽ xuất ra mask của cả bộ và làm texture
    # lấy cả nền giữa các vật.
    used_mask = shape.get("mask")
    if used_mask is not None:
        mask = used_mask

    fallback_type = hint if hint in ("vase", "mug", "bowl", "plate") else None
    result = {
        "success": True,
        "status": shape["status"],
        "reason": shape["reason"],
        "modelType": shape["modelType"] or fallback_type,
        "shapeSource": shape["shapeSource"],
        "viewElevationDeg": shape.get("viewElevationDeg"),
        "lathePoints": shape["lathePoints"] if options.wantProfile else None,
        "lathePointCount": len(shape["lathePoints"] or []),
        "outerProfile": shape.get("outerProfile") if options.wantProfile else None,
        "modulation": shape["modulation"],
        "handles": shape["handles"],
        "footprint": shape.get("footprint"),
        "family": shape.get("family"),
        "planOutline": shape.get("planOutline"),
        "metrics": shape["metrics"],
        "warnings": [shape["reason"]] if shape["reason"] else [],
        "segmentation": seg_source,
        "maskPng": mask_mod.mask_to_data_url(mask) if options.wantMask else None,
        "glbUrl": None,
        "glbBase64": None,
        "timings": timings,
    }

    if shape["status"] == "rejected" or not shape["lathePoints"]:
        return result

    meta = shape.get("latheMeta") or {}
    result["latheMeta"] = meta
    started = time.time()
    mesh = mesh_mod.build_mesh(
        shape["lathePoints"],
        shape["modulation"],
        shape["handles"],
        shape["modelType"],
        height_units=meta.get("heightUnits"),
        max_radius=meta.get("maxRadius"),
        plan_outline=shape.get("planOutline"),
    )
    timings["meshMs"] = int((time.time() - started) * 1000)

    if mesh is None:
        result["warnings"].append("mesh-build-failed")
        return result

    result["mesh"] = {
        "vertices": int(len(mesh.vertices)),
        "faces": int(len(mesh.faces)),
        "watertight": bool(mesh.is_watertight),
        "windingConsistent": bool(mesh.is_winding_consistent),
        "volumeUnits": round(abs(float(mesh.volume)), 4),
    }
    if not mesh.is_watertight:
        result["warnings"].append("mesh-not-watertight")

    if not options.wantGlb:
        return result

    if options.bakeTexture:
        # `partial` bao gồm cả hai thứ khác bản chất: (a) đĩa/chén nhìn từ trên
        # có `footprint` (mặt bằng — planar-top đúng) và (b) dáng mẫu từ ảnh
        # chồng vật (`fromPile`) — với bát/bình đứng thì planar-top đặt u=x, v=z
        # và hoa văn nằm sai chỗ (hoa ở đáy thay vì miệng). Chỉ (a) mới planar.
        planar = shape["status"] == "partial" and shape.get("footprint") is not None
        plan = _plate_plan(shape, mask) if planar else None
        tex_mask = shape.get("textureMask")
        if tex_mask is None:
            tex_mask = mask
        # R14: dải ảnh phải là BỀ MẶT TRÒN XOAY (quanh trục xoay), không phải cả
        # bbox — với cốc có quai bbox rộng hơn thân ~24% nên quai/nền lọt vào
        # texture và thân bị nén. Trục và bán kính lớn nhất đã đo trong latheMeta.
        trim = meta.get("trim") or {}
        body_center = body_half = None
        axis_px = meta.get("axisX")
        max_r_px = trim.get("maxRowRadius")
        mask_w = float(np.asarray(mask).shape[1])
        if axis_px is not None and max_r_px is not None and mask_w > 0:
            body_center = float(axis_px) / mask_w
            body_half = float(max_r_px) * 1.02 / mask_w
        handle_meta = meta.get("handle") or {}
        handle_path = handle_meta.get("path") or []
        handle_span = None
        if handle_path:
            t_vals = [float(p.get("t", 0.0)) for p in handle_path if isinstance(p, dict)]
            if t_vals:
                handle_span = (min(t_vals), max(t_vals))
        texture_image, texture_meta = texture_mod.build_texture(
            raw, tex_mask, plan=plan, body_center=body_center, body_half=body_half,
            symmetric_body=bool(shape.get("modelType") == "mug" and handle_meta),
            handle_span=handle_span,
            handle_outward=handle_meta.get("outward"),
        )
        if options.wantMask:
            # Nội bộ cho cổng đo: mask MÀ texture dùng (với pile là một vật đã
            # tách, khác maskPng của pile).
            result["_textureMaskPng"] = mask_mod.mask_to_data_url(tex_mask)
        surface = dict(texture_meta.get("surface") or {})
        if shape.get("flatGlaze") and not planar:
            # Fallback cho pile không tách được vật đơn: men phẳng lấy màu men
            # trội từ mẩu nhỏ, chỉ chuyển sắc nhẹ theo chiều cao (không hoa văn
            # phóng to từ mảnh vụn, không ghost vật hàng xóm).
            from PIL import Image

            base = np.clip(
                np.asarray(texture_meta.get("baseColor") or [236, 232, 220], dtype=np.float64),
                0.0, 255.0,
            ).reshape(1, 1, 3)
            size = texture_image.size
            shade = 1.0 + 0.06 * np.linspace(-1.0, 1.0, size[1], dtype=np.float64)[:, None, None]
            rgb = np.clip(base * shade, 0.0, 255.0).astype(np.uint8)
            rgb = np.broadcast_to(rgb, (size[1], size[0], 3)).copy()
            rgba = np.dstack([rgb, np.full((size[1], size[0]), 255, dtype=np.uint8)])
            texture_image = Image.fromarray(rgba, mode="RGBA")
            texture_meta = dict(texture_meta, flatGlaze=True)
            surface = {"relief": 0.0, "roughness": float(C.GLB_ROUGHNESS),
                       "achromaticDetail": 0.0}
        surface["normalMap"] = bool(surface.get("relief", 0.0) >= 0.35)
        surface["roughnessMap"] = True
        # R42: roughness theo bề mặt ảnh (men bóng vs chạm khắc), không hằng số.
        # `options.roughness` là tham số cũ (client/API luôn gửi 0.15 mặc định)
        # nên KHÔNG được dùng để đè kết quả đo — nếu dùng, mọi GLB lại bóng 0.15.
        surface_roughness = float(surface.get("roughness", C.GLB_ROUGHNESS))
        if planar:
            final_texture = texture_image
            normal_img, rough_img = texture_mod.build_surface_maps(
                final_texture, surface["relief"]
            )
            surface["normalMap"] = normal_img is not None
            glb_mod.apply_texture(
                mesh, final_texture, surface_roughness, planar=True,
                normal_texture=normal_img, roughness_texture=rough_img,
            )
            result["uvMode"] = "planar-top"
        else:
            from_pile = bool((shape.get("metrics") or {}).get("fromPile"))
            if from_pile:
                # R49: ảnh pile — lòng/viền lấy từ phễu miệng của vùng MỘT vật
                # (tex_mask), không lấy từ mask cả chồng.
                photo_mouth_color = texture_mod.estimate_pile_mouth_color(raw, tex_mask)
                inner_override = photo_mouth_color
            else:
                photo_mouth_color = texture_mod.estimate_mouth_color(
                    raw, mask, shape.get("viewElevationDeg")
                )
                inner_override = None
            handle_swatch = None
            if shape.get("modelType") == "mug" and handle_meta:
                try:
                    handle_swatch = texture_mod.build_handle_swatch(raw, mask, meta)
                except Exception:
                    handle_swatch = None
            lathe_texture, front_frac, mouth_band, inner_uv, handle_uv = (
                texture_mod.build_lathe_texture(
                    texture_image, texture_meta.get("baseColor") or [236, 232, 220],
                    photo_mouth_color=photo_mouth_color,
                    inner_color_override=inner_override,
                    handle_swatch=handle_swatch,
                )
            )
            final_texture = lathe_texture
            normal_img, rough_img = texture_mod.build_surface_maps(
                final_texture, surface["relief"]
            )
            surface["normalMap"] = normal_img is not None
            glb_mod.apply_texture(
                mesh, final_texture, surface_roughness,
                decal=True, front_frac=front_frac, vband=_texture_band(shape, tex_mask),
                vband_mouth=mouth_band, inner_uv=inner_uv,
                normal_texture=normal_img, roughness_texture=rough_img,
                elevation_deg=shape.get("viewElevationDeg") or 0.0,
                solid_top=bool(meta.get("solidTop")),
                handle_uv=handle_uv,
            )
            result["uvMode"] = "lathe-decal"
        result["texture"] = texture_meta
        result["surface"] = {
            "relief": round(float(surface.get("relief", 0.0)), 4),
            "roughness": round(float(surface_roughness), 4),
            "normalMap": bool(surface.get("normalMap")),
            "roughnessMap": bool(surface.get("roughnessMap")),
            "achromaticDetail": surface.get("achromaticDetail", 0.0),
        }

    started = time.time()
    payload = glb_mod.export_glb(mesh)
    glb_path = MODEL_DIR / f"{_digest(raw)}.glb"
    glb_path.write_bytes(payload)
    timings["glbMs"] = int((time.time() - started) * 1000)

    result["glbBytes"] = len(payload)
    result["glbBase64"] = base64.b64encode(payload).decode("ascii")
    result["glbUrl"] = f"/internal/models/{glb_path.name}"

    width, height = mask.shape[1], mask.shape[0]
    observed_aspect = meta.get("heightUnits", 0.0) / max(1e-6, 2.0 * meta.get("maxRadius", 1.0))
    result["dimensions"] = mesh_mod.describe_dimensions(
        shape["modelType"], observed_aspect,
        from_pile=bool(shape["metrics"].get("fromPile")),
    )
    result["volumeMl"] = mesh_mod.capacity_ml(shape["lathePoints"], result["dimensions"]["heightMm"])
    result["wallThickness"] = {"mm": 4.0, "source": "assumed"}
    return result


@app.get("/internal/health")
def health():
    status = _segmenter.status()
    return {
        "ok": True,
        "service": "ceramic-vision",
        "version": "1.0.0",
        "models": {status["model"]: status["available"]},
        "segmentationError": status["error"],
    }


@app.get("/internal/models/{name}")
def get_model(name: str):
    path = MODEL_DIR / os.path.basename(name)
    if not path.exists():
        raise HTTPException(status_code=404, detail="model not found")
    return FileResponse(path, media_type="model/gltf-binary")


@app.post("/internal/photo-to-glb")
async def photo_to_glb(payload: Request):
    body = await payload.json()
    if not isinstance(body, dict) or not isinstance(body.get("imageBase64"), str):
        raise HTTPException(status_code=400, detail="imageBase64 required")
    raw = _decode(body["imageBase64"])
    options = Options(**{k: v for k, v in (body.get("options") or {}).items() if k in Options.model_fields})
    if body.get("options", {}).get("longEdge"):
        _segmenter.long_edge = int(body["options"]["longEdge"])
    started = time.time()
    result = _process(raw, body.get("productId"), body.get("modelTypeHint"), options)
    result["timings"]["totalMs"] = int((time.time() - started) * 1000)
    if result.get("glbUrl"):
        result["glbUrl"] = str(payload.base_url).rstrip("/") + result["glbUrl"]
    return JSONResponse(content=result)


@app.post("/internal/objects")
async def list_objects(payload: Request):
    """Đếm vật trong ảnh, tách từng vật, phân loại TỪNG vật riêng.

    Đây là bước 1-3 của luồng "ảnh 2D → kiểm tra số lượng vật → tách → phân loại
    theo loại riêng → 3D". FE dùng `box` (toạ độ chuẩn hoá) để cắt vùng ảnh của
    từng vật ở ĐỘ PHÂN GIẢI GỐC, rồi gọi `/internal/photo-to-glb` cho từng vùng
    với `modelTypeHint` đúng — nhờ vậy dựng đĩa lá không kéo theo đĩa vuông.
    """
    body = await payload.json()
    if not isinstance(body, dict) or not isinstance(body.get("imageBase64"), str):
        raise HTTPException(status_code=400, detail="imageBase64 required")
    raw = _decode(body["imageBase64"])
    options = Options(**{k: v for k, v in (body.get("options") or {}).items() if k in Options.model_fields})
    raw = _apply_crop(raw, options.crop)
    mask, seg_source = _segmenter.alpha_mask(raw)
    if int(mask.sum()) < 50:
        return JSONResponse(content={"success": True, "count": 0, "objects": [],
                                     "segmentation": seg_source})
    hint = body.get("modelTypeHint")
    objects = pipeline.describe_objects(mask, hint)
    return JSONResponse(content={
        "success": True,
        "count": len(objects),
        "objects": objects,
        "segmentation": seg_source,
        "maskPng": mask_mod.mask_to_data_url(mask) if options.wantMask else None,
    })


@app.post("/internal/analyze")
async def analyze_only(payload: Request):
    body = await payload.json()
    if not isinstance(body, dict) or not isinstance(body.get("imageBase64"), str):
        raise HTTPException(status_code=400, detail="imageBase64 required")
    raw = _decode(body["imageBase64"])
    mask, seg_source = _segmenter.alpha_mask(raw)
    shape = pipeline.analyze(mask, body.get("modelTypeHint"))
    shape["segmentation"] = seg_source
    shape["maskPng"] = mask_mod.mask_to_data_url(mask)
    return JSONResponse(content=shape)
