"""Focused tests for the partition refinement, on toy label grids."""
from __future__ import annotations

import unittest

import numpy as np

import vhl_refine as subject
from geometry import measure
from meshlib import Surface
from vhl_surface_nets import extract_quads


def _label_quads(labels: np.ndarray, tag: int, pitch: float = 1.0):
    """One label's raw quads the way vhl_pack extracts them: cropped, with the crop's offset."""
    active = np.nonzero(labels == tag)
    low = np.array([int(a.min()) for a in active]) - 1
    high = np.array([int(a.max()) for a in active]) + 2
    cropped = (labels == tag)[low[0]:high[0], low[1]:high[1], low[2]:high[2]]
    vertices, quads = extract_quads(cropped, np.zeros(3), pitch, blur_voxels=0.0, cell_offset=low)
    return np.ascontiguousarray(vertices, dtype=np.float32), quads


def _two_blocks() -> np.ndarray:
    """Tag 1 and tag 2 as two 6 x 6 x 6 blocks sharing a 6 x 6 face."""
    labels = np.zeros((20, 20, 20), dtype=np.uint8)
    labels[2:8, 4:10, 4:10] = 1
    labels[8:14, 4:10, 4:10] = 2
    return labels


class WeldTests(unittest.TestCase):
    def test_two_labels_sharing_a_face_weld_onto_the_same_vertices(self) -> None:
        labels = _two_blocks()
        v1, q1 = _label_quads(labels, 1)
        v2, q2 = _label_quads(labels, 2)
        vertices, quads = subject.weld([v1, v2], [q1, q2])
        # The interface is 7 x 7 cells. The 5 x 5 interior cells see only tag 1 and
        # tag 2, so both labels place the same crossings and the same vertex; the
        # 24 perimeter cells also see the outside, where each label's crossing set
        # differs, so their vertices stay distinct — nothing is moved to force a weld.
        self.assertEqual(len(vertices), len(v1) + len(v2) - 25)
        shared = set(map(tuple, np.sort(quads[0], axis=1).tolist())) & set(map(tuple, np.sort(quads[1], axis=1).tolist()))
        self.assertEqual(len(shared), 16)                                  # the 4 x 4 interior quads, quad for quad

    def test_assemble_keeps_every_distinct_quad_once_with_both_owners(self) -> None:
        labels = _two_blocks()
        v1, q1 = _label_quads(labels, 1)
        v2, q2 = _label_quads(labels, 2)
        vertices, quads = subject.weld([v1, v2], [q1, q2])
        faces, front, back, report, shared, _kept = subject.assemble(["a", "b"], vertices, quads, 1.0, lambda *a, **k: None)
        self.assertEqual(shared, 16)
        self.assertEqual(len(faces), len(q1) + len(q2) - 16)
        self.assertEqual(int((back >= 0).sum()), 16)
        self.assertEqual(report["a"]["components_before"], 1)


