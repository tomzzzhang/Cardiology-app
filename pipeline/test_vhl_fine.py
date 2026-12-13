"""Focused tests for the finer-structure survey rules, on toy grids with known answers."""
from __future__ import annotations

import unittest

import numpy as np

import vhl_fine as subject

PITCH = 1.0
VOXEL_MM3 = 1.0


def _ball(shape: tuple[int, int, int], centre: tuple[float, float, float], radius: float) -> np.ndarray:
    grid = np.indices(shape).astype(float)
    return sum((grid[i] - centre[i]) ** 2 for i in range(3)) <= radius ** 2


def _tube(shape: tuple[int, int, int], start, end, radius: float) -> np.ndarray:
    """A straight cylinder between two points."""
    start, end = np.asarray(start, float), np.asarray(end, float)
    axis = end - start
    length = float(np.linalg.norm(axis))
    axis /= length
    points = np.indices(shape).reshape(3, -1).T - start
    along = points @ axis
    off = np.linalg.norm(points - np.outer(along, axis), axis=1)
    return ((along >= 0) & (along <= length) & (off <= radius)).reshape(shape)


def _fields(shape, blood_by_tag: dict[int, np.ndarray], shell: int = 2):
    """Blood plus a tissue shell around it, each lumen walled with its own tag. Returns (lumen, wall)."""
    from scipy import ndimage

    lumen = np.zeros(shape, dtype=np.uint8)
    for tag, blood in blood_by_tag.items():
        lumen[blood] = tag
    wall = np.zeros(shape, dtype=np.uint8)
    for tag, blood in blood_by_tag.items():
        ring = ndimage.binary_dilation(blood, iterations=shell) & (lumen == 0) & (wall == 0)
        wall[ring] = tag
    return lumen, wall


class GeodesicTests(unittest.TestCase):
    def test_length_along_a_diagonal_tube_is_in_millimetres_not_steps(self) -> None:
        shape = (48, 48, 48)
        tube = _tube(shape, (6, 6, 6), (40, 40, 40), 4.0)
        seed = tube & _ball(shape, (6, 6, 6), 4.5)
        distance = subject.geodesic_mm(tube, seed, PITCH)
        true_length = float(np.linalg.norm(np.array((40, 40, 40)) - (6, 6, 6)))        # 58.9 mm
        longest = float(distance[np.isfinite(distance)].max())
        # A 26-neighbour step count would say 34: the bug the first prototype had.
        self.assertGreater(longest, 0.88 * true_length)
        self.assertLess(longest, 1.06 * true_length)

    def test_unreached_voxels_are_infinite_and_nothing_raises(self) -> None:
        mask = np.zeros((10, 10, 10), dtype=bool)
        mask[1:4, 1:4, 1:4] = True
        mask[6:9, 6:9, 6:9] = True
        seed = np.zeros_like(mask)
        seed[1, 1, 1] = True
        distance = subject.geodesic_mm(mask, seed, PITCH)
        self.assertTrue(np.all(np.isinf(distance[6:9, 6:9, 6:9])))
        self.assertEqual(distance[1, 1, 1], 0.0)
        self.assertTrue(np.all(np.isinf(subject.geodesic_mm(mask, np.zeros_like(mask), PITCH))))

    def test_section_of_a_straight_tube_is_its_area(self) -> None:
        shape = (30, 30, 70)
        tube = _tube(shape, (15, 15, 4), (15, 15, 64), 8.0)
        seed = tube & (np.indices(shape)[2] == 4)
        profile = subject.section_profile(subject.geodesic_mm(tube, seed, PITCH), tube, VOXEL_MM3)
        middle = profile[10:50]
        self.assertLess(abs(float(np.median(middle)) - np.pi * 64) / (np.pi * 64), 0.08)


class GrowTests(unittest.TestCase):
    def test_lower_label_wins_a_tie_and_growth_stays_in_the_domain(self) -> None:
        domain = np.zeros((1, 1, 9), dtype=bool)
        domain[0, 0, 1:8] = True
        seeds = np.zeros((1, 1, 9), dtype=np.uint8)
        seeds[0, 0, 1], seeds[0, 0, 7] = 2, 1
        shared = subject.grow(seeds, domain)
        self.assertEqual(shared[0, 0].tolist(), [0, 2, 2, 2, 1, 1, 1, 1, 0])


