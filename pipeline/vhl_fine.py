"""
Finer structures inside the round-7 chamber labels of Heart 0102: a SURVEY.

This module is not a build step. `vhl_pack.py` does not import it, no pack
carries its output, and its label codes are provisional. It answers one
question: which structures finer than a chamber wall can a rule find in this
specimen's label grid, and how far can each result be trusted?

It reads the two fields `vhl_relabel.derive` produces (blood by chamber, tissue
by wall tag) and changes neither. Everything it finds is a subset of those
fields, written to two new fields of its own.

THE RULES

1. INTRACAVITARY TISSUE. Tissue of a ventricle's free wall or of the septum that
   lies inside a smooth hull of that ventricle's cavity (a closing of the blood,
   pulled back so a smooth wall keeps no skin). This is everything that stands
   proud of the compact wall: trabeculations, papillary muscles and their roots,
   chordae and atrioventricular leaflet tissue. The rule cannot sort those from
   one another and does not claim to. The volume moves by about 2 mL with the
   hull and pull-back distances, and the label crosses the free-wall and septum
   tags on purpose, so it is not a subset of one coarse tag.

2. THICK BODIES. The parts of rule 1 that survive an opening, as connected
   pieces above a floor volume. How many pieces there are depends on the opening
   radius, so a body is only called PERSISTENT when a stricter radius still
   finds it, and only persistent bodies are offered a name:
     - left ventricle: the two largest persistent bodies are the papillary
       muscles; the more anterior is the anterolateral one, provided the two
       stand clearly apart front to back.
     - right ventricle: the largest persistent body that touches the free wall
       and not the septum is offered as the anterior papillary muscle; the
       largest that touches both as the septomarginal trabeculation. Both are
       candidates. The moderator band itself is too thin to survive the opening.
   Everything else stays an unnamed thick body.

3. LEFT ATRIAL APPENDAGE. The blind finger whose tip is farthest, through the
   blood, from the wide body of the atrium. The label runs from the tip to the
   neck, where the cross-section first widens past a factor of its plateau, or
   to just short of the first real opening to the outside, whichever comes
   first; the record says which decided. Only the distal, blind part is
   labelled. The orifice is not.

4. AORTIC ROOT. Distance through the blood from the cut end; the waist of the
   cross-section in the middle of the vessel is taken as the sinotubular
   junction, and only when it is a real narrowing on both sides. Below it, the
   level at which the blood divides into exactly three pockets seeds three
   sectors, which then share out the whole root. The sectors are named by which
   neighbours they face (right ventricle; both atria), with a margin and a
   handedness check. The names are by position: this specimen shows no coronary
   ostium. The planes between sectors are a partition, not anatomy.

5. PULMONARY ARTERY END. Distance through the blood from the valve; the first
   level at which the far part divides into two pieces is the split. Each piece
   is recorded as open (it reaches a cut) or blind. A side is only named when
   the two pieces stand clearly apart left to right.

Distances are millimetres along a 26-neighbour path with true step lengths, so
they run a few percent long on oblique paths. A cross-section is the volume of
a thin shell of equal distance divided by its thickness: a curved front, not a
plane, so treat an area as good to about a tenth.

Every rule records a null outcome instead of forcing an answer, and no rule
raises on a specimen that lacks the structure.

WHAT TWO INDEPENDENT REVIEWS FOUND (2026-12-12)

A method review reproduced the first prototype voxel for voxel and swept its
thresholds. It showed that step counts had been reported as millimetres (fixed
here), that no rule could say "not found" (fixed here), that the body count is
a threshold artefact (hence PERSISTENT), and that the appendage boundary was set
by pinholes in a thin wall (hence face-adjacent openings with a size floor).
A visual review in the role of a paediatric cardiologist, from 39 panels and 44
views of its own, signed off the two left ventricular papillary muscles, the
appendage (cut short), the three sinuses by position, the tubular ascending
aorta, the pulmonary trunk and the right pulmonary artery stub; it rated the
septomarginal trabeculation and the left pulmonary artery origin as plausible;
and it refused the name "trabeculae" for rule 1, which is why that label is
called intracavitary tissue. Neither review is a clinical vetting. That is an
owner decision and has not been made.
"""
from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path
from typing import Any

import numpy as np
from scipy import ndimage, sparse
from scipy.sparse import csgraph

LV, RV, LA, RA, AORTA, PA = 1, 2, 3, 4, 5, 6
SEPTUM = 30

#: Provisional codes for the two survey fields. They are NOT the tag vocabulary
#: of `vhl_tags.py` and must be renumbered before anything is built from them.
LV_INTRACAVITARY, RV_INTRACAVITARY = 52, 53
LV_ANTEROLATERAL_PAPILLARY, LV_POSTEROMEDIAL_PAPILLARY = 50, 51
RV_ANTERIOR_PAPILLARY, RV_SEPTOMARGINAL = 55, 54
UNNAMED_THICK_BODY, RV_UNNAMED_THICK_BODY = 58, 59
APPENDAGE_WALL = 60
APPENDAGE, RIGHT_SINUS, LEFT_SINUS, NONCORONARY_SINUS = 40, 41, 42, 43
ASCENDING_AORTA, ROOT_UNASSIGNED = 44, 45
PULMONARY_TRUNK, PA_RIGHT_PIECE, PA_LEFT_PIECE, PA_UNNAMED_PIECE = 46, 47, 48, 49

