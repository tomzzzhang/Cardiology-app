"""Build the hand-labelled Visible Heart Labs Heart0102 derivative pack.

This recipe is intentionally separate from :mod:`ingest`.  The acquired VHL
substrate is one untagged STL, while this pack is derived from an observer's
384^3 lumen and myocardium labels.  Treating it as an ordinary STL ingest would
erase the authored identities and reproduce the rejected undivided pack.

The source STL and the exact build-input copies live under ``pipeline/.cache``
and are not committed.  The experiment history retains small compressed label
snapshots as evidence, but this recipe consumes only the checksum-pinned cache
inputs so a file with the right name cannot silently produce a different
public-Git derivative.
"""
from __future__ import annotations

import argparse
import gc
import hashlib
import json
import math
import shutil
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
from scipy import ndimage

# These are existing project modules, imported rather than copied.  In
# particular, anatomy.py supplies the shared vector normalisation rule and
# view_candidates.py supplies the probe-basis gate.  We deliberately do NOT run
# anatomy.derive_cardiac_frame: Heart0102 has neither valve-ring geometry nor
# cavae, and fabricating those inputs would turn its nine checks into theatre.
from anatomy import _unit as anatomy_unit
from geometry import measure
from ingest import raw_volume_bytes
from meshlib import Surface, _vertex_normals
from sources import PUBLIC_GIT_LICENSE_STATES, VHL
from vhl_seed_partition import derive_frame, load_seeds
from vhl_surface_nets import extract_quads
from view_candidates import pose_math_check
import vhl_fine
import vhl_refine
import vhl_relabel
from vhl_relabel import (
    AORTIC_VALVE, CHAMBER_TAGS, INTERATRIAL_SEPTUM, INTERVENTRICULAR_SEPTUM, MITRAL_ANNULUS,
    PULMONARY_VALVE, SEPTUM_TAGS, TRICUSPID_ANNULUS, VALVE_TAGS, WALL_TAGS,
)


REPO = Path(__file__).resolve().parent.parent
PACK_ID = "normal-vhl-heart0102-chambers"
RESOLUTION = 192
GITHUB_BLOB_LIMIT = 100_000_000

EDUCATIONAL_RESEARCH_DISCLAIMER = (
    "SIMULATED ECHO: the echo volume is generated from observer-authored wall labels, not "
    "acquired patient echocardiography. This CC BY-NC 4.0 pack is for non-commercial "
    "educational and research/development proof-of-concept use only. It is not for "
    "diagnosis, treatment, or clinical decision-making."
)

SOURCE_PATH = Path("pipeline/.cache/vhl/Heart102_Tissue.stl")
LABEL_DIR = Path("pipeline/.cache/vhl/labels")
INPUT_SHA256 = {
    SOURCE_PATH: "5843eb9619ff9644c1ded5dd2911d9bbdfd3e5e43c8d622ff753b83272f41402",
    LABEL_DIR / "grid.npz": "04aac2c04e1adf912e84c6595ad2f49598f1a7db2ee037ad9a070141195a80d3",
    LABEL_DIR / "tissue-clean.npz": "1fba36bbc5b278a009fb52d9e0d4b786cb9a8a63f6f66aa49f342fa8f49b51ab",
    LABEL_DIR / "round6-labels.npz": "d29a1cec28eb5f8b350635c32571f7bdb681ddc9439e59ea239999d4ef4531b2",
    LABEL_DIR / "wall-labels-current.npz": "7414ee196263ed80a93720e37cb4dd49b86346c747ece5f2ac4a9aaf2dd9ea72",
}

# Round-7 volumes, in mL, of the fields pipeline/vhl_relabel.py derives from
# the pinned round-6 inputs (that module checks the round-6 volumes itself).
# Lumens and the eight larger wall structures are gated at one decimal, the four
# valve structures at two, and a rebuild whose fields differ is refused.
#
# These are the volumes AFTER the sliver merge of vhl_relabel's rule 4. The
# rules alone give LV free wall 121.0, RV free wall 108.4, RA wall 29.5 (29.55),
# interventricular septum 55.9, interatrial septum 4.9, aortic valve 0.74 and
# pulmonary valve 0.98; merging the 2,956 slivers (0.53 mL) that precedence
# strands moves a net 0.29 mL into the interventricular septum and 0.22 mL into
# the interatrial septum, mostly single voxels off the ventricular and atrial walls.
#
# Rule 5 then straightens the seams between wall structures (minor pieces merged
# and eight passes of a majority vote, about 8.8 mL of 364.1 mL renamed). Before it the
# gated figures were LV free wall 120.8, RV free wall 108.2, LA 21.7, aortic
# wall 8.1, pulmonary artery wall 10.5, interventricular septum 56.2 and
# interatrial septum 5.1; the values below are what it leaves. The valve
# structures and every lumen are untouched by it.
EXPECTED_LUMEN_ML = (88.2, 158.0, 37.4, 77.0, 11.6, 21.0)
EXPECTED_WALL_ML = {
    1: 121.2, 2: 108.4, 3: 21.9, 4: 29.4, 5: 8.0, 6: 10.3,
    INTERVENTRICULAR_SEPTUM: 55.6, INTERATRIAL_SEPTUM: 5.3,
    MITRAL_ANNULUS: 0.86, TRICUSPID_ANNULUS: 1.48, AORTIC_VALVE: 0.75, PULMONARY_VALVE: 0.99,
}
#: LV free wall : RV free wall, and (LV free wall + interventricular septum) :
#: RV free wall, both to two decimals. The first is what the model shows a
#: learner; the second is the ASE/EACVI mass convention, in which the septum
#: belongs to the left ventricle. (1.12 and 1.63 by rules 1 to 3 alone; the
#: sliver merge moves the second to 1.64 and the seam rule back to 1.63.)
EXPECTED_FREE_WALL_RATIO = 1.12
EXPECTED_LV_MASS_RATIO = 1.63

# The rows carry source coordinates into pack coordinates
# (x = patient-left, y = cardiac basal, z = cardiac anterior).  They are
# re-derived from the committed observer seeds below and compared to these
# recorded values rather than trusted as an unexplained pose.
EXPECTED_ROTATION = np.array([
    [0.7920507442286407, -0.48842602466877577, -0.36619071123270275],
    [0.5139748304843037, 0.20990598219700565, 0.8317267293207197],
    [-0.32937135910016146, -0.8469825836840842, 0.4172948726504385],
], dtype=np.float64)

#: The six lumen structures, tags 1..6 of round6-labels.npz plus the enclosed
#: blood pipeline/vhl_relabel.py fills into each.
LUMENS = {
    1: {"short": "LV", "slug": "lv-lumen", "label": "Left ventricular lumen"},
    2: {"short": "RV", "slug": "rv-lumen", "label": "Right ventricular lumen"},
    3: {"short": "LA", "slug": "la-lumen", "label": "Left atrial lumen"},
    4: {"short": "RA", "slug": "ra-lumen", "label": "Right atrial lumen"},
    5: {"short": "Aorta", "slug": "aorta-lumen", "label": "Aortic lumen"},
    6: {"short": "PA", "slug": "pulmonary-artery-lumen", "label": "Pulmonary artery lumen"},
}

#: The twelve wall structures, in structure order: the six chamber walls of
#: wall-labels-current.npz, less what round 7 takes out of them, then the two
#: septa and the four valve structures round 7 derives. Tags are the labels of
#: the round-7 wall field and the voxel values of the echo volume.
#:
#: The ids of walls 1 and 2 stay `lv-myocardium` and `rv-myocardium` although
#: their labels now say FREE WALL: the ten authored views reference those ids,
#: the palette keys its left-red and right-blue on them, and an id is a key
#: rather than a claim. The display label carries the claim.
#:
#: `echo` is (echogenicity, attenuation): the myocardium values for chamber
#: walls and septa, the brighter ring values for vessel walls and valve tissue.
WALLS = {
    1: {"slug": "lv-myocardium", "label": "Left ventricular free wall", "echo": (0.55, 0.45)},
    2: {"slug": "rv-myocardium", "label": "Right ventricular free wall", "echo": (0.55, 0.45)},
    3: {"slug": "la-myocardium", "label": "Left atrial myocardium", "echo": (0.55, 0.45)},
    4: {"slug": "ra-myocardium", "label": "Right atrial myocardium", "echo": (0.55, 0.45)},
    5: {"slug": "aortic-wall", "label": "Aortic wall", "echo": (0.7, 0.6)},
    6: {"slug": "pulmonary-artery-wall", "label": "Pulmonary artery wall", "echo": (0.7, 0.6)},
    INTERVENTRICULAR_SEPTUM: {
        "slug": "interventricular-septum", "label": "Interventricular septum", "echo": (0.55, 0.45),
    },
    INTERATRIAL_SEPTUM: {
        "slug": "interatrial-septum", "label": "Interatrial septum", "echo": (0.55, 0.45),
    },
    MITRAL_ANNULUS: {"slug": "mitral-annulus", "label": "Mitral annulus", "echo": (0.7, 0.6)},
    TRICUSPID_ANNULUS: {"slug": "tricuspid-annulus", "label": "Tricuspid annulus", "echo": (0.7, 0.6)},
    AORTIC_VALVE: {
        "slug": "aortic-valve-leaflets", "label": "Aortic valve leaflets", "echo": (0.7, 0.6),
    },
    PULMONARY_VALVE: {
        "slug": "pulmonary-valve-cusps", "label": "Pulmonary valve cusps", "echo": (0.7, 0.6),
    },
}
assert tuple(WALLS) == WALL_TAGS

