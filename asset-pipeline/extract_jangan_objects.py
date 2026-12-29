"""
Reverse-engineered JMXVMAPO1001 (.o2) + JMXVOBJI1000 (object.ifo) extractor
for Silkroad Online (vSRO 1.188).

Extracts all static world objects (buildings, walls, gates, trees, props) placed
in the 6 Jangan regions (X=167..169, Z=97..98), converts unique .bsr models to
GLB inside client/public/assets/objects/, and writes jangan_objects.json.
"""

from __future__ import annotations

import json
import os
import posixpath
import re
import struct
from typing import Dict, List, Set, Tuple

from glb_exporter import export_glb
from pk2_reader import Pk2Archive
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
CLIENT_DIR = os.path.join(WORKSPACE_ROOT, "03_Client", "VSRO_Client")
PUBLIC_ASSETS_DIR = os.path.abspath(os.path.join(PIPELINE_DIR, "..", "client", "public", "assets"))
OBJECTS_OUT_DIR = os.path.join(PUBLIC_ASSETS_DIR, "objects")

ORIGIN_X = 168
ORIGIN_Z = 97
REGION_SIZE = 1920.0
JANGAN_REGIONS = [(x, z) for z in (97, 98) for x in (167, 168, 169)]


def parse_object_ifo(ifo_bytes: bytes) -> Dict[int, str]:
    lines = ifo_bytes.decode("ascii", "ignore").splitlines()
    if not lines or not lines[0].startswith("JMXVOBJI"):
        raise ValueError("Invalid object.ifo magic")
    result: Dict[int, str] = {}
    for line in lines[2:]:
        m = re.match(r'\s*(\d+)\s+0x[0-9a-fA-F]+\s+"([^"]+)"', line)
        if m:
            result[int(m.group(1))] = m.group(2).replace("\\", "/").lower()
    return result


def parse_o2(data: bytes) -> Tuple[List[dict], int, int]:
    """Parse JMXVMAPO1001 (.o2): 12-byte magic + 144 (12x12) buckets.

    Wait: verified empirically on 97/168.o2:
      Header: 12B magic "JMXVMAPO1001"
      Bucket layout (144 buckets):
        - First bucket starts at offset 12 with 4-byte unknown + uint16 count
        - Subsequent buckets: 6-byte unknown + uint16 count? Wait: check bucket
          count + stride = 30B (<IfffHfBBIH -> 4+4+4+4+2+4+1+1+4+2 = 30 bytes)
    """
    if len(data) < 12 or not data[:12].startswith(b"JMXVMAPO1001"):
        raise ValueError(f"Unsupported .o2 magic: {data[:12]!r}")

    entries: List[dict] = []
    pos = 12
    buckets = 0
    for _ in range(144):
        if pos + 2 > len(data):
            break
        count = struct.unpack_from("<H", data, pos)[0]
        pos += 2
        for _ in range(count):
            if pos + 30 > len(data):
                break
            obj_id, x, y, z, unk_s, theta, is_big, unk_b, inst_id, rid = struct.unpack_from(
                "<IfffHfBBIH", data, pos
            )
            entries.append(
                {
                    "objId": obj_id,
                    "x": x,
                    "y": y,
                    "z": z,
                    "theta": theta,
                    "isBig": is_big,
                    "instId": inst_id,
                    "regionId": rid,
                    "rx": rid & 0xFF,
                    "rz": (rid >> 8) & 0xFF,
                }
            )
            pos += 30
        buckets += 1

    return entries, buckets, pos


def convert_bsr(data_pk2: Pk2Archive, bsr_path: str, out_glb: str) -> bool:
    bsr_bytes = data_pk2.read_file(bsr_path)
    if not bsr_bytes:
        return False
    res = parse_bsr(bsr_bytes)
    textures_png: Dict[str, bytes] = {}
    for bmt_path in res.material_paths:
        bmt_bytes = data_pk2.read_file(bmt_path)
        if not bmt_bytes:
            continue
        bmt_dir = posixpath.dirname(bmt_path)
        for mat in parse_bmt(bmt_bytes):
            tex_rel = mat.texture_path
            for c in (
                tex_rel,
                posixpath.normpath(posixpath.join(bmt_dir, tex_rel)),
                f"prim/mtrl/{tex_rel}",
            ):
                ddj_bytes = data_pk2.read_file(c)
                if ddj_bytes:
                    try:
                        textures_png[mat.name] = ddj_to_png_bytes(ddj_bytes)
                    except Exception:
                        pass
                    break

    meshes: List[SroMesh] = []
    for bms_path in res.mesh_paths:
        bms_bytes = data_pk2.read_file(bms_path)
        if not bms_bytes:
            continue
        try:
            mesh = parse_bms(bms_bytes)
            if mesh.positions and mesh.indices:
                meshes.append(mesh)
        except Exception:
            pass

    if not meshes:
        return False
    export_glb(out_glb, meshes, textures_png)
    return True