class DebrisTests(unittest.TestCase):
    def _partition(self, labels):
        names = sorted(int(t) for t in np.unique(labels) if t)
        vs, qs = zip(*(_label_quads(labels, t) for t in names))
        vertices, quads = subject.weld(list(vs), list(qs))
        return [str(n) for n in names], vertices, quads

    def test_a_speck_enclosed_by_one_structure_is_filled_by_it(self) -> None:
        labels = np.zeros((24, 24, 24), dtype=np.uint8)
        labels[2:14, 2:14, 2:14] = 1
        labels[2:8, 16:22, 16:22] = 2                                       # tag 2 proper, elsewhere ...
        labels[7, 7, 7] = 2                                                 # ... and one voxel of it inside tag 1
        names, vertices, quads = self._partition(labels)
        faces, front, back, report, _, kept_id = subject.assemble(names, vertices, quads, 1.0, lambda *a, **k: None)
        self.assertEqual(report["2"]["components_before"], 2)
        self.assertEqual(report["1"]["pockets_filled"], 1)                 # tag 1 fills its pocket (tag 1 is visited first) ...
        self.assertEqual(report["1"]["debris_dropped"], 1)
        self.assertEqual(report["2"]["pockets_filled"], 0)                 # ... and tag 2's speck, the same faces, is not counted again
        self.assertEqual(report["2"]["pockets_filled_from_the_other_side"], 1)
        self.assertEqual(int((back >= 0).sum()), 0)                        # its shared faces went with it
        tris, tf, tb, tk = subject.triangulate(vertices, faces, front, back, kept_id)
        parts, _ = subject.split(vertices, tris, tf, tb, names, 1.0, tk)
        m = measure(Surface(name="1", vertices=vertices, faces=np.ascontiguousarray(parts["1"], np.int32)))
        self.assertEqual((m["boundary_edges"], m["components"]), (0, 1))   # tag 1 is one closed cube again
        self.assertGreater(subject.signed_volume_mm3(vertices, parts["1"]), 0)

    def test_a_speck_touching_the_outside_is_deleted_and_its_neighbour_keeps_a_closed_surface(self) -> None:
        labels = np.zeros((24, 24, 24), dtype=np.uint8)
        labels[2:14, 2:14, 2:14] = 1
        labels[2:8, 16:22, 16:22] = 2
        labels[2, 7, 7] = 2                                                 # one voxel of tag 2 on tag 1's outer face
        names, vertices, quads = self._partition(labels)
        faces, front, back, report, _, kept_id = subject.assemble(names, vertices, quads, 1.0, lambda *a, **k: None)
        self.assertEqual(report["2"]["specks_trimmed"], 1)                 # it touches the outside: deleted ...
        self.assertEqual(int((back >= 0).sum()), 0)                        # ... and its shared face is tag 1's outer face now
        tris, tf, tb, tk = subject.triangulate(vertices, faces, front, back, kept_id)
        parts, _ = subject.split(vertices, tris, tf, tb, names, 1.0, tk)
        m = measure(Surface(name="1", vertices=vertices, faces=np.ascontiguousarray(parts["1"], np.int32)))
        self.assertEqual((m["boundary_edges"], m["components"]), (0, 1))
        self.assertEqual(len(parts["2"]), len(_label_quads(labels[:, 14:, 14:], 2)[1]) * 2)  # the block alone

    def test_a_void_inside_a_structure_is_kept_as_a_void_not_a_piece(self) -> None:
        labels = np.zeros((20, 20, 20), dtype=np.uint8)
        labels[2:14, 2:14, 2:14] = 1
        labels[6:9, 6:9, 6:9] = 0                                           # a 27-voxel hole of unlabelled space
        names, vertices, quads = self._partition(labels)
        _faces, _front, _back, report, _, _kept = subject.assemble(names, vertices, quads, 1.0, lambda *a, **k: None)
        kept = report["1"]["kept_minor_components"]
        self.assertEqual([k["kind"] for k in kept], ["void"])
        self.assertTrue(15.0 < kept[0]["raw_mm3"] < 27.0)

    def test_the_shell_around_a_neighbours_piece_is_a_shell_not_a_void(self) -> None:
        labels = np.zeros((24, 24, 24), dtype=np.uint8)
        labels[2:20, 2:20, 2:20] = 2
        labels[2:6, 2:6, 2:6] = 1                                           # tag 1 proper ...
        labels[10:13, 10:13, 10:13] = 1                                     # ... and a 27-voxel piece of it inside tag 2
        names, vertices, quads = self._partition(labels)
        _faces, _front, _back, report, _, _kept = subject.assemble(names, vertices, quads, 1.0, lambda *a, **k: None)
        self.assertEqual([k["kind"] for k in report["1"]["kept_minor_components"]], ["piece"])
        self.assertEqual([(k["kind"], k["around"]) for k in report["2"]["kept_minor_components"]], [("shell", "1")])

    def test_a_structure_whose_whole_surface_is_anothers_pocket_is_refused(self) -> None:
        labels = np.zeros((20, 20, 20), dtype=np.uint8)
        labels[2:14, 2:14, 2:14] = 1
        labels[7, 7, 7] = 2                                                 # tag 2 is nothing but a speck inside tag 1
        names, vertices, quads = self._partition(labels)
        faces, front, back, _report, _, kept_id = subject.assemble(names, vertices, quads, 1.0, lambda *a, **k: None)
        tris, tf, tb, tk = subject.triangulate(vertices, faces, front, back, kept_id)
        with self.assertRaises(SystemExit):
            subject.split(vertices, tris, tf, tb, names, 1.0, tk)


