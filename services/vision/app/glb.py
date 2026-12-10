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


def apply_texture(mesh, texture_image, roughness=0.15, metallic=0.0, planar=False, name="ceramic"):
    uv = _planar_uv(mesh) if planar else _front_uv(mesh)
    material = trimesh.visual.material.PBRMaterial(
        name=name,
        baseColorTexture=texture_image,
        metallicFactor=float(metallic),
        roughnessFactor=float(roughness),
        doubleSided=False,
    )
    mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=material)
    return mesh


def export_glb(mesh):
    return mesh.export(file_type="glb")
