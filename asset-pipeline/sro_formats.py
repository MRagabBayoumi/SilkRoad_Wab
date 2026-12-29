"""
Parsers for Silkroad Online binary asset formats (vSRO 1.188):
- DDJ (JMXVDDJ 1000) -> PNG bytes
- BMT (JMXVBMT 0102) -> material list & DDJ texture paths
- BSR (JMXVRES 0109) -> referenced BMS mesh & BMT material paths
- BMS (JMXVBMS 0110) -> vertex positions, normals, UVs, and triangle indices
- M   (JMXVMAPM1000) -> 6x6 blocks of 17x17 terrain heightmap vertices
"""

from __future__ import annotations

import io
import struct
from dataclasses import dataclass
from typing import List, Optional, Tuple
from PIL import Image


def ddj_to_png_bytes(data: bytes) -> bytes:
    if not data.startswith(b"JMXVDDJ"):
        raise ValueError("Not a valid JMXVDDJ file")
    dds_data = data[20:]
    img = Image.open(io.BytesIO(dds_data))
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


@dataclass
class SroMaterial:
    name: str
    texture_path: str


def parse_bmt(data: bytes) -> List[SroMaterial]:
    if not data.startswith(b"JMXVBMT"):
        raise ValueError("Not a valid JMXVBMT file")
    off = 12
    count = struct.unpack_from("<I", data, off)[0]
    off += 4
    materials: List[SroMaterial] = []
    for _ in range(count):
        name_len = struct.unpack_from("<I", data, off)[0]
        off += 4
        name = data[off : off + name_len].decode("cp949", errors="replace")
        off += name_len
        # 4x4 floats (diffuse, ambient, specular, emissive) + shininess(f) + flags(I) = 68+4+4?
        # Standard JMXVBMT 0102: 4*4 floats (64) + float (4) + uint32 flags (4) = 72 bytes
        off += 72
        tex_len = struct.unpack_from("<I", data, off)[0]
        off += 4
        tex_path = data[off : off + tex_len].decode("cp949", errors="replace").replace("\\", "/")
        off += tex_len
        # trailing 7 bytes (filter/unknown) in 0102
        off += 7
        materials.append(SroMaterial(name=name, texture_path=tex_path))
    return materials


@dataclass
class SroResource:
    material_paths: List[str]
    mesh_paths: List[str]


def parse_bsr(data: bytes) -> SroResource:
    if not data.startswith(b"JMXVRES"):
        raise ValueError("Not a valid JMXVRES file")
    ptr_material, ptr_mesh = struct.unpack_from("<II", data, 12)

    # Parse materials
    mat_paths: List[str] = []
    off = ptr_material
    mat_count = struct.unpack_from("<I", data, off)[0]
    off += 4
    for _ in range(mat_count):
        _id, slen = struct.unpack_from("<II", data, off)
        off += 8
        p = data[off : off + slen].decode("cp949", errors="replace").replace("\\", "/")
        off += slen
        mat_paths.append(p)

    # Parse meshes
    mesh_paths: List[str] = []
    off = ptr_mesh
    mesh_count = struct.unpack_from("<I", data, off)[0]
    off += 4
    for idx in range(mesh_count):
        slen = struct.unpack_from("<I", data, off)[0]
        off += 4
        p = data[off : off + slen].decode("cp949", errors="replace").replace("\\", "/")
        off += slen
        mesh_paths.append(p)
        # Some JMXVRES 0109 building BSRs (e.g. cj_pub01, cj_pub03) store a 4-byte per-mesh flag (0 or 1)
        if idx < mesh_count - 1 and off + 8 <= len(data):
            peek_flag, peek_next_len = struct.unpack_from("<II", data, off)
            if peek_flag in (0, 1) and 4 <= peek_next_len < 256 and off + 8 + 4 <= len(data):
                if data[off + 8 : off + 12].lower() in (b"prim", b"res\\"):
                    off += 4

    return SroResource(material_paths=mat_paths, mesh_paths=mesh_paths)


@dataclass
class SroMesh:
    name: str
    material_name: str
    positions: List[Tuple[float, float, float]]
    normals: List[Tuple[float, float, float]]
    uvs: List[Tuple[float, float]]
    indices: List[int]