class VentricleTests(unittest.TestCase):
    def _ventricle(self, pillars: bool):
        shape = (64, 64, 64)
        cavity = _ball(shape, (32, 32, 32), 22.0)
        solid = _ball(shape, (32, 32, 32), 27.0)
        tissue = solid & ~cavity
        if pillars:
            # Two thick pillars standing in the cavity, one toward +z (anterior), one toward -z.
            tissue |= _tube(shape, (32, 12, 44), (32, 40, 44), 3.0) & cavity
            tissue |= _tube(shape, (32, 12, 20), (32, 40, 20), 3.0) & cavity
            # and a thin strand that must not become a body
            tissue |= _tube(shape, (14, 32, 32), (50, 32, 32), 0.8) & cavity
        lumen = np.where(cavity & ~tissue, subject.LV, 0).astype(np.uint8)
        wall = np.where(tissue, subject.LV, 0).astype(np.uint8)
        return lumen, wall

    def test_a_smooth_cavity_has_no_intracavitary_tissue(self) -> None:
        lumen, wall = self._ventricle(pillars=False)
        intra = subject.intracavitary(lumen, wall, subject.LV, PITCH)
        self.assertEqual(int(intra.sum()), 0)

    def test_two_pillars_are_two_persistent_bodies_named_front_and_back(self) -> None:
        lumen, wall = self._ventricle(pillars=True)
        fine_tissue, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        record = report["ventricles"]["LV"]
        bodies = record["bodies"]
        self.assertEqual(len(bodies), 2)
        self.assertTrue(all(b["persistent"] for b in bodies))
        front = next(b for b in bodies if b["code"] == subject.LV_ANTEROLATERAL_PAPILLARY)
        back = next(b for b in bodies if b["code"] == subject.LV_POSTEROMEDIAL_PAPILLARY)
        self.assertGreater(front["anterior_mm"], back["anterior_mm"])
        # the thin strand is intracavitary tissue but not a body
        self.assertEqual(int(fine_tissue[32, 32, 32]), subject.LV_INTRACAVITARY)
        # fine labels never leave the tissue, and the coarse fields come back untouched
        self.assertFalse(np.any(fine_tissue[wall == 0]))
        self.assertEqual(report["ventricles"]["RV"]["found"], False)

    def test_one_body_is_not_named(self) -> None:
        lumen, wall = self._ventricle(pillars=True)
        pillar = _tube(lumen.shape, (32, 12, 20), (32, 40, 20), 3.2) & (wall > 0) & _ball(lumen.shape, (32, 32, 32), 22.0)
        wall[pillar], lumen[pillar] = 0, subject.LV
        _, _, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        record = report["ventricles"]["LV"]
        self.assertTrue(record["naming"].startswith("not named"))
        self.assertTrue(all(b["code"] == subject.UNNAMED_THICK_BODY for b in record["bodies"]))


class AppendageTests(unittest.TestCase):
    def _atrium(self, open_tip: bool):
        shape = (60, 60, 90)
        body = _ball(shape, (30, 30, 25), 16.0)
        finger = _tube(shape, (30, 30, 25), (30, 30, 80), 5.0)
        lumen, wall = _fields(shape, {subject.LA: body | finger})
        if open_tip:
            cut = np.indices(shape)[2] >= 78
            lumen[cut], wall[cut] = 0, 0
        return lumen, wall

    def test_a_blind_finger_is_found_and_stops_at_its_neck(self) -> None:
        lumen, wall = self._atrium(open_tip=False)
        fine_tissue, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        record = report["left_atrial_appendage"]
        self.assertTrue(record["found"])
        self.assertEqual(record["stop_decided_by"], "neck")
        self.assertEqual(record["open_voxels_inside_label"], 0)
        label = fine_lumen == subject.APPENDAGE
        self.assertTrue(label[30, 30, 78])                       # the tip
        self.assertFalse(label[30, 30, 25])                      # not the atrial body
        finger_ml = np.pi * 25 * 39 / 1000                       # the finger past the body's surface
        self.assertGreater(record["ml"], 0.6 * finger_ml)
        self.assertLess(record["ml"], 1.4 * finger_ml)
        self.assertTrue(np.any(fine_tissue == subject.APPENDAGE_WALL))

    def test_a_finger_that_is_open_at_its_tip_is_a_cut_vessel_not_an_appendage(self) -> None:
        lumen, wall = self._atrium(open_tip=True)
        _, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        record = report["left_atrial_appendage"]
        self.assertFalse(record["found"])
        self.assertFalse(np.any(fine_lumen == subject.APPENDAGE))

    def test_a_wall_one_voxel_thick_is_not_an_opening(self) -> None:
        blood = np.zeros((9, 9, 9), dtype=bool)
        blood[3:6, 3:6, 3:6] = True
        outside = np.ones((9, 9, 9), dtype=bool)
        outside[2:7, 2:7, 2:7] = False                           # one voxel of wall all round
        self.assertEqual(int(subject.open_voxels(blood, outside).sum()), 0)
        outside[4, 4, 6] = True                                   # a pinhole
        self.assertEqual(int(subject.open_voxels(blood, outside).sum()), 1)
        self.assertEqual(subject.openings(blood, outside), [])   # below the size floor


