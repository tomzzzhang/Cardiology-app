"""Round-7 labels for the Heart0102 chamber pack.

Derived deterministically from the two checksum-pinned round-6 fields that pack
v0.1.2 shipped from — ``round6-labels.npz`` (lumen tags 1..6) and
``wall-labels-current.npz`` (wall tags 1..6) — by geometric rules only.
Nothing is drawn by hand and nothing is invented: every voxel that changes tag
is tissue that was already tissue, or blood that was already enclosed. The
atrioventricular boundaries stay exactly where the round-6 discs put them: the
mitral disc sits within 0.15 cm2 of the narrowest channel, and moving the
tricuspid disc to its local minimum 10 mm on the atrial side would hand
15.75 mL from the right atrium to the right ventricle for no gain. No lumen
boundary moves other than the enclosed-blood fill, and the seeds, barrier
marks, traced rims, frame and pinned inputs are untouched.

What changes, and the rule for each:

1. ENCLOSED BLOOD. Non-tissue space that is not the outside world is blood,
   and 18.8 mL of it in 17,344 pockets — the spaces between trabeculae —
   carried no label. Each pocket takes the tag of the chamber it opens into,
   by a flood outward from the labelled lumens over the pockets only, one
   voxel step at a time; the outside is never flooded. A pocket that opens
   onto two chambers is split where their floods meet, and a voxel both reach
   in the same step takes the higher tag. 0.16 mL opens into nothing and
   stays 0. Lumens become LV 88.2, RV 158.0, LA 37.4, RA 77.0, Ao 11.6,
   PA 21.0 mL. On the pinned inputs the split pockets put the left ventricle
   against the right across one voxel face and the left atrium against the
   right across five, through space that was already open to both; every other
   lumen adjacency is round 6's, and the fill is measured and recorded either
   way.

2. SEPTA. In the round-6 wall field the interventricular septum was split down
   the middle, 28.0 mL of "LV wall" and 27.7 mL of "RV wall" with a ragged
   seam, each voxel carrying the tag of the nearer endocardium. A septum is tissue
   BETWEEN two lumens: within ``sum_mm`` of the two together, with the nearest
   points of the two lumens more than 120 degrees apart (the cosine between
   the two distance gradients below -0.5), at least ``epi_mm`` inside the
   epicardium; closed, opened once, largest face-connected piece.
   Interventricular septum, tag 30: 16 mm, 2 mm, closed two voxels; 56.5 mL as
   the rule selects it, 55.9 mL after the valves take precedence, 56.2 mL once
   the slivers of rule 4 are merged back onto it. Interatrial septum, tag 31:
   8 mm, 1.5 mm, closed one voxel, and it may not take voxels the
   interventricular septum already owns; 5.0, then 4.9, then 5.1 mL likewise.

3. VALVES. A semilunar valve's own tissue is within 2.6 mm of BOTH its vessel
   lumen and its ventricular lumen and at least 3 mm inside the epicardium;
   closed once, largest piece. On the closed aortic valve that is the leaflet
   mass (tag 9, 0.74 mL, 0.75 once rule 4's slivers are merged); on the open
   pulmonary valve it is the three cusps against the sinus wall (tag 10,
   0.98 mL, 0.99 merged). The specimen has NO atrioventricular leaflets, so the
   only honest atrioventricular structure is the ring of tissue at the rim of
   each orifice: orifice = atrial voxels face-adjacent to ventricular voxels,
   rim = orifice voxels face-adjacent to tissue, annulus = tissue within 2.5 mm
   of the rim, largest piece. The source cannot tell the annulus fibrosus from
   the myocardium beside it, so the ring is that shell of tissue, whatever it
   is made of. Mitral annulus, tag 7, 0.86 mL; tricuspid annulus, tag 8,
   1.48 mL. They are named annulus, never valve or leaflets.

4. PRECEDENCE. Valve tissue over septa, septa over chamber walls. Carving a
   septum or a valve out of a wall strands slivers of the wall's tag along the
   new boundary — mostly single voxels, nearly all of them on the septa, a few
   on the annuli and valve cusps, and a valve can cut a voxel off a septum too.
   A sliver is a piece under ``FRAGMENT_ML`` that precedence cut off from its
   tag's own main body; each is merged into the neighbouring wall tag it
   touches most, the lower tag on a tie, and the merge repeats until nothing
   under the limit is stranded, because one sliver's best neighbour can be
   another sliver. An island that the round-6 labels already carried as a
   separate piece is the observer's own: what precedence leaves of it stays
   as it is under this rule, whatever it touches; so does any cut-off piece at
   or above the limit, and those are listed (rule 5 revisits both). On the
   pinned inputs this merges 2,957 slivers, 0.53 mL, and leaves 1,645 islands
   (0.41 mL; an earlier count here said 1,652, the build measures 1,645) and
   three cut-off pieces of 64 to 284 mm3; the free walls stand at LV 120.8,
   RV 108.2, LA 21.7, RA 29.4, aortic 8.1, pulmonary 10.5 mL until rule 5.

5. SEAMS. Rules 1 to 4 leave the wall field correct in the large and ragged in
   the small. A round-6 wall voxel carries the tag of the nearer endocardium,
   so every seam between two wall tags is a staircase of single voxels, and
   some 1,650 minor pieces of one tag sit inside or against another (the
   1,645 islands and three cut-off pieces rule 4 kept among them): on the
   model and on the coloured echo image the walls bleed into one another.
   Rule 4 left the islands alone as the observer's own. Measured, they average
   four voxels and follow the seams; they are the nearer-endocardium rule
   breaking a tie, not marks anyone placed, and this rule overrides rule 4 on
   them and on the three larger pieces. So, last of all and over tissue only:
   (a) every face-connected piece of a chamber-wall or septum tag other than
   that tag's main body, whatever its size, goes to the chamber-wall or septum
   tag that most of the voxels face-adjacent to it carry, the lower tag on a
   tie, repeated until nothing merges; a piece that touches none stays.
   (b) ``SEAM_PASSES`` passes of a majority vote, in which a chamber-wall or
   septum voxel takes the chamber-wall or septum tag that holds strictly more
   of the (2 x ``SEAM_HALF_VOXELS`` + 1)^3 cube round it than its own tag
   does, the lower tag on a tie. The vote is a fixed number of passes and is
   NOT run until it settles: on the pinned inputs the eighth pass still moves
   7,961 voxels, against 52,004 in the first. (c) Rule (a) again for what the
   vote cut off, and a piece that still touches no chamber wall or septum
   goes back to the tags it had before this rule. The four valve tags neither
   vote nor change, no voxel changes between tissue and not-tissue, and no
   lumen voxel moves, so the tissue, the lumens and every surface against
   blood are exactly what they were; only where one wall's name ends and the
   next begins moves. The vote can carry a seam at most ``SEAM_PASSES`` x
   ``SEAM_HALF_VOXELS`` voxels (6.2 mm); what it moves in practice is the
   record's ``relabelled_ml``. The numbers this rule produces on the pinned
   inputs are gated in vhl_pack.py and written into the pack's own note by
   the build, not repeated here.

Tags 30 and 31 sit deliberately outside :mod:`vhl_tags`'s 11..24 vein and stub
range; 7..10 are that module's own valve numbers.

Every rule, and every number up to the merge, was verified on the shipped
pack in an uncommitted prototype (2026-09-02) whose lumen and wall fields this
module reproduces voxel for voxel before rule 4; the merge counts and the
post-merge volumes are this module's own measurement. In the tree, the tests
beside this module and the volume and ratio gates in vhl_pack.py are what
hold the numbers.
"""
from __future__ import annotations