TISSUE_NAMES = {
    LV_INTRACAVITARY: "LV intracavitary tissue (trabeculations, papillary roots, chordae, leaflet tissue; unsorted)",
    RV_INTRACAVITARY: "RV intracavitary tissue (trabeculations, moderator band, chordae, leaflet tissue; unsorted)",
    LV_ANTEROLATERAL_PAPILLARY: "anterolateral papillary muscle",
    LV_POSTEROMEDIAL_PAPILLARY: "posteromedial papillary muscle",
    RV_ANTERIOR_PAPILLARY: "anterior papillary muscle of the right ventricle (candidate)",
    RV_SEPTOMARGINAL: "septomarginal trabeculation (candidate)",
    UNNAMED_THICK_BODY: "thick intracavitary body of the left ventricle, unnamed",
    RV_UNNAMED_THICK_BODY: "thick intracavitary body of the right ventricle, unnamed",
    APPENDAGE_WALL: "left atrial appendage wall (distal part)",
}
LUMEN_NAMES = {
    APPENDAGE: "left atrial appendage (distal, blind part)",
    RIGHT_SINUS: "right coronary aortic sinus (by position)",
    LEFT_SINUS: "left coronary aortic sinus (by position)",
    NONCORONARY_SINUS: "non-coronary aortic sinus (by position)",
    ASCENDING_AORTA: "ascending aorta, tubular part (cut)",
    ROOT_UNASSIGNED: "aortic root, not divided",
    PULMONARY_TRUNK: "pulmonary trunk and root",
    PA_RIGHT_PIECE: "right pulmonary artery, proximal stub",
    PA_LEFT_PIECE: "left pulmonary artery, origin",
    PA_UNNAMED_PIECE: "pulmonary artery end piece, unnamed",
}

HULL_MM = 6.0
#: The hull is pulled back this many voxels, or a smooth wall keeps a skin.
HULL_PULL_BACK_VOXELS = 1.5
CORE_MM = 1.5
#: A body must still be found at this stricter opening radius to be named.
CORE_STRICT_MM = 1.6
BODY_ML = 0.5
BODY_STRICT_ML = 0.3
REGROW_MM = 2.0
#: Two papillary muscles must stand this far apart front to back to be named.
PAPILLARY_SEPARATION_MM = 5.0

ATRIAL_BODY_MM = 6.0
NECK_FACTOR = 1.5
#: Smaller patches open to the outside are pinholes in a thin wall.
OPENING_MIN_VOXELS = 50
OPENING_MARGIN_MM = 1.0
APPENDAGE_WALL_MM = 4.0

SHELL_MM = 1.0
#: A waist must be at most this fraction of the widest section on each side.
WAIST_PROMINENCE = 0.92
POCKET_ML = 0.05
SINUS_MARGIN_MM = 1.0
BRANCH_ML = 0.3
#: Two end pieces must stand this far apart left to right to be named.
BRANCH_SEPARATION_MM = 5.0

_FACE = ndimage.generate_binary_structure(3, 1)
_FULL = np.ones((3, 3, 3), dtype=bool)
_HALF_NEIGHBOURS = [o for o in itertools.product((-1, 0, 1), repeat=3) if o > (0, 0, 0)]


# --------------------------------------------------------------------- helpers

def _ml(mask: np.ndarray, voxel_mm3: float) -> float:
    return round(float(np.count_nonzero(mask)) * voxel_mm3 / 1000.0, 2)


def _bbox(mask: np.ndarray, pad: int = 1) -> tuple[slice, slice, slice]:
    index = np.argwhere(mask)
    low = np.maximum(index.min(axis=0) - pad, 0)
    high = np.minimum(index.max(axis=0) + pad + 1, mask.shape)
    return tuple(slice(int(a), int(b)) for a, b in zip(low, high))  # type: ignore[return-value]


def _pieces(mask: np.ndarray, min_voxels: int = 1, structure: np.ndarray = _FACE) -> list[np.ndarray]:
    """Connected pieces of `mask` with at least `min_voxels`, largest first, each as a full-size mask."""
    if not mask.any():
        return []
    box = _bbox(mask)
    labelled, count = ndimage.label(mask[box], structure=structure)
    sizes = np.bincount(labelled.ravel(), minlength=count + 1)
    found = []
    for piece in sorted(range(1, count + 1), key=lambda p: (-int(sizes[p]), p)):
        if sizes[piece] < max(min_voxels, 1):
            break
        full = np.zeros(mask.shape, dtype=bool)
        full[box] = labelled == piece
        found.append(full)
    return found


def outside_of(lumen: np.ndarray, wall: np.ndarray) -> np.ndarray:
    """The empty space around the heart: the largest connected piece of neither blood nor tissue."""
    empty = (lumen == 0) & (wall == 0)
    pieces = _pieces(empty)
    return pieces[0] if pieces else np.zeros(empty.shape, dtype=bool)


def open_voxels(blood: np.ndarray, outside: np.ndarray) -> np.ndarray:
    """Blood voxels that share a FACE with the outside. A voxel behind a one-voxel wall is not open."""
    return blood & ndimage.binary_dilation(outside, structure=_FACE)


def openings(blood: np.ndarray, outside: np.ndarray, min_voxels: int = OPENING_MIN_VOXELS) -> list[np.ndarray]:
    """Patches of open voxels big enough to be a cut vessel and not a pinhole, largest first."""
    return _pieces(open_voxels(blood, outside), min_voxels, _FULL)


def _padded(mask: np.ndarray, pad: int) -> np.ndarray:
    return np.pad(mask, pad, mode="constant", constant_values=False)


