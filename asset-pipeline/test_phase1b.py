"""
Automated Phase 1B validation tests for Jangan terrain, heightmap,
O2 object placement, and GLB assets.
"""

from __future__ import annotations

import json
import math
import os
import unittest
from PIL import Image

from extract_jangan_objects import JANGAN_REGIONS, parse_o2, parse_object_ifo
from pk2_reader import Pk2Archive
from sro_formats import parse_map_m
from validate_glb import read_glb

DATA_PK2 = r"D:\SilkroadServer\03_Client\VSRO_Client\Data.pk2"
MAP_PK2 = r"D:\SilkroadServer\03_Client\VSRO_Client\Map.pk2"
ASSETS_DIR = r"D:\SilkroadServer\web1\web\client\public\assets"


class TestPhase1BJanganWorld(unittest.TestCase):
    def test_terrain_m_parser_and_glb(self) -> None:
        with Pk2Archive(MAP_PK2) as map_pk2:
            for rx, rz in JANGAN_REGIONS:
                m_bytes = map_pk2.read_file(f"{rz}/{rx}.m")
                self.assertIsNotNone(m_bytes, f"Missing {rz}/{rx}.m")
                mesh = parse_map_m(m_bytes, rx, rz)
                self.assertEqual(len(mesh.positions), 97 * 97)
                self.assertEqual(len(mesh.indices), 96 * 96 * 6)
                for x, y, z in mesh.positions:
                    self.assertTrue(math.isfinite(y) and -500.0 <= y <= 1000.0)

        gltf, _ = read_glb(os.path.join(ASSETS_DIR, "jangan_terrain.glb"))
        names = {m["name"] for m in gltf.get("meshes", [])}
        for rx, rz in JANGAN_REGIONS:
            self.assertIn(f"terrain_{rx}_{rz}", names)

    def test_terrain_textures_and_heightmap(self) -> None:
        for rx, rz in JANGAN_REGIONS:
            p = os.path.join(ASSETS_DIR, "terrain", f"terrain_{rx}_{rz}.png")
            self.assertTrue(os.path.exists(p), f"Missing {p}")
            with Image.open(p) as img:
                self.assertEqual(img.size, (2048, 2048))

        with open(os.path.join(ASSETS_DIR, "jangan_heightmap.json"), "r", encoding="utf-8") as f:
            hm = json.load(f)
        self.assertEqual(hm["nx"], 289)
        self.assertEqual(hm["nz"], 193)
        self.assertEqual(len(hm["heights"]), 289 * 193)
        self.assertTrue(all(math.isfinite(h) for h in hm["heights"]))

    def test_o2_parser_and_objects_manifest(self) -> None:
        with Pk2Archive(DATA_PK2) as data_pk2:
            obj_map = parse_object_ifo(data_pk2.read_file("navmesh/object.ifo"))
            self.assertGreater(len(obj_map), 1000)

        with Pk2Archive(MAP_PK2) as map_pk2:
            entries, buckets, _ = parse_o2(map_pk2.read_file("97/168.o2"))
            self.assertEqual(buckets, 144)
            self.assertGreater(len(entries), 100)

        with open(os.path.join(ASSETS_DIR, "jangan_objects.json"), "r", encoding="utf-8") as f:
            jo = json.load(f)
        self.assertGreaterEqual(jo["totalModels"], 176)
        self.assertGreaterEqual(jo["totalInstances"], 1429)
        for oid in jo["models"]:
            glb_path = os.path.join(ASSETS_DIR, "objects", f"{oid}.glb")
            self.assertTrue(os.path.exists(glb_path), f"Missing object GLB {glb_path}")
        for inst in jo["instances"]:
            self.assertTrue(math.isfinite(inst["x"]) and math.isfinite(inst["y"]) and math.isfinite(inst["z"]))
            self.assertTrue(math.isfinite(inst["theta"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
