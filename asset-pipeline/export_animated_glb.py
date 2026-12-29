"""
Skinned & Animated glTF 2.0 Binary (.glb) exporter for Silkroad Online (vSRO 1.188).
Exports:
  - web/client/public/assets/stoneghost.glb       (36 bones + stand, walk, run, attack)
  - web/client/public/assets/chinaman_warrior.glb (43 bones + stand, walk, run, attack)
"""

from __future__ import annotations

import json
import os
import posixpath
import struct
from typing import Dict, List, Optional, Tuple

from pk2_reader import Pk2Archive
from sro_anim import (
    Mat4,
    SroAnimation,
    SroSkeleton,
    SroSkinData,
    mat4_from_trs,
    mat4_invert_rigid,
    mat4_mul,
    parse_ban,
    parse_bms_skin,
    parse_bsk,
)
from sro_formats import SroMesh, ddj_to_png_bytes, parse_bms, parse_bmt, parse_bsr

PIPELINE_DIR = os.path.dirname(os.path.abspath(__file__))
_CANDIDATE_ROOTS = [
    os.path.abspath(os.path.join(PIPELINE_DIR, "..", "..")),
    os.path.abspath(os.path.join(PIPELINE_DIR, "..", "..", "..")),
]
WORKSPACE_ROOT = next(
    (r for r in _CANDIDATE_ROOTS if os.path.exists(os.path.join(r, "03_Client", "VSRO_Client", "Data.pk2"))),
    _CANDIDATE_ROOTS[0],
)
DATA_PK2_PATH = os.path.join(WORKSPACE_ROOT, "03_Client", "VSRO_Client", "Data.pk2")
ASSETS_DIR = os.path.abspath(os.path.join(PIPELINE_DIR, "..", "client", "public", "assets"))


def _pad4(data: bytes, pad_byte: bytes = b"\x00") -> bytes:
    rem = len(data) % 4
    return data if rem == 0 else data + pad_byte * (4 - rem)


def _lh_to_rh_pos(v: Tuple[float, float, float]) -> Tuple[float, float, float]:
    return (-v[0], v[1], v[2])


def _lh_to_rh_quat(q: Tuple[float, float, float, float]) -> Tuple[float, float, float, float]:
    return (q[0], -q[1], -q[2], q[3])


