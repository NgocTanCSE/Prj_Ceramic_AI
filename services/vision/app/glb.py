import numpy as np
import trimesh


def _planar_uv(mesh):
    verts = mesh.vertices
    x = verts[:, 0]
    y = verts[:, 1]
    z = verts[:, 2]
    u = (x - float(x.min())) / max(1e-9, float(np.ptp(x)))
    v = (z - float(z.min())) / max(1e-9, float(np.ptp(z)))
    return np.stack([u, v], axis=1).astype(np.float64)


def _front_uv(mesh):
    verts = mesh.vertices
    x = verts[:, 0]
    y = verts[:, 1]
    z = verts[:, 2]

    half_width = float(np.abs(x).max()) if x.size else 1.0
    u = 0.5 + 0.5 * (x / max(half_width, 1e-9))

    v = 1.0 - (y - float(y.min())) / max(1e-9, float(np.ptp(y)))
    return np.stack([u, v], axis=1).astype(np.float64)


def _decal_uv(mesh, front_frac=0.78, vband=None):
    verts = mesh.vertices
    x = verts[:, 0]
    y = verts[:, 1]
    z = verts[:, 2]

    x_min = float(x.min())
    x_max = float(x.max())
    span = max(1e-9, x_max - x_min)
    u_base = (x - x_min) / span

    radial = np.stack([x, np.zeros_like(x), z], axis=1)
    radius = np.linalg.norm(radial, axis=1)
    safe = np.where(radius > 1e-9, radius, 1.0)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float64)
    inward = (normals[:, 0] * radial[:, 0] + normals[:, 2] * radial[:, 2]) / safe
    wall = np.percentile(radius, 99.0) if radius.size else 1.0

    y_min = float(y.min())
    y_span = max(1e-9, float(np.ptp(y)))
    t = (y - y_min) / y_span

    inner = (inward < -0.15) | (
        (normals[:, 1] > 0.55) & (radius < 0.90 * max(wall, 1e-9)) & (t < 0.62)
    )

    if vband is not None:
        foot_v, rim_v = float(vband[0]), float(vband[1])
        foot_v = min(0.98, max(0.0, foot_v))
        rim_v = min(1.0, max(foot_v + 0.02, rim_v))
        outer_v = foot_v + (rim_v - foot_v) * t
        inner_top = 0.94 if rim_v < 0.90 else 1.0
        inner_mid = rim_v + 0.5 * (inner_top - rim_v)
        inner_y = y[inner]
        i_min = float(inner_y.min()) if inner_y.size else y_min
        i_span = max(1e-9, float(y.max()) - i_min)
        inner_t = np.clip((y - i_min) / i_span, 0.0, 1.0)
        inner_v = inner_mid + (inner_top - inner_mid) * inner_t
        v = np.where(inner, inner_v, outer_v)
    else:
        v = 1.0 - t

    front = u_base * float(front_frac)
    back = float(front_frac) + 0.5 * (1.0 - float(front_frac))
    u = np.where((z >= 0.0) | inner, front, back)
    v = np.clip(v, 0.012, 0.988)
    return np.stack([u, v], axis=1).astype(np.float64)


def apply_texture(mesh, texture_image, roughness=0.15, metallic=0.0, planar=False,
                  decal=False, front_frac=0.78, vband=None, name="ceramic"):
    if planar:
        uv = _planar_uv(mesh)
    elif decal:
        uv = _decal_uv(mesh, front_frac, vband=vband)
    else:
        uv = _front_uv(mesh)
    material = trimesh.visual.material.PBRMaterial(
        name=name,
        baseColorTexture=texture_image,
        metallicFactor=float(metallic),
        roughnessFactor=float(roughness),
        doubleSided=True,
    )
    mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=material)
    return mesh


def export_glb(mesh):
    return mesh.export(file_type="glb")