import argparse
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
from scipy import ndimage


#: The volumes, in mL at one decimal, of the six lumen and six wall tags that
#: pack v0.1.2 shipped. Any other input is not the pinned round 6 and is refused.
ROUND6_LUMEN_ML = (82.1, 148.3, 37.0, 75.0, 11.6, 20.7)
ROUND6_WALL_ML = (150.0, 137.3, 24.9, 32.3, 8.8, 10.8)

LV, RV, LA, RA, AORTA, PA = 1, 2, 3, 4, 5, 6
CHAMBER_TAGS = (LV, RV, LA, RA, AORTA, PA)

MITRAL_ANNULUS = 7
TRICUSPID_ANNULUS = 8
AORTIC_VALVE = 9
PULMONARY_VALVE = 10
INTERVENTRICULAR_SEPTUM = 30
INTERATRIAL_SEPTUM = 31
VALVE_TAGS = (MITRAL_ANNULUS, TRICUSPID_ANNULUS, AORTIC_VALVE, PULMONARY_VALVE)
SEPTUM_TAGS = (INTERVENTRICULAR_SEPTUM, INTERATRIAL_SEPTUM)
#: Every wall tag round 7 writes, in report order.
WALL_TAGS = CHAMBER_TAGS + SEPTUM_TAGS + VALVE_TAGS

#: A sliver of any wall tag smaller than this, cut off its tag's main body by
#: precedence, is merged into the wall tag it touches most.
FRAGMENT_ML = 0.05
#: The flood that assigns pockets runs at most this many voxel steps outward;
#: a flood that has not emptied its front by then is refused, not reported.
FLOOD_STEPS = 400
#: The sliver merge repeats until a pass merges nothing, at most this often.
MERGE_PASSES = 8
#: Rule 5: the majority vote reads a cube this many voxels either side of the
#: voxel (two voxels is 0.77 mm at the authored pitch), this many times.
SEAM_HALF_VOXELS = 2
SEAM_PASSES = 8
#: Rule 5: the island merge repeats until a pass merges nothing, at most this often.
ISLAND_PASSES = 16

_FACE = ndimage.generate_binary_structure(3, 1)


@dataclass
class Round7:
    """The derived fields and the measured record of how they were derived."""

    lumen: np.ndarray
    wall: np.ndarray
    report: dict[str, Any] = field(default_factory=dict)


def _ml(mask: np.ndarray, voxel_mm3: float) -> float:
    return float(np.count_nonzero(mask)) * voxel_mm3 / 1000.0


def _biggest(mask: np.ndarray) -> np.ndarray:
    """The largest face-connected piece of a mask, or the mask if it is empty."""
    labelled, count = ndimage.label(mask, structure=_FACE)
    if count == 0:
        return mask
    sizes = np.bincount(labelled.ravel())
    sizes[0] = 0
    return labelled == int(np.argmax(sizes))