def parse_bms(data: bytes) -> SroMesh:
    if not data.startswith(b"JMXVBMS"):
        raise ValueError("Not a valid JMXVBMS file")
    ptr_vertex, _ptr_skin, ptr_face = struct.unpack_from("<III", data, 12)

    # Read mesh name & material name from header (starts after 12-byte magic + 10*4 pointers + 2*4 flags = 60? Let's read from +56/+60)
    # Verified JMXVBMS 0110 header:
    # +0..11: magic (12)
    # +12..51: 10 pointers (40 bytes)
    # +52..71: flags & unknown fields (20 bytes; +60=1, +64=0x400, +68=0)
    # +72: name_len(4), name, mat_len(4), mat
    off = 72
    name_len = struct.unpack_from("<I", data, off)[0]
    off += 4
    if 0 < name_len < 256:
        name = data[off : off + name_len].decode("cp949", errors="replace")
        off += name_len
        mat_len = struct.unpack_from("<I", data, off)[0]
        off += 4
        mat_name = data[off : off + mat_len].decode("cp949", errors="replace") if 0 < mat_len < 256 else ""
    else:
        name = "mesh"
        mat_name = ""

    # Parse vertices
    v_off = ptr_vertex
    v_count = struct.unpack_from("<I", data, v_off)[0]
    v_off += 4
    # Compute vertex stride from distance to next section.
    # Static/lightmapped JMXVBMS 0110 files store an ASCII lightmap path right after
    # the vertex array (before ptr_skin/ptr_face), which inflates `raw // v_count` by
    # 1-3 bytes! Always choose the exact 4-byte-aligned Joymax stride whose vertices
    # are all finite and bounded.
    all_ptrs = struct.unpack_from("<10I", data, 12)
    next_ptr = min(p for p in list(all_ptrs) + [len(data)] if p > ptr_vertex)
    raw_bytes = max(0, next_ptr - v_off)
    est = raw_bytes // max(v_count, 1)
    # Candidate strides in Joymax JMXVBMS 0110 (44 base, 52 with lightmap UV, 56/48/40/36/32 variants)
    candidates = [s for s in (52, 44, 48, 56, 40, 36, 32) if s * v_count <= raw_bytes]
    # Prefer the largest valid candidate closest to `est` (aligned down to 4 bytes)
    aligned = est & ~3
    if aligned in candidates:
        candidates.remove(aligned)
        candidates.insert(0, aligned)

    stride = candidates[0] if candidates else max(32, aligned)
    if v_count > 0 and len(candidates) > 1:
        def _score_stride(s: int) -> Tuple[int, int]:
            bad = 0
            sample_n = min(v_count, 32)
            for k in range(sample_n):
                b_off = v_off + k * s
                if b_off + 32 > next_ptr:
                    return (9999, 9999)
                px, py, pz, nx, ny, nz, u, v = struct.unpack_from("<8f", data, b_off)
                nlen2 = nx * nx + ny * ny + nz * nz
                if not (
                    abs(px) < 50000 and abs(py) < 50000 and abs(pz) < 50000
                    and 0.7 <= nlen2 <= 1.35
                    and abs(u) < 500 and abs(v) < 500
                ):
                    bad += 1
            # Prefer standard Joymax strides 52 (lightmapped) and 44 (non-lightmapped) on ties
            pref = {52: 0, 44: 1, 48: 2, 36: 3, 40: 4, 56: 5, 32: 6}.get(s, 10)
            return (bad, pref)

        stride = min(candidates, key=_score_stride)

    positions: List[Tuple[float, float, float]] = []
    normals: List[Tuple[float, float, float]] = []
    uvs: List[Tuple[float, float]] = []

    for i in range(v_count):
        base = v_off + i * stride
        x, y, z, nx, ny, nz, u, v = struct.unpack_from("<8f", data, base)
        positions.append((x, y, z))
        normals.append((nx, ny, nz))
        uvs.append((u, v))

    # Parse faces
    f_off = ptr_face
    f_count = struct.unpack_from("<I", data, f_off)[0]
    f_off += 4
    indices = list(struct.unpack_from(f"<{f_count * 3}H", data, f_off))

    return SroMesh(
        name=name,
        material_name=mat_name,
        positions=positions,
        normals=normals,
        uvs=uvs,
        indices=indices,
    )


def parse_map_m(data: bytes, region_x: int, region_z: int, origin_x: int = 168, origin_z: int = 97) -> SroMesh:
    """
    Parse a Silkroad Map.pk2 .m terrain file (JMXVMAPM1000).
    Each region is 1920x1920 units (6x6 blocks of 16x16 tiles = 96x96 tiles, 20 units per tile).
    """
    if not data.startswith(b"JMXVMAPM"):
        raise ValueError("Not a valid JMXVMAPM file")

    REGION_SIZE = 1920.0
    BLOCK_SIZE = 320.0
    CELL_SIZE = 20.0

    # Offset relative to origin region so Jangan sits near (0, 0, 0) in Babylon.js
    reg_ox = (region_x - origin_x) * REGION_SIZE
    reg_oz = (region_z - origin_z) * REGION_SIZE

    # Build 97x97 height grid from 6x6 blocks of 17x17 vertices
    heights = [[0.0] * 97 for _ in range(97)]
    off = 12
    BLOCK_BYTES = 2575
    for bz in range(6):
        for bx in range(6):
            blk_off = off + (bz * 6 + bx) * BLOCK_BYTES
            # 4-byte block header, then 17*17 vertices (7 bytes each: u16 tex, f32 height, u8 brightness)
            v_off = blk_off + 4
            for lz in range(17):
                for lx in range(17):
                    h = struct.unpack_from("<f", data, v_off + 2)[0]
                    v_off += 7
                    gx = bx * 16 + lx
                    gz = bz * 16 + lz
                    heights[gz][gx] = h

    positions: List[Tuple[float, float, float]] = []
    normals: List[Tuple[float, float, float]] = []
    uvs: List[Tuple[float, float]] = []
    for gz in range(97):
        for gx in range(97):
            wx = reg_ox + gx * CELL_SIZE
            wz = reg_oz + gz * CELL_SIZE
            wy = heights[gz][gx]
            positions.append((wx, wy, wz))
            normals.append((0.0, 1.0, 0.0))
            uvs.append((gx / 96.0, gz / 96.0))

    indices: List[int] = []
    for gz in range(96):
        for gx in range(96):
            i0 = gz * 97 + gx
            i1 = i0 + 1
            i2 = i0 + 97
            i3 = i2 + 1
            indices.extend([i0, i2, i1, i1, i2, i3])

    return SroMesh(
        name=f"terrain_{region_x}_{region_z}",
        material_name="terrain",
        positions=positions,
        normals=normals,
        uvs=uvs,
        indices=indices,
    )
