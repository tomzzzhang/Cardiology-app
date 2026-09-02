"""Focused tests for the round-7 labelling rules, on toy grids."""
from __future__ import annotations

import unittest

import numpy as np
from scipy import ndimage

import vhl_relabel as subject


def _box(grid: np.ndarray, lo: tuple[int, int, int], hi: tuple[int, int, int], value) -> None:
    grid[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]] = value


class EnclosedBloodTests(unittest.TestCase):
    def test_pocket_takes_the_lumen_it_opens_into_and_sealed_space_stays_zero(self) -> None:
        shape = (24, 24, 24)
        tissue = np.zeros(shape, dtype=bool)
        _box(tissue, (2, 2, 2), (22, 22, 22), True)          # a solid block of tissue ...
        lumen = np.zeros(shape, dtype=np.uint8)
        _box(tissue, (6, 6, 6), (12, 12, 12), False)          # ... with a cavity, labelled LV,
        _box(lumen, (6, 6, 6), (12, 12, 12), subject.LV)
        _box(tissue, (12, 8, 8), (16, 10, 10), False)         # a pocket that opens into it,
        _box(tissue, (17, 17, 17), (20, 20, 20), False)       # and a pocket that opens into nothing.
        # A voxel of 1,000 mm3 is 1 mL, so the record's rounded millilitres count voxels.
        filled, outside, record = subject.fill_enclosed_blood(lumen, tissue, voxel_mm3=1000.0)
        self.assertTrue(np.all(filled[12:16, 8:10, 8:10] == subject.LV))
        self.assertTrue(np.all(filled[17:20, 17:20, 17:20] == 0))
        self.assertTrue(np.all(filled[tissue] == 0))
        self.assertTrue(outside[0, 0, 0])
        self.assertFalse(outside[12, 8, 8])
        self.assertEqual(record["pockets"], 2)
        self.assertEqual(record["filled_ml"], 16.0)
        self.assertEqual(record["unreachable_ml"], 27.0)
        self.assertTrue(record["flood_front_empty"])

    def test_a_pocket_open_to_two_chambers_is_split_and_the_contact_is_recorded(self) -> None:
        shape = (20, 20, 20)
        tissue = np.zeros(shape, dtype=bool)
        _box(tissue, (2, 2, 2), (18, 18, 18), True)
        lumen = np.zeros(shape, dtype=np.uint8)
        _box(tissue, (4, 6, 6), (8, 12, 12), False)                       # LV cavity ...
        _box(lumen, (4, 6, 6), (8, 12, 12), subject.LV)
        _box(tissue, (12, 6, 6), (16, 12, 12), False)                     # ... RV cavity ...
        _box(lumen, (12, 6, 6), (16, 12, 12), subject.RV)
        _box(tissue, (8, 8, 8), (12, 10, 10), False)                      # ... and a pocket open to both
        filled, _outside, record = subject.fill_enclosed_blood(lumen, tissue, voxel_mm3=1000.0)
        self.assertEqual(record["lumen_contacts_before"], {})
        self.assertEqual(record["lumen_contacts_after"], {"1-2": 4})
        self.assertTrue(np.all(filled[8:10, 8:10, 8:10] == subject.LV))    # each flood takes its own side
        self.assertTrue(np.all(filled[10:12, 8:10, 8:10] == subject.RV))
        self.assertEqual(record["filled_ml"], 16.0)

    def test_a_voxel_both_floods_reach_at_once_takes_the_higher_tag(self) -> None:
        shape = (20, 20, 20)
        tissue = np.zeros(shape, dtype=bool)
        _box(tissue, (2, 2, 2), (18, 18, 18), True)
        lumen = np.zeros(shape, dtype=np.uint8)
        _box(tissue, (4, 6, 6), (8, 12, 12), False)
        _box(lumen, (4, 6, 6), (8, 12, 12), subject.LV)
        _box(tissue, (9, 6, 6), (13, 12, 12), False)
        _box(lumen, (9, 6, 6), (13, 12, 12), subject.RV)
        _box(tissue, (8, 8, 8), (9, 10, 10), False)                       # one layer between them
        filled, _outside, _record = subject.fill_enclosed_blood(lumen, tissue, voxel_mm3=1000.0)
        self.assertTrue(np.all(filled[8, 8:10, 8:10] == subject.RV))

    def test_the_outside_world_is_never_flooded(self) -> None:
        shape = (16, 16, 16)
        tissue = np.zeros(shape, dtype=bool)
        _box(tissue, (4, 4, 4), (12, 12, 12), True)
        lumen = np.zeros(shape, dtype=np.uint8)
        _box(tissue, (6, 6, 6), (10, 10, 10), False)
        _box(lumen, (6, 6, 6), (10, 10, 10), subject.RV)
        tissue[6:10, 6:10, 10:12] = False                      # the cavity opens to the outside
        filled, _outside, record = subject.fill_enclosed_blood(lumen, tissue, voxel_mm3=1.0)
        self.assertEqual(record["pockets"], 0)
        np.testing.assert_array_equal(filled, lumen)


