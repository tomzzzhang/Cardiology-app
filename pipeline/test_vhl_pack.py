"""Focused tests for the labelled Heart0102 pack recipe."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from meshlib import Surface
import vhl_pack as subject


class DominantNonzeroTests(unittest.TestCase):
    def test_one_nonzero_voxel_survives_a_two_cubed_block(self) -> None:
        labels = np.zeros((384, 384, 384), dtype=np.uint8)
        labels[1, 1, 1] = 6
        reduced = subject.dominant_nonzero_downsample(labels)
        self.assertEqual(int(reduced[0, 0, 0]), 6)

    def test_equal_counts_choose_the_lower_tag(self) -> None:
        labels = np.zeros((384, 384, 384), dtype=np.uint8)
        labels[0, 0, 0] = 2
        labels[0, 0, 1] = 1
        reduced = subject.dominant_nonzero_downsample(labels)
        self.assertEqual(int(reduced[0, 0, 0]), 1)


class CoordinateTests(unittest.TestCase):
    def test_crop_keeps_a_zero_border_and_shifts_origin(self) -> None:
        mask = np.zeros((8, 9, 10), dtype=bool)
        mask[2:5, 3:7, 4:8] = True
        origin = np.array([-2.0, 5.0, 9.0])
        cropped, shifted = subject.cropped_binary(mask, origin, 0.5)
        self.assertEqual(cropped.shape, (5, 6, 6))
        self.assertEqual(subject.boundary_nonzero(cropped), 0)
        np.testing.assert_allclose(shifted, origin + np.array([1, 2, 3]) * 0.5)

    def test_rotated_mesh_to_volume_recovers_source_voxel_coordinates(self) -> None:
        rotation = subject.EXPECTED_ROTATION
        origin = np.array([-73.7, -74.3, -66.6])
        pitch = 0.387
        source = np.array([12.5, -7.25, 31.75])
        pack = rotation @ source
        actual = subject.apply_column_major(
            subject.mesh_to_volume(rotation, origin, pitch), pack,
        )
        np.testing.assert_allclose(actual, (source - origin) / (2.0 * pitch), atol=1e-10)


class GltfTests(unittest.TestCase):
    def test_multibuffer_writer_uses_one_distinct_buffer_per_structure(self) -> None:
        vertices = np.array([
            [0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
        ], dtype=np.float32)
        faces = np.array([[0, 1, 2]], dtype=np.int32)
        surfaces = [
            Surface(name="first", vertices=vertices, faces=faces),
            Surface(name="second", vertices=vertices + 2.0, faces=faces),
        ]
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "model.gltf"
            subject.write_multibuffer_gltf(path, surfaces)
            document = json.loads(path.read_text())
            self.assertEqual([node["name"] for node in document["nodes"]], ["first", "second"])
            self.assertEqual(
                [buffer["uri"] for buffer in document["buffers"]],
                ["model.first.bin", "model.second.bin"],
            )
            self.assertEqual(
                [view["buffer"] for view in document["bufferViews"]],
                [0, 0, 0, 1, 1, 1],
            )
            self.assertTrue(all((path.parent / buffer["uri"]).is_file()
                                for buffer in document["buffers"]))


class MetadataPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        pack_path = subject.REPO / "public" / "packs" / subject.PACK_ID / "pack.json"
        cls.pack = json.loads(pack_path.read_text())
        cls.pack_note = cls.pack["provenance"]["modified"]["note"]
        cls.view_note = cls.pack["views"][0]["provenance"]["modified"]["note"]

    def test_plain_language_disclaimer_is_reproducible(self) -> None:
        for note in (self.pack_note, self.view_note):
            self.assertIn(subject.EDUCATIONAL_RESEARCH_DISCLAIMER, note)
            self.assertIn("SIMULATED ECHO", note)
            self.assertIn("educational and research/development proof-of-concept use only", note)
            self.assertIn("not for diagnosis, treatment, or clinical decision-making", note)
        self.assertNotIn("RUO", json.dumps(self.pack))

    def test_noncommercial_license_and_authored_identities_are_explicit(self) -> None:
        provenance = self.pack["provenance"]
        self.assertEqual(provenance["license"], "CC-BY-NC-4.0")
        self.assertEqual(provenance["license_state"], "non_commercial")
        self.assertIn("HAND-SEEDED DERIVATIVE", self.pack_note)
        self.assertIn("Every one of the eighteen structure identities", self.pack_note)
        structures = self.pack["meshes"]["structures"]
        # The side build nests thirteen finer structures under the eighteen.
        self.assertEqual(len(structures), 31)
        self.assertEqual(
            [structure["id"] for structure in structures],
            [details["slug"] for details in subject.LUMENS.values()]
            + [details["slug"] for details in subject.WALLS.values()]
            + [details["slug"] for details in subject.FINE_LUMENS.values()]
            + [details["slug"] for details in subject.FINE_WALLS.values()],
        )
        self.assertTrue(all(structure["parent"] is None for structure in structures[:18]))
        self.assertTrue(all(
            structure["blood_pool_decision"]["basis"] == "authored"
            for structure in structures
        ))

    def test_the_anatomy_caveats_remain_explicit(self) -> None:
        self.assertIn("RV lumen is 158.0 mL against an expected 60–100 mL", self.pack_note)
        self.assertIn("the excess volume is unresolved", self.pack_note)
        self.assertIn("RA lumen is 77.0 mL against 25–45 mL", self.pack_note)
        self.assertIn("includes the caval stubs and atrial appendage", self.pack_note)
        self.assertIn("perfusion fixation at about 50 mmHg", self.pack_note)
        self.assertIn(
            "must not be used to teach chamber size, right-heart size or tricuspid annulus size",
            self.pack_note,
        )
        self.assertIn("the model shows the left-right asymmetry at about 2 : 1", self.pack_note)
        self.assertNotIn("must not be used to teach wall thickness", self.pack_note)
        self.assertIn("named annulus, never valve", self.pack_note)

    def test_the_round_seven_structures_carry_their_rule_and_volume(self) -> None:
        by_id = {structure["id"]: structure for structure in self.pack["meshes"]["structures"]}
        for slug in ("interventricular-septum", "interatrial-septum", "mitral-annulus",
                     "tricuspid-annulus", "aortic-valve-leaflets", "pulmonary-valve-cusps"):
            evidence = by_id[slug]["blood_pool_decision"]["evidence"]
            self.assertIn("pipeline/vhl_relabel.py", evidence)
            self.assertRegex(evidence, r"\d+(\.\d+)? mL\.$")
            self.assertFalse(by_id[slug]["blood_pool"])
        for label in ("mitral-annulus", "tricuspid-annulus"):
            self.assertNotIn("valve", by_id[label]["display_label"].lower())
        labels = {entry["id"]: entry["structure"] for entry in self.pack["echo_volume"]["labels"]}
        self.assertEqual(labels, {tag: details["slug"] for tag, details in subject.ALL_WALLS.items()})
        self.assertEqual(self.pack["meta"]["pack_version"], "0.4.0-fine.1")
        self.assertEqual(len(self.pack["views"]), 11)

    def test_the_side_build_structures_say_what_they_are_and_are_not(self) -> None:
        by_id = {structure["id"]: structure for structure in self.pack["meshes"]["structures"]}
        for vocabulary, parents, is_lumen in ((subject.FINE_LUMENS, subject.LUMENS, True),
                                              (subject.FINE_WALLS, subject.WALLS, False)):
            for details in vocabulary.values():
                structure = by_id[details["slug"]]
                self.assertEqual(structure["parent"], parents[details["parent"]]["slug"])
                self.assertEqual(structure["blood_pool"], is_lumen)
                evidence = structure["blood_pool_decision"]["evidence"]
                self.assertIn("pipeline/vhl_fine.py", evidence)
                self.assertIn("not clinically vetted", evidence)
                self.assertRegex(evidence, r"\d+(\.\d+)? mL\.$")
        for slug in ("rv-anterior-papillary-muscle", "rv-septomarginal-trabeculation"):
            self.assertIn("candidate", by_id[slug]["display_label"].lower())
        for slug in ("aortic-sinus-right-coronary", "aortic-sinus-left-coronary", "aortic-sinus-non-coronary"):
            self.assertIn("by position", by_id[slug]["display_label"])
        for slug in ("lv-trabeculations", "rv-trabeculations"):
            self.assertIn("unsorted", by_id[slug]["display_label"])
        self.assertEqual(by_id["aorta-lumen"]["display_label"], "Ascending aorta lumen")
        self.assertEqual(by_id["pulmonary-artery-lumen"]["display_label"], "Pulmonary trunk lumen")
        self.assertIn("SIDE BUILD", by_id["lv-myocardium"]["blood_pool_decision"]["evidence"])
        self.assertIn("FINER STRUCTURES (SIDE BUILD", self.pack_note)
        self.assertIn("neither is clinical vetting", self.pack_note)
        self.assertIn("no coronary ostium is visible", self.pack_note)
        self.assertEqual(self.pack["provenance"]["vetted"]["status"], "draft")


if __name__ == "__main__":
    unittest.main()
