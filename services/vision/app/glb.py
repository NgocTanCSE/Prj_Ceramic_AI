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


def _decal_uv(mesh, front_frac=0.78, vband=None, vband_mouth=None, inner_uv=None,
              elevation_deg=0.0, solid_top=False):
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

    # R46: bán kính MẶT NGOÀI theo độ cao, đo từ chính lưới thân (bỏ component
    # quai). Lòng/đáy lòng là điểm nằm BÊN TRONG vỏ tại cùng độ cao
    # (r < ~outer_r). Trước R46 tiêu chí `radius < 0.90*wall` so với bán kính
    # lớn nhất toàn thân nên bắt nhầm cả mặt loe của đế (r 0.55–0.75R, normal
    # hướng lên) ở bình có đế loe (vase-006: 77.8% đỉnh đế dùng swatch lòng
    # màu vàng thay vì mặt ngoài màu đen).

    # R42: ảnh gốc là phép chiếu trực giao ở góc nâng e: hàng ảnh của một điểm
    # mặt ngoài là S = y·cos e − z·sin e (z là độ sâu hướng tới camera), KHÔNG
    # phải y. Map v theo y làm hoa văn ở mặt trước lệch dọc ~r·sin e (vase-001
    # e=14.3° → lệch ~7-16% chiều cao). Dùng đúng S cho mặt ngoài; t vẫn dùng
    # cho phân loại trong/đáy.
    elev = np.radians(float(elevation_deg or 0.0))
    S = y * np.cos(elev) - z * np.sin(elev)
    s_min = float(S.min())
    s_span = max(1e-9, float(np.ptp(S)))
    t_proj = np.clip((S - s_min) / s_span, 0.0, 1.0)

    # R46: outer_r_at_y — bán kính mặt ngoài lớn nhất theo từng dải y, chỉ lấy
    # đỉnh THÂN (bỏ quai để quai không thổi phồng outer_r và ăn nhầm thành thân).
    try:
        body_mask = ~_handle_vertex_mask(mesh)
    except Exception:
        body_mask = np.ones(y.shape, dtype=bool)
    if not bool(body_mask.any()):
        body_mask = np.ones(y.shape, dtype=bool)
    nbins = 160
    y_norm = np.clip((y - y_min) / y_span, 0.0, 1.0)
    bin_idx = np.minimum(nbins - 1, (y_norm * (nbins - 1)).astype(int))
    outer_bin = np.full(nbins, np.nan, dtype=np.float64)
    for _b in range(nbins):
        sel_b = body_mask & (bin_idx == _b)
        if bool(sel_b.any()):
            outer_bin[_b] = float(radius[sel_b].max())
    valid_b = np.nonzero(~np.isnan(outer_bin))[0]
    if valid_b.size >= 2:
        outer_fill = np.interp(np.arange(nbins), valid_b, outer_bin[valid_b])
        outer_r_at_y = outer_fill[bin_idx]
    else:
        outer_r_at_y = np.full_like(radius, float(radius[body_mask].max()))

    inner = (
        # R32: thành trong thật: normal hướng kính vào trong nhưng loại đáy lõm phía
        # dưới của vỏ ngoài (normal.y < -0.35 cũng có inward < -0.15).
        (inward < -0.15) & (normals[:, 1] > -0.35)
    ) | (
        # R46: đáy lòng phải nằm BÊN TRONG vỏ tại cùng độ cao (r < 0.94·outer_r);
        # mặt loe của đế nằm TRÊN vỏ (r ≈ outer_r) nên không còn bị bắt nhầm.
        (normals[:, 1] > 0.55) & (radius < 0.94 * outer_r_at_y) & (t < 0.62)
    ) | (
        # R11: VÀNH MIỆNG (mặt phẳng trên cùng của mô hình tròn xoay) cũng nhìn
        # thấy từ trên; nếu để nó là "mặt ngoài" thì nó lấy hàng texture v=1.0 —
        # đúng hàng viền tối của ảnh — và tạo một vòng đen quanh miệng dù lòng
        # cốc đã trắng. Ảnh chỉ cho biết miệng màu gì qua dải miệng, nên vành
        # cũng phải lấy dải đó. R44: chỉ mặt VÀNH/TRÊN thật (normal gần thẳng
        # đứng, không hướng kính ra ngoài). Vai vòm của bình (vase-001 t 0.90–
        # 0.98) có normal.y 0.7–0.96 nhưng hướng kính ra ngoài mạnh → phải giữ
        # texture mặt ngoài, nếu không sẽ bị cắt thành dải swatch phẳng ngang.
        (normals[:, 1] > 0.55) & (t > 0.85) & (inward <= 0.15)
    ) | (
        # R48: vành/mặt trên cùng (đỉnh vòm kín, vd vase-001 solid_top): đỉnh
        # nón cực nhỏ bị UV lathe dồn về một điểm nên hoa văn xoắn tít; cho
        # vành trên cùng + mặt đỉnh dùng swatch men phẳng (cùng màu lòng/men
        # thật) để đỉnh mịn như ảnh.
        (t > 0.985) & (normals[:, 1] > 0.15)
    )

    # R50: vật ĐÓNG ĐỈNH (nắp+núm, solidTop) không có lòng/miệng. Trước đây
    # các điều kiện "inner" (normal hướng lên ở đỉnh / t>0.985) gán nắp vào
    # swatch phẳng → nắp mất hoa văn/viền nâu và trông như khối trơn. Tắt hẳn
    # nhánh inner cho solid_top; nắp dùng chính phép chiếu ảnh (decal).
    if solid_top:
        inner = np.zeros_like(inner)

    if vband is not None:
        foot_v, rim_v = float(vband[0]), float(vband[1])
        foot_v = min(0.98, max(0.0, foot_v))
        rim_v = min(1.0, max(foot_v + 0.02, rim_v))
        outer_v = foot_v + (rim_v - foot_v) * t_proj
        # R11: mặt TRONG (thành trong + đáy lòng) lấy màu từ dải v của CHÍNH vùng
        # miệng (mouth_band do texture phát hiện), không đoán bằng hằng số.
        # `_texture_band` trả rim_v = 1.0 = hàng trên cùng của ảnh, mà hàng đó là
        # viền tối của vành chứ không phải lòng cốc → nếu dùng nó thì lòng trắng
        # hoá đen. Trước đây `inner_low=0.90` cũng rơi vào vùng thân.
        inner_low = 0.90
        inner_high = 0.96
        if vband_mouth is not None:
            inner_low = min(0.985, max(inner_low, float(vband_mouth[0])))
            inner_high = min(0.985, max(inner_low + 0.02, float(vband_mouth[1])))
        inner_v = inner_low + (inner_high - inner_low) * t
        v = np.where(inner, inner_v, outer_v)
    else:
        v = 1.0 - t_proj

    # R8: u phải khớp ĐÚNG phép chiếu của ảnh, tức theo sin(φ) chứ không theo φ.
    # Ảnh là phép chiếu trực giao: một điểm ở góc φ có toạ độ màn hình x = R·sinφ,
    # nên cột ảnh tương ứng là (sinφ+1)/2. Công thức cũ chia đều theo φ nên đẩy
    # hoa văn ra phía hai mép silhouette: hoa ở chính diện bị kéo ngang gần 1.4 lần
    # (vase-006: chùm hoa hướng dương thành vệt ngang).
    #   u = ff·(0.5 + 0.5·sinφ)
    # Dùng chung một công thức cho cả vòng là LIÊN TỤC: φ=−π/2 → 0, φ=0 → 0.5ff,
    # φ=π/2 → ff, φ=π → 0.5ff, φ=3π/2 → 0. Nhờ vậy mặt sau là ảnh lật gương của
    # dải trước (có hoa văn, không phải mảng phẳng) và khớp u ở cả hai mép
    # silhouette — điều mà công thức ghép hai nửa trước đây phải dựng thủ công.
    phi = np.arctan2(x, z)
    u = float(front_frac) * (0.5 + 0.5 * np.sin(phi))

    # R50: mặt TRÊN của nắp (normal hướng lên) chiếu thẳng theo x (planar
    # ngang) vào ảnh, thay vì u theo sin(phi) của thành trụ (gây kéo hoa văn/
    # màu núm thành vòng quanh nắp). v vẫn là phép chiếu S của ảnh.
    if solid_top:
        top_face = normals[:, 1] > 0.15
        if bool(top_face.any()):
            body_r = max(1e-6, float(np.percentile(radius, 99.0)))
            u_top = float(front_frac) * 0.5 * (
                1.0 + np.clip(x / body_r, -1.0, 1.0)
            )
            u = np.where(top_face, u_top, u)

    # R31: mặt trong + đáy lòng + vành miệng dùng MỘT swatch phẳng duy nhất do
    # build_lathe_texture ghi vào vùng texture ngoài mặt ngoài sử dụng; u/v hằng
    # nên không quét qua nhiều hàng ảnh ngoài. Fallback cũ giữ cho caller không
    # truyền inner_uv.
    if inner.any():
        if isinstance(inner_uv, dict):
            # R50: dải gradient lòng bình — u cố định trong swatch, v đi từ
            # sát vành (sáng, đúng màu miệng ảnh) xuống đáy lòng (tối) theo
            # độ cao chuẩn hoá t, để miệng bình nhìn rõ là hốc rỗng có chiều sâu.
            u0 = float(inner_uv["u0"])
            u1 = float(inner_uv["u1"])
            v0 = float(inner_uv["v0"])
            v1 = float(inner_uv["v1"])
            d_top = float(inner_uv.get("depth_top", 0.92))
            d_bot = float(inner_uv.get("depth_bottom", 0.08))
            s_in = np.clip((t - d_bot) / max(1e-6, d_top - d_bot), 0.0, 1.0)
            # mặt vành trên cùng (vành miệng) luôn lấy màu sáng sát vành
            rim_flat = (normals[:, 1] > 0.55) & (t > 0.85) & (inward <= 0.15)
            s_in = np.where(rim_flat, 1.0, s_in)
            u = np.where(inner, 0.5 * (u0 + u1), u)
            v = np.where(inner, v0 + s_in * (v1 - v0), v)
        elif inner_uv is not None:
            u = np.where(inner, float(inner_uv[0]), u)
            v = np.where(inner, float(inner_uv[1]), v)
        else:
            u = np.where(inner, 0.5 * float(front_frac), u)

    u = np.clip(u, 0.0, 0.985)
    v = np.clip(v, 0.012, 0.988)
    return np.stack([u, v], axis=1).astype(np.float64)