class SeptumTests(unittest.TestCase):
    def test_the_slab_between_two_lumens_is_the_septum_and_the_far_walls_are_not(self) -> None:
        shape = (48, 48, 48)
        tissue = np.zeros(shape, dtype=bool)
        _box(tissue, (4, 4, 4), (44, 44, 44), True)
        lumen = np.zeros(shape, dtype=np.uint8)
        for tag, lo, hi in ((subject.LV, 10, 20), (subject.RV, 28, 38)):
            _box(tissue, (lo, 12, 12), (hi, 36, 36), False)
            _box(lumen, (lo, 12, 12), (hi, 36, 36), tag)
        outside = ~tissue & (lumen == 0)
        distance_out = subject._distance_mm(outside, pitch=1.0)
        septum = subject.septum(lumen, tissue, distance_out, subject.LV, subject.RV,
                                sum_mm=16.0, epi_mm=2.0, close_voxels=2, pitch=1.0)
        self.assertTrue(np.all(septum[20:28, 14:34, 14:34]))    # the slab, well inside its edges
        self.assertFalse(np.any(septum[:9]))                     # the free wall on the LV side
        self.assertFalse(np.any(septum[39:]))                    # and on the RV side
        self.assertFalse(np.any(septum & ~tissue))


class ValveTests(unittest.TestCase):
    def test_semilunar_valve_is_the_tissue_between_vessel_and_ventricle(self) -> None:
        shape = (40, 40, 40)
        tissue = np.zeros(shape, dtype=bool)
        _box(tissue, (4, 4, 4), (36, 36, 36), True)
        lumen = np.zeros(shape, dtype=np.uint8)
        _box(tissue, (10, 10, 8), (30, 30, 18), False)                    # the ventricle, below ...
        _box(lumen, (10, 10, 8), (30, 30, 18), subject.LV)
        _box(tissue, (14, 14, 20), (26, 26, 32), False)                   # ... the vessel, above ...
        _box(lumen, (14, 14, 20), (26, 26, 32), subject.AORTA)
        outside = ~tissue & (lumen == 0)                                  # ... a two-voxel plate between
        distance_out = subject._distance_mm(outside, pitch=1.0)
        valve = subject.semilunar_valve(lumen, tissue, distance_out, subject.AORTA, subject.LV, pitch=1.0)
        self.assertTrue(np.all(valve[15:25, 15:25, 18:20]))               # the plate under the vessel
        self.assertFalse(np.any(valve[:, :, 24:]))                        # nothing up the vessel wall
        self.assertFalse(np.any(valve[:8]))                               # nothing in the far free wall
        self.assertFalse(np.any(valve & ~tissue))

    def test_atrioventricular_annulus_is_the_ring_at_the_rim(self) -> None:
        shape = (40, 40, 40)
        tissue = np.zeros(shape, dtype=bool)
        _box(tissue, (4, 4, 4), (36, 36, 36), True)
        lumen = np.zeros(shape, dtype=np.uint8)
        _box(tissue, (10, 10, 8), (30, 30, 18), False)                    # the ventricle ...
        _box(lumen, (10, 10, 8), (30, 30, 18), subject.LV)
        _box(tissue, (10, 10, 20), (30, 30, 32), False)                   # ... the atrium, a plate between ...
        _box(lumen, (10, 10, 20), (30, 30, 32), subject.LA)
        _box(tissue, (16, 16, 18), (24, 24, 20), False)                   # ... and an open orifice through it
        _box(lumen, (16, 16, 18), (24, 24, 20), subject.LA)
        annulus, orifice = subject.atrioventricular_annulus(lumen, tissue, subject.LA, subject.LV, pitch=1.0)
        self.assertEqual(int(orifice.sum()), 64)                          # the 8 x 8 layer of atrium on the ventricle
        self.assertTrue(annulus[15, 20, 19] and annulus[24, 20, 19])      # plate voxels next to the hole
        self.assertFalse(annulus[10, 20, 19] or annulus[29, 20, 19])      # plate voxels 6 voxels away
        self.assertFalse(np.any(annulus & ~tissue))
        self.assertEqual(ndimage.label(annulus, structure=subject._FACE)[1], 1)


