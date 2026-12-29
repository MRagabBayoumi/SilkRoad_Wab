"""
Minimal, dependency-free glTF 2.0 Binary (.glb) exporter.
Supports multiple mesh primitives, positions, normals, UVs, indices, and embedded PNG textures.
"""

from __future__ import annotations

import json
import struct
from typing import Dict, List, Optional, Tuple
from sro_formats import SroMesh


def _pad4(data: bytes, pad_byte: bytes = b"\x00") -> bytes:
    rem = len(data) % 4
    return data if rem == 0 else data + pad_byte * (4 - rem)


def export_glb(
    out_path: str,
    meshes: List[SroMesh],
    textures_png: Optional[Dict[str, bytes]] = None,
    double_sided: bool = True,
) -> None:
    textures_png = textures_png or {}
    bin_buf = bytearray()
    buffer_views: List[dict] = []
    accessors: List[dict] = []
    images: List[dict] = []
    textures: List[dict] = []
    materials: List[dict] = []
    mat_index_by_name: Dict[str, int] = {}
    mat_index_by_lower: Dict[str, int] = {}

    def add_view(raw: bytes, target: Optional[int] = None) -> int:
        # Align to 4 bytes
        while len(bin_buf) % 4 != 0:
            bin_buf.append(0)
        offset = len(bin_buf)
        bin_buf.extend(raw)
        bv = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        idx = len(buffer_views)
        buffer_views.append(bv)
        return idx

    # Embed textures & materials
    for mat_name, png_bytes in textures_png.items():
        bv_idx = add_view(png_bytes)
        img_idx = len(images)
        images.append({"bufferView": bv_idx, "mimeType": "image/png"})
        tex_idx = len(textures)
        textures.append({"source": img_idx})
        mat_idx = len(materials)
        materials.append({
            "name": mat_name,
            "doubleSided": double_sided,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": tex_idx},
                "metallicFactor": 0.0,
                "roughnessFactor": 0.85,
            },
        })
        mat_index_by_name[mat_name] = mat_idx
        mat_index_by_lower[mat_name.lower()] = mat_idx

    # Default fallback material
    default_mat_idx = len(materials)
    materials.append({
        "name": "default",
        "doubleSided": double_sided,
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.75, 0.72, 0.65, 1.0],
            "metallicFactor": 0.0,
            "roughnessFactor": 0.85,
        },
    })

    gltf_meshes: List[dict] = []
    nodes: List[dict] = []

    for m in meshes:
        if not m.positions or not m.indices:
            continue

        pos_bytes = bytearray()
        min_v = [float("inf"), float("inf"), float("inf")]
        max_v = [float("-inf"), float("-inf"), float("-inf")]
        for x, y, z in m.positions:
            pos_bytes.extend(struct.pack("<3f", x, y, z))
            min_v[0] = min(min_v[0], x); min_v[1] = min(min_v[1], y); min_v[2] = min(min_v[2], z)
            max_v[0] = max(max_v[0], x); max_v[1] = max(max_v[1], y); max_v[2] = max(max_v[2], z)

        norm_bytes = bytearray()
        for nx, ny, nz in m.normals:
            norm_bytes.extend(struct.pack("<3f", nx, ny, nz))

        uv_bytes = bytearray()
        for u, v in m.uvs:
            uv_bytes.extend(struct.pack("<2f", u, v))

        use_u32 = max(m.indices) > 65535
        idx_fmt = "<I" if use_u32 else "<H"
        idx_comp_type = 5125 if use_u32 else 5123  # UNSIGNED_INT or UNSIGNED_SHORT
        idx_bytes = bytearray()
        for idx in m.indices:
            idx_bytes.extend(struct.pack(idx_fmt, idx))

        bv_pos = add_view(bytes(pos_bytes), 34962)
        bv_norm = add_view(bytes(norm_bytes), 34962)
        bv_uv = add_view(bytes(uv_bytes), 34962)
        bv_idx = add_view(bytes(idx_bytes), 34963)

        acc_pos = len(accessors)
        accessors.append({
            "bufferView": bv_pos, "componentType": 5126, "count": len(m.positions),
            "type": "VEC3", "min": min_v, "max": max_v,
        })
        acc_norm = len(accessors)
        accessors.append({
            "bufferView": bv_norm, "componentType": 5126, "count": len(m.normals), "type": "VEC3",
        })
        acc_uv = len(accessors)
        accessors.append({
            "bufferView": bv_uv, "componentType": 5126, "count": len(m.uvs), "type": "VEC2",
        })
        acc_idx = len(accessors)
        accessors.append({
            "bufferView": bv_idx, "componentType": idx_comp_type, "count": len(m.indices), "type": "SCALAR",
        })

        mat_idx = mat_index_by_name.get(
            m.material_name,
            mat_index_by_lower.get(m.material_name.lower(), default_mat_idx),
        )
        mesh_idx = len(gltf_meshes)
        gltf_meshes.append({
            "name": m.name,
            "primitives": [{
                "attributes": {
                    "POSITION": acc_pos,
                    "NORMAL": acc_norm,
                    "TEXCOORD_0": acc_uv,
                },
                "indices": acc_idx,
                "material": mat_idx,
            }],
        })
        nodes.append({"name": m.name, "mesh": mesh_idx})

    gltf = {
        "asset": {"version": "2.0", "generator": "SilkroadWeb AssetPipeline (Phase 1)"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": gltf_meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_buf)}],
    }
    if images:
        gltf["images"] = images
    if textures:
        gltf["textures"] = textures

    json_bytes = _pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    bin_padded = _pad4(bytes(bin_buf), b"\x00")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_padded)

    with open(out_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_padded), 0x004E4942))
        f.write(bin_padded)
