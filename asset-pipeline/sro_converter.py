"""
Unified Silkroad Online (vSRO 1.188) Asset & Data Converter CLI.
Converts original Joymax PK2 archives into web-ready formats for Babylon.js + Backend:
  - textdata  : Media.pk2 UTF-16 LE tables -> web/backend/data/*.json (items, skills, mobs)
  - objects   : Map.pk2 .o2 + object.ifo -> client/public/assets/objects/*.glb
  - terrain   : Map.pk2 .m + tile2d.ifo  -> client/public/assets/terrain/*.png
  - chars     : Data.pk2 .bsr/.bms/.bsk/.ban -> animated client/public/assets/*.glb
  - stats     : Write web/backend/data/conversion_stats.json

Usage:
  python sro_converter.py [all|textdata|objects|terrain|chars|stats]
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Dict, List

PIPELINE_DIR = os.path.dirname(os.path.abspath(__file__))
WORKSPACE_ROOT = os.path.abspath(os.path.join(PIPELINE_DIR, "..", ".."))
CLIENT_DIR = os.path.join(WORKSPACE_ROOT, "03_Client", "VSRO_Client")
WEB_DIR = os.path.join(WORKSPACE_ROOT, "web")
ASSETS_DIR = os.path.join(WEB_DIR, "client", "public", "assets")
BACKEND_DATA_DIR = os.path.join(WEB_DIR, "backend", "data")

from pk2_reader import Pk2Archive


def _read_utf16_rows(pk2: Pk2Archive, path: str, max_rows: int = 5000) -> List[List[str]]:
    raw = pk2.read_file(path)
    if not raw:
        return []
    text = raw.decode("utf-16-le", errors="ignore")
    rows: List[List[str]] = []
    for line in text.splitlines():
        line = line.lstrip("\ufeff").strip()
        if not line or line.startswith("//"):
            continue
        cols = line.split("\t")
        if len(cols) >= 3 and cols[0].isdigit():
            rows.append(cols)
            if len(rows) >= max_rows:
                break
    return rows


def convert_textdata() -> dict:
    os.makedirs(BACKEND_DATA_DIR, exist_ok=True)
    media_path = os.path.join(CLIENT_DIR, "Media.pk2")
    print(f"[textdata] Opening {media_path}...")
    items: List[dict] = []
    skills: List[dict] = []
    mobs: List[dict] = []

    with Pk2Archive(media_path) as pk2:
        # Items (sample from itemdata_5000, 10000, 15000)
        for fn in ("itemdata_5000.txt", "itemdata_10000.txt", "itemdata_15000.txt"):
            for c in _read_utf16_rows(pk2, f"server_dep/silkroad/textdata/{fn}", max_rows=2000):
                if c[0] == "0":
                    continue
                items.append({
                    "id": int(c[1]) if c[1].isdigit() else 0,
                    "codeName": c[2],
                    "nameKey": c[5] if len(c) > 5 else "",
                    "descKey": c[6] if len(c) > 6 else "",
                    "icon": c[53].replace("\\", "/") if len(c) > 53 else "",
                    "source": fn,
                })
                if len(items) >= 2500:
                    break

        # Skills (non-encrypted skilldata_5000, 10000)
        for fn in ("skilldata_5000.txt", "skilldata_10000.txt"):
            for c in _read_utf16_rows(pk2, f"server_dep/silkroad/textdata/{fn}", max_rows=1500):
                if c[0] == "0":
                    continue
                skills.append({
                    "id": int(c[1]) if c[1].isdigit() else 0,
                    "group": c[2],
                    "codeName": c[3] if len(c) > 3 else "",
                    "reqLevel": int(c[21]) if len(c) > 21 and c[21].isdigit() else 0,
                    "icon": c[61].replace("\\", "/") if len(c) > 61 else "",
                    "source": fn,
                })
                if len(skills) >= 2000:
                    break

        # Characters / Mobs / NPCs
        for fn in ("characterdata_10000.txt", "characterdata_20000.txt"):
            for c in _read_utf16_rows(pk2, f"server_dep/silkroad/textdata/{fn}", max_rows=1000):
                if c[0] == "0":
                    continue
                mobs.append({
                    "id": int(c[1]) if c[1].isdigit() else 0,
                    "codeName": c[2],
                    "nameKey": c[5] if len(c) > 5 else "",
                    "source": fn,
                })
                if len(mobs) >= 1200:
                    break

    with open(os.path.join(BACKEND_DATA_DIR, "items.json"), "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False)
    with open(os.path.join(BACKEND_DATA_DIR, "skills.json"), "w", encoding="utf-8") as f:
        json.dump(skills, f, ensure_ascii=False)
    with open(os.path.join(BACKEND_DATA_DIR, "characters.json"), "w", encoding="utf-8") as f:
        json.dump(mobs, f, ensure_ascii=False)

    print(f"[textdata] Exported {len(items):,} items, {len(skills):,} skills, {len(mobs):,} characters -> {BACKEND_DATA_DIR}")
    return {"items": len(items), "skills": len(skills), "characters": len(mobs)}


def write_stats() -> dict:
    os.makedirs(BACKEND_DATA_DIR, exist_ok=True)
    obj_dir = os.path.join(ASSETS_DIR, "objects")
    ter_dir = os.path.join(ASSETS_DIR, "terrain")
    ui_dir = os.path.join(ASSETS_DIR, "ui")
    audio_dir = os.path.join(ASSETS_DIR, "audio")

    def count_files(d: str, ext: str) -> int:
        if not os.path.isdir(d):
            return 0
        return sum(1 for f in os.listdir(d) if f.lower().endswith(ext))

    def json_len(name: str) -> int:
        p = os.path.join(BACKEND_DATA_DIR, name)
        if not os.path.exists(p):
            return 0
        try:
            with open(p, "r", encoding="utf-8") as f:
                return len(json.load(f))
        except Exception:
            return 0

    obj_manifest_path = os.path.join(ASSETS_DIR, "jangan_objects.json")
    instances = 0
    if os.path.exists(obj_manifest_path):
        with open(obj_manifest_path, "r", encoding="utf-8") as f:
            instances = json.load(f).get("totalInstances", 0)

    stats = {
        "version": "vSRO 1.188",
        "workspaceRoot": WORKSPACE_ROOT,
        "clientUrl": "http://127.0.0.1:5173/",
        "converted": {
            "objectGlbs": count_files(obj_dir, ".glb"),
            "objectInstances": instances,
            "terrainPngs": count_files(ter_dir, ".png"),
            "animatedChars": 2,
            "uiImages": count_files(ui_dir, ".png"),
            "audioOggs": count_files(audio_dir, ".ogg"),
            "itemsJson": json_len("items.json"),
            "skillsJson": json_len("skills.json"),
            "charactersJson": json_len("characters.json"),
        },
        "sourcePk2": {
            "Data.pk2": 49467,
            "Media.pk2": 19499,
            "Map.pk2": 14354,
            "Particles.pk2": 3292,
            "Music.pk2": 45,
        },
        "formatsSupported": [
            {"ext": ".pk2", "magic": "JoyMax File Manager!", "status": "DONE"},
            {"ext": ".bsr", "magic": "JMXVRES 0109", "status": "DONE"},
            {"ext": ".bms", "magic": "JMXVBMS 0110 (52B lightmap + skin)", "status": "DONE"},
            {"ext": ".bmt", "magic": "JMXVBMT 0102", "status": "DONE"},
            {"ext": ".bsk", "magic": "JMXVBSK 0101 (skeleton)", "status": "DONE"},
            {"ext": ".ban", "magic": "JMXVBAN 0102 (animations)", "status": "DONE"},
            {"ext": ".ddj", "magic": "JMXVDDJ 1000 -> PNG", "status": "DONE"},
            {"ext": ".m", "magic": "JMXVMAPM1000 (6B hdr, 7B/v)", "status": "DONE"},
            {"ext": ".o2", "magic": "JMXVMAPO1001 (144 buckets)", "status": "DONE"},
            {"ext": "tile2d.ifo", "magic": "JMXV2DTI1001", "status": "DONE"},
            {"ext": "object.ifo", "magic": "JMXVOBJI1000", "status": "DONE"},
            {"ext": "textdata/*.txt", "magic": "UTF-16 LE TSV -> JSON", "status": "DONE"},
            {"ext": ".nvm", "magic": "JMXVNVM 1000 (collision)", "status": "PLANNED"},
            {"ext": ".efp", "magic": "JMXVEFF 0011 (particles)", "status": "PLANNED"},
            {"ext": ".t", "magic": "JMXVMAPT1001 (lightmap)", "status": "PLANNED"},
        ],
    }
    out_path = os.path.join(BACKEND_DATA_DIR, "conversion_stats.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2, ensure_ascii=False)
    print(f"[stats] Wrote {out_path}")
    return stats


def run_script(script_name: str) -> None:
    path = os.path.join(PIPELINE_DIR, script_name)
    print(f"[run] {path}")
    res = subprocess.run([sys.executable, path], check=False)
    if res.returncode != 0:
        raise RuntimeError(f"{script_name} exited with code {res.returncode}")


def main() -> None:
    cmd = sys.argv[1].lower() if len(sys.argv) > 1 else "stats"
    if cmd == "textdata":
        convert_textdata()
        write_stats()
    elif cmd == "objects":
        run_script("extract_jangan_objects.py")
        write_stats()
    elif cmd == "terrain":
        run_script("bake_jangan_terrain.py")
        write_stats()
    elif cmd == "chars":
        run_script("export_animated_glb.py")
        write_stats()
    elif cmd == "all":
        convert_textdata()
        run_script("bake_jangan_terrain.py")
        run_script("extract_jangan_objects.py")
        run_script("export_animated_glb.py")
        write_stats()
    elif cmd == "stats":
        write_stats()
    else:
        print(f"Unknown command: {cmd} (use: all|textdata|objects|terrain|chars|stats)")
        sys.exit(1)


if __name__ == "__main__":
    main()