class TransitionTests(unittest.TestCase):
    def test_transitions_measure_what_left_each_chamber_tag(self) -> None:
        before = np.zeros((10, 10, 10), dtype=np.uint8)
        _box(before, (0, 0, 0), (5, 10, 10), subject.LV)
        _box(before, (5, 0, 0), (10, 10, 10), subject.RV)
        after = before.copy()
        _box(after, (4, 0, 0), (6, 10, 10), subject.INTERVENTRICULAR_SEPTUM)
        after[0, 0, 0] = subject.MITRAL_ANNULUS
        table = subject.transitions(before, after, voxel_mm3=1000.0)
        self.assertEqual(table[subject.LV], {subject.INTERVENTRICULAR_SEPTUM: 100.0, subject.MITRAL_ANNULUS: 1.0})
        self.assertEqual(table[subject.RV], {subject.INTERVENTRICULAR_SEPTUM: 100.0})
        self.assertEqual(table[subject.LA], {})

    def test_lumen_contacts_count_shared_faces(self) -> None:
        lumen = np.zeros((6, 6, 6), dtype=np.uint8)
        _box(lumen, (0, 0, 0), (3, 2, 2), subject.LV)
        _box(lumen, (3, 0, 0), (6, 2, 2), subject.RV)                     # a 2 x 2 face between them
        lumen[5, 5, 5] = subject.LA                                       # touching nothing
        self.assertEqual(subject.lumen_contacts(lumen), {"1-2": 4})


