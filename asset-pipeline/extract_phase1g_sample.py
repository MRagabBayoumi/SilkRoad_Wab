"""
Phase 1G Sample Extractor & Validator (1 Jangan NPC + 3 Jangan/Surrounding Monsters).
Outputs new GLBs to client/public/assets/entities/ without touching any existing GLBs.
"""
from __future__ import annotations

import json
import os
import struct
import sys

PIPELINE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, PIPELINE_DIR)

from export_animated_glb import DATA_PK2_PATH, build_animated_char  # noqa: E402
from pk2_reader import Pk2Archive  # noqa: E402

ASSETS_DIR = os.path.abspath(os.path.join(PIPELINE_DIR, "..", "client", "public", "assets"))
ENTITIES_DIR = os.path.join(ASSETS_DIR, "entities")
SQL_SPAWNS_PATH = r"C:\Users\PC\.gemini\antigravity\brain\d987506b-14be-46a5-a9b6-412e89c8b67e\scratch\sample_spawns_sql.json"

SAMPLE_ENTITIES = [
    {
        "key": "npc_ch_warehouse_m",
        "obj_id": 2013,
        "codename": "NPC_CH_WAREHOUSE_M",
        "display_name": "Jangan Warehouse Keeper",
        "kind": "NPC",
        "bsr": "res/npc/npc/chinasystem_warehousekeeper.bsr",
        "bsk": "prim/skel/npc/china/chinasystem_warehousekeeper.bsk",
        "animations": {
            "stand": "prim/ani/npc/china/chinasystem_warehousekeeper_basic.ban",
            "idle_alt": "prim/ani/npc/china/chinasystem_warehousekeeper_time.ban",
        },
        "glb_file": "npc_ch_warehouse_m.glb",
    },
    {
        "key": "mob_ch_mangnyang",
        "obj_id": 1933,
        "codename": "MOB_CH_MANGNYANG",
        "display_name": "Mangyang",
        "kind": "MONSTER",
        "bsr": "res/mob/china/mangnyang.bsr",
        "bsk": "prim/skel/mob/china/mangnyang.bsk",
        "animations": {
            "stand": "prim/ani/mob/china/mangnyang_stand01.ban",
            "walk": "prim/ani/mob/china/mangnyang_walk.ban",
            "run": "prim/ani/mob/china/mangnyang_run.ban",
            "attack": "prim/ani/mob/china/mangnyang_attack01.ban",
            "hit": "prim/ani/mob/china/mangnyang_damage01.ban",
            "die": "prim/ani/mob/china/mangnyang_die.ban",
        },
        "glb_file": "mob_ch_mangnyang.glb",
    },
    {
        "key": "mob_ch_bigeyeghost",
        "obj_id": 1935,
        "codename": "MOB_CH_BIGEYEGHOST",
        "display_name": "Big-Eyed Ghost",
        "kind": "MONSTER",
        "bsr": "res/mob/china/bigeyeghost.bsr",
        "bsk": "prim/skel/mob/china/bigeye_ghost.bsk",
        "animations": {
            "stand": "prim/ani/mob/china/bigeye_ghost/bigeye_ghost_stand01.ban",
            "walk": "prim/ani/mob/china/bigeye_ghost/bigeye_ghost_walk.ban",
            "run": "prim/ani/mob/china/bigeye_ghost/bigeye_ghost_run.ban",
            "attack": "prim/ani/mob/china/bigeye_ghost/bigeye_ghost_attack01.ban",
            "hit": "prim/ani/mob/china/bigeye_ghost/bigeye_ghost_damage01.ban",
            "die": "prim/ani/mob/china/bigeye_ghost/bigeye_ghost_die.ban",
        },
        "glb_file": "mob_ch_bigeyeghost.glb",
    },
    {
        "key": "mob_ch_gyo",
        "obj_id": 1937,
        "codename": "MOB_CH_GYO",
        "display_name": "Small-Eyed Ghost (Gyo)",
        "kind": "MONSTER",
        "bsr": "res/mob/china/gyo.bsr",
        "bsk": "prim/skel/mob/china/gyo.bsk",
        "animations": {
            "stand": "prim/ani/mob/china/gyo/gyo_stand01.ban",
            "walk": "prim/ani/mob/china/gyo/gyo_walk.ban",
            "run": "prim/ani/mob/china/gyo/gyo_run.ban",
            "attack": "prim/ani/mob/china/gyo/gyo_attack01.ban",
            "hit": "prim/ani/mob/china/gyo/gyo_damage01.ban",
            "die": "prim/ani/mob/china/gyo/gyo_die.ban",
        },
        "glb_file": "mob_ch_gyo.glb",
    },
]