def export_skinned_glb(
    out_path: str,
    meshes: List[Tuple[SroMesh, SroSkinData]],
    textures_png: Dict[str, bytes],
    skeleton: SroSkeleton,
    animations: Dict[str, SroAnimation],
    double_sided: bool = True,
) -> None:
    bin_buf = bytearray()
    buffer_views: List[dict] = []
    accessors: List[dict] = []
    images: List[dict] = []
    textures: List[dict] = []
    materials: List[dict] = []
    mat_index_by_name: Dict[str, int] = {}
    mat_index_by_lower: Dict[str, int] = {}

    def add_view(raw: bytes, target: Optional[int] = None) -> int:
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

    # 1. Embed textures & materials
    for mat_name, png_bytes in textures_png.items():
        bv_idx = add_view(png_bytes)
        img_idx = len(images)
        images.append({"bufferView": bv_idx, "mimeType": "image/png"})
        tex_idx = len(textures)
        textures.append({"source": img_idx})
        mat_idx = len(materials)
        materials.append(
            {
                "name": mat_name,
                "doubleSided": double_sided,
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": tex_idx},
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.82,
                },
            }
        )
        mat_index_by_name[mat_name] = mat_idx
        mat_index_by_lower[mat_name.lower()] = mat_idx

    default_mat_idx = len(materials)
    materials.append(
        {
            "name": "default",
            "doubleSided": double_sided,
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.75, 0.72, 0.65, 1.0],
                "metallicFactor": 0.0,
                "roughnessFactor": 0.85,
            },
        }
    )

    # 2. Build skeleton nodes (0 .. B-1) & compute world bind / inverseBindMatrices
    nodes: List[dict] = []
    root_bone_indices: List[int] = []
    local_mats: List[Mat4] = []
    world_mats: List[Optional[Mat4]] = [None] * len(skeleton.bones)

    for i, bone in enumerate(skeleton.bones):
        rh_pos = _lh_to_rh_pos(bone.pos_to_parent)
        rh_rot = _lh_to_rh_quat(bone.rot_to_parent)
        node: dict = {
            "name": bone.name,
            "translation": [float(rh_pos[0]), float(rh_pos[1]), float(rh_pos[2])],
            "rotation": [float(rh_rot[0]), float(rh_rot[1]), float(rh_rot[2]), float(rh_rot[3])],
        }
        child_ids = [skeleton.bone_index[c] for c in bone.children if c in skeleton.bone_index]
        if child_ids:
            node["children"] = child_ids
        nodes.append(node)
        local_mats.append(mat4_from_trs(rh_pos, rh_rot))
        if not bone.parent or bone.parent not in skeleton.bone_index:
            root_bone_indices.append(i)

    def resolve_world(idx: int) -> Mat4:
        cached = world_mats[idx]
        if cached is not None:
            return cached
        bone = skeleton.bones[idx]
        if bone.parent and bone.parent in skeleton.bone_index:
            p_mat = resolve_world(skeleton.bone_index[bone.parent])
            w = mat4_mul(p_mat, local_mats[idx])
        else:
            w = local_mats[idx]
        world_mats[idx] = w
        return w

    ibm_bytes = bytearray()
    for i in range(len(skeleton.bones)):
        inv = mat4_invert_rigid(resolve_world(i))
        ibm_bytes.extend(struct.pack("<16f", *inv))

    bv_ibm = add_view(bytes(ibm_bytes))
    acc_ibm = len(accessors)
    accessors.append(
        {
            "bufferView": bv_ibm,
            "componentType": 5126,
            "count": len(skeleton.bones),
            "type": "MAT4",
        }
    )

    skin_joints = list(range(len(skeleton.bones)))
    skins = [
        {
            "name": "sro_skeleton",
            "inverseBindMatrices": acc_ibm,
            "skeleton": root_bone_indices[0] if root_bone_indices else 0,
            "joints": skin_joints,
        }
    ]

    # 3. Build skinned mesh nodes
    gltf_meshes: List[dict] = []
    scene_nodes: List[int] = list(root_bone_indices)

    for m, skin in meshes:
        if not m.positions or not m.indices:
            continue

        # Build local -> global skeleton bone remap
        remap = [skeleton.bone_index.get(bn, 0) for bn in skin.bone_names]
        if not remap:
            remap = [0]

        pos_bytes = bytearray()
        min_v = [float("inf"), float("inf"), float("inf")]
        max_v = [float("-inf"), float("-inf"), float("-inf")]
        for x, y, z in m.positions:
            rx, ry, rz = _lh_to_rh_pos((x, y, z))
            pos_bytes.extend(struct.pack("<3f", rx, ry, rz))
            min_v[0] = min(min_v[0], rx); min_v[1] = min(min_v[1], ry); min_v[2] = min(min_v[2], rz)
            max_v[0] = max(max_v[0], rx); max_v[1] = max(max_v[1], ry); max_v[2] = max(max_v[2], rz)

        norm_bytes = bytearray()
        for nx, ny, nz in m.normals:
            rnx, rny, rnz = _lh_to_rh_pos((nx, ny, nz))
            norm_bytes.extend(struct.pack("<3f", rnx, rny, rnz))

        uv_bytes = bytearray()
        for u, v in m.uvs:
            uv_bytes.extend(struct.pack("<2f", u, v))

        joints_bytes = bytearray()
        weights_bytes = bytearray()
        for (j0, j1, j2, j3), (w0, w1, w2, w3) in zip(skin.joints, skin.weights):
            gj0 = remap[j0] if j0 < len(remap) else 0
            gj1 = remap[j1] if j1 < len(remap) else 0
            gj2 = remap[j2] if j2 < len(remap) else 0
            gj3 = remap[j3] if j3 < len(remap) else 0
            joints_bytes.extend(struct.pack("<4B", gj0, gj1, gj2, gj3))
            weights_bytes.extend(struct.pack("<4f", w0, w1, w2, w3))

        use_u32 = max(m.indices) > 65535
        idx_fmt = "<I" if use_u32 else "<H"
        idx_comp = 5125 if use_u32 else 5123
        idx_bytes = bytearray()
        for k in range(0, len(m.indices), 3):
            i0, i1, i2 = m.indices[k], m.indices[k + 1], m.indices[k + 2]
            idx_bytes.extend(struct.pack(idx_fmt, i0))
            idx_bytes.extend(struct.pack(idx_fmt, i2))
            idx_bytes.extend(struct.pack(idx_fmt, i1))

        bv_pos = add_view(bytes(pos_bytes), 34962)
        bv_norm = add_view(bytes(norm_bytes), 34962)
        bv_uv = add_view(bytes(uv_bytes), 34962)
        bv_joints = add_view(bytes(joints_bytes), 34962)
        bv_weights = add_view(bytes(weights_bytes), 34962)
        bv_idx = add_view(bytes(idx_bytes), 34963)

        acc_pos = len(accessors)
        accessors.append({"bufferView": bv_pos, "componentType": 5126, "count": len(m.positions), "type": "VEC3", "min": min_v, "max": max_v})
        acc_norm = len(accessors)
        accessors.append({"bufferView": bv_norm, "componentType": 5126, "count": len(m.normals), "type": "VEC3"})
        acc_uv = len(accessors)
        accessors.append({"bufferView": bv_uv, "componentType": 5126, "count": len(m.uvs), "type": "VEC2"})
        acc_joints = len(accessors)
        accessors.append({"bufferView": bv_joints, "componentType": 5121, "count": len(skin.joints), "type": "VEC4"})
        acc_weights = len(accessors)
        accessors.append({"bufferView": bv_weights, "componentType": 5126, "count": len(skin.weights), "type": "VEC4"})
        acc_idx = len(accessors)
        accessors.append({"bufferView": bv_idx, "componentType": idx_comp, "count": len(m.indices), "type": "SCALAR"})

        mat_idx = mat_index_by_name.get(m.material_name, mat_index_by_lower.get(m.material_name.lower(), default_mat_idx))
        mesh_idx = len(gltf_meshes)
        gltf_meshes.append(
            {
                "name": m.name,
                "primitives": [
                    {
                        "attributes": {
                            "POSITION": acc_pos,
                            "NORMAL": acc_norm,
                            "TEXCOORD_0": acc_uv,
                            "JOINTS_0": acc_joints,
                            "WEIGHTS_0": acc_weights,
                        },
                        "indices": acc_idx,
                        "material": mat_idx,
                    }
                ],
            }
        )
        node_idx = len(nodes)
        nodes.append({"name": m.name, "mesh": mesh_idx, "skin": 0})
        scene_nodes.append(node_idx)

    # 4. Build glTF animations
    gltf_anims: List[dict] = []
    for clip_name, anim in animations.items():
        if not anim.times_sec or not anim.tracks:
            continue
        t_bytes = struct.pack(f"<{len(anim.times_sec)}f", *anim.times_sec)
        bv_t = add_view(t_bytes)
        acc_t = len(accessors)
        accessors.append(
            {
                "bufferView": bv_t,
                "componentType": 5126,
                "count": len(anim.times_sec),
                "type": "SCALAR",
                "min": [anim.times_sec[0]],
                "max": [anim.times_sec[-1]],
            }
        )

        samplers: List[dict] = []
        channels: List[dict] = []
        for track in anim.tracks:
            node_idx = skeleton.bone_index.get(track.bone_name)
            if node_idx is None:
                continue
            if len(track.rotations) != len(anim.times_sec):
                continue

            rot_flat = [c for q in track.rotations for c in _lh_to_rh_quat(q)]
            bv_r = add_view(struct.pack(f"<{len(rot_flat)}f", *rot_flat))
            acc_r = len(accessors)
            accessors.append({"bufferView": bv_r, "componentType": 5126, "count": len(track.rotations), "type": "VEC4"})
            s_r = len(samplers)
            samplers.append({"input": acc_t, "output": acc_r, "interpolation": "LINEAR"})
            channels.append({"sampler": s_r, "target": {"node": node_idx, "path": "rotation"}})

            pos_flat = [c for p in track.positions for c in _lh_to_rh_pos(p)]
            bv_p = add_view(struct.pack(f"<{len(pos_flat)}f", *pos_flat))
            acc_p = len(accessors)
            accessors.append({"bufferView": bv_p, "componentType": 5126, "count": len(track.positions), "type": "VEC3"})
            s_p = len(samplers)
            samplers.append({"input": acc_t, "output": acc_p, "interpolation": "LINEAR"})
            channels.append({"sampler": s_p, "target": {"node": node_idx, "path": "translation"}})

        if channels:
            gltf_anims.append({"name": clip_name, "samplers": samplers, "channels": channels})

    gltf: dict = {
        "asset": {"version": "2.0", "generator": "SilkroadWeb Animated Pipeline (Phase 3)"},
        "scene": 0,
        "scenes": [{"nodes": scene_nodes}],
        "nodes": nodes,
        "meshes": gltf_meshes,
        "skins": skins,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_buf)}],
    }
    if images:
        gltf["images"] = images
    if textures:
        gltf["textures"] = textures
    if gltf_anims:
        gltf["animations"] = gltf_anims

    json_bytes = _pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    bin_padded = _pad4(bytes(bin_buf), b"\x00")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_padded)
    with open(out_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_padded), 0x004E4942))
        f.write(bin_padded)