class GeometryTests(unittest.TestCase):
    def test_triangulation_keeps_the_front_owner_outward(self) -> None:
        labels = _two_blocks()
        v1, q1 = _label_quads(labels, 1)
        v2, q2 = _label_quads(labels, 2)
        vertices, quads = subject.weld([v1, v2], [q1, q2])
        faces, front, back, _, _, kept_id = subject.assemble(["a", "b"], vertices, quads, 1.0, lambda *a, **k: None)
        tris, tf, tb, tk = subject.triangulate(vertices, faces, front, back, kept_id)
        parts, _ = subject.split(vertices, tris, tf, tb, ["a", "b"], 1.0, tk)
        volumes = [subject.signed_volume_mm3(vertices, parts[name]) for name in ("a", "b")]
        self.assertAlmostEqual(volumes[0], volumes[1], delta=1e-3)         # the same block, both wound outward ...
        self.assertTrue(190.0 < volumes[0] < 216.0)                       # ... a surface-nets cube, its edges chamfered
        for name in ("a", "b"):
            m = measure(Surface(name=name, vertices=vertices, faces=np.ascontiguousarray(parts[name], np.int32)))
            self.assertEqual((m["boundary_edges"], m["components"]), (0, 1))

    def test_taubin_leaves_a_flat_face_flat_and_keeps_the_count(self) -> None:
        labels = np.zeros((16, 16, 16), dtype=np.uint8)
        labels[2:12, 2:12, 2:12] = 1
        v, q = _label_quads(labels, 1)
        tris, _, _, _ = subject.triangulate(v, q, np.zeros(len(q), np.int64), np.full(len(q), -1, np.int64))
        smoothed = subject.taubin(v, tris.astype(np.int32), 5, 5, np.eye(3))
        self.assertEqual(smoothed.shape, v.shape)
        self.assertEqual(smoothed.dtype, np.float32)
        # The centre of the +x face is surrounded by coplanar, symmetric neighbours:
        # one pass of an umbrella operator cannot move it at all, and ten passes only
        # bring the chamfered edge inward by thousandths of a voxel.
        centre = np.argmin(np.linalg.norm(v - np.array([12.0, 7.0, 7.0], np.float32), axis=1))
        once = subject.taubin(v, tris.astype(np.int32), 1, 0, np.eye(3))
        self.assertLess(float(np.linalg.norm(once[centre] - v[centre])), 1e-6)
        self.assertLess(float(np.linalg.norm(smoothed[centre] - v[centre])), 0.02)

    def test_taubins_slice_axis_pass_runs_along_source_x_after_the_rotation(self) -> None:
        # A staircase along pack y. Source x is mapped onto pack y by the rotation
        # (pack = R @ source), so the x-only pass must move pack-y coordinates and
        # nothing else; with the identity it must move pack-x coordinates instead.
        labels = np.zeros((24, 24, 24), dtype=np.uint8)
        labels[4:20, 4:12, 4:20] = 1
        labels[4:12, 12:16, 4:20] = 1                                       # a step up the y axis
        v, q = _label_quads(labels, 1)
        tris, _, _, _ = subject.triangulate(v, q, np.zeros(len(q), np.int64), np.full(len(q), -1, np.int64))
        tris = tris.astype(np.int32)
        rotation = np.array([[0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])  # source x -> pack y
        along_y = subject.taubin(v, tris, 0, 20, rotation) - v
        along_x = subject.taubin(v, tris, 0, 20, np.eye(3)) - v
        self.assertGreater(float(np.abs(along_y[:, 1]).max()), 0.05)
        self.assertLess(float(np.abs(along_y[:, [0, 2]]).max()), 1e-5)
        self.assertGreater(float(np.abs(along_x[:, 0]).max()), 0.05)
        self.assertLess(float(np.abs(along_x[:, [1, 2]]).max()), 1e-5)

    def test_decimation_carries_both_labels_and_matches_the_decimator_face_for_face(self) -> None:
        labels = _two_blocks()
        v1, q1 = _label_quads(labels, 1)
        v2, q2 = _label_quads(labels, 2)
        vertices, quads = subject.weld([v1, v2], [q1, q2])
        faces, front, back, _, _, kept_id = subject.assemble(["a", "b"], vertices, quads, 1.0, lambda *a, **k: None)
        tris, tf, tb, tk = subject.triangulate(vertices, faces, front, back, kept_id)
        used = np.unique(tris)
        remap = np.full(len(vertices), -1, np.int64); remap[used] = np.arange(len(used))
        v2_, t2 = vertices[used], remap[tris].astype(np.int32)
        pts, out, f2, b2, k2 = subject.decimate(v2_, t2, tf, tb, len(t2) // 2, tk)
        self.assertEqual(len(out), len(f2))
        self.assertEqual(len(out), len(b2))
        self.assertEqual(len(out), len(k2))
        self.assertTrue(set(np.unique(f2).tolist()) <= {0, 1})
        parts, _ = subject.split(pts, out, f2, b2, ["a", "b"], 1.0, k2)
        for name in ("a", "b"):
            m = measure(Surface(name=name, vertices=pts, faces=np.ascontiguousarray(parts[name], np.int32)))
            self.assertEqual(m["boundary_edges"], 0)


class KeptPieceTests(unittest.TestCase):
    def test_a_kept_piece_survives_smoothing_that_shrinks_it_under_the_debris_size(self) -> None:
        labels = np.zeros((30, 30, 30), dtype=np.uint8)
        labels[2:26, 2:26, 2:26] = 2                                         # tag 2 everywhere ...
        labels[4:12, 4:12, 4:12] = 1                                         # ... tag 1's main body ...
        labels[18:20, 18:20, 18:20] = 1                                      # ... and an 8-voxel piece of tag 1, kept (over 1 mm3)
        names = ["1", "2"]
        vs, qs = zip(*(_label_quads(labels, int(n)) for n in names))
        kwargs = dict(log=lambda *a, **k: None, isotropic=30, slice_axis=600, target_faces=3000)
        result = subject.refine(names, list(vs), list(qs), np.eye(3), **kwargs)
        piece = result.report["structures"]["1"]
        self.assertEqual(len(piece["kept_minor_components"]), 1)
        kept = piece["kept_minor_components"][0]
        self.assertEqual(kept["kind"], "piece")
        self.assertGreaterEqual(kept["raw_mm3"], 1.0)
        self.assertLess(kept["shipped_mm3"], kept["raw_mm3"])                # smoothing shrank the isolated piece ...
        self.assertEqual(result.topology["1"]["components"], 2)              # ... and it is still there, whatever its size
        self.assertEqual(piece["slivers_dropped_after_decimation"], 0)


class RefineTests(unittest.TestCase):
    def test_refine_end_to_end_is_deterministic_and_closed(self) -> None:
        labels = _two_blocks()
        labels[10, 5, 5] = 1                                                # a one-voxel speck of tag 1 inside tag 2
        v1, q1 = _label_quads(labels, 1)
        v2, q2 = _label_quads(labels, 2)
        kwargs = dict(log=lambda *a, **k: None, isotropic=3, slice_axis=3, target_faces=400)
        first = subject.refine(["a", "b"], [v1, v2], [q1, q2], np.eye(3), **kwargs)
        second = subject.refine(["a", "b"], [v1, v2], [q1, q2], np.eye(3), **kwargs)
        for s1, s2 in zip(first.surfaces, second.surfaces):
            self.assertTrue(np.array_equal(s1.vertices, s2.vertices) and np.array_equal(s1.faces, s2.faces))
        self.assertEqual(first.report["structures"]["a"]["pockets_filled"], 1)   # the speck is tag a's piece
        self.assertEqual(first.report["structures"]["b"]["pockets_filled_from_the_other_side"], 1)
        for name in ("a", "b"):
            self.assertEqual(first.topology[name]["boundary_edges"], 0)
            self.assertEqual(first.topology[name]["components"], 1)
        self.assertLessEqual(first.report["triangles"], 400 + 40)          # target, plus the shared faces counted twice


if __name__ == "__main__":
    unittest.main()
