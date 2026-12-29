"""
Phase 1: Asset Extraction & glTF/GLB Conversion for Silkroad Web (vSRO 1.188).
Extracts:
1. Character: CHAR_CH_MAN_WARRIOR (res/char/china/chinaman_warrior.bsr)
2. Monster:   MOB_CH_STONEGHOST   (res/mob/china/stoneghost.bsr)
3. Map:       Jangan Town regions (X=167..169, Z=97..98) from Map.pk2
"""

from __future__ import annotations

import json
import os
import posixpath
from typing import Dict, List

from pk2_reader import Pk2Archive
from sro_formats import ddj_to_png_bytes, parse_bms, parse_bmt, parse_bsr, parse_map_m, SroMesh
from glb_exporter import export_glb

PIPELINE_DIR = os.path.dirname(os.path.abspath(__file__))
WORKSPACE_ROOT = os.path.abspath(os.path.join(PIPELINE_DIR, "..", ".."))
CLIENT_DIR = os.path.join(WORKSPACE_ROOT, "03_Client", "VSRO_Client")
EXTRACTED_DIR = os.path.join(PIPELINE_DIR, "extracted")
OUTPUT_DIR = os.path.join(PIPELINE_DIR, "output")


def save_extracted(rel_path: str, data: bytes) -> str:
    dest = os.path.join(EXTRACTED_DIR, rel_path.replace("/", os.sep))
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with open(dest, "wb") as f:
        f.write(data)
    return dest


def convert_bsr_to_glb(data_pk2: Pk2Archive, bsr_path: str, out_name: str) -> dict:
    bsr_bytes = data_pk2.read_file(bsr_path)
    if not bsr_bytes:
        raise FileNotFoundError(f"Missing in Data.pk2: {bsr_path}")
    save_extracted(bsr_path, bsr_bytes)

    res = parse_bsr(bsr_bytes)
    textures_png: Dict[str, bytes] = {}
    extracted_files: List[str] = [bsr_path]

    # Load materials (.bmt -> .ddj -> PNG)
    for bmt_path in res.material_paths:
        bmt_bytes = data_pk2.read_file(bmt_path)
        if not bmt_bytes:
            continue
        save_extracted(bmt_path, bmt_bytes)
        extracted_files.append(bmt_path)
        bmt_dir = posixpath.dirname(bmt_path)
        for mat in parse_bmt(bmt_bytes):
            tex_rel = mat.texture_path
            # Texture path inside BMT may be relative to BMT folder or prim/mtrl
            candidates = [
                tex_rel,
                posixpath.normpath(posixpath.join(bmt_dir, tex_rel)),
                f"prim/mtrl/{tex_rel}",
            ]
            for c in candidates:
                ddj_bytes = data_pk2.read_file(c)
                if ddj_bytes:
                    save_extracted(c, ddj_bytes)
                    extracted_files.append(c)
                    try:
                        textures_png[mat.name] = ddj_to_png_bytes(ddj_bytes)
                    except Exception as ex:
                        print(f"  [WARN] DDJ decode failed for {c}: {ex}")
                    break

    # Load meshes (.bms)
    meshes: List[SroMesh] = []
    for bms_path in res.mesh_paths:
        bms_bytes = data_pk2.read_file(bms_path)
        if not bms_bytes:
            continue
        save_extracted(bms_path, bms_bytes)
        extracted_files.append(bms_path)
        try:
            mesh = parse_bms(bms_bytes)
            meshes.append(mesh)
        except Exception as ex:
            print(f"  [WARN] BMS parse failed for {bms_path}: {ex}")

    out_glb = os.path.join(OUTPUT_DIR, f"{out_name}.glb")
    export_glb(out_glb, meshes, textures_png)
    total_verts = sum(len(m.positions) for m in meshes)
    total_tris = sum(len(m.indices) // 3 for m in meshes)
    return {
        "name": out_name,
        "sourceBsr": bsr_path,
        "outputGlb": out_glb,
        "glbSizeBytes": os.path.getsize(out_glb),
        "meshCount": len(meshes),
        "textureCount": len(textures_png),
        "vertices": total_verts,
        "triangles": total_tris,
        "extractedFiles": extracted_files,
    }


def extract_jangan_terrain(map_pk2: Pk2Archive) -> dict:
    regions = [(x, z) for z in (97, 98) for x in (167, 168, 169)]
    meshes: List[SroMesh] = []
    extracted_files: List[str] = []
    for rx, rz in regions:
        m_path = f"{rz}/{rx}.m"
        m_bytes = map_pk2.read_file(m_path)
        if not m_bytes:
            print(f"  [WARN] Missing map region: {m_path}")
            continue
        save_extracted(f"map/{m_path}", m_bytes)
        extracted_files.append(m_path)
        meshes.append(parse_map_m(m_bytes, rx, rz, origin_x=168, origin_z=97))

    out_glb = os.path.join(OUTPUT_DIR, "jangan_terrain.glb")
    export_glb(out_glb, meshes)
    return {
        "name": "jangan_terrain",
        "regions": [f"{x},{z}" for x, z in regions],
        "outputGlb": out_glb,
        "glbSizeBytes": os.path.getsize(out_glb),
        "meshCount": len(meshes),
        "vertices": sum(len(m.positions) for m in meshes),
        "triangles": sum(len(m.indices) // 3 for m in meshes),
        "extractedFiles": extracted_files,
    }


def main() -> None:
    os.makedirs(EXTRACTED_DIR, exist_ok=True)
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    manifest = {"phase": "Phase 1: Asset Extraction", "assets": []}

    print("Opening Data.pk2...")
    with Pk2Archive(os.path.join(CLIENT_DIR, "Data.pk2")) as data_pk2:
        print("Converting CHAR_CH_MAN_WARRIOR...")
        manifest["assets"].append(
            convert_bsr_to_glb(data_pk2, "res/char/china/chinaman_warrior.bsr", "chinaman_warrior")
        )
        print("Converting MOB_CH_STONEGHOST...")
        manifest["assets"].append(
            convert_bsr_to_glb(data_pk2, "res/mob/china/stoneghost.bsr", "stoneghost")
        )

    print("Opening Map.pk2...")
    with Pk2Archive(os.path.join(CLIENT_DIR, "Map.pk2")) as map_pk2:
        print("Converting Jangan Town terrain (6 regions: X=167..169, Z=97..98)...")
        manifest["assets"].append(extract_jangan_terrain(map_pk2))

    manifest_path = os.path.join(OUTPUT_DIR, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    print(f"\nPhase 1 complete! Manifest written to: {manifest_path}")
    for a in manifest["assets"]:
        print(f"  - {a['name']}: {a['vertices']} verts, {a['triangles']} tris, {a['glbSizeBytes']:,} bytes -> {a['outputGlb']}")


if __name__ == "__main__":
    main()