def _handle_vertex_mask(mesh):
    """Đỉnh thuộc component quai (mesh ghép từ thân + quai rời).

    Thân là component nhiều đỉnh nhất (tròn xoay 128 lát cắt); các component
    nhỏ còn lại là quai. Không đụng tới UV của thân.
    """
    n = len(mesh.vertices)
    if n == 0 or len(mesh.faces) == 0:
        return np.zeros(n, dtype=bool)
    try:
        edges = mesh.edges_unique
        comps = trimesh.graph.connected_components(
            edges, nodes=np.arange(n), min_len=1
        )
    except Exception:
        return np.zeros(n, dtype=bool)
    if len(comps) <= 1:
        return np.zeros(n, dtype=bool)
    # R43: chọn THÂN là component có bề cao (y-span) lớn nhất, không theo số
    # đỉnh — quai đùn từ silhouette (marching cubes) có thể nhiều đỉnh hơn thân
    # lathe thô (mug-003 chỉ 62 điểm profile) nên chọn theo số đỉnh sẽ gán nhầm
    # swatch phẳng cho thân.
    verts = np.asarray(mesh.vertices, dtype=np.float64)
    def _span(comp):
        idx = np.asarray(comp, dtype=int)
        if idx.size == 0:
            return 0.0
        ys = verts[idx, 1]
        return float(ys.max() - ys.min())
    comps = sorted(comps, key=_span, reverse=True)
    mask = np.zeros(n, dtype=bool)
    for comp in comps[1:]:
        mask[np.asarray(comp, dtype=int)] = True
    return mask


