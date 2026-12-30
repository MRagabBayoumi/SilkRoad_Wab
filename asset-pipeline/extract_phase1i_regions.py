"""
Phase 1I: Per-Region Jangan World Expansion Extractor.
Reuses existing asset-pipeline parsers (sro_formats, bake_jangan_terrain, extract_jangan_objects,
extract_jangan_nvm, glb_exporter) to export per-region terrain GLBs, 2048x2048 textures,
97x97 heightmaps, .o2 object placements, and .nvm collisions for 11 connected Jangan regions:
  - Existing 6: (167,97), (168,97), (169,97), (167,98), (168,98), (169,98)
  - Neighboring 5: (167,96), (168,96), (169,96), (170,98), (168,99)

Does NOT overwrite existing jangan_terrain.glb, jangan_heightmap.json, jangan_objects.json,
or jangan_collision.json.
"""
from __future__ import annotations

import json
import os
import struct
import sys
from typing import Dict, List, Tuple

from PIL import Image, ImageFilter

PIPELINE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, PIPELINE_DIR)

from bake_jangan_terrain import (
    CELL_PX,
    OUT_SIZE,
    TILE_SIZE,
    decode_t_lightmap,
    load_tile_img,
    parse_tile2d_ifo,
    read_m_tiles,
)
from extract_jangan_nvm import parse_nvm_edges
from extract_jangan_objects import convert_bsr, parse_o2, parse_object_ifo
from glb_exporter import export_glb
from pk2_reader import Pk2Archive
from sro_formats import parse_map_m

WORKSPACE_ROOT = os.path.abspath(os.path.join(PIPELINE_DIR, "..", ".."))
if not os.path.isdir(os.path.join(WORKSPACE_ROOT, "03_Client")):
    WORKSPACE_ROOT = os.path.abspath(os.path.join(PIPELINE_DIR, "..", "..", ".."))

DATA_PK2 = os.path.join(WORKSPACE_ROOT, "03_Client", "VSRO_Client", "Data.pk2")
MAP_PK2 = os.path.join(WORKSPACE_ROOT, "03_Client", "VSRO_Client", "Map.pk2")

ASSETS_DIR = os.path.abspath(os.path.join(PIPELINE_DIR, "..", "client", "public", "assets"))
TERRAIN_PNG_DIR = os.path.join(ASSETS_DIR, "terrain")
OBJECTS_GLB_DIR = os.path.join(ASSETS_DIR, "objects")
REGIONS_DIR = os.path.join(ASSETS_DIR, "regions")
REG_TERRAIN_DIR = os.path.join(REGIONS_DIR, "terrain")
REG_HM_DIR = os.path.join(REGIONS_DIR, "heightmaps")
REG_OBJ_DIR = os.path.join(REGIONS_DIR, "objects")
REG_COL_DIR = os.path.join(REGIONS_DIR, "collision")

ORIGIN_X = 168
ORIGIN_Z = 97
REGION_SIZE = 1920.0

TARGET_REGIONS: List[Tuple[int, int, str]] = [
    (167, 97, "Town_Jangan_West"),
    (168, 97, "Town_Jangan_Center"),
    (169, 97, "Town_Jangan_East"),
    (167, 98, "Town_Jangan_NorthWest"),
    (168, 98, "Town_Jangan_North"),
    (169, 98, "Town_Jangan_NorthEast"),
    (167, 96, "Jangan_Fields_SouthWest"),
    (168, 96, "Jangan_Fields_South_Mangyang"),
    (169, 96, "Jangan_Fields_SouthEast"),
    (170, 98, "Jangan_Fields_East_BigEyeGhost"),
    (168, 99, "Jangan_Fields_North_Gyo"),
]