# ---------------------------------------------------------------------------
# SIDE BUILD (branch side/heart0102-finer-structures): the finer structures
# pipeline/vhl_fine.py finds by rule, written into the two fields after round 7
# and its gates. Thirteen more structures, each nested under the chamber
# structure it was taken out of. Tags are this pack's own; they are provisional
# and are not the vocabulary of vhl_tags.py. Nothing here is clinically vetted.
#: Blood: tag in the lumen field -> structure. `parent` is the chamber tag.
FINE_LUMENS = {
    40: {"short": "LAA", "slug": "left-atrial-appendage-lumen", "parent": 3,
         "label": "Left atrial appendage lumen (distal part)"},
    41: {"short": "right sinus", "slug": "aortic-sinus-right-coronary", "parent": 5,
         "label": "Right coronary aortic sinus (by position)"},
    42: {"short": "left sinus", "slug": "aortic-sinus-left-coronary", "parent": 5,
         "label": "Left coronary aortic sinus (by position)"},
    43: {"short": "non-coronary sinus", "slug": "aortic-sinus-non-coronary", "parent": 5,
         "label": "Non-coronary aortic sinus (by position)"},
    47: {"short": "RPA", "slug": "right-pulmonary-artery-lumen", "parent": 6,
         "label": "Right pulmonary artery lumen (stub)"},
    48: {"short": "LPA", "slug": "left-pulmonary-artery-lumen", "parent": 6,
         "label": "Left pulmonary artery origin (closed in the model)"},
}
#: Tissue: tag in the wall field and the echo volume -> structure. `parent` is
#: the wall tag most of it was taken out of; all are myocardium to the beam.
FINE_WALLS = {
    32: {"slug": "lv-anterolateral-papillary-muscle", "parent": 1, "echo": (0.55, 0.45),
         "label": "Anterolateral papillary muscle"},
    33: {"slug": "lv-posteromedial-papillary-muscle", "parent": 1, "echo": (0.55, 0.45),
         "label": "Posteromedial papillary muscle"},
    34: {"slug": "lv-trabeculations", "parent": 1, "echo": (0.55, 0.45),
         "label": "Left ventricular trabeculations and other intracavitary tissue (unsorted)"},
    35: {"slug": "rv-anterior-papillary-muscle", "parent": 2, "echo": (0.55, 0.45),
         "label": "Anterior papillary muscle of the right ventricle (candidate)"},
    36: {"slug": "rv-septomarginal-trabeculation", "parent": 2, "echo": (0.55, 0.45),
         "label": "Septomarginal trabeculation (candidate)"},
    37: {"slug": "rv-trabeculations", "parent": 2, "echo": (0.55, 0.45),
         "label": "Right ventricular trabeculations and other intracavitary tissue (unsorted)"},
    38: {"slug": "left-atrial-appendage-wall", "parent": 3, "echo": (0.55, 0.45),
         "label": "Left atrial appendage wall (distal part)"},
}
assert set(FINE_WALLS) == set(vhl_fine.PACK_WALL_TAG.values())
assert set(FINE_LUMENS) == set(vhl_fine.PACK_LUMEN_TAG.values())
ALL_LUMENS = {**LUMENS, **FINE_LUMENS}
ALL_WALLS = {**WALLS, **FINE_WALLS}
#: What the two great-vessel lumens are called once their parts are taken out.
FINE_PARENT_LABELS = {"aorta-lumen": "Ascending aorta lumen", "pulmonary-artery-lumen": "Pulmonary trunk lumen"}
#: Every fine structure's volume in mL, gated like the round-7 volumes above.
EXPECTED_FINE_ML = {
    32: 5.23, 33: 4.18, 34: 9.27, 35: 1.38, 36: 2.77, 37: 22.94, 38: 1.86,
    40: 1.32, 41: 1.45, 42: 0.95, 43: 1.94, 47: 2.3, 48: 0.83,
}
#: What each fine structure is and how far the two reviews of 2026-12-12 carried it.
FINE_BASIS = {
    32: "the more anterior of the two largest thick bodies standing in the left ventricular cavity (rule 2); "
        "confirmed by the visual review",
    33: "the more posterior of the two largest thick bodies standing in the left ventricular cavity (rule 2), "
        "two-headed; confirmed by the visual review",
    34: "tissue of the left ventricular free wall or septum inside a 6 mm smooth hull of the cavity, less the two "
        "papillary muscles (rule 1). Trabeculations, papillary roots and whatever else stands proud of the "
        "compact wall, unsorted; the visual review refused the single name trabeculae for it",
    35: "the largest persistent thick body of the right ventricle that touches the free wall and not the septum "
        "(rule 2). A CANDIDATE: the visual review confirmed it, the method review found the count of right "
        "ventricular bodies depends on one threshold",
    36: "the largest persistent thick body of the right ventricle bridging septum and free wall (rule 2). "
        "A CANDIDATE: the visual review rated it plausible only. The moderator band itself is too thin for the rule",
    37: "tissue of the right ventricular free wall or septum inside a 6 mm smooth hull of the cavity, less the two "
        "named bodies (rule 1). Trabeculations, the moderator band and whatever else stands proud of the compact "
        "wall, unsorted",
    38: "left atrial wall within 4 mm of the appendage lumen and nearer to it than to the rest of the atrium (rule 3)",
    40: "the blind finger of the left atrium farthest through the blood from the atrial body, from its tip to its "
        "neck (rule 3). Distal part only: the orifice is not labelled; confirmed by the visual review",
    41: "the third of the aortic root, below the sinotubular waist, that faces the right ventricle (rule 4). Named "
        "by position: no coronary ostium is visible in this specimen. The planes between the three are a partition",
    42: "the third of the aortic root that faces neither the right ventricle nor both atria (rule 4). Named by "
        "position: no coronary ostium is visible in this specimen",
    43: "the third of the aortic root that faces both atria (rule 4). Named by position",
    47: "the end piece of the pulmonary artery on the patient's right beyond the split, open at a cut (rule 5); "
        "confirmed by the visual review",
    48: "the end piece of the pulmonary artery on the patient's left beyond the split (rule 5). It is closed in the "
        "model, a shallow pouch: the visual review rated the name plausible only",
}
assert set(FINE_BASIS) == set(EXPECTED_FINE_ML) == set(FINE_LUMENS) | set(FINE_WALLS)

#: The geometric rule in pipeline/vhl_relabel.py that each derived wall
#: structure comes from, for its blood_pool_decision.
DERIVED_WALL_RULES = {
    INTERVENTRICULAR_SEPTUM: (
        "tissue between the left and right ventricular lumens: the nearest points of the two "
        "lumens more than 120 degrees apart, within 16 mm of the two together, at least 2 mm "
        "inside the epicardium, closed two voxels and opened one, largest face-connected piece"
    ),
    INTERATRIAL_SEPTUM: (
        "tissue between the left and right atrial lumens: the nearest points of the two lumens "
        "more than 120 degrees apart, within 8 mm of the two together, at least 1.5 mm inside "
        "the epicardium, excluding the interventricular septum, closed one voxel and opened one, "
        "largest face-connected piece"
    ),
    MITRAL_ANNULUS: (
        "the ring of tissue within 2.5 mm of the rim of the open mitral orifice (left atrial "
        "voxels face-adjacent to left ventricular voxels, where they touch tissue), largest piece. "
        "The specimen has no atrioventricular leaflets, so the ring at the rim is named annulus; "
        "the source cannot tell the annulus fibrosus from the myocardium beside it"
    ),
    TRICUSPID_ANNULUS: (
        "the ring of tissue within 2.5 mm of the rim of the open tricuspid orifice (right atrial "
        "voxels face-adjacent to right ventricular voxels, where they touch tissue), largest "
        "piece. The specimen has no atrioventricular leaflets, so the ring at the rim is named "
        "annulus; the source cannot tell the annulus fibrosus from the myocardium beside it"
    ),
    AORTIC_VALVE: (
        "tissue within 2.6 mm of both the aortic and the left ventricular lumen and at least "
        "3 mm inside the epicardium, closed one voxel, largest piece. The valve is closed in "
        "this specimen (the two lumens never touch), so this is the leaflet mass"
    ),
    PULMONARY_VALVE: (
        "tissue within 2.6 mm of both the pulmonary and the right ventricular lumen and at least "
        "3 mm inside the epicardium, closed one voxel, largest piece. The valve is open in this "
        "specimen, so this is the three cusps against the sinus wall"
    ),
}

