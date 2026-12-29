"""
Reusable Joymax vSRO 1.188 skeleton, animation, and skinning parsers:
  - JMXVBSK 0101 (.bsk) : Skeleton hierarchy & bind poses
  - JMXVBAN 0102 (.ban) : Per-bone keyframe animations (quat + translation)
  - JMXVBMS 0110 skin   : Per-vertex bone indices & normalized weights
"""

from __future__ import annotations

import math
import struct
from dataclasses import dataclass, field
from typing import Dict, List, Tuple

Vec3 = Tuple[float, float, float]
Quat = Tuple[float, float, float, float]  # (x, y, z, w)
Mat4 = List[float]  # column-major 16 floats (glTF convention)


def quat_normalize(q: Quat) -> Quat:
    x, y, z, w = q
    n = math.sqrt(x * x + y * y + z * z + w * w)
    if n < 1e-8:
        return (0.0, 0.0, 0.0, 1.0)
    return (x / n, y / n, z / n, w / n)


def mat4_from_trs(pos: Vec3, quat: Quat) -> Mat4:
    """Build column-major 4x4 matrix from translation + unit quaternion (x,y,z,w)."""
    x, y, z, w = quat_normalize(quat)
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    return [
        1.0 - 2.0 * (yy + zz), 2.0 * (xy + wz),       2.0 * (xz - wy),       0.0,
        2.0 * (xy - wz),       1.0 - 2.0 * (xx + zz), 2.0 * (yz + wx),       0.0,
        2.0 * (xz + wy),       2.0 * (yz - wx),       1.0 - 2.0 * (xx + yy), 0.0,
        pos[0],                pos[1],                pos[2],                1.0,
    ]


def mat4_mul(a: Mat4, b: Mat4) -> Mat4:
    """Column-major 4x4 matrix multiply: out = a * b."""
    out = [0.0] * 16
    for col in range(4):
        for row in range(4):
            out[col * 4 + row] = (
                a[0 * 4 + row] * b[col * 4 + 0]
                + a[1 * 4 + row] * b[col * 4 + 1]
                + a[2 * 4 + row] * b[col * 4 + 2]
                + a[3 * 4 + row] * b[col * 4 + 3]
            )
    return out


def mat4_invert_rigid(m: Mat4) -> Mat4:
    """Invert a rigid (rotation + translation) column-major 4x4 matrix."""
    # Transpose upper-left 3x3
    r00, r10, r20 = m[0], m[1], m[2]
    r01, r11, r21 = m[4], m[5], m[6]
    r02, r12, r22 = m[8], m[9], m[10]
    tx, ty, tz = m[12], m[13], m[14]
    itx = -(r00 * tx + r10 * ty + r20 * tz)
    ity = -(r01 * tx + r11 * ty + r21 * tz)
    itz = -(r02 * tx + r12 * ty + r22 * tz)
    return [
        r00, r01, r02, 0.0,
        r10, r11, r12, 0.0,
        r20, r21, r22, 0.0,
        itx, ity, itz, 1.0,
    ]


@dataclass
class SroBone:
    name: str
    parent: str
    bone_type: int
    rot_to_parent: Quat
    pos_to_parent: Vec3
    rot_to_origin: Quat
    pos_to_origin: Vec3
    children: List[str] = field(default_factory=list)


@dataclass
class SroSkeleton:
    bones: List[SroBone]
    bone_index: Dict[str, int]


def parse_bsk(data: bytes) -> SroSkeleton:
    if not data.startswith(b"JMXVBSK"):
        raise ValueError("Not a valid JMXVBSK file")
    bone_count = struct.unpack_from("<I", data, 12)[0]
    off = 16
    bones: List[SroBone] = []
    bone_index: Dict[str, int] = {}

    for i in range(bone_count):
        b_type = data[off]
        off += 1
        nlen = struct.unpack_from("<I", data, off)[0]
        off += 4
        name = data[off : off + nlen].decode("ascii", "replace")
        off += nlen
        plen = struct.unpack_from("<I", data, off)[0]
        off += 4
        parent = data[off : off + plen].decode("ascii", "replace")
        off += plen

        rtp = struct.unpack_from("<4f", data, off); off += 16
        ptp = struct.unpack_from("<3f", data, off); off += 12
        rto = struct.unpack_from("<4f", data, off); off += 16
        pto = struct.unpack_from("<3f", data, off); off += 12
        # local transform (ignored — we compute cleanly from parent/origin)
        off += 28

        ccnt = struct.unpack_from("<I", data, off)[0]
        off += 4
        children: List[str] = []
        for _ in range(ccnt):
            clen = struct.unpack_from("<I", data, off)[0]
            off += 4
            children.append(data[off : off + clen].decode("ascii", "replace"))
            off += clen

        bone_index[name] = i
        bones.append(
            SroBone(
                name=name,
                parent=parent,
                bone_type=b_type,
                rot_to_parent=quat_normalize(rtp),
                pos_to_parent=ptp,
                rot_to_origin=quat_normalize(rto),
                pos_to_origin=pto,
                children=children,
            )
        )

    return SroSkeleton(bones=bones, bone_index=bone_index)


@dataclass
class SroBoneTrack:
    bone_name: str
    rotations: List[Quat]
    positions: List[Vec3]