class AortaTests(unittest.TestCase):
    def _aorta(self, shape, blood):
        lumen, wall = _fields(shape, {subject.AORTA: blood})
        cut = np.indices(shape)[2] >= shape[2] - 6               # trim the far end open
        lumen[cut], wall[cut] = 0, 0
        return lumen, wall

    def test_a_plain_tilted_tube_reports_no_waist(self) -> None:
        shape = (50, 50, 80)
        lumen, wall = self._aorta(shape, _tube(shape, (18, 25, 8), (32, 25, 90), 8.0))
        _, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        record = report["aortic_root"]
        self.assertFalse(record["found"])
        self.assertIn("no waist", record["why"])
        self.assertFalse(np.any(fine_lumen))

    def test_an_aorta_with_no_cut_end_is_recorded_not_raised(self) -> None:
        shape = (40, 40, 40)
        lumen, wall = _fields(shape, {subject.AORTA: _ball(shape, (20, 20, 20), 8.0)})
        _, _, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        self.assertFalse(report["aortic_root"]["found"])
        self.assertIn("no cut end", report["aortic_root"]["why"])

    def test_a_waisted_tube_splits_into_tube_and_root_and_unnamed_root_stays_one_piece(self) -> None:
        shape = (50, 50, 90)
        z = np.indices(shape)[2]
        blood = _tube(shape, (25, 25, 45), (25, 25, 95), 8.0)                     # tube toward the cut
        blood |= _tube(shape, (25, 25, 32), (25, 25, 46), 5.5)                     # the waist
        blood |= _ball(shape, (25, 25, 24), 12.0) & (z <= 40)                      # a bulb below it
        lumen, wall = self._aorta(shape, blood)
        _, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        record = report["aortic_root"]
        self.assertTrue(record["found"])
        self.assertLess(abs(record["waist_mm_from_cut"] - 42.0), 6.0)
        self.assertTrue(np.any(fine_lumen == subject.ASCENDING_AORTA))
        # one bulb, not three pockets: the sectors are recorded as not found, and the root keeps one label
        self.assertFalse(record["sinuses"]["found"])
        self.assertTrue(np.any(fine_lumen == subject.ROOT_UNASSIGNED))
        self.assertFalse(np.any(np.isin(fine_lumen, (subject.RIGHT_SINUS, subject.LEFT_SINUS, subject.NONCORONARY_SINUS))))


class SinusTests(unittest.TestCase):
    """A root with three pockets and its neighbours. Grid axes are the pack axes: x left, y basal, z anterior."""

    def _root(self):
        shape = (70, 90, 70)
        y = np.indices(shape)[1]
        blood = _tube(shape, (35, 50, 35), (35, 95, 35), 8.0)                       # tube, cut at the top
        blood |= _tube(shape, (35, 38, 35), (35, 51, 35), 5.5)                      # waist
        blood |= _ball(shape, (35, 30, 35), 12.0) & (y <= 44)                       # bulb
        for dx, dz in ((0.0, 1.0), (0.87, -0.5), (-0.87, -0.5)):                    # anterior, left-posterior, right-posterior
            blood |= _tube(shape, (35 + 6 * dx, 26, 35 + 6 * dz), (35 + 7 * dx, 6, 35 + 7 * dz), 3.5)
        lumen, wall = _fields(shape, {
            subject.AORTA: blood,
            subject.RV: _ball(shape, (35, 12, 58), 6.0),                            # in front of the anterior pocket
            subject.LA: _ball(shape, (35, 12, 13), 7.0),                            # behind, between the two posterior pockets
            subject.RA: _ball(shape, (9, 12, 30), 7.0),                             # to the right of the right-posterior pocket
        })
        cut = y >= 84
        lumen[cut], wall[cut] = 0, 0
        return lumen, wall

    def test_three_pockets_are_named_by_what_they_face(self) -> None:
        lumen, wall = self._root()
        _, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        sinuses = report["aortic_root"]["sinuses"]
        self.assertTrue(sinuses["found"], sinuses)
        self.assertTrue(sinuses["anticlockwise_right_left_non"])
        self.assertEqual(int(fine_lumen[35, 8, 42]), subject.RIGHT_SINUS)           # anterior pocket
        self.assertEqual(int(fine_lumen[41, 8, 31]), subject.LEFT_SINUS)            # left-posterior pocket
        self.assertEqual(int(fine_lumen[29, 8, 31]), subject.NONCORONARY_SINUS)     # right-posterior pocket
        # the three sectors share out the whole root and nothing else
        root_ml = report["aortic_root"]["root_ml"]
        self.assertAlmostEqual(sum(sector["ml"] for sector in sinuses["sectors"]), root_ml, delta=0.02)

    def test_a_mirrored_root_is_refused_not_misnamed(self) -> None:
        lumen, wall = self._root()
        lumen, wall = lumen[::-1].copy(), wall[::-1].copy()                          # mirror left-right
        _, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        sinuses = report["aortic_root"]["sinuses"]
        self.assertFalse(sinuses["found"])
        self.assertFalse(sinuses["anticlockwise_right_left_non"])
        self.assertFalse(np.any(np.isin(fine_lumen, (subject.RIGHT_SINUS, subject.LEFT_SINUS, subject.NONCORONARY_SINUS))))
        self.assertTrue(np.any(fine_lumen == subject.ROOT_UNASSIGNED))


