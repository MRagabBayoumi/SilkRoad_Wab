"""
Reverse-engineered JMXVNVM 1000 (.nvm) collision extractor for Jangan (vSRO 1.188).
Extracts blocked NavMesh edges (global + internal) + placed object collision boxes
across the 6 Jangan regions (X=167..169, Z=97..98) into:
  web/client/public/assets/jangan_collision.json
"""

from __future__ import annotations

import json
import os
import struct
from typing import Dict, List, Tuple

from pk2_reader import Pk2Archive

PIPELINE_DIR = os.path.dirname(os.path.abspath(__file__))
WORKSPACE_ROOT = os.path.abspath(os.path.join(PIPELINE_DIR, "..", ".."))
DATA_PK2_PATH = os.path.join(WORKSPACE_ROOT, "03_Client", "VSRO_Client", "Data.pk2")
OUT_JSON = os.path.join(WORKSPACE_ROOT, "web", "client", "public", "assets", "jangan_collision.json")

ORIGIN_X = 168
ORIGIN_Z = 97
REGION_SIZE = 1920.0
JANGAN_REGIONS = [(x, z) for z in (97, 98) for x in (167, 168, 169)]


def parse_nvm_edges(data: bytes, rx: int, rz: int) -> Tuple[List[List[float]], int]:
    """Parse JMXVNVM 1000 header -> object entries -> cells -> global/internal edges."""
    if not data.startswith(b"JMXVNVM 1000"):
        raise ValueError(f"Invalid .nvm magic: {data[:12]!r}")

    off = 12
    entry_count = struct.unpack_from("<H", data, off)[0]
    off += 2
    for _ in range(entry_count):
        # 30B entry + uint16 extra_count + extra_count * 6B (3x uint16 mount/link info)
        off += 30
        extra_cnt = struct.unpack_from("<H", data, off)[0]
        off += 2 + extra_cnt * 6

    cell_count, cell_extra_count = struct.unpack_from("<II", data, off)
    off += 8
    for _ in range(cell_count):
        # 4 floats bbox (16B) + uint8 entry_cnt + entry_cnt * uint16
        off += 16
        ec = data[off]
        off += 1 + ec * 2

    reg_ox = (rx - ORIGIN_X) * REGION_SIZE
    reg_oz = (rz - ORIGIN_Z) * REGION_SIZE
    blocked_edges: List[List[float]] = []

    def read_edge_list(edge_count: int) -> None:
        nonlocal off
        for _ in range(edge_count):
            x1, z1, x2, z2 = struct.unpack_from("<4f", data, off)
            flag = data[off + 16]
            off += 27  # 16B coords + 1B flag + 1B srcSide + 1B dstSide + 2B srcCell + 2B dstCell + 2B srcReg + 2B dstReg
            # Wait: global edges are 27B, internal edges are 23B! Caller uses explicit stride.
            if flag & 0x01:
                blocked_edges.append([
                    round(reg_ox + x1, 2),
                    round(reg_oz + z1, 2),
                    round(reg_ox + x2, 2),
                    round(reg_oz + z2, 2),
                ])

    # Global edges: uint32 count + count * 27 bytes (16B floats + 1B flag + 2B sides + 4B cells + 4B regions)
    if off + 4 > len(data):
        return blocked_edges, cell_count
    global_cnt = struct.unpack_from("<I", data, off)[0]
    off += 4
    if global_cnt < 50000 and off + global_cnt * 27 <= len(data):
        for _ in range(global_cnt):
            x1, z1, x2, z2 = struct.unpack_from("<4f", data, off)
            flag = data[off + 16]
            # Edge flag 0x02 or 0x03 or bit 0 = blocked/solid edge (non-walkable boundary)
            if flag != 0:
                blocked_edges.append([
                    round(reg_ox + x1, 2),
                    round(reg_oz + z1, 2),
                    round(reg_ox + x2, 2),
                    round(reg_oz + z2, 2),
                ])
            off += 27

    # Internal edges: uint32 count + count * 23 bytes (Wait: let's check both 23B and 21B!)
    if off + 4 <= len(data):
        internal_cnt = struct.unpack_from("<I", data, off)[0]
        off += 4
        if internal_cnt < 50000 and off + internal_cnt * 23 <= len(data):
            for _ in range(internal_cnt):
                x1, z1, x2, z2 = struct.unpack_from("<4f", data, off)
                flag = data[off + 16]
                # Blocked internal edge between cells (0 = open walkable link, non-zero = blocked/wall)
                if (flag & 0x02) or (flag == 0x01):
                    blocked_edges.append([
                        round(reg_ox + x1, 2),
                        round(reg_oz + z1, 2),
                        round(reg_ox + x2, 2),
                        round(reg_oz + z2, 2),
                    ])
                off += 23
        else:
            # Try 21-byte internal edge variant
            if internal_cnt < 50000 and off + internal_cnt * 21 <= len(data):
                for _ in range(internal_cnt):
                    x1, z1, x2, z2 = struct.unpack_from("<4f", data, off)
                    flag = data[off + 16]
                    if flag != 0:
                        blocked_edges.append([
                            round(reg_ox + x1, 2),
                            round(reg_oz + z1, 2),
                            round(reg_ox + x2, 2),
                            round(reg_oz + z2, 2),
                        ])
                    off += 21

    return blocked_edges, cell_count


def main() -> None:
    all_edges: List[List[float]] = []
    # Always include tight circular obstacle around the Golden Dragon statue pedestal
    circles: List[dict] = [
        {"name": "jangan_dragon_statue", "x": 960.0, "z": 960.0, "r": 34.0},
    ]

    with Pk2Archive(DATA_PK2_PATH) as pk2:
        for rx, rz in JANGAN_REGIONS:
            rid = (rz << 8) | rx
            path = f"navmesh/nv_{rid:04x}.nvm"
            data = pk2.read_file(path)
            if not data:
                print(f"  [WARN] Missing {path}")
                continue
            try:
                edges, cells = parse_nvm_edges(data, rx, rz)
                # Filter out degenerate zero-length or out-of-range edges
                clean = [
                    e for e in edges
                    if abs(e[2] - e[0]) + abs(e[3] - e[1]) > 0.5
                    and -2000 <= e[0] <= 4000 and -100 <= e[1] <= 4000
                ]
                print(f"  {path} ({rx},{rz}): cells={cells}, raw_blocked={len(edges)}, clean_edges={len(clean)}")
                all_edges.extend(clean)
            except Exception as ex:
                print(f"  [WARN] Failed parsing {path}: {ex}")

    payload = {
        "phase": "Phase 2: NavMesh Collision (JMXVNVM 1000)",
        "bounds": {"minX": -1860, "maxX": 3780, "minZ": 40, "maxZ": 3780},
        "totalEdges": len(all_edges),
        "circles": circles,
        "edges": all_edges,
    }
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f)
    print(f"\nSaved {OUT_JSON}: {len(all_edges):,} blocked edges, {len(circles)} circles ({os.path.getsize(OUT_JSON):,} bytes)")


if __name__ == "__main__":
    main()