def apply_texture(mesh, texture_image, roughness=0.15, metallic=0.0, planar=False,
                  decal=False, front_frac=0.78, vband=None, vband_mouth=None,
                  inner_uv=None, name="ceramic", normal_texture=None,
                  roughness_texture=None, elevation_deg=0.0, solid_top=False,
                  handle_uv=None):
    if planar:
        uv = _planar_uv(mesh)
    elif decal:
        uv = _decal_uv(mesh, front_frac, vband=vband, vband_mouth=vband_mouth,
                       inner_uv=inner_uv, elevation_deg=elevation_deg,
                       solid_top=solid_top)
        handle_mask = _handle_vertex_mask(mesh)
        if handle_mask.any():
            uv = np.asarray(uv, dtype=np.float64).copy()
            # R48: quai lấy men từ dải sát biên trái texture (cột men nền, không
            # có hoa văn in) nhưng trải theo chiều cao + bề dày để giữ hạt men/
            # sắc độ như thân thay vì một texel phẳng như nhựa. Giữ u < 0.02 để
            # không lọt vào vùng cổng đo hoa văn thân (u>0.02).
            hv = np.asarray(mesh.vertices, dtype=np.float64)[handle_mask]
            all_v = np.asarray(mesh.vertices, dtype=np.float64)
            yspan_h = max(1e-9, float(np.ptp(all_v[:, 1])))
            th = np.clip((hv[:, 1] - float(all_v[:, 1].min())) / yspan_h, 0.0, 1.0)
            rad_h = np.hypot(hv[:, 0], hv[:, 2])
            rmin_h = float(rad_h.min())
            rspan_h = max(1e-9, float(rad_h.max() - rmin_h))
            fh = np.clip((rad_h - rmin_h) / rspan_h, 0.0, 1.0)
            if isinstance(handle_uv, dict):
                # R50: swatch men thật của quai (vàng kim/trắng speckle) do
                # build_lathe_texture chép từ vùng quai trong ảnh.
                hu0 = float(handle_uv["u0"])
                hu1 = float(handle_uv["u1"])
                hv0 = float(handle_uv["v0"])
                hv1 = float(handle_uv["v1"])
                uv[handle_mask, 0] = hu0 + (hu1 - hu0) * fh
                uv[handle_mask, 1] = hv0 + (hv1 - hv0) * th
            else:
                if vband is not None:
                    fv = min(0.98, max(0.0, float(vband[0])))
                    rv = min(1.0, max(fv + 0.02, float(vband[1])))
                    vh = fv + (rv - fv) * th
                else:
                    vh = 1.0 - th
                # Fallback R48b: dải men trái texture (u 0.03–0.16).
                uv[handle_mask, 0] = 0.03 + 0.13 * fh
                uv[handle_mask, 1] = np.clip(0.22 + 0.56 * th, 0.03, 0.97)
    else:
        uv = _front_uv(mesh)
    material = trimesh.visual.material.PBRMaterial(
        name=name,
        baseColorTexture=texture_image,
        metallicFactor=float(metallic),
        roughnessFactor=float(roughness),
        normalTexture=normal_texture,
        metallicRoughnessTexture=roughness_texture,
        doubleSided=True,
    )
    mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=material)
    return mesh


def export_glb(mesh):
    return mesh.export(file_type="glb")