def sha256_file(path: Path) -> str:
    """Digest a potentially large input without reading it all at once."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def require(condition: bool, message: str) -> None:
    """Fail closed before writing a derivative."""
    if not condition:
        raise SystemExit(message)


def verify_input_files(repo: Path) -> None:
    """Pin every uncommitted input by content, not by filename."""
    for relative, expected in INPUT_SHA256.items():
        path = repo / relative
        require(path.is_file(), f"missing required input: {relative}")
        actual = sha256_file(path)
        require(actual == expected, f"{relative}: sha256 {actual}, expected {expected}")


def boundary_nonzero(labels: np.ndarray) -> int:
    """Number of labelled samples on the six faces of the source grid."""
    return sum(int(np.count_nonzero(face)) for face in (
        labels[0], labels[-1], labels[:, 0], labels[:, -1], labels[:, :, 0], labels[:, :, -1],
    ))


def dominant_nonzero_downsample(labels: np.ndarray) -> np.ndarray:
    """Reduce 384^3 to 192^3 without erasing one-voxel myocardium.

    Every 2^3 block takes its most frequent NONZERO tag.  An all-zero block
    remains blood/background; equal counts deterministically favour the lower
    tag because tags are visited in ascending order and only a strict increase
    replaces the winner.  With the round-7 vocabulary that order is the six
    chamber walls, the four valve structures, then the two septa, so a block
    split evenly between a chamber wall and a septum reads as chamber wall.
    """
    require(labels.shape == (RESOLUTION * 2,) * 3, "wall label grid is not 384^3")
    blocks = labels.reshape(RESOLUTION, 2, RESOLUTION, 2, RESOLUTION, 2)
    best_count = np.zeros((RESOLUTION,) * 3, dtype=np.uint8)
    reduced = np.zeros((RESOLUTION,) * 3, dtype=np.uint8)
    for tag in sorted(ALL_WALLS):
        count = np.sum(blocks == tag, axis=(1, 3, 5), dtype=np.uint8)
        better = count > best_count
        reduced[better] = tag
        best_count[better] = count[better]
    return reduced


def cropped_binary(mask: np.ndarray, grid_origin: np.ndarray, pitch: float) -> tuple[np.ndarray, np.ndarray]:
    """Crop an active mask with one existing zero layer and preserve coordinates."""
    cropped, start = crop_label(mask)
    return cropped, grid_origin + start * pitch


def crop_label(mask: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Crop an active mask with one existing zero layer; return it and its start index."""
    active = np.nonzero(mask)
    require(bool(active[0].size), "cannot extract an empty label")
    low = np.array([int(axis.min()) for axis in active], dtype=np.int64)
    high = np.array([int(axis.max()) for axis in active], dtype=np.int64)
    require(bool(np.all(low > 0) and np.all(high < np.array(mask.shape) - 1)),
            "label touches the source-grid boundary; a closing surface would be fabricated")
    start = low - 1
    stop = high + 2
    cropped = mask[
        start[0]:stop[0],
        start[1]:stop[1],
        start[2]:stop[2],
    ]
    require(boundary_nonzero(cropped) == 0, "cropped label has no zero border")
    return cropped, start