def build_animated_char(pk2: Pk2Archive, bsr_path: str, bsk_path: str, ani_map: Dict[str, str], out_glb: str) -> None:
    res = parse_bsr(pk2.read_file(bsr_path))
    textures_png: Dict[str, bytes] = {}
    for bmt_path in res.material_paths:
        bmt_bytes = pk2.read_file(bmt_path)
        if not bmt_bytes:
            continue
        bmt_dir = posixpath.dirname(bmt_path)
        for mat in parse_bmt(bmt_bytes):
            for c in (mat.texture_path, posixpath.normpath(posixpath.join(bmt_dir, mat.texture_path)), f"prim/mtrl/{mat.texture_path}"):
                ddj = pk2.read_file(c)
                if ddj:
                    try:
                        textures_png[mat.name] = ddj_to_png_bytes(ddj)
                    except Exception:
                        pass
                    break

    skinned_meshes: List[Tuple[SroMesh, SroSkinData]] = []
    for mp in res.mesh_paths:
        bms = pk2.read_file(mp)
        if not bms:
            continue
        try:
            mesh = parse_bms(bms)
            skin = parse_bms_skin(bms)
            skinned_meshes.append((mesh, skin))
        except Exception as ex:
            print(f"  [WARN] skipped {mp}: {ex}")

    skel = parse_bsk(pk2.read_file(bsk_path))
    anims: Dict[str, SroAnimation] = {}
    for clip_name, ban_path in ani_map.items():
        ban = pk2.read_file(ban_path)
        if ban:
            try:
                anims[clip_name] = parse_ban(ban)
            except Exception as ex:
                print(f"  [WARN] anim {clip_name} ({ban_path}) failed: {ex}")

    export_skinned_glb(out_glb, skinned_meshes, textures_png, skel, anims)
    print(f"Saved {out_glb}: {len(skinned_meshes)} skinned meshes, {len(skel.bones)} bones, anims={list(anims.keys())}, {os.path.getsize(out_glb):,} bytes")