def main() -> None:
    os.makedirs(OBJECTS_OUT_DIR, exist_ok=True)

    print("Opening Data.pk2 & parsing navmesh/object.ifo...")
    with Pk2Archive(os.path.join(CLIENT_DIR, "Data.pk2")) as data_pk2:
        ifo_bytes = data_pk2.read_file("navmesh/object.ifo") or b""
        obj_map = parse_object_ifo(ifo_bytes)
        print(f"  Loaded {len(obj_map):,} object definitions from object.ifo")

        print("\nOpening Map.pk2 & parsing Jangan .o2 files...")
        raw_instances: List[dict] = []
        with Pk2Archive(os.path.join(CLIENT_DIR, "Map.pk2")) as map_pk2:
            for rx, rz in JANGAN_REGIONS:
                o2_path = f"{rz}/{rx}.o2"
                o2_bytes = map_pk2.read_file(o2_path)
                if not o2_bytes:
                    print(f"  [WARN] Missing {o2_path}")
                    continue
                entries, buckets, end_pos = parse_o2(o2_bytes)
                print(
                    f"  {o2_path}: {len(o2_bytes):>6,} B | buckets={buckets:>3} | "
                    f"end={end_pos:>6,}/{len(o2_bytes):,} | raw_entries={len(entries)}"
                )
                raw_instances.extend(entries)

        # Deduplicate overlapping bucket entries
        seen: Set[Tuple[int, int, float, float, float]] = set()
        unique_instances: List[dict] = []
        unique_obj_ids: Set[int] = set()
        for e in raw_instances:
            if e["objId"] not in obj_map:
                continue
            if not (166 <= e["rx"] <= 170 and 96 <= e["rz"] <= 99):
                continue
            key = (e["objId"], e["regionId"], round(e["x"], 2), round(e["y"], 2), round(e["z"], 2))
            if key in seen:
                continue
            seen.add(key)
            world_x = (e["rx"] - ORIGIN_X) * REGION_SIZE + e["x"]
            world_z = (e["rz"] - ORIGIN_Z) * REGION_SIZE + e["z"]
            # Keep objects within the 6 Jangan regions (+ generous 300m border)
            if not (-2220.0 <= world_x <= 4140.0 and -300.0 <= world_z <= 4140.0):
                continue
            unique_obj_ids.add(e["objId"])
            unique_instances.append(
                {
                    "objId": e["objId"],
                    "bsr": obj_map[e["objId"]],
                    "x": round(world_x, 3),
                    "y": round(e["y"], 3),
                    "z": round(world_z, 3),
                    "theta": round(e["theta"], 5),
                    "region": f"{e['rx']},{e['rz']}",
                }
            )

        print(
            f"\nDeduplicated: {len(unique_instances)} placed instances across "
            f"{len(unique_obj_ids)} unique object models."
        )

        # Convert unique models to GLB
        converted: Set[int] = set()
        failed: List[Tuple[int, str]] = []
        for idx, obj_id in enumerate(sorted(unique_obj_ids), 1):
            bsr_path = obj_map[obj_id]
            out_glb = os.path.join(OBJECTS_OUT_DIR, f"{obj_id}.glb")
            if os.path.exists(out_glb) and os.path.getsize(out_glb) > 0:
                converted.add(obj_id)
                continue
            try:
                ok = convert_bsr(data_pk2, bsr_path, out_glb)
                if ok:
                    converted.add(obj_id)
                else:
                    failed.append((obj_id, bsr_path))
            except Exception as ex:
                failed.append((obj_id, f"{bsr_path} ({ex})"))
            if idx % 25 == 0 or idx == len(unique_obj_ids):
                print(f"  Converted {idx}/{len(unique_obj_ids)} (ok={len(converted)}, failed={len(failed)})")

        # Filter manifest to converted models only
        final_instances = [i for i in unique_instances if i["objId"] in converted]
        models_meta = {
            str(oid): {
                "url": f"/assets/objects/{oid}.glb",
                "bsr": obj_map[oid],
                "sizeBytes": os.path.getsize(os.path.join(OBJECTS_OUT_DIR, f"{oid}.glb")),
            }
            for oid in sorted(converted)
        }

        manifest = {
            "phase": "Phase 3a: Jangan World Objects (.o2 + object.ifo)",
            "regions": [f"{x},{z}" for x, z in JANGAN_REGIONS],
            "totalModels": len(models_meta),
            "totalInstances": len(final_instances),
            "failedModels": len(failed),
            "models": models_meta,
            "instances": final_instances,
        }
        out_json = os.path.join(PUBLIC_ASSETS_DIR, "jangan_objects.json")
        with open(out_json, "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False)

        print(f"\nDone! {len(models_meta)} GLB models, {len(final_instances)} instances.")
        print(f"Manifest written to: {out_json} ({os.path.getsize(out_json):,} bytes)")
        if failed:
            print(f"Sample failed ({len(failed)} total): {failed[:5]}")


if __name__ == "__main__":
    main()