def validate_glb_file(path: str) -> dict:
    with open(path, "rb") as f:
        magic, ver, length = struct.unpack("<III", f.read(12))
        assert magic == 0x46546C67 and ver == 2, f"Invalid GLB header in {path}"
        clen, ctype = struct.unpack("<II", f.read(8))
        assert ctype == 0x4E4F534A, f"Missing JSON chunk in {path}"
        gltf = json.loads(f.read(clen).decode("utf-8"))
    return {
        "file": os.path.basename(path),
        "sizeBytes": os.path.getsize(path),
        "meshes": len(gltf.get("meshes", [])),
        "materials": len(gltf.get("materials", [])),
        "images": len(gltf.get("images", [])),
        "skins": len(gltf.get("skins", [])),
        "bones": len(gltf.get("skins", [{}])[0].get("joints", [])) if gltf.get("skins") else 0,
        "animations": [a.get("name") for a in gltf.get("animations", [])],
    }


def main() -> None:
    os.makedirs(ENTITIES_DIR, exist_ok=True)
    validations = {}

    with Pk2Archive(DATA_PK2_PATH) as pk2:
        for ent in SAMPLE_ENTITIES:
            out_glb = os.path.join(ENTITIES_DIR, ent["glb_file"])
            print(f"[EXTRACT] {ent['codename']} -> {out_glb}")
            build_animated_char(pk2, ent["bsr"], ent["bsk"], ent["animations"], out_glb)
            val = validate_glb_file(out_glb)
            validations[ent["key"]] = val
            print(f"  [VALIDATED] {val}")

    # Build jangan_sample_spawns.json from verified SQL records
    with open(SQL_SPAWNS_PATH, "r", encoding="utf-8-sig") as f:
        sql_rows = json.load(f)
    by_id = {r["ObjID"]: r for r in sql_rows}

    spawns_out = []
    for ent in SAMPLE_ENTITIES:
        r = by_id[ent["obj_id"]]
        wx = (r["X"] - 168) * 1920.0 + r["fLocalPosX"]
        wz = (r["Z"] - 97) * 1920.0 + r["fLocalPosZ"]
        wy = r["fLocalPosY"]
        # vSRO wInitialDir is 16-bit angle (0..65535 -> 0..2*PI)
        yaw_rad = (r["wInitialDir"] / 65536.0) * 6.283185307179586
        spawns_out.append({
            "key": ent["key"],
            "objId": ent["obj_id"],
            "codename": ent["codename"],
            "displayName": ent["display_name"],
            "kind": ent["kind"],
            "level": r["Lvl"] or 1,
            "maxHp": r["MaxHP"] or 100,
            "glbUrl": f"/assets/entities/{ent['glb_file']}",
            "bsr": ent["bsr"],
            "bsk": ent["bsk"],
            "animations": list(validations[ent["key"]]["animations"]),
            "sourceRegion": {"wRegionID": r["wRegionID"], "X": r["X"], "Z": r["Z"], "areaName": r["AreaName"]},
            "localPos": {"x": r["fLocalPosX"], "y": r["fLocalPosY"], "z": r["fLocalPosZ"]},
            "worldPos": {"x": round(wx, 2), "y": round(wy, 2), "z": round(wz, 2)},
            "yawRad": round(yaw_rad, 4),
            "hiveId": r["dwHiveID"],
            "maxTotalCount": r["dwMaxTotalCount"],
            "validation": validations[ent["key"]],
        })

    out_json = os.path.join(ASSETS_DIR, "jangan_sample_spawns.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump({"phase": "1G", "entities": spawns_out}, f, indent=2, ensure_ascii=False)
    print(f"[DONE] Wrote {out_json}")


if __name__ == "__main__":
    main()