def build_multi_bsr_char(
    pk2: Pk2Archive,
    bsr_paths: List[str],
    bsk_path: str,
    ani_map: Dict[str, str],
    out_glb: str,
    keep_mesh_filter=None,
) -> None:
    """Combine multiple BSR files (e.g., base head/hair + full armor set) into one skinned animated GLB."""
    textures_png: Dict[str, bytes] = {}
    skinned_meshes: List[Tuple[SroMesh, SroSkinData]] = []

    for bsr_path in bsr_paths:
        raw_bsr = pk2.read_file(bsr_path)
        if not raw_bsr:
            print(f"  [WARN] missing BSR: {bsr_path}")
            continue
        res = parse_bsr(raw_bsr)
        for bmt_path in res.material_paths:
            bmt_bytes = pk2.read_file(bmt_path)
            if not bmt_bytes:
                continue
            bmt_dir = posixpath.dirname(bmt_path)
            for mat in parse_bmt(bmt_bytes):
                if mat.name in textures_png:
                    continue
                for c in (mat.texture_path, posixpath.normpath(posixpath.join(bmt_dir, mat.texture_path)), f"prim/mtrl/{mat.texture_path}"):
                    ddj = pk2.read_file(c)
                    if ddj:
                        try:
                            textures_png[mat.name] = ddj_to_png_bytes(ddj)
                        except Exception:
                            pass
                        break

        for mp in res.mesh_paths:
            if keep_mesh_filter and bsr_path == bsr_paths[0] and not keep_mesh_filter(mp):
                continue
            bms = pk2.read_file(mp)
            if not bms:
                continue
            try:
                mesh = parse_bms(bms)
                skin = parse_bms_skin(bms)
                skinned_meshes.append((mesh, skin))
            except Exception as ex:
                print(f"  [WARN] skipped {mp}: {ex}")

    skel = parse_bsk(pk2.read_file(bsk_path))
    anims: Dict[str, SroAnimation] = {}
    for clip_name, ban_path in ani_map.items():
        ban = pk2.read_file(ban_path)
        if ban:
            try:
                anims[clip_name] = parse_ban(ban)
            except Exception as ex:
                print(f"  [WARN] anim {clip_name} ({ban_path}) failed: {ex}")

    export_skinned_glb(out_glb, skinned_meshes, textures_png, skel, anims)
    print(f"Saved {out_glb}: {len(skinned_meshes)} skinned meshes, {len(textures_png)} textures, {len(skel.bones)} bones, anims={list(anims.keys())}, {os.path.getsize(out_glb):,} bytes")