def closing_mm(mask: np.ndarray, radius: float, pitch: float, pull_back: float = 0.0) -> np.ndarray:
    """Closing by a ball of `radius` mm, eroded `pull_back` mm further. Padded, so the array edge is outside."""
    pad = int(np.ceil((radius + pull_back) / pitch)) + 2
    grown = ndimage.distance_transform_edt(~_padded(mask, pad), sampling=pitch) <= radius
    closed = ndimage.distance_transform_edt(grown, sampling=pitch) > radius + pull_back
    return closed[pad:-pad, pad:-pad, pad:-pad]


def opening_mm(mask: np.ndarray, radius: float, pitch: float) -> np.ndarray:
    """Opening by a ball of `radius` mm."""
    pad = int(np.ceil(radius / pitch)) + 2
    padded = _padded(mask, pad)
    shrunk = ndimage.distance_transform_edt(padded, sampling=pitch) > radius
    opened = ndimage.distance_transform_edt(~shrunk, sampling=pitch) <= radius
    return (opened & padded)[pad:-pad, pad:-pad, pad:-pad]


def geodesic_mm(mask: np.ndarray, seeds: np.ndarray, pitch: float) -> np.ndarray:
    """Shortest path length in mm from `seeds` to every voxel of `mask`, staying inside it.

    26-neighbour steps with their true lengths. Unreached voxels, and everything
    outside the mask, are +inf.
    """
    result = np.full(mask.shape, np.inf, dtype=np.float32)
    start = seeds & mask
    if not start.any():
        return result
    box = _bbox(mask)
    inside = mask[box]
    count = int(inside.sum())
    ids = np.full(inside.shape, -1, dtype=np.int64)
    ids[inside] = np.arange(count)
    rows, cols, weights = [], [], []
    for offset in _HALF_NEIGHBOURS:
        a = ids[tuple(slice(max(0, -o), inside.shape[i] - max(0, o)) for i, o in enumerate(offset))]
        b = ids[tuple(slice(max(0, o), inside.shape[i] - max(0, -o)) for i, o in enumerate(offset))]
        joined = (a >= 0) & (b >= 0)
        rows.append(a[joined])
        cols.append(b[joined])
        weights.append(np.full(int(joined.sum()), pitch * float(np.linalg.norm(offset)), dtype=np.float32))
    graph = sparse.coo_matrix(
        (np.concatenate(weights), (np.concatenate(rows), np.concatenate(cols))), shape=(count, count),
    ).tocsr()
    distance = csgraph.dijkstra(graph, directed=False, indices=ids[start[box]], min_only=True)
    local = np.full(inside.shape, np.inf, dtype=np.float32)
    local[inside] = distance
    result[box] = local
    return result


def section_profile(distance: np.ndarray, mask: np.ndarray, voxel_mm3: float, shell: float = SHELL_MM) -> np.ndarray:
    """Cross-section in mm2 per `shell` mm of distance: shell volume over shell thickness."""
    reached = mask & np.isfinite(distance)
    if not reached.any():
        return np.zeros(0)
    bins = np.floor(distance[reached] / shell).astype(np.int64)
    return np.bincount(bins).astype(float) * voxel_mm3 / shell