class FragmentTests(unittest.TestCase):
    def _walls(self):
        """A wall field after precedence, and the round-6 islands it started with."""
        wall = np.zeros((30, 30, 30), dtype=np.uint8)
        _box(wall, (2, 2, 2), (14, 28, 28), subject.LV)                     # the LV free wall
        _box(wall, (14, 2, 2), (28, 28, 28), subject.INTERVENTRICULAR_SEPTUM)
        _box(wall, (14, 2, 2), (28, 28, 4), subject.RV)                     # a sheet of RV free wall
        _box(wall, (20, 10, 10), (22, 12, 12), subject.LV)                  # 8 voxels stranded in the septum
        _box(wall, (16, 20, 20), (18, 23, 23), subject.RV)                  # 18 voxels of RV, likewise
        _box(wall, (18, 3, 3), (23, 8, 8), subject.LV)                      # 125 voxels: too big to be a sliver
        _box(wall, (24, 24, 24), (26, 26, 26), subject.LV)                  # 8 voxels the observer's labels had
        islands = np.zeros(wall.shape, dtype=bool)
        _box(islands, (24, 24, 24), (26, 26, 26), True)
        return wall, islands

    def test_slivers_precedence_cut_off_are_merged_and_the_rest_is_kept(self) -> None:
        wall, islands = self._walls()
        merged, record = subject.merge_stranded_fragments(wall, islands, voxel_mm3=1.0, limit_ml=0.05)
        self.assertTrue(np.all(merged[20:22, 10:12, 10:12] == subject.INTERVENTRICULAR_SEPTUM))
        self.assertTrue(np.all(merged[16:18, 20:23, 20:23] == subject.INTERVENTRICULAR_SEPTUM))
        self.assertTrue(np.all(merged[18:23, 3:8, 3:8] == subject.LV))     # over the limit
        self.assertTrue(np.all(merged[24:26, 24:26, 24:26] == subject.LV)) # the observer's island
        self.assertEqual(record["merged_pieces"], 2)
        self.assertEqual(record["merged_ml"], 0.026)
        self.assertEqual(record["kept"]["over_limit"]["pieces"], 1)
        self.assertEqual(record["kept"]["pre_existing_islands"]["pieces"], 1)
        self.assertTrue(np.array_equal(merged > 0, wall > 0))

    def test_a_sliver_goes_to_the_tag_it_touches_most(self) -> None:
        wall = np.zeros((20, 20, 20), dtype=np.uint8)
        _box(wall, (2, 2, 2), (10, 18, 18), subject.RV)
        _box(wall, (10, 2, 2), (18, 18, 18), subject.INTERVENTRICULAR_SEPTUM)
        _box(wall, (10, 2, 2), (18, 18, 3), subject.LV)                     # the LV proper, elsewhere
        # One voxel of LV: five faces on the septum, one on the RV wall.
        wall[10, 9, 9] = subject.LV
        islands = np.zeros(wall.shape, dtype=bool)
        merged, record = subject.merge_stranded_fragments(wall, islands, voxel_mm3=1.0, limit_ml=0.05)
        self.assertEqual(int(merged[10, 9, 9]), subject.INTERVENTRICULAR_SEPTUM)
        self.assertEqual(record["moves"], [{"from": subject.LV, "to": subject.INTERVENTRICULAR_SEPTUM,
                                            "pieces": 1, "voxels": 1, "ml": 0.001}])

    def test_a_septum_piece_a_valve_cut_off_is_merged_too(self) -> None:
        wall = np.zeros((20, 20, 20), dtype=np.uint8)
        _box(wall, (2, 2, 2), (10, 18, 18), subject.INTERVENTRICULAR_SEPTUM)
        _box(wall, (10, 2, 2), (12, 18, 18), subject.TRICUSPID_ANNULUS)     # the ring cuts across ...
        _box(wall, (12, 8, 8), (13, 10, 10), subject.INTERVENTRICULAR_SEPTUM)  # ... and strands 4 voxels
        islands = np.zeros(wall.shape, dtype=bool)
        merged, record = subject.merge_stranded_fragments(wall, islands, voxel_mm3=1.0, limit_ml=0.05)
        self.assertTrue(np.all(merged[12, 8:10, 8:10] == subject.TRICUSPID_ANNULUS))
        self.assertEqual(record["merged_pieces"], 1)

    def test_two_adjacent_slivers_settle_in_a_second_pass(self) -> None:
        wall = np.zeros((20, 20, 20), dtype=np.uint8)
        _box(wall, (2, 2, 2), (18, 18, 18), subject.INTERVENTRICULAR_SEPTUM)
        _box(wall, (10, 2, 2), (18, 18, 3), subject.LV)                     # the LV and RV proper, elsewhere
        _box(wall, (10, 2, 3), (18, 18, 4), subject.RV)
        _box(wall, (6, 6, 6), (12, 12, 12), 0)                              # a cavity in the septum ...
        wall[6, 9, 9] = subject.RV                                          # ... an RV voxel on its wall ...
        wall[7, 9, 9] = subject.LV                                          # ... and an LV voxel touching only it
        islands = np.zeros(wall.shape, dtype=bool)
        merged, record = subject.merge_stranded_fragments(wall, islands, voxel_mm3=1.0, limit_ml=0.05)
        self.assertEqual(int(merged[6, 9, 9]), subject.INTERVENTRICULAR_SEPTUM)
        self.assertEqual(int(merged[7, 9, 9]), subject.INTERVENTRICULAR_SEPTUM)
        self.assertEqual(record["passes"], 3)                               # two merging passes, one that finds nothing
        self.assertEqual(record["merged_pieces"], 3)                        # LV -> RV, RV -> septum, then RV -> septum

    def test_a_sliver_touching_no_wall_stays_and_is_counted(self) -> None:
        wall = np.zeros((20, 20, 20), dtype=np.uint8)
        _box(wall, (2, 2, 2), (10, 18, 18), subject.LV)
        wall[15, 15, 15] = subject.LV                                       # alone in the lumen
        islands = np.zeros(wall.shape, dtype=bool)
        merged, record = subject.merge_stranded_fragments(wall, islands, voxel_mm3=1.0, limit_ml=0.05)
        self.assertEqual(int(merged[15, 15, 15]), subject.LV)
        self.assertEqual(record["kept"]["no_wall_neighbour"]["pieces"], 1)

    def test_round6_islands_are_every_piece_but_the_main_body(self) -> None:
        wall = np.zeros((12, 12, 12), dtype=np.uint8)
        _box(wall, (1, 1, 1), (6, 11, 11), subject.LV)
        _box(wall, (6, 1, 1), (11, 11, 11), subject.RV)
        wall[8, 0, 0] = subject.LV                                          # one LV voxel off on its own
        islands = subject.round6_islands(wall)
        self.assertEqual(int(islands.sum()), 1)
        self.assertTrue(islands[8, 0, 0])


class InputGateTests(unittest.TestCase):
    def test_anything_but_the_round_six_volumes_is_refused(self) -> None:
        # Volumes that are nonzero, plausible, and one decimal off the pinned ones.
        lumen = np.zeros((64, 64, 64), dtype=np.uint8)
        wall = np.zeros((64, 64, 64), dtype=np.uint8)
        for tag, ml in zip(subject.CHAMBER_TAGS, subject.ROUND6_LUMEN_ML):
            lumen[tag, :, :int(ml * 10)] = tag                              # 10 voxels of 100 mm3 per mL ...
        for tag, ml in zip(subject.CHAMBER_TAGS, subject.ROUND6_WALL_ML):
            wall[10 + tag, :, :int(ml * 10) // 64 + 1] = tag
        with self.assertRaises(SystemExit):
            subject.check_round6(lumen, wall, voxel_mm3=100.0)


if __name__ == "__main__":
    unittest.main()