def _distance_mm(mask: np.ndarray, pitch: float) -> np.ndarray:
    """Distance in mm from every voxel to the nearest True voxel of ``mask``."""
    return ndimage.distance_transform_edt(~mask, sampling=pitch).astype(np.float32)


def _opposition(distance_a: np.ndarray, distance_b: np.ndarray) -> np.ndarray:
    """Cosine of the angle between the two distance gradients.

    -1 means the two sources lie in opposite directions, so the voxel is BETWEEN
    them. This is what makes a septum a septum rather than any tissue that
    happens to be near both chambers.
    """
    dot = np.zeros(distance_a.shape, np.float32)
    norm_a = np.zeros(distance_a.shape, np.float32)
    norm_b = np.zeros(distance_a.shape, np.float32)
    for axis in range(3):
        grad_a = np.gradient(distance_a, axis=axis).astype(np.float32)
        grad_b = np.gradient(distance_b, axis=axis).astype(np.float32)
        dot += grad_a * grad_b
        norm_a += grad_a * grad_a
        norm_b += grad_b * grad_b
        del grad_a, grad_b
    return dot / np.sqrt(np.maximum(norm_a * norm_b, 1e-6))


# --------------------------------------------------------------------------- #
# 1. enclosed blood                                                            #
# --------------------------------------------------------------------------- #


def lumen_contacts(lumen: np.ndarray) -> dict[str, int]:
    """How many voxel faces each pair of different lumen tags share."""
    counts: dict[str, int] = {}
    for axis in range(3):
        head = np.moveaxis(lumen, axis, 0)[:-1]
        tail = np.moveaxis(lumen, axis, 0)[1:]
        touching = (head > 0) & (tail > 0) & (head != tail)
        low = np.minimum(head[touching], tail[touching]).astype(np.int64)
        high = np.maximum(head[touching], tail[touching]).astype(np.int64)
        pairs, faces = np.unique(low * 256 + high, return_counts=True)
        for pair, count in zip(pairs.tolist(), faces.tolist()):
            key = f"{pair // 256}-{pair % 256}"
            counts[key] = counts.get(key, 0) + int(count)
    return dict(sorted(counts.items()))


def fill_enclosed_blood(
    lumen: np.ndarray, tissue: np.ndarray, voxel_mm3: float,
) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    """Give every enclosed pocket of unlabelled space the tag it opens into.

    Returns the filled lumen field, the outside-world mask, and the record.
    """
    space = (~tissue) & (lumen == 0)
    labelled, count = ndimage.label(space, structure=_FACE)
    sizes = np.bincount(labelled.ravel())
    outside = labelled == int(np.argmax(sizes[1:]) + 1)
    pocket = space & ~outside
    del labelled, sizes, space
    pocket_ml = _ml(pocket, voxel_mm3)

    contacts_before = lumen_contacts(lumen)
    filled = lumen.copy()
    free = pocket.copy()
    steps = 0
    exhausted = False
    for _ in range(FLOOD_STEPS):
        front = ndimage.binary_dilation(filled > 0, _FACE) & free
        if not front.any():
            exhausted = True
            break
        grown = ndimage.grey_dilation(filled, footprint=_FACE)
        filled[front] = grown[front]
        free &= ~front
        steps += 1
    record = {
        "pockets": int(count - 1),
        "pocket_ml": round(pocket_ml, 2),
        "filled_ml": round(pocket_ml - _ml(free, voxel_mm3), 2),
        "unreachable_ml": round(_ml(free, voxel_mm3), 2),
        "flood_steps": steps,
        "flood_front_empty": exhausted,
        "lumen_contacts_before": contacts_before,
        "lumen_contacts_after": lumen_contacts(filled),
    }
    return filled, outside, record


# --------------------------------------------------------------------------- #
# 2. septa                                                                     #
# --------------------------------------------------------------------------- #


def septum(
    lumen: np.ndarray,
    tissue: np.ndarray,
    distance_out: np.ndarray,
    first: int,
    second: int,
    sum_mm: float,
    epi_mm: float,
    close_voxels: int,
    pitch: float,
    exclude: np.ndarray | None = None,
) -> np.ndarray:
    """Tissue BETWEEN two chambers, as one face-connected piece."""
    distance_a = _distance_mm(lumen == first, pitch)
    distance_b = _distance_mm(lumen == second, pitch)
    between = (
        tissue
        & ((distance_a + distance_b) < sum_mm)
        & (_opposition(distance_a, distance_b) < -0.5)
        & (distance_out >= epi_mm)
    )
    del distance_a, distance_b
    if exclude is not None:
        between &= ~exclude
    if close_voxels:
        between = ndimage.binary_closing(between, _FACE, iterations=close_voxels) & tissue
    return _biggest(ndimage.binary_opening(between, _FACE, iterations=1))


# --------------------------------------------------------------------------- #
# 3. valves                                                                    #
# --------------------------------------------------------------------------- #