def _smooth(profile: np.ndarray, width: int = 3) -> np.ndarray:
    if len(profile) < width:
        return profile.copy()
    padded = np.pad(profile, width // 2, mode="edge")
    return np.convolve(padded, np.ones(width) / width, mode="valid")


def grow(seeds: np.ndarray, domain: np.ndarray) -> np.ndarray:
    """Share `domain` among integer seeds (1-254) by simultaneous face-connected growth; the lower label wins a tie."""
    if int(seeds.max()) > 254:
        raise ValueError("grow() takes labels 1-254")
    result = seeds.astype(np.uint8).copy()
    if not domain.any():
        return result
    box = _bbox(domain | (seeds > 0))
    local, room = result[box], domain[box]
    while True:
        free = room & (local == 0)
        if not free.any():
            break
        reach = ndimage.grey_dilation(np.where(local > 0, 255 - local, 0).astype(np.uint8), footprint=_FACE)
        take = free & (reach > 0)
        if not take.any():
            break
        local[take] = 255 - reach[take]
    return result


class Frame:
    """Voxel index -> millimetres in the pack frame (x patient-left, y basal, z anterior)."""

    def __init__(self, pitch: float, rotation: np.ndarray | None = None, origin: np.ndarray | None = None) -> None:
        self.pitch = pitch
        self.rotation = np.eye(3) if rotation is None else np.asarray(rotation, dtype=float)
        self.origin = np.zeros(3) if origin is None else np.asarray(origin, dtype=float)

    def centre(self, mask: np.ndarray) -> np.ndarray:
        return (self.origin + (np.argwhere(mask).mean(axis=0) + 0.5) * self.pitch) @ self.rotation.T

    def named(self, mask: np.ndarray, relative_to: np.ndarray) -> dict[str, float]:
        left, basal, anterior = (self.centre(mask) - relative_to).tolist()
        return {"left_mm": round(left, 1), "basal_mm": round(basal, 1), "anterior_mm": round(anterior, 1)}


# ------------------------------------------------------- rules 1 and 2: ventricles

def intracavitary(lumen: np.ndarray, wall: np.ndarray, tag: int, pitch: float) -> np.ndarray:
    """Rule 1 for one ventricle."""
    blood = lumen == tag
    result = np.zeros(blood.shape, dtype=bool)
    if not blood.any():
        return result
    box = _bbox(blood, int(np.ceil(HULL_MM / pitch)) + 3)
    hull = closing_mm(blood[box], HULL_MM, pitch, HULL_PULL_BACK_VOXELS * pitch)
    result[box] = hull & np.isin(wall[box], (tag, SEPTUM))
    return result


def thick_bodies(intra: np.ndarray, pitch: float, voxel_mm3: float) -> list[dict[str, Any]]:
    """Rule 2: thick pieces of the intracavitary tissue, each with its regrown mask and whether it persists."""
    if not intra.any():
        return []
    box = _bbox(intra, int(np.ceil(REGROW_MM / pitch)) + 2)
    local = intra[box]
    per_ml = 1000.0 / voxel_mm3
    cores = _pieces(opening_mm(local, CORE_MM, pitch), int(np.ceil(BODY_ML * per_ml)))
    if not cores:
        return []
    strict = np.zeros(local.shape, dtype=bool)
    for piece in _pieces(opening_mm(local, CORE_STRICT_MM, pitch), int(np.ceil(BODY_STRICT_ML * per_ml))):
        strict |= piece
    seeds = np.zeros(local.shape, dtype=np.int32)
    for number, core in enumerate(cores, start=1):
        seeds[core] = number
    distance, nearest = ndimage.distance_transform_edt(seeds == 0, sampling=pitch, return_indices=True)
    owner = np.where(local & (distance <= REGROW_MM), seeds[tuple(nearest)], 0)
    bodies = []
    for number, core in enumerate(cores, start=1):
        grown = np.zeros(intra.shape, dtype=bool)
        connected = _pieces(owner == number)
        grown[box] = next((p for p in connected if (p & core).any()), core)
        bodies.append({"mask": grown, "core_ml": _ml(core, voxel_mm3), "ml": _ml(grown, voxel_mm3),
                       "persistent": bool((core & strict).any())})
    return bodies


def _touches(body: np.ndarray, other: np.ndarray) -> int:
    return int(np.count_nonzero(ndimage.binary_dilation(body, structure=_FACE) & other))


def ventricles(lumen: np.ndarray, wall: np.ndarray, frame: Frame, voxel_mm3: float,
               fine_tissue: np.ndarray, centre: np.ndarray) -> dict[str, Any]:
    report: dict[str, Any] = {}
    for tag, key, layer in ((LV, "LV", LV_INTRACAVITARY), (RV, "RV", RV_INTRACAVITARY)):
        intra = intracavitary(lumen, wall, tag, frame.pitch)
        record: dict[str, Any] = {"found": bool(intra.any()), "intracavitary_ml": _ml(intra, voxel_mm3)}
        report[key] = record
        if not intra.any():
            continue
        record["intracavitary_by_coarse_tag_ml"] = {
            "free_wall": _ml(intra & (wall == tag), voxel_mm3), "septum": _ml(intra & (wall == SEPTUM), voxel_mm3)}
        fine_tissue[intra] = layer
        bodies = thick_bodies(intra, frame.pitch, voxel_mm3)
        compact = (wall == tag) & ~intra
        for body in bodies:
            body.update(frame.named(body["mask"], centre))
            body["touches_septum_faces"] = _touches(body["mask"], (wall == SEPTUM) & ~intra)
            body["touches_free_wall_faces"] = _touches(body["mask"], compact)
            body["code"] = UNNAMED_THICK_BODY if tag == LV else RV_UNNAMED_THICK_BODY
            body["name"] = TISSUE_NAMES[body["code"]]
        persistent = [b for b in bodies if b["persistent"]]
        if tag == LV:
            record["naming"] = _name_lv(persistent)
        else:
            record["naming"] = _name_rv(persistent)
        for body in bodies:
            fine_tissue[body.pop("mask")] = body["code"]
        record["bodies"] = bodies
    return report


def _set(body: dict[str, Any], code: int) -> None:
    body["code"], body["name"] = code, TISSUE_NAMES[code]


def _name_lv(persistent: list[dict[str, Any]]) -> str:
    if len(persistent) < 2:
        return "not named: fewer than two persistent bodies"
    first, second = sorted(persistent, key=lambda b: -b["ml"])[:2]
    gap = abs(first["anterior_mm"] - second["anterior_mm"])
    if gap < PAPILLARY_SEPARATION_MM:
        return f"not named: the two largest bodies stand only {gap:.1f} mm apart front to back"
    front, back = (first, second) if first["anterior_mm"] > second["anterior_mm"] else (second, first)
    _set(front, LV_ANTEROLATERAL_PAPILLARY)
    _set(back, LV_POSTEROMEDIAL_PAPILLARY)
    return f"two largest persistent bodies, {gap:.1f} mm apart front to back; any further body is left unnamed"


def _name_rv(persistent: list[dict[str, Any]]) -> str:
    notes = []
    free_only = [b for b in persistent if b["touches_free_wall_faces"] and not b["touches_septum_faces"]]
    both = [b for b in persistent if b["touches_free_wall_faces"] and b["touches_septum_faces"]]
    if free_only:
        _set(max(free_only, key=lambda b: b["ml"]), RV_ANTERIOR_PAPILLARY)
        notes.append("anterior papillary muscle: largest persistent body on the free wall alone")
    else:
        notes.append("anterior papillary muscle not found")
    if both:
        _set(max(both, key=lambda b: b["ml"]), RV_SEPTOMARGINAL)
        notes.append("septomarginal trabeculation: largest persistent body bridging septum and free wall")
    else:
        notes.append("septomarginal trabeculation not found")
    return "; ".join(notes)


# ------------------------------------------------------- rule 3: left atrial appendage

def appendage(lumen: np.ndarray, wall: np.ndarray, outside: np.ndarray, frame: Frame, voxel_mm3: float,
              fine_lumen: np.ndarray, fine_tissue: np.ndarray, centre: np.ndarray) -> dict[str, Any]:
    pitch = frame.pitch
    blood = lumen == LA
    if not blood.any():
        return {"found": False, "why": "no left atrial blood"}
    box = _bbox(blood, 2)
    local = blood[box]
    body = opening_mm(local, ATRIAL_BODY_MM, pitch)
    if not body.any():
        return {"found": False, "why": f"the atrium has no body {ATRIAL_BODY_MM} mm in radius"}
    from_body = geodesic_mm(local, body, pitch)
    from_body[~np.isfinite(from_body)] = -1.0
    tip_index = np.unravel_index(int(np.argmax(from_body)), local.shape)
    tip = np.zeros(local.shape, dtype=bool)
    tip[tip_index] = True
    distance = geodesic_mm(local, tip, pitch)
    to_body = float(distance[body].min())
    profile = _smooth(section_profile(distance, local, voxel_mm3))
    last = int(np.floor(to_body / SHELL_MM))
    if last < 6:
        return {"found": False, "why": f"the farthest tip is only {to_body:.1f} mm from the atrial body"}
    plateau = float(np.median(profile[int(0.25 * last):int(0.75 * last) + 1]))
    by_area = next((i * SHELL_MM for i in range(int(0.5 * last), len(profile)) if profile[i] > NECK_FACTOR * plateau), None)
    holes = openings(local, outside[box])
    by_opening = min((float(distance[h].min()) for h in holes), default=None)
    stops = {}
    if by_area is not None:
        stops["neck"] = by_area
    if by_opening is not None:
        stops["opening"] = by_opening - OPENING_MARGIN_MM
    if not stops:
        return {"found": False, "why": "the finger neither widens to a neck nor reaches an opening"}
    decided = min(stops, key=lambda k: stops[k])
    stop = stops[decided]
    if stop <= 0:
        return {"found": False, "why": "the farthest finger is open at its tip: a cut vessel, not an appendage"}
    part = local & (distance < stop)
    full = np.zeros(blood.shape, dtype=bool)
    full[box] = part
    fine_lumen[full] = APPENDAGE
    tip_full = np.zeros(blood.shape, dtype=bool)
    tip_full[box] = tip
    to_blood, nearest = ndimage.distance_transform_edt(~local, sampling=pitch, return_indices=True)
    its_wall = np.zeros(blood.shape, dtype=bool)
    its_wall[box] = (wall[box] == LA) & (to_blood <= APPENDAGE_WALL_MM) & part[tuple(nearest)]
    fine_tissue[its_wall] = APPENDAGE_WALL
    return {
        "found": True, "tip": frame.named(tip_full, centre),
        "tip_to_atrial_body_mm": round(to_body, 1), "plateau_section_mm2": round(plateau, 1),
        "stop_mm_from_tip": round(stop, 1), "stop_decided_by": decided,
        "neck_by_section_mm_from_tip": None if by_area is None else round(by_area, 1),
        "first_opening_mm_from_tip": None if by_opening is None else round(by_opening, 1),
        "openings_on_the_atrium": [int(h.sum()) for h in holes],
        "open_voxels_inside_label": int(np.count_nonzero(open_voxels(part, outside[box]))),
        "ml": _ml(full, voxel_mm3), "wall_ml": _ml(its_wall, voxel_mm3),
        "note": "distal blind part only; the orifice is proximal to the stop and is not labelled",
    }


# ------------------------------------------------------- rule 4: aortic root

def aortic_root(lumen: np.ndarray, outside: np.ndarray, frame: Frame, voxel_mm3: float,
                fine_lumen: np.ndarray, centre: np.ndarray) -> dict[str, Any]:
    pitch = frame.pitch
    blood = lumen == AORTA
    if not blood.any():
        return {"found": False, "why": "no aortic blood"}
    cuts = openings(blood, outside)
    if not cuts:
        return {"found": False, "why": "the aorta has no cut end to measure from"}
    distance = geodesic_mm(blood, cuts[0], pitch)
    unreached = int(np.count_nonzero(blood & ~np.isfinite(distance)))
    profile = _smooth(section_profile(distance, blood, voxel_mm3))
    count = len(profile)
    record: dict[str, Any] = {"found": False, "length_mm": round(float(distance[np.isfinite(distance)].max()), 1),
                              "unreached_voxels": unreached,
                              "section_mm2_per_2mm": [round(float(v)) for v in profile[::2]]}
    low, high = int(0.25 * count), int(0.75 * count)
    if high - low < 3:
        record["why"] = "the vessel is too short to look for a waist"
        return record
    waist = low + int(np.argmin(profile[low:high]))
    before, after = float(profile[:waist].max()), float(profile[waist + 1:].max())
    record.update({"waist_mm_from_cut": waist * SHELL_MM, "waist_section_mm2": round(float(profile[waist]), 1),
                   "widest_toward_cut_mm2": round(before, 1), "widest_toward_valve_mm2": round(after, 1)})
    if profile[waist] > WAIST_PROMINENCE * min(before, after):
        record["why"] = "no waist: the narrowest section is not a narrowing on both sides"
        return record
    reached = blood & np.isfinite(distance)
    tube = reached & (distance < waist * SHELL_MM)
    root = reached & ~tube
    fine_lumen[tube] = ASCENDING_AORTA
    fine_lumen[root] = ROOT_UNASSIGNED
    record.update({"found": True, "ascending_ml": _ml(tube, voxel_mm3), "root_ml": _ml(root, voxel_mm3)})
    floor = int(np.ceil(POCKET_ML * 1000.0 / voxel_mm3))
    levels = np.arange(float(distance[root].max()), waist * SHELL_MM, -pitch)
    three = [(level, parts) for level in levels if len(parts := _pieces(root & (distance >= level), floor)) == 3]
    record["sinuses"] = {"found": False, "levels_with_three_pockets": len(three)}
    if not three:
        record["sinuses"]["why"] = "no level divides the root into exactly three pockets"
        return record
    level, pockets = three[-1]                         # the shallowest such level: the fullest pockets
    seeds = np.zeros(blood.shape, dtype=np.uint8)
    for number, pocket in enumerate(pockets, start=1):
        seeds[pocket] = number
    shared = grow(seeds, root)
    sectors = [shared == n for n in (1, 2, 3)]
    near = {key: ndimage.distance_transform_edt(lumen != tag, sampling=pitch)
            for key, tag in (("RV", RV), ("RA", RA), ("LA", LA), ("PA", PA)) if (lumen == tag).any()}
    record["sinuses"].update({"seed_level_mm_from_cut": round(float(level), 1),
                              "seed_ml": [_ml(p, voxel_mm3) for p in pockets]})
    if not {"RV", "RA", "LA"} <= set(near):
        record["sinuses"]["why"] = "a neighbouring chamber is missing, so the sectors cannot be named"
        return record
    facing = [{key: float(np.percentile(field[s], 5)) for key, field in near.items()} for s in sectors]
    atrial = [f["RA"] + f["LA"] for f in facing]
    order = np.argsort(atrial)
    non = int(order[0])
    rest = [i for i in range(3) if i != non]
    right = min(rest, key=lambda i: facing[i]["RV"])
    left = next(i for i in rest if i != right)
    margins = {"non_coronary_mm": round(atrial[int(order[1])] - atrial[non], 1),
               "right_mm": round(facing[left]["RV"] - facing[right]["RV"], 1)}
    axis = frame.centre(tube) - frame.centre(root)
    spokes = [frame.centre(sectors[i]) - frame.centre(root) for i in (right, left, non)]
    # Seen from the aorta with anterior up, right -> left -> non-coronary runs anticlockwise in a normal heart.
    turns = [float(np.dot(np.cross(spokes[i], spokes[(i + 1) % 3]), axis)) for i in range(3)]
    handed = min(turns) > 0
    record["sinuses"].update({"naming_margins": margins, "anticlockwise_right_left_non": bool(handed)})
    if min(margins.values()) < SINUS_MARGIN_MM or not handed:
        record["sinuses"]["why"] = "three sectors found but the naming is not clear enough to stand"
        return record
    record["sinuses"]["found"] = True
    record["sinuses"]["sectors"] = []
    for index, code in ((right, RIGHT_SINUS), (left, LEFT_SINUS), (non, NONCORONARY_SINUS)):
        fine_lumen[sectors[index]] = code
        record["sinuses"]["sectors"].append({
            "name": LUMEN_NAMES[code], "ml": _ml(sectors[index], voxel_mm3), **frame.named(sectors[index], centre),
            **{f"near_{k}_mm": round(v, 1) for k, v in facing[index].items()}})
    record["sinuses"]["note"] = ("each sector is a third of the whole root, central stream included; "
                                 "the planes between sectors are a partition, not anatomy; no coronary ostium is visible")
    return record


# ------------------------------------------------------- rule 5: pulmonary artery end

def pulmonary_end(lumen: np.ndarray, outside: np.ndarray, frame: Frame, voxel_mm3: float,
                  fine_lumen: np.ndarray, centre: np.ndarray) -> dict[str, Any]:
    pitch = frame.pitch
    blood = lumen == PA
    if not blood.any():
        return {"found": False, "why": "no pulmonary artery blood"}
    orifice = blood & ndimage.binary_dilation(lumen == RV, structure=_FACE)
    if not orifice.any():
        return {"found": False, "why": "the pulmonary blood does not meet the right ventricle (closed valve): no start to measure from"}
    distance = geodesic_mm(blood, orifice, pitch)
    reached = blood & np.isfinite(distance)
    fine_lumen[reached] = PULMONARY_TRUNK
    record: dict[str, Any] = {"found": True, "length_mm": round(float(distance[reached].max()), 1),
                              "unreached_voxels": int(np.count_nonzero(blood & ~reached)),
                              "split": {"found": False}}
    floor = int(np.ceil(BRANCH_ML * 1000.0 / voxel_mm3))
    split = None
    for level in np.arange(2.0, float(distance[reached].max()), pitch):
        parts = _pieces(reached & (distance >= level), floor)
        if len(parts) >= 2:
            split = (float(level), parts)
            break
    if split is None:
        record["split"]["why"] = f"the far end never divides into two pieces of {BRANCH_ML} mL"
        record["trunk_ml"] = _ml(reached, voxel_mm3)
        return record
    level, parts = split
    pieces = []
    for part in parts[:2]:
        open_count = int(np.count_nonzero(open_voxels(part, outside)))
        pieces.append({"mask": part, "ml": _ml(part, voxel_mm3), **frame.named(part, centre),
                       "open_voxels": open_count, "end": "open (cut)" if open_count >= OPENING_MIN_VOXELS else "blind",
                       "code": PA_UNNAMED_PIECE})
    gap = abs(pieces[0]["left_mm"] - pieces[1]["left_mm"])
    if gap >= BRANCH_SEPARATION_MM:
        leftmost = max(pieces, key=lambda p: p["left_mm"])
        for piece in pieces:
            piece["code"] = PA_LEFT_PIECE if piece is leftmost else PA_RIGHT_PIECE
        naming = f"named by side: the two pieces stand {gap:.1f} mm apart left to right"
    else:
        naming = f"not named: the two pieces stand only {gap:.1f} mm apart left to right"
    for piece in pieces:
        fine_lumen[piece.pop("mask")] = piece["code"]
        piece["name"] = LUMEN_NAMES[piece["code"]]
    record["split"] = {"found": True, "mm_from_valve": round(level, 1), "naming": naming, "pieces": pieces,
                       "further_pieces_left_in_trunk": len(parts) - 2,
                       "note": "a blind piece is a vessel closed in the model, or a pouch; the rule cannot tell which"}
    record["trunk_ml"] = _ml(fine_lumen == PULMONARY_TRUNK, voxel_mm3)
    return record


# ------------------------------------------------------------------- the survey

def survey(lumen: np.ndarray, wall: np.ndarray, pitch: float, voxel_mm3: float,
           rotation: np.ndarray | None = None, origin: np.ndarray | None = None,
           ) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    """Run all five rules. Returns (fine_tissue, fine_lumen, report); `lumen` and `wall` are not changed."""
    lumen_before, wall_before = lumen.copy(), wall.copy()
    frame = Frame(pitch, rotation, origin)
    tissue = wall > 0
    centre = frame.centre(tissue) if tissue.any() else np.zeros(3)
    outside = outside_of(lumen, wall)
    fine_tissue = np.zeros(wall.shape, dtype=np.uint8)
    fine_lumen = np.zeros(wall.shape, dtype=np.uint8)
    report: dict[str, Any] = {
        "status": "survey only: provisional codes, not built into any pack, not clinically vetted",
        "positions": "mm from the tissue centroid in the pack frame: left, basal, anterior",
        "ventricles": ventricles(lumen, wall, frame, voxel_mm3, fine_tissue, centre),
        "left_atrial_appendage": appendage(lumen, wall, outside, frame, voxel_mm3, fine_lumen, fine_tissue, centre),
        "aortic_root": aortic_root(lumen, outside, frame, voxel_mm3, fine_lumen, centre),
        "pulmonary_artery": pulmonary_end(lumen, outside, frame, voxel_mm3, fine_lumen, centre),
    }
    if not (np.array_equal(lumen, lumen_before) and np.array_equal(wall, wall_before)):
        raise AssertionError("the survey changed a coarse field")
    if np.any(fine_tissue[~tissue]) or np.any(fine_lumen[lumen == 0]):
        raise AssertionError("a fine label fell outside its coarse field")
    report["volumes_ml"] = {
        "tissue": {TISSUE_NAMES[c]: _ml(fine_tissue == c, voxel_mm3) for c in sorted(TISSUE_NAMES) if (fine_tissue == c).any()},
        "blood": {LUMEN_NAMES[c]: _ml(fine_lumen == c, voxel_mm3) for c in sorted(LUMEN_NAMES) if (fine_lumen == c).any()},
    }
    return fine_tissue, fine_lumen, report


# --------------------------------------------------------- into the pack's fields

#: Survey code -> tag in the side pack's wall field (and so in its echo volume).
#: Unnamed thick bodies stay with the unsorted tissue of their ventricle.
PACK_WALL_TAG = {
    LV_ANTEROLATERAL_PAPILLARY: 32, LV_POSTEROMEDIAL_PAPILLARY: 33,
    LV_INTRACAVITARY: 34, UNNAMED_THICK_BODY: 34,
    RV_ANTERIOR_PAPILLARY: 35, RV_SEPTOMARGINAL: 36,
    RV_INTRACAVITARY: 37, RV_UNNAMED_THICK_BODY: 37,
    APPENDAGE_WALL: 38,
}
#: Survey code -> tag in the side pack's lumen field. The tubular aorta and the
#: pulmonary trunk keep their chamber tags; a piece the survey could not name does too.
PACK_LUMEN_TAG = {
    APPENDAGE: 40, RIGHT_SINUS: 41, LEFT_SINUS: 42, NONCORONARY_SINUS: 43,
    PA_RIGHT_PIECE: 47, PA_LEFT_PIECE: 48,
}
#: A piece of a fine tissue label smaller than this goes back to the wall it came from.
PIECE_MM3 = 2.0
#: Taking the fine labels out strands crumbs of the coarse wall among them. A
#: crumb under this size joins the fine label it touches most (the same floor
#: `vhl_relabel.FRAGMENT_ML` uses for the same purpose).
STRANDED_ML = 0.05


def apply_to_fields(lumen: np.ndarray, wall: np.ndarray, fine_tissue: np.ndarray, fine_lumen: np.ndarray,
                    voxel_mm3: float) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    """The survey written into copies of the two fields, for a pack that shows it.

    Tissue: each fine label takes its tag; pieces under `PIECE_MM3` are left in
    the coarse wall, so the display carries no specks. Blood: each fine label
    keeps only its largest piece; root voxels the sector growth could not reach
    join the sector they touch. The tissue mask and the blood mask are unchanged.
    """
    new_wall, new_lumen = wall.copy(), lumen.copy()
    floor = int(np.ceil(PIECE_MM3 / voxel_mm3))
    record: dict[str, Any] = {"piece_floor_mm3": PIECE_MM3, "wall": {}, "lumen": {}}
    for tag in sorted(set(PACK_WALL_TAG.values())):
        codes = [code for code, target in PACK_WALL_TAG.items() if target == tag]
        mask = np.isin(fine_tissue, codes)
        kept = np.zeros(mask.shape, dtype=bool)
        pieces = _pieces(mask, floor)
        for piece in pieces:
            kept |= piece
        new_wall[kept] = tag
        from_tags = {int(t): _ml(kept & (wall == t), voxel_mm3) for t in np.unique(wall[kept])} if kept.any() else {}
        record["wall"][tag] = {"ml": _ml(kept, voxel_mm3), "pieces": len(pieces),
                               "left_in_coarse_wall_ml": _ml(mask & ~kept, voxel_mm3), "taken_from_wall_ml": from_tags}
    fine_tags = sorted(set(PACK_WALL_TAG.values()))
    stranded_floor = int(STRANDED_ML * 1000.0 / voxel_mm3)
    moved: dict[str, float] = {}
    for coarse in (int(t) for t in np.unique(wall) if t and (new_wall[wall == t] != t).any()):
        for piece in _pieces(new_wall == coarse)[1:]:
            if int(piece.sum()) >= stranded_floor:
                continue
            box = _bbox(piece, 1)
            rim = ndimage.binary_dilation(piece[box], structure=_FACE) & ~piece[box]
            touching = np.bincount(new_wall[box][rim], minlength=256)
            best = max(fine_tags, key=lambda tag: (int(touching[tag]), -tag))
            if touching[best] == 0 or (wall[box][piece[box]] != coarse).any():
                continue
            if (new_wall[box][rim] == 0).sum() + touching[best] < touching.sum() - touching[coarse]:
                continue                       # it also rests on another coarse structure: not stranded
            new_wall[piece] = best
            key = f"{coarse}->{best}"
            moved[key] = round(moved.get(key, 0.0) + float(piece.sum()) * voxel_mm3 / 1000.0, 3)
    record["stranded_crumbs_joined_ml"] = moved
    for tag in fine_tags:
        record["wall"][tag]["ml"] = _ml(new_wall == tag, voxel_mm3)
        record["wall"][tag]["pieces"] = len(_pieces(new_wall == tag))
    root_tags = [PACK_LUMEN_TAG[c] for c in (RIGHT_SINUS, LEFT_SINUS, NONCORONARY_SINUS)]
    for code, tag in PACK_LUMEN_TAG.items():
        pieces = _pieces(fine_lumen == code)
        if pieces:
            new_lumen[pieces[0]] = tag
        record["lumen"][tag] = {"ml": _ml(pieces[0], voxel_mm3) if pieces else 0.0,
                                "left_in_chamber_ml": _ml((fine_lumen == code) & ~(pieces[0] if pieces else False), voxel_mm3),
                                "from_chamber": int(lumen[pieces[0]].max()) if pieces else None}
    stray = (fine_lumen == ROOT_UNASSIGNED) | (np.isin(fine_lumen, (RIGHT_SINUS, LEFT_SINUS, NONCORONARY_SINUS))
                                               & ~np.isin(new_lumen, root_tags))
    if stray.any() and np.isin(new_lumen, root_tags).any():
        _, nearest = ndimage.distance_transform_edt(~np.isin(new_lumen, root_tags), return_indices=True)
        new_lumen[stray] = new_lumen[tuple(nearest)][stray]
        record["root_voxels_joined_to_nearest_sector"] = int(np.count_nonzero(stray))
    if not (np.array_equal(new_wall > 0, wall > 0) and np.array_equal(new_lumen > 0, lumen > 0)):
        raise AssertionError("writing the survey into the fields changed the tissue or the blood mask")
    return new_lumen, new_wall, record


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", type=Path, required=True,
                        help="write the two survey fields to this .npz, with a .json report beside it")
    args = parser.parse_args()

    import vhl_pack
    import vhl_relabel

    repo = vhl_pack.REPO
    with np.load(repo / vhl_pack.LABEL_DIR / "grid.npz") as grid:
        pitch, voxel_mm3, origin = float(grid["pitch"]), float(grid["voxel_mm3"]), np.asarray(grid["origin"], dtype=float)
    with np.load(repo / vhl_pack.LABEL_DIR / "round6-labels.npz") as archive:
        lumen = np.asarray(archive["labels"], dtype=np.uint8)
    with np.load(repo / vhl_pack.LABEL_DIR / "wall-labels-current.npz") as archive:
        wall = np.asarray(archive["labels"], dtype=np.uint8)
    round7 = vhl_relabel.derive(lumen, wall, pitch, voxel_mm3)
    fine_tissue, fine_lumen, report = survey(round7.lumen, round7.wall, pitch, voxel_mm3,
                                             rotation=vhl_pack.EXPECTED_ROTATION, origin=origin)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(args.out, fine_tissue=fine_tissue, fine_lumen=fine_lumen)
    args.out.with_suffix(".json").write_text(json.dumps(report, indent=1) + "\n")
    print(json.dumps(report, indent=1))
    print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
