"""
Automated Phase 1A validation tests for BSK, BMS skinning, BAN timing/continuity,
and exported GLB structural integrity.
"""

from __future__ import annotations

import os
import struct
import unittest

from pk2_reader import Pk2Archive
from sro_anim import parse_ban, parse_bms_skin, parse_bsk
from validate_glb import validate_skinned_glb

DATA_PK2 = r"D:\SilkroadServer\03_Client\VSRO_Client\Data.pk2"
ASSETS_DIR = r"D:\SilkroadServer\web1\web\client\public\assets"


class TestPhase1APipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.pk2 = Pk2Archive(DATA_PK2)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.pk2.close()

    def test_chinese_vs_european_skeleton(self) -> None:
        ch = parse_bsk(self.pk2.read_file("prim/skel/char/china/chinaman_skel.bsk"))
        eu = parse_bsk(self.pk2.read_file("prim/skel/char/europe/europeman_skel.bsk"))
        self.assertEqual(len(ch.bones), 38)
        self.assertEqual(len(eu.bones), 43)
        self.assertIn("Bip01 R Hand", ch.bone_index)
        self.assertNotIn("cloak01", ch.bone_index)

    def test_bms_skin_weights_normalized_and_bounded(self) -> None:
        for mp in (
            "prim/mesh/char/china/man/chinaman_warrior_face.bms",
            "prim/mesh/item/china/man_item/heavy_08_ba.bms",
            "prim/mesh/mob/china/stoneghost_part1.bms",
        ):
            sk = parse_bms_skin(self.pk2.read_file(mp))
            self.assertGreater(len(sk.joints), 0)
            for (j0, j1, j2, j3), (w0, w1, w2, w3) in zip(sk.joints, sk.weights):
                self.assertLess(j0, len(sk.bone_names))
                self.assertLess(j1, len(sk.bone_names))
                self.assertAlmostEqual(w0 + w1 + w2 + w3, 1.0, places=4)

    def test_ban_timing_and_quaternion_continuity(self) -> None:
        for bp in (
            "prim/ani/char/china/man/spear_stand.ban",
            "prim/ani/char/china/man/spear_walk_fighter.ban",
            "prim/ani/char/china/man/spear_run_fighter.ban",
            "prim/ani/char/china/man/skill_ch_spear_pierce_a.ban",
            "prim/ani/char/china/man/chinaman_a_benormalhit.ban",
            "prim/ani/char/china/man/chinaman_a_diehardhit.ban",
        ):
            ban = parse_ban(self.pk2.read_file(bp))
            self.assertGreater(ban.duration_sec, 0.0)
            self.assertTrue(all(ban.times_sec[i] <= ban.times_sec[i + 1] for i in range(len(ban.times_sec) - 1)))
            for tr in ban.tracks:
                for i in range(len(tr.rotations) - 1):
                    q0, q1 = tr.rotations[i], tr.rotations[i + 1]
                    dot = q0[0] * q1[0] + q0[1] * q1[1] + q0[2] * q1[2] + q0[3] * q1[3]
                    self.assertGreaterEqual(dot, -1e-5, f"Quaternion flip in {bp} bone {tr.bone_name}")

    def test_warrior_glb_structure(self) -> None:
        info = validate_skinned_glb(
            os.path.join(ASSETS_DIR, "chinaman_warrior.glb"),
            expected_bones=38,
            expected_clips=["stand", "walk", "run", "attack", "hit", "die"],
            required_node="Bip01 R Hand",
        )
        self.assertEqual(info["bones"], 38)
        self.assertEqual(info["meshes"], 8)

    def test_stoneghost_glb_structure(self) -> None:
        info = validate_skinned_glb(
            os.path.join(ASSETS_DIR, "stoneghost.glb"),
            expected_bones=36,
            expected_clips=["stand", "walk", "run", "attack", "hit", "die"],
        )
        self.assertEqual(info["bones"], 36)
        self.assertEqual(info["meshes"], 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