def semilunar_valve(
    lumen: np.ndarray,
    tissue: np.ndarray,
    distance_out: np.ndarray,
    vessel: int,
    ventricle: int,
    pitch: float,
    reach_mm: float = 2.6,
    epi_mm: float = 3.0,
) -> np.ndarray:
    """A semilunar valve's own tissue: leaflets when closed, cusps when open."""
    distance_vessel = _distance_mm(lumen == vessel, pitch)
    distance_ventricle = _distance_mm(lumen == ventricle, pitch)
    near = (
        tissue
        & (distance_vessel <= reach_mm)
        & (distance_ventricle <= reach_mm)
        & (distance_out >= epi_mm)
    )
    del distance_vessel, distance_ventricle
    return _biggest(ndimage.binary_closing(near, _FACE, iterations=1) & tissue)


def atrioventricular_annulus(
    lumen: np.ndarray,
    tissue: np.ndarray,
    atrium: int,
    ventricle: int,
    pitch: float,
    ring_mm: float = 2.5,
) -> tuple[np.ndarray, np.ndarray]:
    """The fibrous ring at the rim of an open atrioventricular orifice.

    Returns the annulus and the orifice it rings.
    """
    orifice = (lumen == atrium) & ndimage.binary_dilation(lumen == ventricle, _FACE)
    rim = orifice & ndimage.binary_dilation(tissue, _FACE)
    return _biggest(tissue & (_distance_mm(rim, pitch) <= ring_mm)), orifice


# --------------------------------------------------------------------------- #
# 4. precedence, and the slivers it strands                                    #
# --------------------------------------------------------------------------- #


def round6_islands(wall: np.ndarray) -> np.ndarray:
    """Every voxel of a round-6 wall tag that is not in that tag's main body.

    These are the observer's own minor pieces. A round-7 fragment that lies in
    one of them was an island before precedence and is not precedence's doing.
    """
    islands = np.zeros(wall.shape, dtype=bool)
    for tag in CHAMBER_TAGS:
        labelled, count = ndimage.label(wall == tag, structure=_FACE)
        if count <= 1:
            continue
        sizes = np.bincount(labelled.ravel())
        sizes[0] = 0
        islands |= (labelled > 0) & (labelled != int(np.argmax(sizes)))
    return islands