@dataclass
class SroAnimation:
    name: str
    duration_sec: float
    fps: int
    times_sec: List[float]
    tracks: List[SroBoneTrack]


def parse_ban(data: bytes) -> SroAnimation:
    if not data.startswith(b"JMXVBAN"):
        raise ValueError("Not a valid JMXVBAN file")
    off = 20  # 12B magic + 8B flags
    nlen = struct.unpack_from("<I", data, off)[0]
    off += 4
    name = data[off : off + nlen].decode("ascii", "replace")
    off += nlen

    duration_ms, fps, _unk, kf_count = struct.unpack_from("<IIII", data, off)
    off += 16
    times_ms = struct.unpack_from(f"<{kf_count}I", data, off)
    off += kf_count * 4
    times_sec = [t / 1000.0 for t in times_ms]

    bone_count = struct.unpack_from("<I", data, off)[0]
    off += 4
    tracks: List[SroBoneTrack] = []
    for _ in range(bone_count):
        blen = struct.unpack_from("<I", data, off)[0]
        off += 4
        bname = data[off : off + blen].decode("ascii", "replace")
        off += blen
        bkf = struct.unpack_from("<I", data, off)[0]
        off += 4
        rots: List[Quat] = []
        poss: List[Vec3] = []
        prev_q: Quat | None = None
        for _ in range(bkf):
            rx, ry, rz, rw, px, py, pz = struct.unpack_from("<7f", data, off)
            off += 28
            q = quat_normalize((rx, ry, rz, rw))
            # Enforce shortest-path hemisphere continuity for glTF LINEAR slerp
            if prev_q is not None:
                dot = prev_q[0]*q[0] + prev_q[1]*q[1] + prev_q[2]*q[2] + prev_q[3]*q[3]
                if dot < 0.0:
                    q = (-q[0], -q[1], -q[2], -q[3])
            prev_q = q
            rots.append(q)
            poss.append((px, py, pz))
        tracks.append(SroBoneTrack(bone_name=bname, rotations=rots, positions=poss))

    return SroAnimation(
        name=name,
        duration_sec=duration_ms / 1000.0,
        fps=fps,
        times_sec=times_sec,
        tracks=tracks,
    )


@dataclass
class SroSkinData:
    bone_names: List[str]
    joints: List[Tuple[int, int, int, int]]
    weights: List[Tuple[float, float, float, float]]


def parse_bms_skin(bms_data: bytes) -> SroSkinData:
    """Parse ptr_skin section from a JMXVBMS 0110 mesh."""
    ptr_vert, ptr_skin, ptr_face = struct.unpack_from("<III", bms_data, 12)
    v_count = struct.unpack_from("<I", bms_data, ptr_vert)[0]
    if ptr_skin == 0 or ptr_skin >= ptr_face:
        raise ValueError("BMS has no skin section")

    off = ptr_skin
    bone_count = struct.unpack_from("<I", bms_data, off)[0]
    off += 4
    bone_names: List[str] = []
    for _ in range(bone_count):
        blen = struct.unpack_from("<I", bms_data, off)[0]
        off += 4
        bone_names.append(bms_data[off : off + blen].decode("ascii", "replace"))
        off += blen

    remaining = ptr_face - off
    if bone_count == 0 and remaining == 0:
        # Unskinned rigid prop sub-mesh inside a rigged character/NPC BSR -> bind rigidly to root joint 0
        return SroSkinData(
            bone_names=[],
            joints=[(0, 0, 0, 0)] * v_count,
            weights=[(1.0, 0.0, 0.0, 0.0)] * v_count,
        )
    stride = remaining // max(v_count, 1)
    joints: List[Tuple[int, int, int, int]] = []
    weights: List[Tuple[float, float, float, float]] = []
    if stride == 6:
        for i in range(v_count):
            base = off + i * 6
            i0, w0, i1, w1 = struct.unpack_from("<BHBH", bms_data, base)
            if i0 >= bone_count:
                raise ValueError(f"Vertex {i} primary joint index out of range ({i0} >= {bone_count})")
            if i1 == 0xFF and w1 == 0:
                joints.append((i0, 0, 0, 0))
                weights.append((1.0, 0.0, 0.0, 0.0))
                continue
            if i1 >= bone_count:
                raise ValueError(f"Vertex {i} secondary joint index out of range ({i1} >= {bone_count})")
            s = float(w0 + w1)
            if s <= 0.0:
                joints.append((i0, 0, 0, 0))
                weights.append((1.0, 0.0, 0.0, 0.0))
            else:
                fw0 = w0 / s
                fw1 = 1.0 - fw0
                joints.append((i0, i1, 0, 0))
                weights.append((fw0, fw1, 0.0, 0.0))
    elif stride == 3:
        for i in range(v_count):
            base = off + i * 3
            i0, _w0 = struct.unpack_from("<BH", bms_data, base)
            if i0 >= bone_count:
                raise ValueError(f"Vertex {i} joint index out of range ({i0} >= {bone_count})")
            joints.append((i0, 0, 0, 0))
            weights.append((1.0, 0.0, 0.0, 0.0))
    else:
        raise ValueError(f"Unsupported BMS skin vertex stride: {stride} (rem={remaining}, v={v_count})")

    return SroSkinData(bone_names=bone_names, joints=joints, weights=weights)