class PulmonaryTests(unittest.TestCase):
    def _artery(self, forked: bool):
        shape = (70, 40, 80)
        ventricle = _ball(shape, (35, 20, 10), 7.0)
        trunk = _tube(shape, (35, 20, 20), (35, 20, 50), 6.0)
        blood = trunk
        if forked:
            blood = blood | _tube(shape, (35, 20, 48), (8, 20, 78), 4.0) | _tube(shape, (35, 20, 48), (62, 20, 70), 4.0)
        lumen, wall = _fields(shape, {subject.RV: ventricle & ~blood, subject.PA: blood})
        # open the valve: join the two bloods
        lumen[_tube(shape, (35, 20, 14), (35, 20, 22), 4.0) & (lumen == 0)] = subject.PA
        wall[lumen > 0] = 0
        if forked:
            cut = np.indices(shape)[2] >= 74                     # only the long (low-x) branch reaches the cut
            lumen[cut], wall[cut] = 0, 0
        return lumen, wall

    def test_a_trunk_with_no_fork_records_no_split_and_stays_labelled(self) -> None:
        lumen, wall = self._artery(forked=False)
        _, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        record = report["pulmonary_artery"]
        self.assertTrue(record["found"])
        self.assertFalse(record["split"]["found"])
        self.assertTrue(np.all(fine_lumen[lumen == subject.PA] == subject.PULMONARY_TRUNK))

    def test_a_fork_is_split_and_each_piece_is_open_or_blind(self) -> None:
        lumen, wall = self._artery(forked=True)
        _, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        split = report["pulmonary_artery"]["split"]
        self.assertTrue(split["found"])
        ends = {piece["code"]: piece["end"] for piece in split["pieces"]}
        # identity rotation: +x is "left". The low-x branch reaches the cut, the high-x branch is closed.
        self.assertEqual(ends[subject.PA_RIGHT_PIECE], "open (cut)")
        self.assertEqual(ends[subject.PA_LEFT_PIECE], "blind")

    def test_a_closed_valve_is_recorded_not_raised(self) -> None:
        shape = (30, 30, 40)
        lumen, wall = _fields(shape, {subject.PA: _tube(shape, (15, 15, 8), (15, 15, 30), 5.0)})
        _, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        self.assertFalse(report["pulmonary_artery"]["found"])
        self.assertFalse(np.any(fine_lumen))


class SurveyInvariantTests(unittest.TestCase):
    def test_an_empty_grid_reports_nothing_found_everywhere(self) -> None:
        lumen = np.zeros((12, 12, 12), dtype=np.uint8)
        wall = np.zeros((12, 12, 12), dtype=np.uint8)
        fine_tissue, fine_lumen, report = subject.survey(lumen, wall, PITCH, VOXEL_MM3)
        self.assertFalse(np.any(fine_tissue) or np.any(fine_lumen))
        self.assertFalse(report["left_atrial_appendage"]["found"])
        self.assertFalse(report["aortic_root"]["found"])
        self.assertFalse(report["pulmonary_artery"]["found"])
        self.assertFalse(report["ventricles"]["LV"]["found"])


if __name__ == "__main__":
    unittest.main()