def merge_stranded_fragments(
    wall: np.ndarray, islands_before: np.ndarray, voxel_mm3: float, limit_ml: float = FRAGMENT_ML,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Merge every sliver under ``limit_ml`` that precedence cut off a wall tag.

    A fragment is a face-connected component of a wall tag other than that
    tag's largest component. It is precedence's doing when none of its voxels
    lies in ``islands_before`` (a septum has no islands before precedence, so
    every septum fragment is). Such a fragment goes to the wall tag it shares
    the most faces with, lower tag first on a tie, read from the field as it
    stands at that moment; and because one sliver's best neighbour can be
    another sliver, the pass repeats until it merges nothing. A fragment with
    no wall neighbour at all, a fragment at or above the limit, and every
    pre-existing island stay as they are and are reported.
    """
    merged = wall
    moves: dict[tuple[int, int], dict[str, int]] = {}
    kept: dict[str, dict[str, Any]] = {}
    passes = 0
    for _ in range(MERGE_PASSES):
        merged, pass_moves, kept = _merge_pass(merged, islands_before, voxel_mm3, limit_ml)
        passes += 1
        for key, move in pass_moves.items():
            total = moves.setdefault(key, {"pieces": 0, "voxels": 0})
            total["pieces"] += move["pieces"]
            total["voxels"] += move["voxels"]
        if not pass_moves:
            break
    else:
        raise SystemExit(f"the sliver merge did not settle within {MERGE_PASSES} passes")

    def with_ml(record: dict[str, Any]) -> dict[str, Any]:
        return {**record, "ml": round(record["voxels"] * voxel_mm3 / 1000.0, 4)}

    record = {
        "limit_ml": limit_ml,
        "passes": passes,
        "merged_pieces": int(sum(move["pieces"] for move in moves.values())),
        "merged_ml": round(sum(move["voxels"] for move in moves.values()) * voxel_mm3 / 1000.0, 4),
        "moves": [{"from": source, "to": target, **with_ml(move)}
                  for (source, target), move in sorted(moves.items())],
        "kept": {name: with_ml(value) for name, value in kept.items()},
    }
    return merged, record


def _merge_pass(
    wall: np.ndarray, islands_before: np.ndarray, voxel_mm3: float, limit_ml: float,
) -> tuple[np.ndarray, dict[tuple[int, int], dict[str, int]], dict[str, dict[str, Any]]]:
    """One pass of the merge; returns the new field, its moves and what it kept."""
    merged = wall.copy()
    moves: dict[tuple[int, int], dict[str, int]] = {}
    kept: dict[str, dict[str, Any]] = {
        "pre_existing_islands": {"pieces": 0, "voxels": 0},
        "over_limit": {"pieces": 0, "voxels": 0, "pieces_mm3": []},
        "no_wall_neighbour": {"pieces": 0, "voxels": 0},
    }
    for tag in CHAMBER_TAGS + SEPTUM_TAGS:
        labelled, count = ndimage.label(wall == tag, structure=_FACE)
        if count <= 1:
            continue
        sizes = np.bincount(labelled.ravel())
        sizes[0] = 0
        main = int(np.argmax(sizes))
        boxes = ndimage.find_objects(labelled)
        for piece in range(1, count + 1):
            if piece == main:
                continue
            # Work inside the component's box, padded by one voxel for its halo.
            box = tuple(slice(max(part.start - 1, 0), min(part.stop + 1, size))
                        for part, size in zip(boxes[piece - 1], wall.shape))
            fragment = labelled[box] == piece
            voxels = int(sizes[piece])
            if tag in CHAMBER_TAGS and bool(np.any(fragment & islands_before[box])):
                kept["pre_existing_islands"]["pieces"] += 1
                kept["pre_existing_islands"]["voxels"] += voxels
                continue
            if voxels * voxel_mm3 / 1000.0 >= limit_ml:
                kept["over_limit"]["pieces"] += 1
                kept["over_limit"]["voxels"] += voxels
                kept["over_limit"]["pieces_mm3"].append(round(voxels * voxel_mm3, 2))
                continue
            halo = ndimage.binary_dilation(fragment, _FACE) & ~fragment
            neighbours = merged[box][halo]          # the field as it stands, earlier merges included
            neighbours = neighbours[(neighbours != 0) & (neighbours != tag)]
            if neighbours.size == 0:
                kept["no_wall_neighbour"]["pieces"] += 1
                kept["no_wall_neighbour"]["voxels"] += voxels
                continue
            target = int(np.argmax(np.bincount(neighbours)))  # first maximum: the lower tag wins a tie
            merged[box][fragment] = target
            move = moves.setdefault((tag, target), {"pieces": 0, "voxels": 0})
            move["pieces"] += 1
            move["voxels"] += voxels
    return merged, moves, kept


# --------------------------------------------------------------------------- #
# 5. seams                                                                     #
# --------------------------------------------------------------------------- #


def seam_faces(wall: np.ndarray) -> int:
    """How many voxel faces separate two different wall tags."""
    total = 0
    for axis in range(3):
        head = np.moveaxis(wall, axis, 0)[:-1]
        tail = np.moveaxis(wall, axis, 0)[1:]
        total += int(np.count_nonzero((head > 0) & (tail > 0) & (head != tail)))
    return total


def merge_islands(wall: np.ndarray, restore: np.ndarray | None = None) -> tuple[np.ndarray, dict[str, int]]:
    """Give every minor piece of a chamber-wall or septum tag to its neighbour.

    A minor piece is a face-connected component other than its tag's largest.
    It goes to the chamber-wall or septum tag that most of the voxels
    face-adjacent to it carry, the lower tag on a tie, read from the field as
    it stands at that moment. One piece's best neighbour can be another minor
    piece, so the pass repeats until it merges nothing (at most
    ``ISLAND_PASSES`` times, and a field that has not settled by then is
    refused). A valve tag is never a target, so the valves stay exactly as
    rule 3 drew them. What the last pass still finds is a piece that touches
    no other chamber wall or septum (tissue standing alone in blood, or a piece
    only a valve holds on to): it stays what it is, or, when ``restore`` is
    given, goes back to the tags that field has there, because the vote can
    rename such a piece after a wall it lies near and does not touch.
    """
    merged = wall
    record = {"pieces": 0, "voxels": 0, "passes": 0,
              "kept_pieces": 0, "kept_voxels": 0, "restored_voxels": 0}
    for _ in range(ISLAND_PASSES):
        merged, pieces, voxels, kept = _island_pass(merged)
        record["passes"] += 1
        record["pieces"] += pieces
        record["voxels"] += voxels
        if pieces == 0:
            break
    else:
        raise SystemExit(f"the island merge did not settle within {ISLAND_PASSES} passes")
    record["kept_pieces"] = len(kept)
    for box, fragment in kept:
        record["kept_voxels"] += int(np.count_nonzero(fragment))
        if restore is not None:
            record["restored_voxels"] += int(np.count_nonzero(restore[box][fragment] != merged[box][fragment]))
            merged[box][fragment] = restore[box][fragment]
    return merged, record


def _island_pass(
    wall: np.ndarray,
) -> tuple[np.ndarray, int, int, list[tuple[tuple[slice, ...], np.ndarray]]]:
    """One pass of the island merge: the field, pieces and voxels merged, pieces kept."""
    merged = wall.copy()
    voting = CHAMBER_TAGS + SEPTUM_TAGS
    pieces = 0
    voxels = 0
    kept: list[tuple[tuple[slice, ...], np.ndarray]] = []
    for tag in voting:
        labelled, count = ndimage.label(wall == tag, structure=_FACE)
        if count <= 1:
            continue
        sizes = np.bincount(labelled.ravel())
        sizes[0] = 0
        main = int(np.argmax(sizes))
        boxes = ndimage.find_objects(labelled)
        for piece in range(1, count + 1):
            if piece == main:
                continue
            box = tuple(slice(max(part.start - 1, 0), min(part.stop + 1, size))
                        for part, size in zip(boxes[piece - 1], wall.shape))
            fragment = labelled[box] == piece
            halo = ndimage.binary_dilation(fragment, _FACE) & ~fragment
            neighbours = merged[box][halo]          # the field as it stands, earlier merges included
            neighbours = neighbours[(neighbours != tag) & np.isin(neighbours, voting)]
            if neighbours.size == 0:
                kept.append((box, fragment))
                continue
            merged[box][fragment] = int(np.argmax(np.bincount(neighbours)))  # first maximum: lower tag
            pieces += 1
            voxels += int(sizes[piece])
    return merged, pieces, voxels, kept


def majority_vote(wall: np.ndarray, half: int = SEAM_HALF_VOXELS,
                  passes: int = SEAM_PASSES) -> tuple[np.ndarray, list[int]]:
    """Straighten the seams between chamber-wall and septum tags.

    Each pass counts, for every voxel, how many voxels of each chamber-wall and
    septum tag lie in the cube ``half`` voxels either side of it, in exact
    integer arithmetic. A chamber-wall or septum voxel takes the tag with the
    highest count when that count is strictly above its own tag's; the lower
    tag wins a tie between challengers. Valve tags and everything that is not
    tissue neither vote nor change. Returns the field and the voxels each pass
    changed.
    """
    voting = CHAMBER_TAGS + SEPTUM_TAGS
    movable = np.isin(wall, voting)
    if not movable.any():
        return wall.copy(), []
    occupied = np.argwhere(movable)
    low = np.maximum(occupied.min(axis=0) - half, 0)
    high = np.minimum(occupied.max(axis=0) + half + 1, wall.shape)
    box = tuple(slice(int(a), int(b)) for a, b in zip(low, high))
    field_ = wall[box].copy()
    movable = movable[box]
    kernel = np.ones(2 * half + 1, dtype=np.int16)
    changed_per_pass: list[int] = []
    for _ in range(passes):
        best = np.zeros(field_.shape, dtype=np.int16)
        winner = field_.copy()
        own = np.zeros(field_.shape, dtype=np.int16)
        for tag in voting:
            mask = field_ == tag
            if not mask.any():
                continue
            count = mask.astype(np.int16)
            for axis in range(3):
                count = ndimage.convolve1d(count, kernel, axis=axis, mode="constant", cval=0)
            own[mask] = count[mask]
            higher = count > best
            best[higher] = count[higher]
            winner[higher] = tag
        change = movable & (winner != field_) & (best > own)
        changed = int(np.count_nonzero(change))
        changed_per_pass.append(changed)
        if changed == 0:
            break
        field_[change] = winner[change]
    result = wall.copy()
    result[box] = field_
    return result, changed_per_pass


def tidy_seams(wall: np.ndarray, voxel_mm3: float) -> tuple[np.ndarray, dict[str, Any]]:
    """Rule 5: merge the islands, straighten the seams, merge what that cut off."""
    faces_before = seam_faces(wall)
    tidied, islands = merge_islands(wall)
    tidied, changed_per_pass = majority_vote(tidied)
    tidied, stranded = merge_islands(tidied, restore=wall)
    pieces = {}
    for tag in CHAMBER_TAGS + SEPTUM_TAGS:
        pieces[int(tag)] = int(ndimage.label(tidied == tag, structure=_FACE)[1])
    record = {
        "half_voxels": SEAM_HALF_VOXELS,
        "passes": len(changed_per_pass),
        "vote_settled": bool(changed_per_pass) and changed_per_pass[-1] == 0,
        "islands_merged": islands["pieces"],
        "islands_merged_ml": round(islands["voxels"] * voxel_mm3 / 1000.0, 3),
        "vote_changed_voxels": changed_per_pass,
        "stranded_merged": stranded["pieces"],
        "stranded_merged_ml": round(stranded["voxels"] * voxel_mm3 / 1000.0, 3),
        "standing_alone_pieces": stranded["kept_pieces"],
        "standing_alone_ml": round(stranded["kept_voxels"] * voxel_mm3 / 1000.0, 3),
        "standing_alone_restored_voxels": stranded["restored_voxels"],
        "relabelled_ml": round(_ml(tidied != wall, voxel_mm3), 2),
        "tissue_ml": round(_ml(wall > 0, voxel_mm3), 1),
        "seam_faces_before": faces_before,
        "seam_faces_after": seam_faces(tidied),
        "pieces_per_tag": pieces,
    }
    return tidied, record


# --------------------------------------------------------------------------- #
# the derivation                                                               #
# --------------------------------------------------------------------------- #


def check_round6(lumen: np.ndarray, wall: np.ndarray, voxel_mm3: float) -> None:
    """Refuse anything that is not the pinned round-6 fields pack v0.1.2 shipped."""
    got_lumen = tuple(round(_ml(lumen == tag, voxel_mm3), 1) for tag in CHAMBER_TAGS)
    got_wall = tuple(round(_ml(wall == tag, voxel_mm3), 1) for tag in CHAMBER_TAGS)
    if got_lumen != ROUND6_LUMEN_ML or got_wall != ROUND6_WALL_ML:
        raise SystemExit(
            "these are not the round-6 fields pack v0.1.2 shipped: "
            f"lumen {got_lumen} (expected {ROUND6_LUMEN_ML}), wall {got_wall} (expected {ROUND6_WALL_ML})"
        )


def transitions(before: np.ndarray, after: np.ndarray, voxel_mm3: float) -> dict[int, dict[int, float]]:
    """For each round-6 chamber tag, the mL of it that ended under every other tag."""
    table: dict[int, dict[int, float]] = {}
    for tag in CHAMBER_TAGS:
        moved = after[before == tag]
        targets, counts = np.unique(moved[moved != tag], return_counts=True)
        table[int(tag)] = {
            int(target): round(float(count) * voxel_mm3 / 1000.0, 3)
            for target, count in zip(targets.tolist(), counts.tolist())
        }
    return table


def derive(lumen: np.ndarray, wall: np.ndarray, pitch: float, voxel_mm3: float,
           log=print) -> Round7:
    """Derive the round-7 lumen and wall fields from the pinned round-6 ones."""
    check_round6(lumen, wall, voxel_mm3)
    tissue = wall > 0
    report: dict[str, Any] = {}

    log("round 7, 1/5: enclosed blood", flush=True)
    lumen, outside, blood = fill_enclosed_blood(lumen, tissue, voxel_mm3)
    if not blood["flood_front_empty"]:
        raise SystemExit(f"the enclosed-blood flood did not finish within {FLOOD_STEPS} steps")
    report["blood"] = blood
    new_contacts = {pair: faces for pair, faces in blood["lumen_contacts_after"].items()
                    if pair not in blood["lumen_contacts_before"]}
    log(f"  {blood['pockets']} pockets, {blood['pocket_ml']} mL; filled {blood['filled_ml']} mL, "
        f"unreachable {blood['unreachable_ml']} mL in {blood['flood_steps']} steps; new lumen "
        f"contacts {new_contacts or 'none'}", flush=True)
    distance_out = _distance_mm(outside, pitch)
    del outside

    log("round 7, 2/5: septa", flush=True)
    ivs = septum(lumen, tissue, distance_out, LV, RV, 16.0, 2.0, 2, pitch)
    ias = septum(lumen, tissue, distance_out, LA, RA, 8.0, 1.5, 1, pitch, exclude=ivs)
    report["septa"] = {
        "ivs_ml": round(_ml(ivs, voxel_mm3), 2),
        "ivs_from_lv_wall_ml": round(_ml(ivs & (wall == LV), voxel_mm3), 2),
        "ivs_from_rv_wall_ml": round(_ml(ivs & (wall == RV), voxel_mm3), 2),
        "ias_ml": round(_ml(ias, voxel_mm3), 2),
    }
    log(f"  interventricular septum {report['septa']['ivs_ml']} mL "
        f"(from LV wall {report['septa']['ivs_from_lv_wall_ml']} + RV wall "
        f"{report['septa']['ivs_from_rv_wall_ml']}); interatrial septum {report['septa']['ias_ml']} mL",
        flush=True)

    log("round 7, 3/5: valves", flush=True)
    aortic = semilunar_valve(lumen, tissue, distance_out, AORTA, LV, pitch)
    pulmonary = semilunar_valve(lumen, tissue, distance_out, PA, RV, pitch)
    del distance_out
    mitral, mitral_orifice = atrioventricular_annulus(lumen, tissue, LA, LV, pitch)
    tricuspid, tricuspid_orifice = atrioventricular_annulus(lumen, tissue, RA, RV, pitch)
    face_mm2 = pitch * pitch
    aortic_orifice = (lumen == AORTA) & ndimage.binary_dilation(lumen == LV, _FACE)
    pulmonary_orifice = (lumen == PA) & ndimage.binary_dilation(lumen == RV, _FACE)
    report["valves"] = {
        "aortic_valve_ml": round(_ml(aortic, voxel_mm3), 2),
        "aortic_orifice_cm2": round(float(aortic_orifice.sum()) * face_mm2 / 100.0, 2),
        "pulmonary_valve_ml": round(_ml(pulmonary, voxel_mm3), 2),
        "pulmonary_orifice_cm2": round(float(pulmonary_orifice.sum()) * face_mm2 / 100.0, 2),
        "mitral_annulus_ml": round(_ml(mitral, voxel_mm3), 2),
        "mitral_orifice_cm2": round(float(mitral_orifice.sum()) * face_mm2 / 100.0, 2),
        "tricuspid_annulus_ml": round(_ml(tricuspid, voxel_mm3), 2),
        "tricuspid_orifice_cm2": round(float(tricuspid_orifice.sum()) * face_mm2 / 100.0, 2),
    }
    del mitral_orifice, tricuspid_orifice, aortic_orifice, pulmonary_orifice
    log(f"  aortic valve leaflets {report['valves']['aortic_valve_ml']} mL "
        f"(orifice {report['valves']['aortic_orifice_cm2']} cm2: closed when 0); "
        f"pulmonary valve cusps {report['valves']['pulmonary_valve_ml']} mL "
        f"(orifice {report['valves']['pulmonary_orifice_cm2']} cm2); "
        f"mitral annulus {report['valves']['mitral_annulus_ml']} mL "
        f"(orifice {report['valves']['mitral_orifice_cm2']} cm2); "
        f"tricuspid annulus {report['valves']['tricuspid_annulus_ml']} mL "
        f"(orifice {report['valves']['tricuspid_orifice_cm2']} cm2)", flush=True)

    log("round 7, 4/5: precedence", flush=True)
    islands_before = round6_islands(wall)
    new_wall = wall.copy()
    new_wall[ivs] = INTERVENTRICULAR_SEPTUM
    new_wall[ias] = INTERATRIAL_SEPTUM
    for mask, tag in ((mitral, MITRAL_ANNULUS), (tricuspid, TRICUSPID_ANNULUS),
                      (aortic, AORTIC_VALVE), (pulmonary, PULMONARY_VALVE)):
        new_wall[mask] = tag
    del ivs, ias, mitral, tricuspid, aortic, pulmonary
    new_wall, fragments = merge_stranded_fragments(new_wall, islands_before, voxel_mm3)
    del islands_before
    report["fragments"] = fragments
    kept = fragments["kept"]
    log(f"  merged {fragments['merged_pieces']} sliver(s) precedence cut off, {fragments['merged_ml']} mL "
        f"in {fragments['passes']} pass(es); "
        f"left {kept['pre_existing_islands']['pieces']} pre-existing island(s) "
        f"({kept['pre_existing_islands']['ml']} mL), {kept['over_limit']['pieces']} cut-off piece(s) at or "
        f"over the limit ({kept['over_limit']['ml']} mL), {kept['no_wall_neighbour']['pieces']} with no wall "
        f"neighbour ({kept['no_wall_neighbour']['ml']} mL)", flush=True)

    log("round 7, 5/5: seams", flush=True)
    before_seams = new_wall
    new_wall, seams = tidy_seams(before_seams, voxel_mm3)
    for tag in VALVE_TAGS:
        if not np.array_equal(new_wall == tag, before_seams == tag):
            raise SystemExit(f"the seam rule changed valve tag {tag}")
    del before_seams
    report["seams"] = seams
    log(f"  merged {seams['islands_merged']} island(s), {seams['islands_merged_ml']} mL; the vote "
        f"changed {sum(seams['vote_changed_voxels'])} voxel(s) in {len(seams['vote_changed_voxels'])} "
        f"pass(es); merged {seams['stranded_merged']} piece(s) it cut off; {seams['relabelled_ml']} mL of "
        f"{seams['tissue_ml']} mL relabelled; seam faces {seams['seam_faces_before']} -> "
        f"{seams['seam_faces_after']}; {seams['standing_alone_pieces']} piece(s) standing alone "
        f"({seams['standing_alone_ml']} mL)", flush=True)

    if not np.array_equal(new_wall > 0, tissue):
        raise SystemExit("round-7 wall labels do not cover exactly the round-6 tissue")
    if bool(np.any((new_wall > 0) & (lumen > 0))):
        raise SystemExit("round-7 wall and lumen labels overlap")
    report["lumen_ml"] = {int(tag): round(_ml(lumen == tag, voxel_mm3), 1) for tag in CHAMBER_TAGS}
    report["wall_ml"] = {int(tag): round(_ml(new_wall == tag, voxel_mm3), 2) for tag in WALL_TAGS}
    report["taken_from_wall_ml"] = transitions(wall, new_wall, voxel_mm3)
    return Round7(lumen=lumen, wall=new_wall, report=report)


# --------------------------------------------------------------------------- #
# command line: derive on its own, or compare two derivations                  #
# --------------------------------------------------------------------------- #


def _compare(first: Path, second: Path) -> int:
    with np.load(first) as a, np.load(second) as b:
        status = 0
        for key in ("lumen", "wall"):
            fa = np.asarray(a[key]).astype(np.int64)
            fb = np.asarray(b[key]).astype(np.int64)
            differs = fa != fb
            count = int(np.count_nonzero(differs))
            if count == 0:
                print(f"{key}: identical")
                continue
            status = 1
            pairs, counts = np.unique(
                np.stack([fa[differs], fb[differs]], axis=1), axis=0, return_counts=True,
            )
            print(f"{key}: {count} voxel(s) differ")
            for (x, y), n in zip(pairs.tolist(), counts.tolist()):
                print(f"  {x} -> {y}: {n}")
        return status


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", type=Path, help="write lumen and wall fields to this .npz, with a .json report beside it")
    parser.add_argument("--compare", nargs=2, type=Path, metavar=("A", "B"),
                        help="compare the lumen and wall fields of two .npz files and exit")
    args = parser.parse_args()
    if args.compare:
        return _compare(*args.compare)
    if args.out is None:
        parser.error("--out or --compare is required")

    import vhl_pack  # late: vhl_pack imports this module

    repo = vhl_pack.REPO
    vhl_pack.verify_input_files(repo)
    with np.load(repo / vhl_pack.LABEL_DIR / "grid.npz") as grid:
        pitch = float(grid["pitch"])
        voxel_mm3 = float(grid["voxel_mm3"])
    with np.load(repo / vhl_pack.LABEL_DIR / "round6-labels.npz") as archive:
        lumen = np.asarray(archive["labels"], dtype=np.uint8)
    with np.load(repo / vhl_pack.LABEL_DIR / "wall-labels-current.npz") as archive:
        wall = np.asarray(archive["labels"], dtype=np.uint8)
    result = derive(lumen, wall, pitch, voxel_mm3)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(args.out, lumen=result.lumen, wall=result.wall)
    args.out.with_suffix(".json").write_text(json.dumps(result.report, indent=1) + "\n")
    print(json.dumps(result.report, indent=1))
    print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