def extract_label_quads(
    labels: np.ndarray,
    tag: int,
    name: str,
    grid_origin: np.ndarray,
    pitch: float,
    rotation: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """One exact label's raw surface-nets quads, in pack coordinates.

    Every label is extracted with the grid's own origin and its crop's start
    index, so the vertex two labels share in one cell is the same float32 on
    both sides and :mod:`vhl_refine` can weld the partition by equality.
    """
    cropped, start = crop_label(labels == tag)
    vertices, quads = extract_quads(cropped, grid_origin, pitch, blur_voxels=0.0, cell_offset=start)
    require(bool(len(vertices) and len(quads)), f"tag {tag} ({name}) produced no surface")
    vertices = np.ascontiguousarray(vertices @ rotation.T, dtype=np.float32)
    return vertices, np.ascontiguousarray(quads, dtype=np.int64)


def topology_record(measured: dict[str, Any], structure: dict[str, Any],
                    refinement: dict[str, Any]) -> dict[str, Any]:
    """Declare every limitation of the refined surface actually shipped."""
    record: dict[str, Any] = {
        "watertight": bool(measured["watertight"]),
        "components": int(measured["components"]),
        "boundary_edges": int(measured["boundary_edges"]),
        "nonmanifold_edges": int(measured["nonmanifold_edges"]),
    }
    clean = (
        record["watertight"]
        and record["components"] == 1
        and record["boundary_edges"] == 0
        and record["nonmanifold_edges"] == 0
    )
    if not clean:
        smoothing = refinement["smoothing"]
        kept = structure["kept_minor_components"]
        pieces = [k for k in kept if k["kind"] == "piece"]
        voids = [k for k in kept if k["kind"] == "void"]
        shells = [k for k in kept if k["kind"] == "shell"]
        separated = structure["separated_by_decimation_mm3"]
        slivers = structure["slivers_dropped_after_decimation"]

        def as_list(components: list[dict[str, Any]]) -> str:
            return ", ".join(
                f"{k['raw_mm3']:g} ({abs(k['shipped_mm3']):g} as shipped)" if k["shipped_mm3"] is not None
                else f"{k['raw_mm3']:g} (gone by decimation)"
                for k in components
            )
        record["declared_reason"] = (
            "Refined display surface of the observer-authored 384^3 partition: closed pieces "
            f"under {refinement['debris_mm3']:g} mm3 removed ({structure['debris_dropped']} here, "
            f"{structure['debris_mm3']:g} mm3), partition-wide Taubin smoothing "
            f"({smoothing['isotropic_iterations']} isotropic + {smoothing['slice_axis_iterations']} "
            "slice-axis iterations), global quadric decimation to "
            f"{refinement['decimation']['target_faces']:,} faces with the structure labels carried "
            "through every collapse, so a face two structures share stays shared, vertex for "
            "vertex, on both of them"
            + (f"; {slivers} closed sliver(s) under {refinement['debris_mm3']:g} mm3 that the "
               "decimation left were removed by the same rule" if slivers else "")
            + f". Measured as written: {record['components']} surface component(s), "
            f"{record['boundary_edges']} boundary edge(s), and {record['nonmanifold_edges']} "
            "non-manifold edge(s)."
            + ((" Kept rather than judged, raw mm3 first: " if pieces or voids else "")
               + (f"separate piece(s) of the label of {as_list(pieces)}" if pieces else "")
               + ("; " if pieces and voids else "")
               + (f"enclosed void(s) of unlabelled space of {as_list(voids)}" if voids else "")
               + (". Smoothing moves a small isolated piece by far more than it moves a wall."
                  if pieces or voids else "")
               + (f" {len(shells)} inner shell(s) are the faces this structure shares with a separate "
                  f"piece of {', '.join(sorted(set(k['around'] for k in shells)))}." if shells else ""))
            + (f" Decimation separated {len(separated)} piece(s) of "
               f"{', '.join(f'{abs(v):g}' for v in separated)} mm3 at a pinch; they are the same "
               "tissue and were kept." if separated else "")
            + " Nothing was invented to make this clean."
        )
    return record


def write_multibuffer_gltf(path: Path, surfaces: list[Surface]) -> dict[str, int]:
    """Write one glTF with one sub-100-MB external buffer per structure."""
    path.parent.mkdir(parents=True, exist_ok=True)
    buffer_views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    buffers: list[dict[str, Any]] = []
    meshes: list[dict[str, Any]] = []
    nodes: list[dict[str, Any]] = []
    sizes: dict[str, int] = {}

    for buffer_index, surface in enumerate(surfaces):
        vertices = np.ascontiguousarray(surface.vertices, dtype=np.float32)
        normals = _vertex_normals(vertices, surface.faces)
        faces = np.ascontiguousarray(surface.faces, dtype=np.uint32)

        blob = bytearray(vertices.tobytes())
        while len(blob) % 4:
            blob.append(0)
        normal_offset = len(blob)
        blob.extend(normals.tobytes())
        while len(blob) % 4:
            blob.append(0)
        index_offset = len(blob)
        blob.extend(faces.tobytes())

        uri = f"model.{surface.name}.bin"
        require(len(blob) < GITHUB_BLOB_LIMIT,
                f"{uri} is {len(blob):,} bytes, over the public-Git blob limit")
        (path.parent / uri).write_bytes(bytes(blob))
        sizes[uri] = len(blob)
        buffers.append({"uri": uri, "byteLength": len(blob)})

        position_view = len(buffer_views)
        buffer_views.append({
            "buffer": buffer_index,
            "byteOffset": 0,
            "byteLength": int(vertices.nbytes),
            "target": 34962,
        })
        normal_view = len(buffer_views)
        buffer_views.append({
            "buffer": buffer_index,
            "byteOffset": normal_offset,
            "byteLength": int(normals.nbytes),
            "target": 34962,
        })
        index_view = len(buffer_views)
        buffer_views.append({
            "buffer": buffer_index,
            "byteOffset": index_offset,
            "byteLength": int(faces.nbytes),
            "target": 34963,
        })

        position_accessor = len(accessors)
        accessors.append({
            "bufferView": position_view,
            "componentType": 5126,
            "count": int(vertices.shape[0]),
            "type": "VEC3",
            "min": vertices.min(axis=0).astype(float).tolist(),
            "max": vertices.max(axis=0).astype(float).tolist(),
        })
        normal_accessor = len(accessors)
        accessors.append({
            "bufferView": normal_view,
            "componentType": 5126,
            "count": int(normals.shape[0]),
            "type": "VEC3",
        })
        index_accessor = len(accessors)
        accessors.append({
            "bufferView": index_view,
            "componentType": 5125,
            "count": int(faces.size),
            "type": "SCALAR",
        })
        meshes.append({
            "name": surface.name,
            "primitives": [{
                "attributes": {"POSITION": position_accessor, "NORMAL": normal_accessor},
                "indices": index_accessor,
                "mode": 4,
            }],
        })
        nodes.append({"name": surface.name, "mesh": len(meshes) - 1})

        del normals, faces, blob
        gc.collect()

    document = {
        "asset": {
            "version": "2.0",
            "generator": "Cardiology app labelled VHL builder (pipeline/vhl_pack.py)",
        },
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": buffers,
    }
    text = json.dumps(document, indent=1, sort_keys=True) + "\n"
    path.write_text(text)
    sizes[path.name] = len(text.encode())
    return sizes


def mesh_to_volume(rotation: np.ndarray, origin: np.ndarray, pitch: float) -> list[float]:
    """Column-major affine from rotated pack millimetres to 192^3 voxels."""
    output_pitch = pitch * 2.0
    matrix = np.eye(4, dtype=np.float64)
    matrix[:3, :3] = rotation.T / output_pitch
    matrix[:3, 3] = -origin / output_pitch
    return matrix.T.reshape(-1).astype(float).tolist()


def apply_column_major(matrix: list[float], point: np.ndarray) -> np.ndarray:
    """Apply a schema column-major affine; used for a fail-closed self-check."""
    mathematical = np.asarray(matrix, dtype=np.float64).reshape(4, 4).T
    return (mathematical @ np.r_[point, 1.0])[:3]


def seed_frame(repo: Path) -> tuple[np.ndarray, dict[str, Any]]:
    """Re-derive the hand-seeded cardiac frame and its complete evidence record."""
    seed_path = repo / "output/vhl-partition/seeds.observer-A.json"
    seeds = load_seeds(seed_path)
    chamber_seeds = [seed for seed in seeds if 1 <= int(seed["tag"]) <= 6]
    require(len(chamber_seeds) == 27, f"frame seed count is {len(chamber_seeds)}, expected 27")
    frame = derive_frame(chamber_seeds)

    # Use anatomy.py's established vector normaliser, but do not invoke its nine
    # anatomical checks with invented valve rings/cavae.
    rotation = np.vstack([anatomy_unit(row) for row in (
        frame.patient_left, frame.base, frame.anterior,
    )])
    require(np.allclose(rotation, EXPECTED_ROTATION, atol=1e-12),
            "frame re-derived from observer seeds differs from the recorded basis")
    require(np.allclose(rotation @ rotation.T, np.eye(3), atol=1e-12),
            "observer-seeded cardiac basis is not orthonormal")
    require(float(np.linalg.det(rotation)) > 0.0, "observer-seeded cardiac basis is left-handed")

    centres: dict[str, list[float]] = {}
    names = {1: "left_ventricle", 2: "right_ventricle", 3: "left_atrium",
             4: "right_atrium", 5: "aorta"}
    counts: dict[str, int] = {}
    for tag, name in names.items():
        points = np.asarray([
            seed["model_point_mm"] for seed in chamber_seeds if int(seed["tag"]) == tag
        ], dtype=np.float64)
        require(bool(len(points)), f"frame carries no observer seed for {name}")
        centres[name] = points.mean(axis=0).astype(float).tolist()
        counts[name] = int(len(points))

    disagreements = frame.declared_disagreement()
    checks = {name: bool(result[0]) for name, result in frame.checks.items()}
    margins = {name: round(float(result[1]), 1) for name, result in frame.checks.items()}
    require(checks == {
        "LA posterior to RA": True,
        "RA right of LA": False,
        "aorta basal to ventricles": True,
    }, f"observer-seeded frame checks changed: {checks}")

    record = {
        "method": "observer-seed-centroids-v1",
        "description": (
            "CARDIAC basis re-derived by pipeline/vhl_seed_partition.py from 27 chamber marks "
            "placed and named by one observer. Patient-left is the right-ventricle to "
            "left-ventricle seed-centroid direction; basal is the ventricular midpoint to the "
            "atrial midpoint, orthogonalised against it; anterior completes a right-handed "
            "basis. The identities are authored, not source tags, and this was one unreplicated "
            "observer round. This is not a patient/body frame: the heart-only source has no "
            "spine, diaphragm, or chest wall, so no body superior-inferior direction is claimed."
        ),
        "inputs": {
            "source": "output/vhl-partition/seeds.observer-A.json",
            "observer_count": 1,
            "replicated": False,
            "seed_counts": counts,
            "patient_left": "right-ventricular to left-ventricular seed centroid",
            "basal": "ventricular midpoint to atrial midpoint, orthogonalised",
            "anterior": "right-handed cross product of patient-left and basal",
            "not_run": (
                "pipeline/anatomy.py's nine substrate checks: the source has no valve-ring "
                "geometry or separately tagged cavae, and those inputs were not fabricated"
            ),
        },
        "landmarks_source_mm": {"observer_seed_centroids": centres},
        "basis_source_to_pack": {
            "patient_left": rotation[0].astype(float).tolist(),
            "basal": rotation[1].astype(float).tolist(),
            "anterior": rotation[2].astype(float).tolist(),
        },
        "measurements": {
            "raw_left_right_vs_basal_deg": round(float(frame.raw_axis_angle_deg), 2),
            "declared_axis_disagreement_deg": {
                name: round(float(value), 1) for name, value in disagreements.items()
            },
            "check_margins_mm": margins,
        },
        "checks": checks,
        "checks_passed": int(sum(checks.values())),
        "checks_total": len(checks),
    }
    return rotation, record


def source_provenance(note: str, chain: list[str]) -> dict[str, Any]:
    """Draft provenance from the same source registry that governs acquisition."""
    return {
        "creator": VHL.creator,
        "source": VHL.source_text,
        "source_url": VHL.source_url,
        "license": VHL.license,
        "license_url": VHL.license_url,
        "license_state": VHL.license_state,
        "modified": {"flag": True, "note": note},
        "derivation_chain": chain,
        "vetted": {"status": "draft", "vetters": [], "last_reviewed": None},
    }


def reference_view(
    structures: list[dict[str, Any]],
    bounds: tuple[np.ndarray, np.ndarray],
) -> dict[str, Any]:
    """A bounds-derived reference pose that makes no clinical-view claim."""
    low, high = bounds
    centre = (low + high) / 2.0
    radius = float(np.linalg.norm((high - low) / 2.0))
    half_angle = math.radians(75.0 / 2.0)
    standoff = 1.12 * radius / math.sin(half_angle)
    depth_cm = float(math.ceil((standoff + radius) / 10.0))
    origin = centre + np.array([0.0, 0.0, standoff])
    slugs = [structure["id"] for structure in structures]
    probe = {
        "origin": origin.astype(float).tolist(),
        "beam_axis": [0.0, 0.0, -1.0],
        "lateral_axis": [1.0, 0.0, 0.0],
        "fan": {"angle_deg": 75.0, "depth_cm": depth_cm, "focus_cm": round(depth_cm * 0.55, 2)},
        "display": {"vertex": "down", "flip_lr": False, "marker_side": "right"},
    }
    # Call the shared candidate-pose gate.  It raises rather than returning a
    # failing record, so a malformed probe can never reach pack.json.
    pose_math_check(f"{PACK_ID}.ingest-reference-pose", probe)
    require(depth_cm * 10.0 >= standoff + radius,
            "reference view depth does not reach the measured bounding sphere")

    return {
        "family": "INGEST",
        "view_id": "ingest-reference-pose",
        "name": "Ingest reference pose — not a clinical view",
        "aliases": [],
        "placement_landmark": (
            "Derived mechanically from the rotated model bounds; carries no anatomical "
            "landmark, imaging window, or clinical meaning"
        ),
        "indicator_clock": "12:00",
        "probe": probe,
        "sweep": {
            "mode": "tilt",
            "axis": {"direction": [1.0, 0.0, 0.0]},
            "range": {"unit": "deg", "from": -22.0, "to": 22.0},
            "interpolation": "slerp",
            "structures_in_order": [],
        },
        "structures": slugs,
        "measurements": [],
        "lesion_attachments": [],
        "show_hide_preset": {"visible": slugs, "hidden": []},
        "echo_tuning": {},
        "real_clip_slot": None,
        "emphasis": None,
        "provenance": source_provenance(
            note=(
                "Pose generated mechanically from the labelled pack's rotated bounding sphere "
                "by pipeline/vhl_pack.py. It is not a clinical view, not derived from an imaging "
                "protocol, and not vetted. structures_in_order is empty because no clinical "
                "sweep reading was authored. "
                + EDUCATIONAL_RESEARCH_DISCLAIMER
            ),
            chain=["pipeline/vhl_pack.py (bounds-derived non-clinical reference pose)"],
        ),
    }


def lumen_record(tag: int, topology: dict[str, Any], relabel: dict[str, Any]) -> dict[str, Any]:
    """One authored lumen structure, with the blood round 7 filled into it."""
    details = LUMENS[tag]
    evidence = (
        f"One observer authored tag {tag} as {details['label'].lower()} in round6-labels.npz. "
        "The source STL contains no chamber tags or named groups; this identity and the "
        "decision that the structure is a lumen cast come from those marks. "
        "pipeline/vhl_relabel.py then gave every enclosed pocket of unlabelled space that opens "
        "into a chamber that chamber's tag, blood being what fills the space between trabeculae "
        "(a pocket open to two chambers is split where their floods meet; "
        f"{relabel['blood']['unreachable_ml']} mL that opens into nothing stays unlabelled); "
        f"{relabel['lumen_ml'][tag]} mL."
    )
    return _structure(details["slug"], details["label"], True, evidence, topology)


def wall_record(tag: int, topology: dict[str, Any], relabel: dict[str, Any]) -> dict[str, Any]:
    """One wall structure: an authored chamber wall, or a rule-derived septum or valve."""
    details = WALLS[tag]
    volume = relabel["wall_ml"][tag]
    if tag in CHAMBER_TAGS:
        authored_as = {
            1: "the left ventricular wall (its half of the septum included)",
            2: "the right ventricular wall (its half of the septum included)",
        }.get(tag, details["label"].lower())
        taken = relabel["taken_from_wall_ml"][tag]
        to_structures = [
            f"{WALLS[target]['label'].lower()} ({taken[target]:g} mL)"
            for target in sorted((t for t in taken if t not in CHAMBER_TAGS), key=lambda t: -taken[t])
            if taken[target] >= 0.005
        ]
        to_walls = round(sum(ml for target, ml in taken.items() if target in CHAMBER_TAGS), 3)
        evidence = (
            f"One observer authored tag {tag} as {authored_as} in wall-labels-current.npz. The "
            "source STL contains no chamber tags or named groups; this identity and the decision "
            "that the structure is tissue rather than a lumen cast come from those marks. What "
            f"ships is that tag as pipeline/vhl_relabel.py's rules leave it; what they took out of it, measured: "
            + ", ".join(to_structures)
            + (f", and {to_walls:g} mL of slivers, islands and seam voxels given to neighbouring "
               "walls" if to_walls else "")
            + "; the seam rule also moved voxels into it from the walls beside it"
            + f"; {volume} mL."
        )
    else:
        evidence = (
            "Tissue rather than a lumen cast because every voxel of it lies in the observer's "
            "authored tissue mask (wall-labels-current.npz); which tissue structure it is was "
            "decided by rule in pipeline/vhl_relabel.py, from that tissue mask and the "
            f"blood-filled lumen field, as {DERIVED_WALL_RULES[tag]}. It also carries the slivers "
            "of neighbouring wall tag "
            "that taking it out of the wall stranded on it"
            + ("" if tag in VALVE_TAGS else ", and its seams with the walls beside it were "
               "straightened by the majority vote of that module's rule 5")
            + f"; {volume} mL."
        )
    return _structure(details["slug"], details["label"], False, evidence, topology)


def fine_records(structures: list[dict[str, Any]], topology: dict[str, dict[str, Any]],
                 fine: dict[str, Any]) -> list[dict[str, Any]]:
    """The thirteen side-build structures, and a closing sentence on each structure they were taken out of."""
    by_id = {structure["id"]: structure for structure in structures}
    final = fine["final_ml"]
    records: list[dict[str, Any]] = []
    taken: dict[tuple[str, int], list[str]] = {}
    for kind, vocabulary, parents in (("lumen", FINE_LUMENS, LUMENS), ("wall", FINE_WALLS, WALLS)):
        for tag, details in vocabulary.items():
            is_lumen = kind == "lumen"
            evidence = (
                ("Blood" if is_lumen else "Tissue") + " because every voxel of it lies in the "
                + ("round-7 lumen field" if is_lumen else "observer's authored tissue mask")
                + "; which structure it is was decided by rule in pipeline/vhl_fine.py, a survey made on a side "
                f"branch and not clinically vetted, as {FINE_BASIS[tag]}; {final[str(tag)]} mL."
            )
            record = _structure(details["slug"], details["label"], is_lumen, evidence, topology[details["slug"]])
            record["parent"] = parents[details["parent"]]["slug"]
            records.append(record)
            sources = ({str(details["parent"]): final[str(tag)]} if is_lumen
                       else fine["applied"]["wall"][str(tag)]["taken_from_wall_ml"])
            for source, ml in sources.items():
                if ml >= 0.005:
                    taken.setdefault((kind, int(source)), []).append(f"{details['label'].lower()} ({ml:g} mL)")
    for (kind, tag), parts in sorted(taken.items()):
        slug = (LUMENS if kind == "lumen" else WALLS)[tag]["slug"]
        by_id[slug]["blood_pool_decision"]["evidence"] += (
            " SIDE BUILD: pipeline/vhl_fine.py then took out of it " + ", ".join(parts)
            + f", leaving {final[f'{kind}:{tag}']} mL."
        )
        if slug in FINE_PARENT_LABELS:
            by_id[slug]["display_label"] = FINE_PARENT_LABELS[slug]
    return records


def fine_note_text(fine: dict[str, Any]) -> str:
    """The side build's paragraph of the modification note, every number measured by this build."""
    final = fine["final_ml"]
    survey = fine["survey"]
    aorta, pulmonary, appendage = survey["aortic_root"], survey["pulmonary_artery"], survey["left_atrial_appendage"]
    listed = "; ".join(
        f"{details['label']} {final[str(tag)]} mL" for tag, details in {**FINE_WALLS, **FINE_LUMENS}.items()
    )
    return (
        " FINER STRUCTURES (SIDE BUILD, branch side/heart0102-finer-structures, NOT the reviewed chamber pack): "
        "thirteen more structures were taken out of the eighteen by the five stated rules of pipeline/vhl_fine.py, "
        "after round 7 and its gates, each nested under the structure it came from: " + listed + ". "
        "No voxel changed between tissue and blood. Distances are path lengths through the blood: the aortic "
        f"waist taken as the sinotubular junction lies {aorta['waist_mm_from_cut']:g} mm from the cut end "
        f"({aorta['waist_section_mm2']} mm2 against {aorta['widest_toward_valve_mm2']} mm2 in the root), the "
        f"pulmonary artery divides {pulmonary['split']['mm_from_valve']} mm from the valve, and the appendage label "
        f"stops {appendage['stop_mm_from_tip']} mm from its tip (decided by the {appendage['stop_decided_by']}). "
        "The three aortic sinuses are thirds of the whole root named by what they face; no coronary ostium is "
        "visible. The right ventricular bodies are CANDIDATES. The two unsorted labels are not all trabeculae. "
        "Two AI reviews on 2026-12-12 (method, and visual in the role of a paediatric cardiologist) shaped the "
        "rules and are recorded in that module; neither is clinical vetting, and whether any of these labels "
        "ships is an owner decision that has not been made. Root and vessel dimensions reflect fixation and must "
        "not be taught as normal."
    )


def _structure(
    slug: str, display: str, is_lumen: bool, evidence: str, topology: dict[str, Any],
) -> dict[str, Any]:
    return {
        "id": slug,
        "mesh_node": slug,
        "display_label": display,
        "parent": None,
        "identified": True,
        "blood_pool": is_lumen,
        "blood_pool_decision": {"basis": "authored", "evidence": evidence},
        "topology": topology,
        # These are direct surfaces of the authored and rule-derived segmentation,
        # not shelled, sculpted, or interface-only replacement anatomy.  Authorship
        # and the rules are recorded above and in provenance; neither makes the
        # geometry stylized.
        "stylized": False,
    }


def modification_note_text(
    relabel: dict[str, Any], refinement: dict[str, Any],
    carried: tuple[str | None, list[dict[str, Any]]],
) -> str:
    """The pack's modification note, every number of it measured by this build."""
    previous_version, carried_views = carried
    views_text = (
        f"VIEWS: the {len(carried_views)} authored Draft views of v{previous_version} are carried "
        "over unchanged; their structures[] lists were measured against v0.1.2's twelve "
        "structures and do not name the septa or the valve structures. "
        if carried_views else ""
    )
    blood = relabel["blood"]
    wall_ml = relabel["wall_ml"]
    lumen_ml = relabel["lumen_ml"]
    short = {tag: details["short"] for tag, details in LUMENS.items()}
    new_contacts = {
        pair: faces for pair, faces in blood["lumen_contacts_after"].items()
        if pair not in blood["lumen_contacts_before"]
    }
    contacts_text = (
        "The fill puts " + " and ".join(
            f"the {short[int(a)]} against the {short[int(b)]} across {faces} voxel face{'s' if faces != 1 else ''}"
            for (a, b), faces in ((pair.split("-"), faces) for pair, faces in new_contacts.items())
        ) + ", through pockets that were already open to both; every other lumen adjacency is round 6's. "
        if new_contacts else "No lumen gained a neighbour. "
    )
    fragments = relabel["fragments"]
    seams = relabel["seams"]
    structures = refinement["structures"]
    debris_pieces = sum(record["debris_dropped"] for record in structures.values())
    debris_mm3 = sum(record["debris_mm3"] for record in structures.values())
    kept_minor = sorted(
        component["raw_mm3"] for record in structures.values()
        for component in record["kept_minor_components"] if component["kind"] != "shell"
    )
    smoothing = refinement["smoothing"]
    kept_text = (
        f"{len(kept_minor)} minor components of {kept_minor[0]:g} to {kept_minor[-1]:g} mm3 (separate "
        "pieces of a label, and voids of unlabelled space inside a wall) were kept, not judged"
        if kept_minor else "no minor component at or above that size existed"
    )
    return (
        "HAND-SEEDED DERIVATIVE. Built by pipeline/vhl_pack.py from the CC BY-NC 4.0 source "
        "STL and two 384^3 label fields authored by one observer: 27 chamber seeds, 553 barrier "
        "marks, approximately 11,000 manual corrections, two traced valve rims, 375 groove "
        "strokes, and 1,076 region points. Every one of the eighteen structure identities is "
        "the observer's interpretation or a stated geometric rule applied to it, not a tag or "
        "group in the source: six lumens (left and right ventricle, left and right atrium, "
        "aorta, pulmonary artery) and twelve wall structures (left and right ventricular free "
        "wall, left and right atrial myocardium, aortic and pulmonary artery wall, "
        "interventricular and interatrial septum, mitral and tricuspid annulus, aortic valve "
        "leaflets and pulmonary valve cusps). "
        "LABELS (round 7, pipeline/vhl_relabel.py, from the pinned round-6 fields): enclosed "
        f"non-tissue space is blood and took the tag of the chamber it opens into, "
        f"{blood['filled_ml']} mL in {blood['pockets']:,} pockets between the trabeculae, "
        f"{blood['unreachable_ml']} mL that opens into nothing left unlabelled. "
        + contacts_text +
        f"Lumens are LV {lumen_ml[1]}, RV {lumen_ml[2]}, LA {lumen_ml[3]}, RA "
        f"{lumen_ml[4]}, aorta {lumen_ml[5]}, PA {lumen_ml[6]} mL. The interventricular septum "
        f"({wall_ml[INTERVENTRICULAR_SEPTUM]:.1f} mL) and interatrial septum "
        f"({wall_ml[INTERATRIAL_SEPTUM]:.1f} mL) are the tissue between the two lumens (nearest-point "
        "directions more than 120 degrees apart, within 16 mm / 8 mm of the two together, at "
        "least 2 mm / 1.5 mm inside the epicardium) and are their own structures, not folded "
        "into the left ventricle. The aortic valve leaflets "
        f"({wall_ml[AORTIC_VALVE]} mL; the valve is closed in this specimen) and pulmonary valve "
        f"cusps ({wall_ml[PULMONARY_VALVE]} mL; open) are the tissue within 2.6 mm of both the "
        "vessel and its ventricle. The specimen has NO atrioventricular leaflets, so the mitral "
        f"annulus ({wall_ml[MITRAL_ANNULUS]} mL) and tricuspid annulus "
        f"({wall_ml[TRICUSPID_ANNULUS]} mL) are the ring of tissue within 2.5 mm of each orifice "
        "rim (the source cannot tell the annulus fibrosus from the myocardium beside it) and are "
        "named annulus, never valve. Valve tissue takes precedence over septa, "
        f"septa over chamber walls; {fragments['merged_pieces']:,} slivers "
        f"({fragments['merged_ml']} mL) that precedence stranded were merged into the wall they "
        "touch most. SEAMS (rule 5): the wall field those rules leave is ragged where one wall "
        "structure meets the next, because a round-6 wall voxel carries the tag of the nearer "
        f"endocardium. {seams['islands_merged']:,} minor pieces of a wall tag, cut off from "
        f"that tag's main body ({seams['islands_merged_ml']} mL), were given to the wall they "
        f"touch most, and {seams['passes']} passes of a majority vote over a "
        f"{2 * seams['half_voxels'] + 1}^3-voxel cube straightened the seams between chamber "
        "walls and septa (a fixed number of passes, "
        + ("settled" if seams["vote_settled"] else
           f"not run to rest: the last still moved {seams['vote_changed_voxels'][-1]:,} voxels")
        + "); the four valve structures neither vote nor change. "
        f"{seams['relabelled_ml']} mL of {seams['tissue_ml']} mL of tissue changed its name and "
        f"the seams fell from {seams['seam_faces_before']:,} voxel faces to "
        f"{seams['seam_faces_after']:,}. No voxel changed between tissue and blood, so every "
        "surface against a cavity or the outside is where it was; only where one wall's name "
        "ends and the next begins moved, by rule and not by anatomy. "
        "The atrioventricular boundaries are the round-6 least-squares discs "
        "(RA/RV flat to 0.1 mm, LA/LV to 0.7 mm) and were not moved: sliding each along its "
        "normal finds the mitral disc within 0.15 cm2 of the narrowest channel and the tricuspid "
        "disc 1.1 cm2 above a local minimum 10 mm on the atrial side, where a move would hand "
        "15.75 mL from RA to RV for no gain. "
        "MESHES (pipeline/vhl_refine.py): the eighteen label surfaces were extracted exactly at "
        "the authored grid resolution and refined as ONE welded partition so that a face two "
        f"structures share stays shared on both of them: {debris_pieces} closed pieces under "
        f"{refinement['debris_mm3']:g} mm3 ({debris_mm3:.1f} mm3 in total) were removed and "
        f"{kept_text}; partition-wide Taubin smoothing ({smoothing['isotropic_iterations']} "
        f"isotropic iterations, then {smoothing['slice_axis_iterations']} on the MR slice axis "
        f"only) moved vertices a median {smoothing['median_mm']} mm, p99 {smoothing['p99_mm']} mm, "
        f"max {smoothing['max_mm']} mm; global quadric decimation to "
        f"{refinement['decimation']['target_faces']:,} faces with the structure labels carried "
        f"through every collapse left {refinement['triangles']:,} triangles after the split. No "
        "hole was filled and no geometry was invented. The wall labels were reduced to a 192^3 "
        "echo volume by dominant nonzero tag in each 2^3 block, with lower tag winning exact "
        "ties; zero is blood or outside. "
        "ORIENTATION MEASURED, NOT VETTED: the cardiac frame comes from the same one observer's "
        "chamber marks. It is a cardiac basis only; no patient/body frame is claimed. The "
        "source has no separately tagged cavae, pulmonary veins or appendage, so none was "
        "invented, and pipeline/anatomy.py's nine checks were deliberately not run on fabricated "
        "inputs. "
        f"CAVEATS: RV lumen is {lumen_ml[2]} mL against an expected 60–100 mL; its 384^3 label "
        "is one face-connected volume, while the extracted boundary topology is reported "
        f"separately, and the excess volume is unresolved. RA lumen is {lumen_ml[4]} mL against "
        "25–45 mL and includes the caval stubs and atrial appendage. RIGHT HEART SIZE: RA + RV = "
        f"{lumen_ml[4] + lumen_ml[2]:.0f} mL against LA + LV = {lumen_ml[3] + lumen_ml[1]:.0f} mL, "
        "and a 41 mm tricuspid annulus against about 29 mm expected, are consistent with "
        "perfusion fixation at about 50 mmHg distending the compliant right heart. This "
        "specimen must not be used to teach chamber size, right-heart size or tricuspid annulus "
        "size; no label change addresses this and none was attempted. WALL THICKNESS: the "
        "earlier figure of 1.09 : 1 was wall mass with half the septum on each side. Measured on "
        "the free walls with the septum removed, the LV free wall is a median 4.2 mm thick "
        "locally (7.5 mm by ray) and the RV free wall 2.3 mm (3.5 mm by ray), about 2 : 1 "
        "against 2.5 to 3 : 1 in life: the model shows the left-right asymmetry at about 2 : 1, "
        "on the low side of normal. "
        + views_text
        + "NOT PUBLISHED: license_state is non_commercial and CC BY-NC 4.0 remains binding. This "
        "derivative does not alter the 2026-08-19 substrate rejection of normal-vhl-heart0102, "
        "which remains retained evidence. "
        + EDUCATIONAL_RESEARCH_DISCLAIMER
    )


def carried_views(previous: Path | None, structures: list[dict[str, Any]]) -> tuple[str | None, list[dict[str, Any]]]:
    """The authored views of the previous revision, unchanged and in their order.

    vhl_pack.py writes one mechanical reference pose; the chest-placed views were
    authored afterwards by pipeline/acoustic_windows.py into the shipped pack.json
    and are content, not a derivative of the labels. A rebuild carries them
    forward byte for byte rather than silently dropping them, and refuses if one
    names a structure this build no longer has.
    """
    if previous is None or not previous.is_file():
        return None, []
    old = json.loads(previous.read_text())
    require(old.get("meta", {}).get("id") == PACK_ID, f"{previous} is not {PACK_ID}")
    ids = {structure["id"] for structure in structures}
    views: list[dict[str, Any]] = []
    for view in old.get("views", []):
        if view["family"] == "INGEST":
            continue  # the reference pose is regenerated from this build's bounds
        preset = view.get("show_hide_preset") or {}
        named = (
            set(view.get("structures", [])) | set(preset.get("visible", [])) | set(preset.get("hidden", []))
            | set((view.get("sweep") or {}).get("structures_in_order", []))
        )
        require(named <= ids,
                f"view {view['view_id']} names structures this build does not have: {sorted(named - ids)}")
        views.append(view)
    return str(old["meta"]["pack_version"]), views


def build_pack(
    surfaces: list[Surface],
    topology: dict[str, dict[str, Any]],
    rotation: np.ndarray,
    frame_record: dict[str, Any],
    grid_origin: np.ndarray,
    pitch: float,
    relabel: dict[str, Any],
    refinement: dict[str, Any],
    previous: Path | None,
    fine: dict[str, Any],
) -> dict[str, Any]:
    """Assemble the schema-v0.1 pack document."""
    structures: list[dict[str, Any]] = []
    for tag, details in LUMENS.items():
        structures.append(lumen_record(tag, topology[details["slug"]], relabel))
    for tag, details in WALLS.items():
        structures.append(wall_record(tag, topology[details["slug"]], relabel))
    structures.extend(fine_records(structures, topology, fine))

    low = np.min([surface.vertices.min(axis=0) for surface in surfaces], axis=0).astype(np.float64)
    high = np.max([surface.vertices.max(axis=0) for surface in surfaces], axis=0).astype(np.float64)
    transform = mesh_to_volume(rotation, grid_origin, pitch)

    # Independent arithmetic check of the rotated registration, on a point not
    # tied to any mesh centroid or test fixture.
    source_point = np.array([12.5, -7.25, 31.75], dtype=np.float64)
    pack_point = rotation @ source_point
    expected_voxel = (source_point - grid_origin) / (pitch * 2.0)
    require(np.allclose(apply_column_major(transform, pack_point), expected_voxel, atol=1e-10),
            "mesh_to_volume does not invert the source-to-pack rotation")

    carried = carried_views(previous, structures)
    modification_note = modification_note_text(relabel, refinement, carried) + fine_note_text(fine)
    chain = [
        VHL.source_url,
        f"{SOURCE_PATH} (sha256 {INPUT_SHA256[SOURCE_PATH]})",
        "pipeline/labeller/ and pipeline/vhl_* (one-observer authoring and 384^3 partition)",
        f"{LABEL_DIR / 'round6-labels.npz'} (sha256 {INPUT_SHA256[LABEL_DIR / 'round6-labels.npz']})",
        f"{LABEL_DIR / 'wall-labels-current.npz'} (sha256 {INPUT_SHA256[LABEL_DIR / 'wall-labels-current.npz']})",
        (
            "pipeline/vhl_pack.py and pipeline/vhl_refine.py (exact label surfaces, measured "
            "cardiac rotation, one welded partition cleaned of sub-1 mm3 debris, Taubin-smoothed "
            "and quadric-decimated with labels carried, dominant-nonzero 192^3 wall volume, "
            "glTF/raw-u8 export)"
        ),
    ]

    return {
        "meta": {
            "id": PACK_ID,
            "display_name": "Healthy Pediatric Heart — Heart0102, chamber-labelled",
            "anatomy": (
                "Normal paediatric heart, observer-labelled chambers and myocardium with the "
                "septa and valves as their own structures"
            ),
            "canonical_variant": (
                "Single 14-year-old specimen, MR-segmented tissue, no known cardiac history; "
                "six lumen and six wall identities hand-seeded by one observer, the two septa "
                "and four valve structures derived from those labels by stated geometric rules; "
                "SIDE BUILD with thirteen finer structures found by rule (papillary muscles, intracavitary "
                "tissue, left atrial appendage, aortic sinuses, pulmonary artery end pieces), not vetted"
            ),
            "pack_version": "0.4.0-fine.1",
            "schema_version": "0.1",
        },
        "provenance": source_provenance(modification_note, chain),
        "meshes": {
            "gltf": "assets/model.gltf",
            "structures": structures,
            "canonical_pose": {
                "position": [0.0, 0.0, 0.0],
                "rotation_euler_xyz_deg": [0.0, 0.0, 0.0],
                "scale": 1.0,
            },
            "units": "mm",
            "orientation": {
                "up": "+y",
                "anterior": "+z",
                "patient_left": "+x",
                "handedness": "right",
            },
            "anatomical_frame": frame_record,
        },
        "interaction": {
            "pivot": ((low + high) / 2.0).astype(float).tolist(),
            "free_cut": {"normal": [0.0, 0.0, 1.0], "offset": 0.0},
        },
        "echo_volume": {
            "asset": "assets/echo-volume.raw",
            "format": "raw-u8",
            "resolution": [RESOLUTION, RESOLUTION, RESOLUTION],
            "mesh_to_volume": transform,
            "labels": [
                {
                    "id": tag,
                    "structure": details["slug"],
                    "echogenicity": details["echo"][0],
                    "attenuation": details["echo"][1],
                }
                for tag, details in ALL_WALLS.items()
            ],
            "scatterer_seed": 20260822,
        },
        "views": [reference_view(structures, (low, high)), *carried[1]],
        "display_flags": {
            "pediatric_vertex_convention": True,
            "plax_apex_left_exception": True,
            "dextrocardia_indicator_profile": {"enabled": False, "profile": None},
        },
    }


def build(repo: Path, output: Path, previous: Path | None) -> None:
    """Validate the authored state, build in a temp directory, then copy once."""
    require(PACK_ID in VHL.derived_packs, f"{PACK_ID} is not registered on the VHL source")
    require(VHL.public_repo_eligible and VHL.license_state in PUBLIC_GIT_LICENSE_STATES,
            "source policy does not permit this derivative in public Git")
    require(not output.exists(), f"refusing to overwrite existing output: {output}")
    verify_input_files(repo)
    print("verified source and four current label inputs by SHA-256", flush=True)

    grid_path = repo / LABEL_DIR / "grid.npz"
    with np.load(grid_path) as grid:
        require(grid["tissue"].shape == (384, 384, 384), "grid tissue is not 384^3")
        require(grid["tissue"].dtype == np.bool_, "grid tissue is not boolean")
        pitch = float(grid["pitch"])
        voxel_mm3 = float(grid["voxel_mm3"])
        origin = np.asarray(grid["origin"], dtype=np.float64)

    with np.load(repo / LABEL_DIR / "round6-labels.npz") as archive:
        lumen = np.asarray(archive["labels"], dtype=np.uint8)
    with np.load(repo / LABEL_DIR / "wall-labels-current.npz") as archive:
        wall = np.asarray(archive["labels"], dtype=np.uint8)
    with np.load(repo / LABEL_DIR / "tissue-clean.npz") as archive:
        tissue = np.asarray(archive["tissue"], dtype=bool)

    for name, labels in (("lumen", lumen), ("wall", wall)):
        require(labels.shape == (384, 384, 384), f"{name} labels are not 384^3")
        require(labels.dtype == np.uint8, f"{name} labels are not uint8")
        require(set(np.unique(labels).tolist()) == set(range(7)),
                f"{name} labels are not exactly tags 0..6")
        require(boundary_nonzero(labels) == 0, f"{name} labels touch the source-grid boundary")
    require(np.array_equal(wall > 0, tissue), "wall labels do not exactly cover tissue-clean")
    require(not bool(np.any((lumen > 0) & (wall > 0))), "lumen and wall labels overlap")

    # Round 7: the enclosed blood, the septa and the valves, derived by rule from
    # the pinned round-6 fields.  vhl_relabel refuses inputs whose volumes are
    # not v0.1.2's, so the pins above and this derivation gate the same thing.
    round7 = vhl_relabel.derive(lumen, wall, pitch, voxel_mm3)
    lumen, wall = round7.lumen, round7.wall
    relabel_report = round7.report
    del round7
    gc.collect()
    require(set(np.unique(lumen).tolist()) == set(range(7)),
            "round-7 lumen labels are not exactly tags 0..6")
    require(set(np.unique(wall).tolist()) == {0, *WALL_TAGS},
            f"round-7 wall labels are not exactly tags {sorted(WALL_TAGS)}")
    for name, labels in (("lumen", lumen), ("wall", wall)):
        require(boundary_nonzero(labels) == 0, f"round-7 {name} labels touch the source-grid boundary")
    require(np.array_equal(wall > 0, tissue), "round-7 wall labels do not exactly cover tissue-clean")
    require(not bool(np.any((lumen > 0) & (wall > 0))), "round-7 lumen and wall labels overlap")

    connectivity = ndimage.generate_binary_structure(3, 1)
    lumen_ml: list[float] = []
    for tag in LUMENS:
        components = int(ndimage.label(lumen == tag, structure=connectivity)[1])
        require(components == 1, f"lumen tag {tag} has {components} connected components")
        lumen_ml.append(round(float(np.count_nonzero(lumen == tag) * voxel_mm3 / 1000.0), 1))
    require(tuple(lumen_ml) == EXPECTED_LUMEN_ML,
            f"lumen volumes changed: {lumen_ml}, expected {EXPECTED_LUMEN_ML}")
    wall_ml: dict[int, float] = {}
    for tag in WALLS:
        decimals = 2 if tag in VALVE_TAGS else 1
        wall_ml[tag] = round(float(np.count_nonzero(wall == tag) * voxel_mm3 / 1000.0), decimals)
        if tag in VALVE_TAGS or tag in SEPTUM_TAGS:
            components = int(ndimage.label(wall == tag, structure=connectivity)[1])
            require(components == 1, f"wall tag {tag} has {components} connected components")
    require(wall_ml == EXPECTED_WALL_ML,
            f"wall volumes changed: {wall_ml}, expected {EXPECTED_WALL_ML}")
    lv_free = float(np.count_nonzero(wall == 1))
    rv_free = float(np.count_nonzero(wall == 2))
    septum_voxels = float(np.count_nonzero(wall == INTERVENTRICULAR_SEPTUM))
    free_ratio = lv_free / rv_free
    mass_ratio = (lv_free + septum_voxels) / rv_free
    require(round(free_ratio, 2) == EXPECTED_FREE_WALL_RATIO,
            f"LV free wall : RV free wall changed to {free_ratio:.4f}")
    require(round(mass_ratio, 2) == EXPECTED_LV_MASS_RATIO,
            f"(LV free wall + septum) : RV free wall changed to {mass_ratio:.4f}")
    print(
        f"validated round-7 lumen mL {lumen_ml}; wall mL {wall_ml}; "
        f"LV free wall : RV free wall {free_ratio:.4f}:1; with septum {mass_ratio:.4f}:1",
        flush=True,
    )

    # SIDE BUILD: the finer structures, written into the two fields after every round-7 gate.
    fine_tissue, fine_lumen, survey = vhl_fine.survey(lumen, wall, pitch, voxel_mm3,
                                                      rotation=EXPECTED_ROTATION, origin=origin)
    lumen, wall, applied = vhl_fine.apply_to_fields(lumen, wall, fine_tissue, fine_lumen, voxel_mm3)
    del fine_tissue, fine_lumen
    gc.collect()
    require(set(np.unique(lumen).tolist()) == {0, *ALL_LUMENS},
            f"fine lumen labels are {sorted(np.unique(lumen).tolist())}, not every tag of {sorted(ALL_LUMENS)}")
    require(set(np.unique(wall).tolist()) == {0, *ALL_WALLS},
            f"fine wall labels are {sorted(np.unique(wall).tolist())}, not every tag of {sorted(ALL_WALLS)}")
    require(np.array_equal(wall > 0, tissue), "fine wall labels do not exactly cover tissue-clean")
    require(not bool(np.any((lumen > 0) & (wall > 0))), "fine lumen and wall labels overlap")
    millilitres = lambda labels, tag: round(float(np.count_nonzero(labels == tag) * voxel_mm3 / 1000.0), 2)  # noqa: E731
    fine_ml = {tag: millilitres(wall, tag) for tag in FINE_WALLS} | {tag: millilitres(lumen, tag) for tag in FINE_LUMENS}
    require(fine_ml == EXPECTED_FINE_ML, f"fine volumes changed: {fine_ml}, expected {EXPECTED_FINE_ML}")
    final_ml = {str(tag): ml for tag, ml in fine_ml.items()}
    final_ml |= {f"lumen:{tag}": millilitres(lumen, tag) for tag in LUMENS}
    final_ml |= {f"wall:{tag}": millilitres(wall, tag) for tag in WALLS}
    fine_report = json.loads(json.dumps({"survey": survey, "applied": applied, "final_ml": final_ml}))
    print(f"validated fine volumes {fine_ml}", flush=True)

    rotation, frame = seed_frame(repo)
    print("re-derived observer-seeded cardiac frame; 2/3 recorded checks pass", flush=True)

    names: list[str] = []
    vertex_sets: list[np.ndarray] = []
    quad_sets: list[np.ndarray] = []
    for labels, vocabulary in ((lumen, ALL_LUMENS), (wall, ALL_WALLS)):
        for tag, details in vocabulary.items():
            slug = details["slug"]
            vertices, quads = extract_label_quads(labels, tag, slug, origin, pitch, rotation)
            names.append(slug)
            vertex_sets.append(vertices)
            quad_sets.append(quads)
            print(f"{slug}: {len(vertices):,} raw vertices, {len(quads):,} raw quads", flush=True)
            gc.collect()

    reduced = dominant_nonzero_downsample(wall)
    reduced_tags = set(np.unique(reduced).tolist())
    require(reduced_tags == {0, *ALL_WALLS},
            f"192^3 wall volume carries {sorted(reduced_tags)}, not every wall tag {sorted(ALL_WALLS)}")
    print("192^3 echo volume voxels per wall tag: " + ", ".join(
        f"{tag}={int(np.count_nonzero(reduced == tag)):,}" for tag in ALL_WALLS), flush=True)
    del tissue, lumen, wall
    gc.collect()

    refined = vhl_refine.refine(names, vertex_sets, quad_sets, rotation, log=print)
    del vertex_sets, quad_sets
    gc.collect()
    surfaces = refined.surfaces
    topologies = {
        name: topology_record(refined.topology[name], refined.report["structures"][name], refined.report)
        for name in names
    }
    refinement = refined.report
    del refined
    print(f"refined partition: {refinement['triangles']:,} triangles across {len(names)} structures", flush=True)

    stage_parent = repo / "build" / "packs"
    stage_parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f".{PACK_ID}-", dir=stage_parent) as temporary:
        stage = Path(temporary) / PACK_ID
        assets = stage / "assets"
        assets.mkdir(parents=True)
        sizes = write_multibuffer_gltf(assets / "model.gltf", surfaces)
        raw = raw_volume_bytes(reduced)
        require(len(raw) == RESOLUTION ** 3, "raw volume byte count is not 192^3")
        (assets / "echo-volume.raw").write_bytes(raw)
        sizes["echo-volume.raw"] = len(raw)

        pack = build_pack(surfaces, topologies, rotation, frame, origin, pitch, relabel_report,
                          refinement, previous, fine_report)
        print(f"views: {len(pack['views'])} ({len(pack['views']) - 1} carried over)", flush=True)
        pack_text = json.dumps(pack, indent=2) + "\n"
        (stage / "pack.json").write_text(pack_text)
        sizes["pack.json"] = len(pack_text.encode())
        # The measured record of this build, beside the gitignored staging area
        # rather than inside the pack: it is a report, not an asset.
        report = {"relabel": relabel_report, "fine": fine_report, "refinement": refinement, "asset_bytes": sizes}
        (stage_parent / f"{PACK_ID}.build-report.json").write_text(json.dumps(report, indent=1) + "\n")

        output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(stage, output)

    print(f"wrote {output}", flush=True)
    print(f"assets: {sum(sizes.values()):,} bytes total", flush=True)
    for name, size in sorted(sizes.items()):
        print(f"  {name}: {size:,}", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        type=Path,
        default=REPO / "public" / "packs" / PACK_ID,
        help="new output directory; existing directories are never overwritten",
    )
    parser.add_argument(
        "--carry-views-from",
        type=Path,
        default=REPO / "public" / "packs" / PACK_ID / "pack.json",
        help="previous pack.json whose authored (non-INGEST) views are carried over unchanged; "
             "nothing is carried if the file does not exist",
    )
    args = parser.parse_args()
    output = args.output if args.output.is_absolute() else REPO / args.output
    previous = args.carry_views_from if args.carry_views_from.is_absolute() else REPO / args.carry_views_from
    build(REPO, output, previous)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