def main() -> None:
    os.makedirs(ASSETS_DIR, exist_ok=True)
    with Pk2Archive(DATA_PK2_PATH) as pk2:
        print("Exporting animated Stone Ghost...")
        build_animated_char(
            pk2,
            "res/mob/china/stoneghost.bsr",
            "prim/skel/mob/china/stoneghost.bsk",
            {
                "stand": "prim/ani/mob/china/stoneghost/stoneghost_stand01.ban",
                "walk": "prim/ani/mob/china/stoneghost/stoneghost_walk.ban",
                "run": "prim/ani/mob/china/stoneghost/stoneghost_run.ban",
                "attack": "prim/ani/mob/china/stoneghost/stoneghost_attack01.ban",
                "hit": "prim/ani/mob/china/stoneghost/stoneghost_damage01.ban",
                "die": "prim/ani/mob/china/stoneghost/stoneghost_die.ban",
            },
            os.path.join(ASSETS_DIR, "stoneghost.glb.tmp"),
        )
        print("Exporting animated Chinaman Warrior with authentic Chinese skeleton (chinaman_skel.bsk) + Degree 8 Heavy Armor...")
        build_multi_bsr_char(
            pk2,
            [
                "res/char/china/chinaman_warrior.bsr",
                "res/item/china/man_item/heavy_08_ha.bsr",
                "res/item/china/man_item/heavy_08_sa.bsr",
                "res/item/china/man_item/heavy_08_ba.bsr",
                "res/item/china/man_item/heavy_08_aa.bsr",
                "res/item/china/man_item/heavy_08_la.bsr",
                "res/item/china/man_item/heavy_08_fa.bsr",
            ],
            "prim/skel/char/china/chinaman_skel.bsk",
            {
                "stand": "prim/ani/char/china/man/spear_stand.ban",
                "walk": "prim/ani/char/china/man/spear_walk_fighter.ban",
                "run": "prim/ani/char/china/man/spear_run_fighter.ban",
                "attack": "prim/ani/char/china/man/skill_ch_spear_pierce_a.ban",
                "hit": "prim/ani/char/china/man/chinaman_a_benormalhit.ban",
                "die": "prim/ani/char/china/man/chinaman_a_diehardhit.ban",
            },
            os.path.join(ASSETS_DIR, "chinaman_warrior.glb.tmp"),
            keep_mesh_filter=lambda mp: any(k in mp.lower() for k in ("face", "head", "hair")),
        )


if __name__ == "__main__":
    main()
