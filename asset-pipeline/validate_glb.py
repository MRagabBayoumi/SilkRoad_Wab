"""
Structural validator and automated unit tests for Phase 1A (BSK, BMS, BAN, GLB).
Validates GLB files before promoting .glb.tmp -> .glb.
"""

from __future__ import annotations

import json
import math
import os
import struct
from typing import Dict, List


def read_glb(path: str) -> tuple[dict, bytes]:
    with open(path, "rb") as f:
        magic, ver, length = struct.unpack("<III", f.read(12))
        assert magic == 0x46546C67, f"Bad GLB magic: {hex(magic)}"
        assert ver == 2, f"Bad glTF version: {ver}"
        jlen, jtype = struct.unpack("<II", f.read(8))
        assert jtype == 0x4E4F534A, "Missing JSON chunk"
        gltf = json.loads(f.read(jlen).decode("utf-8"))
        blen, btype = struct.unpack("<II", f.read(8))
        assert btype == 0x004E4942, "Missing BIN chunk"
        bin_data = f.read(blen)
    return gltf, bin_data


def _read_accessor_floats(gltf: dict, bin_data: bytes, acc_idx: int) -> List[float]:
    acc = gltf["accessors"][acc_idx]
    assert acc["componentType"] == 5126, f"Expected FLOAT accessor at {acc_idx}"
    comp_count = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
    bv = gltf["bufferViews"][acc["bufferView"]]
    off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    total = acc["count"] * comp_count
    vals = struct.unpack_from(f"<{total}f", bin_data, off)
    for v in vals:
        if math.isnan(v) or math.isinf(v):
            raise AssertionError(f"NaN/Inf in accessor {acc_idx}")
    return list(vals)


def validate_skinned_glb(path: str, expected_bones: int, expected_clips: List[str], required_node: str | None = None) -> dict:
    gltf, bin_data = read_glb(path)
    nodes = gltf.get("nodes", [])
    skins = gltf.get("skins", [])
    assert len(skins) == 1, f"Expected 1 skin, got {len(skins)}"
    skin = skins[0]
    assert len(skin["joints"]) == expected_bones, f"Expected {expected_bones} joints, got {len(skin['joints'])}"
    for j in skin["joints"]:
        assert 0 <= j < len(nodes), f"Invalid joint node index {j}"

    # Check inverseBindMatrices
    ibm_vals = _read_accessor_floats(gltf, bin_data, skin["inverseBindMatrices"])
    assert len(ibm_vals) == expected_bones * 16

    if required_node:
        assert any(n.get("name") == required_node for n in nodes), f"Missing node {required_node}"

    # Check mesh attributes & skin weight normalization
    meshes = gltf.get("meshes", [])
    assert len(meshes) > 0, "GLB has 0 meshes"
    for mesh in meshes:
        for prim in mesh.get("primitives", []):
            attrs = prim["attributes"]
            _read_accessor_floats(gltf, bin_data, attrs["POSITION"])
            _read_accessor_floats(gltf, bin_data, attrs["NORMAL"])
            _read_accessor_floats(gltf, bin_data, attrs["TEXCOORD_0"])
            w_vals = _read_accessor_floats(gltf, bin_data, attrs["WEIGHTS_0"])
            for i in range(0, len(w_vals), 4):
                s = w_vals[i] + w_vals[i + 1] + w_vals[i + 2] + w_vals[i + 3]
                assert abs(s - 1.0) < 1e-3, f"Unnormalized skin weight sum {s} at vertex {i // 4}"

            j_acc = gltf["accessors"][attrs["JOINTS_0"]]
            bv = gltf["bufferViews"][j_acc["bufferView"]]
            off = bv.get("byteOffset", 0) + j_acc.get("byteOffset", 0)
            j_vals = struct.unpack_from(f"<{j_acc['count'] * 4}B", bin_data, off)
            for j in j_vals:
                assert 0 <= j < expected_bones, f"Joint index {j} >= {expected_bones}"

    # Check animations
    anims: Dict[str, dict] = {a["name"]: a for a in gltf.get("animations", [])}
    for clip in expected_clips:
        assert clip in anims, f"Missing expected clip '{clip}'"
        anim = anims[clip]
        assert len(anim["channels"]) > 0, f"Empty channels in clip '{clip}'"
        for s in anim["samplers"]:
            t_vals = _read_accessor_floats(gltf, bin_data, s["input"])
            assert all(t_vals[i] <= t_vals[i + 1] for i in range(len(t_vals) - 1)), f"Non-increasing timestamps in '{clip}'"
            _read_accessor_floats(gltf, bin_data, s["output"])

    return {
        "bones": len(skin["joints"]),
        "meshes": len(gltf.get("meshes", [])),
        "clips": list(anims.keys()),
    }


if __name__ == "__main__":
    assets = r"D:\SilkroadServer\web1\web\client\public\assets"
    sg_tmp = os.path.join(assets, "stoneghost.glb.tmp")
    cw_tmp = os.path.join(assets, "chinaman_warrior.glb.tmp")
    if os.path.exists(sg_tmp):
        info = validate_skinned_glb(sg_tmp, 36, ["stand", "walk", "run", "attack", "hit", "die"], "Bip01 R Hand")
        print("stoneghost.glb.tmp VALID:", info)
        os.replace(sg_tmp, os.path.join(assets, "stoneghost.glb"))
    if os.path.exists(cw_tmp):
        info = validate_skinned_glb(cw_tmp, 38, ["stand", "walk", "run", "attack", "hit", "die"], "Bip01 R Hand")
        print("chinaman_warrior.glb.tmp VALID:", info)
        os.replace(cw_tmp, os.path.join(assets, "chinaman_warrior.glb"))