def bake_region_texture(map_pk2: Pk2Archive, tile_map: Dict[int, str], tile_cache: Dict[str, Image.Image], rx: int, rz: int) -> str:
    out_png = os.path.join(TERRAIN_PNG_DIR, f"terrain_{rx}_{rz}.png")
    if os.path.isfile(out_png):
        return out_png

    m_bytes = map_pk2.read_file(f"{rz}/{rx}.m")
    if not m_bytes:
        raise FileNotFoundError(f"Missing Map.pk2/{rz}/{rx}.m")
    tex_grid, bri_grid = read_m_tiles(m_bytes)
    canvas = Image.new("RGB", (96 * CELL_PX, 96 * CELL_PX))
    for gz in range(96):
        for gx in range(96):
            tid = tex_grid[gz][gx]
            fname = tile_map.get(tid, "grass01.ddj")
            tile = load_tile_img(map_pk2, fname, tile_cache)
            sx = (gx % 4) * (TILE_SIZE // 4)
            sy = (gz % 4) * (TILE_SIZE // 4)
            crop = tile.crop((sx, sy, sx + CELL_PX, sy + CELL_PX))
            bri = (bri_grid[gz][gx] + bri_grid[gz][gx + 1] + bri_grid[gz + 1][gx] + bri_grid[gz + 1][gx + 1]) / 4.0
            factor = max(0.58, min(1.22, 0.7 + (bri / 255.0) * 0.55))
            if abs(factor - 1.0) > 0.03:
                crop = crop.point(lambda p, f=factor: min(255, int(p * f)))
            canvas.paste(crop, (gx * CELL_PX, (95 - gz) * CELL_PX))

    canvas = canvas.resize((OUT_SIZE, OUT_SIZE), Image.Resampling.LANCZOS)
    t_bytes = map_pk2.read_file(f"{rz}/{rx}.t")
    if t_bytes:
        lmap = decode_t_lightmap(t_bytes).transpose(Image.Transpose.FLIP_TOP_BOTTOM).resize((OUT_SIZE, OUT_SIZE), Image.Resampling.BILINEAR)
        from PIL import ImageChops
        lmap_soft = Image.blend(Image.new("RGB", (OUT_SIZE, OUT_SIZE), (255, 255, 255)), lmap, 0.55)
        canvas = ImageChops.multiply(canvas, lmap_soft)

    canvas = canvas.filter(ImageFilter.SHARPEN)
    canvas.save(out_png, "PNG", optimize=True)
    return out_png


def export_region_heightmap(m_bytes: bytes, rx: int, rz: int) -> str:
    """Extract exact 97x97 vertex heights from .m into hm_{rx}_{rz}.json."""
    mesh = parse_map_m(m_bytes, rx, rz, origin_x=ORIGIN_X, origin_z=ORIGIN_Z)
    # parse_map_m stores vertices row-by-row for gz in 0..96, gx in 0..96 (stride 97)
    heights = [round(p[1], 3) for p in mesh.positions]
    origin_wx = (rx - ORIGIN_X) * REGION_SIZE
    origin_wz = (rz - ORIGIN_Z) * REGION_SIZE
    out_hm = os.path.join(REG_HM_DIR, f"hm_{rx}_{rz}.json")
    with open(out_hm, "w", encoding="utf-8") as f:
        json.dump(
            {
                "rx": rx,
                "rz": rz,
                "wRegionID": (rz << 8) | rx,
                "originX": origin_wx,
                "originZ": origin_wz,
                "cellSize": 20.0,
                "nx": 97,
                "nz": 97,
                "heights": heights,
            },
            f,
        )
    return out_hm


def main() -> None:
    for d in (TERRAIN_PNG_DIR, OBJECTS_GLB_DIR, REGIONS_DIR, REG_TERRAIN_DIR, REG_HM_DIR, REG_OBJ_DIR, REG_COL_DIR):
        os.makedirs(d, exist_ok=True)

    # Load existing model statuses from jangan_objects.json so we don't re-export existing GLBs
    existing_models: Dict[int, dict] = {}
    existing_jo = os.path.join(ASSETS_DIR, "jangan_objects.json")
    if os.path.isfile(existing_jo):
        with open(existing_jo, "r", encoding="utf-8") as f:
            jo = json.load(f)
            for k, v in (jo.get("models") or {}).items():
                if isinstance(v, dict):
                    existing_models[int(k)] = v

    print("Opening Data.pk2 & Map.pk2 (read-only)...")
    with Pk2Archive(DATA_PK2) as data_pk2, Pk2Archive(MAP_PK2) as map_pk2:
        ifo_bytes = data_pk2.read_file("navmesh/object.ifo")
        if not ifo_bytes:
            raise RuntimeError("Missing navmesh/object.ifo in Data.pk2")
        obj_defs = parse_object_ifo(ifo_bytes)

        tile_ifo = map_pk2.read_file("tile2d.ifo")
        tile_map = parse_tile2d_ifo(tile_ifo) if tile_ifo else {}
        tile_cache: Dict[str, Image.Image] = {}
        tex_cache: Dict[str, bytes] = {}

        regions_manifest = []
        new_models_exported = 0
        failed_models_set = set()

        for rx, rz, area_label in TARGET_REGIONS:
            w_reg_id = (rz << 8) | rx
            m_bytes = map_pk2.read_file(f"{rz}/{rx}.m")
            if not m_bytes:
                print(f"[SKIP] Missing {rz}/{rx}.m")
                continue

            # 1. Per-region Terrain GLB
            t_glb = os.path.join(REG_TERRAIN_DIR, f"terrain_{rx}_{rz}.glb")
            mesh = parse_map_m(m_bytes, rx, rz, origin_x=ORIGIN_X, origin_z=ORIGIN_Z)
            export_glb(t_glb, [mesh])

            # 2. Per-region 2048x2048 baked PNG
            bake_region_texture(map_pk2, tile_map, tile_cache, rx, rz)

            # 3. Per-region 97x97 heightmap JSON
            export_region_heightmap(m_bytes, rx, rz)

            # 4. Per-region .o2 object placement + new GLB exports
            o2_bytes = map_pk2.read_file(f"{rz}/{rx}.o2")
            raw_insts, _, _ = parse_o2(o2_bytes) if o2_bytes else ([], 0, 0)
            seen_inst = set()
            reg_insts = []
            reg_models = {}
            for inst in raw_insts:
                oid = inst["objId"]
                bsr = obj_defs.get(oid, "")
                if not bsr:
                    continue
                wx = (inst["rx"] - ORIGIN_X) * REGION_SIZE + inst["x"]
                wz = (inst["rz"] - ORIGIN_Z) * REGION_SIZE + inst["z"]
                key = (oid, inst["regionId"], round(inst["x"], 2), round(inst["y"], 2), round(inst["z"], 2))
                if key in seen_inst:
                    continue
                seen_inst.add(key)
                glb_path = os.path.join(OBJECTS_GLB_DIR, f"{oid}.glb")
                if not os.path.isfile(glb_path) and oid not in failed_models_set:
                    if bsr.lower().endswith(".cpd"):
                        failed_models_set.add(oid)
                        continue
                    try:
                        convert_bsr(data_pk2, bsr, glb_path)
                        new_models_exported += 1
                    except Exception as ex:
                        print(f"  [WARN] Object {oid} ({bsr}) skipped: {ex}")
                        failed_models_set.add(oid)
                        continue
                if os.path.isfile(glb_path):
                    reg_models[str(oid)] = {
                        "url": f"/assets/objects/{oid}.glb",
                        "bsr": bsr,
                        "sizeBytes": os.path.getsize(glb_path),
                    }
                    reg_insts.append(
                        {
                            "objId": oid,
                            "bsr": bsr,
                            "x": round(wx, 3),
                            "y": round(inst["y"], 3),
                            "z": round(wz, 3),
                            "theta": round(inst["theta"], 5),
                            "region": f"{inst['rx']},{inst['rz']}",
                        }
                    )

            out_obj = os.path.join(REG_OBJ_DIR, f"obj_{rx}_{rz}.json")
            with open(out_obj, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "rx": rx,
                        "rz": rz,
                        "wRegionID": w_reg_id,
                        "totalModels": len(reg_models),
                        "totalInstances": len(reg_insts),
                        "models": reg_models,
                        "instances": reg_insts,
                    },
                    f,
                )

            # 5. Per-region NVM collision edges (object AABBs are registered dynamically by ObjectLoader)
            nvm_bytes = data_pk2.read_file(f"navmesh/nv_{w_reg_id:04x}.nvm")
            raw_edges, cell_cnt = [], 0
            if nvm_bytes:
                try:
                    raw_edges, cell_cnt = parse_nvm_edges(nvm_bytes, rx, rz)
                except Exception as ex:
                    print(f"  [WARN] NVM ({rx},{rz}) parse skipped: {ex}")
            edges = [
                e for e in raw_edges
                if abs(e[2] - e[0]) + abs(e[3] - e[1]) > 0.5
            ]
            out_col = os.path.join(REG_COL_DIR, f"col_{rx}_{rz}.json")
            with open(out_col, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "rx": rx,
                        "rz": rz,
                        "wRegionID": w_reg_id,
                        "cellCount": cell_cnt,
                        "edgeCount": len(edges),
                        "edges": edges,
                    },
                    f,
                )

            ox = (rx - ORIGIN_X) * REGION_SIZE
            oz = (rz - ORIGIN_Z) * REGION_SIZE
            regions_manifest.append(
                {
                    "rx": rx,
                    "rz": rz,
                    "wRegionID": w_reg_id,
                    "areaName": area_label,
                    "centerX": ox + 960.0,
                    "centerZ": oz + 960.0,
                    "minX": ox,
                    "maxX": ox + REGION_SIZE,
                    "minZ": oz,
                    "maxZ": oz + REGION_SIZE,
                    "terrainGlbUrl": f"/assets/regions/terrain/terrain_{rx}_{rz}.glb",
                    "terrainTexUrl": f"/assets/terrain/terrain_{rx}_{rz}.png",
                    "heightmapUrl": f"/assets/regions/heightmaps/hm_{rx}_{rz}.json",
                    "objectsUrl": f"/assets/regions/objects/obj_{rx}_{rz}.json",
                    "collisionUrl": f"/assets/regions/collision/col_{rx}_{rz}.json",
                    "objectModels": len(reg_models),
                    "objectInstances": len(reg_insts),
                    "nvmEdges": len(edges),
                }
            )
            print(
                f"  Region ({rx},{rz}) ID={w_reg_id} [{area_label}]: "
                f"models={len(reg_models)}, insts={len(reg_insts)}, nvmEdges={len(edges)}"
            )

        manifest_path = os.path.join(REGIONS_DIR, "regions_manifest.json")
        with open(manifest_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "phase": "Phase 1I",
                    "originX": ORIGIN_X,
                    "originZ": ORIGIN_Z,
                    "regionSize": REGION_SIZE,
                    "totalRegions": len(regions_manifest),
                    "newModelsExported": new_models_exported,
                    "regions": regions_manifest,
                },
                f,
                indent=2,
            )
        print(f"\nDone! Wrote {manifest_path} ({len(regions_manifest)} regions, {new_models_exported} new GLBs).")


if __name__ == "__main__":
    main()
