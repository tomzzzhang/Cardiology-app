"""Refine the Heart0102 chamber pack's display surfaces, as ONE partition.

The eighteen label surfaces come off the 384^3 round-7 partition as raw surface
nets: every voxel step shows, the MR slices leave terraces 3 to 7 mm apart on
the free walls, one-voxel specks of wall float in the lumens and enclosed voids
of unlabelled space sit inside the walls, and the eighteen together are about
seven million triangles (4.5 million distinct, since a shared face is written
to both of its structures). This module fixes the display without touching a
label, an identity, the echo volume or a view, and it does so on one shared
vertex set so that a face two structures share — lumen to wall, wall to wall,
lumen to lumen at an open orifice — stays shared afterwards. Refining the
eighteen surfaces one at a time would tear those interfaces open, which is what
independent decimation did to the Rodero pack.

In order:

1. WELD. Every label surface is extracted on the same grid with the same
   arithmetic, so the surface-nets vertices of two labels that meet in a cell
   with no third label are the same float32 triple, and the quad the two
   labels share is the same four vertices. All vertices go on one global set
   by exact float32 equality; a quad owned by two structures becomes one face
   with a FRONT and a BACK owner. (In a cell where three labels meet, or a
   label meets the outside, the per-label vertices differ by a fraction of a
   voxel and are kept distinct: nothing is moved to force a weld.)

2. DEBRIS. A closed component of a structure under ``DEBRIS_MM3`` is debris.
   A pocket whose every face is shared with ONE other structure is filled by
   that structure (the shared faces go); a speck touching the outside, or more
   than one neighbour, is deleted and any face it shared becomes its
   neighbour's outer face. Nothing is invented. Minor components at or above
   the threshold are kept, whatever they are, and listed.

3. SMOOTH. Taubin smoothing (``TAUBIN_LAMBDA``, ``TAUBIN_MU``, the constants
   :mod:`vhl_surface_nets` already uses) over the whole partition:
   ``ISOTROPIC_ITERATIONS`` in all directions, then ``SLICE_AXIS_ITERATIONS``
   more on the source-x coordinate only. Source x is the MR slice axis — the
   shipped v0.1.2 surfaces carried 2.5 times more face area facing +-x than
   +-y or +-z — and smoothing along it alone is what takes the terraces down
   without rounding off the trabeculae.

4. DECIMATE. Global quadric decimation of the partition to ``TARGET_FACES``
   with the two owner labels carried through every collapse, so the interfaces
   still coincide face for face.

5. SPLIT. Back into eighteen closed surfaces, a structure taking every face it
   fronts and the reverse of every face it backs. Decimation can pinch a
   surface apart: a closed sliver under ``DEBRIS_MM3`` that it leaves in one
   structure's face list is dropped from that list alone (the neighbour keeps
   its side), a larger piece it separates is kept and listed, and a minor
   component step 2 kept is recognised by its vertices and kept whatever the
   smoothing did to its volume — the raw and the shipped volumes are both
   recorded.

Verified on the shipped v0.1.2 pack in a prototype (2026-09-01): smoothing
alone moved vertices median 0.115 mm, p99 0.449 mm, max 1.008 mm and changed
every structure's volume by under 0.4 %; after decimation the shipped surfaces
sat median 0.15 mm, p99 0.41 mm, max 0.88 mm from the raw ones with every
volume within 1.0 %, 6.03 M -> 1.42 M triangles, 144 MB -> 34 MB of buffers.
Voxel pitch is 0.387 mm.
"""
from __future__ import annotations

import gc
from dataclasses import dataclass, field
from typing import Any, Callable

import fast_simplification
import numpy as np
from scipy import sparse
from scipy.sparse.csgraph import connected_components

from geometry import measure
from meshlib import Surface


TAUBIN_LAMBDA = 0.5
TAUBIN_MU = -0.53
ISOTROPIC_ITERATIONS = 30
SLICE_AXIS_ITERATIONS = 600
DEBRIS_MM3 = 1.0
TARGET_FACES = 1_200_000

Log = Callable[..., None]


@dataclass
class Refined:
    surfaces: list[Surface]
    topology: dict[str, dict[str, Any]]
    report: dict[str, Any] = field(default_factory=dict)


# --------------------------------------------------------------------------- #
# small geometry                                                               #
# --------------------------------------------------------------------------- #


def _components(faces: np.ndarray) -> np.ndarray:
    """Component label per face, over shared edges (quads or triangles)."""
    width = faces.shape[1]
    edges = np.concatenate([faces[:, [i, (i + 1) % width]] for i in range(width)])
    edges = np.sort(edges, axis=1)
    owner = np.tile(np.arange(len(faces)), width)
    order = np.lexsort((edges[:, 1], edges[:, 0]))
    edges, owner = edges[order], owner[order]
    same = np.all(edges[1:] == edges[:-1], axis=1)
    links = np.flatnonzero(same)
    graph = sparse.coo_matrix(
        (np.ones(len(links)), (owner[links], owner[links + 1])), shape=(len(faces), len(faces)),
    )
    return connected_components(graph, directed=False)[1]


def _quad_triangles(quads: np.ndarray) -> np.ndarray:
    """The surface-nets split, wound outward, as vhl_surface_nets.extract writes it."""
    return np.concatenate([quads[:, (0, 2, 1)], quads[:, (0, 3, 2)]])


def signed_volume_mm3(vertices: np.ndarray, triangles: np.ndarray) -> float:
    a, b, c = (vertices[triangles[:, i]].astype(np.float64) for i in range(3))
    return float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6.0)


# --------------------------------------------------------------------------- #
# 1. weld                                                                      #
# --------------------------------------------------------------------------- #


def weld(vertex_sets: list[np.ndarray], quad_sets: list[np.ndarray]) -> tuple[np.ndarray, list[np.ndarray]]:
    """One global float32 vertex set, and every quad re-indexed onto it."""
    stacked = np.vstack([np.ascontiguousarray(v, dtype=np.float32) for v in vertex_sets])
    unique, inverse = np.unique(stacked, axis=0, return_inverse=True)
    inverse = np.asarray(inverse).ravel()
    quads: list[np.ndarray] = []
    offset = 0
    for vertices, quad in zip(vertex_sets, quad_sets):
        quads.append(inverse[offset:offset + len(vertices)][np.asarray(quad, dtype=np.int64)])
        offset += len(vertices)
    return np.ascontiguousarray(unique, dtype=np.float32), quads


# --------------------------------------------------------------------------- #
# 2. debris, and the partition's face list                                     #
# --------------------------------------------------------------------------- #


def assemble(
    names: list[str], vertices: np.ndarray, quads: list[np.ndarray], debris_mm3: float, log: Log,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict[str, Any], int]:
    """Every distinct quad once, with its front and back owner, debris withdrawn.

    Returns (quads, front, back, per-structure report, shared quad count,
    kept), the count taken after the withdrawal and kept an (n, 2) int32 array
    carrying, per quad, the 1-based id of the kept minor component the quad
    belongs to as seen by its front owner and by its back owner (0 for none),
    so a kept piece can be recognised after smoothing and decimation the same
    way the labels are. A pocket is one closed surface seen from both of its
    sides; it is withdrawn and counted once, for the structure whose piece it
    is, and the enclosing structure's inner shell — the same faces — is not
    counted again. The same faces seen from the other side are that
    neighbour's inner shell, recorded as such and not as a void.
    """
    all_quads = np.vstack(quads)
    owner = np.concatenate([np.full(len(q), i, dtype=np.int64) for i, q in enumerate(quads)])
    offsets = np.cumsum([0] + [len(q) for q in quads])
    key = np.sort(all_quads, axis=1)
    _unique, inverse, counts = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    inverse = np.asarray(inverse).ravel()
    distinct = len(counts)
    if bool((counts > 2).any()):
        raise SystemExit("a quad is owned by three structures; the partition is not a partition")
    order = np.argsort(inverse, kind="stable")
    starts = np.searchsorted(inverse[order], np.arange(distinct))
    first = order[starts]
    has_back = counts == 2
    second = np.full(distinct, -1, dtype=np.int64)
    second[has_back] = order[starts[has_back] + 1]

    face_quads = all_quads[first].copy()
    front = owner[first].copy()
    back = np.full(distinct, -1, dtype=np.int64)
    back[has_back] = owner[second[has_back]]
    kill = np.zeros(distinct, dtype=bool)
    kept = np.zeros((distinct, 2), dtype=np.int32)
    del key, order, starts, first, second

    def withdraw(structure: int, faces: np.ndarray) -> str:
        """Take a component's faces away from `structure`; fill it or trim it."""
        partner = np.where(front[faces] == structure, back[faces], front[faces])
        is_shared = partner >= 0
        if bool(is_shared.all()) and len(np.unique(partner)) == 1:
            kill[faces] = True
            return "filled"
        kill[faces[~is_shared]] = True
        on = faces[is_shared]
        fronted = front[on] == structure
        flip = on[fronted]
        face_quads[flip] = face_quads[flip][:, ::-1]
        front[flip] = back[flip]
        back[flip] = -1
        kept[flip, 0] = kept[flip, 1]
        kept[flip, 1] = 0
        back[on[~fronted]] = -1
        kept[on[~fronted], 1] = 0
        return "trimmed"

    report: dict[str, Any] = {}
    next_kept = 1
    for index, name in enumerate(names):
        quad = quads[index]
        labels = _components(quad)
        sizes = np.bincount(labels)
        main = int(np.argmax(sizes))
        dropped: list[float] = []
        minor: list[dict[str, Any]] = []
        already = 0
        how = {"filled": 0, "trimmed": 0}
        for component in range(len(sizes)):
            if component == main:
                continue
            selected = np.flatnonzero(labels == component)
            faces = np.unique(inverse[offsets[index] + selected])
            signed = signed_volume_mm3(vertices, _quad_triangles(quad[selected]))
            volume = abs(signed)
            if volume < debris_mm3:
                if bool(kill[faces].all()):
                    already += 1  # the other side of a pocket already withdrawn: same faces, counted there
                    continue
                how[withdraw(index, faces)] += 1
                dropped.append(volume)
            else:
                # Wound inward means this structure encloses it: a void of unlabelled
                # space, or the inner shell around a neighbour's separate piece.
                partner = np.where(front[faces] == index, back[faces], front[faces])
                if signed >= 0:
                    kind, around = "piece", None
                elif bool((partner >= 0).all()) and len(np.unique(partner)) == 1:
                    kind, around = "shell", names[int(partner[0])]
                else:
                    kind, around = "void", None
                minor.append({"id": next_kept, "kind": kind, "around": around, "raw_mm3": round(volume, 2)})
                fronted = front[faces] == index
                kept[faces[fronted], 0] = next_kept
                kept[faces[~fronted], 1] = next_kept
                next_kept += 1
        report[name] = {
            "components_before": int(len(sizes)),
            "debris_dropped": len(dropped),
            "debris_mm3": round(float(sum(dropped)), 3),
            "pockets_filled": how["filled"],
            "specks_trimmed": how["trimmed"],
            "pockets_filled_from_the_other_side": already,
            "kept_minor_components": minor,
        }
        log(f"  {name:<24} components {len(sizes):>4}, dropped {len(dropped):>4} "
            f"({sum(dropped):.2f} mm3), kept " + (", ".join(f"{k['kind']} {k['raw_mm3']}" for k in minor) or "none"),
            flush=True)
    keep = ~kill
    shared = int((back[keep] >= 0).sum())
    return face_quads[keep], front[keep], back[keep], report, shared, kept[keep]


def triangulate(
    vertices: np.ndarray, quads: np.ndarray, front: np.ndarray, back: np.ndarray,
    kept: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Split every quad on its shorter diagonal, once, for both of its owners.

    The winding is kept outward from the FRONT owner; a structure that backs a
    face reverses it when the partition is split. Every per-quad label (owners
    and kept ids) is carried to both triangles.
    """
    corners = vertices[quads].astype(np.float64)
    use02 = (np.linalg.norm(corners[:, 0] - corners[:, 2], axis=1)
             <= np.linalg.norm(corners[:, 1] - corners[:, 3], axis=1))
    a, b = quads[use02], quads[~use02]
    triangles = np.vstack([
        a[:, (0, 1, 2)], a[:, (0, 2, 3)], b[:, (0, 1, 3)], b[:, (1, 2, 3)],
    ])[:, ::-1]

    def carry(label: np.ndarray) -> np.ndarray:
        return np.concatenate([label[use02], label[use02], label[~use02], label[~use02]])

    if kept is None:
        kept = np.zeros((len(quads), 2), dtype=np.int32)
    return triangles, carry(front), carry(back), carry(kept)


# --------------------------------------------------------------------------- #
# 3. smoothing                                                                 #
# --------------------------------------------------------------------------- #


def taubin(
    vertices: np.ndarray, triangles: np.ndarray, isotropic: int, slice_axis: int, rotation: np.ndarray,
) -> np.ndarray:
    """Taubin-smooth the partition, then its source-x coordinate alone.

    `rotation` carries source coordinates into pack coordinates (pack = R @
    source), so the vertices are turned back into source axes for the
    slice-axis pass and turned forward again afterwards.
    """
    edges = np.unique(np.sort(np.vstack([
        triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]],
    ]), axis=1), axis=0)
    count = len(vertices)
    adjacency = sparse.coo_matrix((np.ones(len(edges)), (edges[:, 0], edges[:, 1])), shape=(count, count))
    adjacency = (adjacency + adjacency.T).tocsr()
    degree = np.asarray(adjacency.sum(axis=1)).ravel()
    degree[degree == 0] = 1.0
    umbrella = sparse.diags(1.0 / degree) @ adjacency
    source = vertices.astype(np.float64) @ rotation
    for _ in range(isotropic):
        source += TAUBIN_LAMBDA * (umbrella @ source - source)
        source += TAUBIN_MU * (umbrella @ source - source)
    x = source[:, 0].copy()
    for _ in range(slice_axis):
        x += TAUBIN_LAMBDA * (umbrella @ x - x)
        x += TAUBIN_MU * (umbrella @ x - x)
    source[:, 0] = x
    return (source @ rotation.T).astype(np.float32)


# --------------------------------------------------------------------------- #
# 4. decimation                                                                #
# --------------------------------------------------------------------------- #


def decimate(
    vertices: np.ndarray, triangles: np.ndarray, front: np.ndarray, back: np.ndarray, target: int,
    kept: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Global quadric decimation with the owner labels carried through.

    Returns (points, faces, front, back, kept): every original face either
    survives with all of its labels or has collapsed to nothing.

    The decimator's collapse list is replayed to map every original vertex to
    its surviving representative, so every original face either survives with
    its two labels or has collapsed to nothing. The decimator's own face list is
    then compared with the replayed one, as sets, so a wrong replay cannot pass.
    """
    reduction = 1.0 - target / len(triangles)
    points, faces, collapses = fast_simplification.simplify(
        vertices.astype(np.float32), triangles.astype(np.int32), reduction, return_collapses=True,
    )
    parent = np.arange(len(vertices))
    for into, gone in collapses:            # sequential: `gone` joins the current representative of `into`
        parent[gone] = parent[into]
    while True:
        squashed = parent[parent]
        if np.array_equal(squashed, parent):
            break
        parent = squashed
    mapped = parent[triangles]
    alive = (mapped[:, 0] != mapped[:, 1]) & (mapped[:, 1] != mapped[:, 2]) & (mapped[:, 0] != mapped[:, 2])
    survivors = np.unique(mapped[alive])
    if len(survivors) != len(points):
        raise SystemExit(
            f"collapse replay disagrees with the decimated vertex count ({len(survivors)} vs {len(points)})"
        )
    new_index = np.full(len(vertices), -1, dtype=np.int64)
    new_index[survivors] = np.arange(len(survivors))
    mapped = new_index[mapped[alive]]

    replayed = np.unique(np.sort(mapped, axis=1), axis=0)
    returned = np.unique(np.sort(np.asarray(faces, dtype=np.int64), axis=1), axis=0)
    if replayed.shape != returned.shape or not np.array_equal(replayed, returned):
        raise SystemExit(
            f"collapse replay disagrees with the decimated faces ({len(replayed)} replayed, "
            f"{len(returned)} returned)"
        )
    if kept is None:
        kept = np.zeros((len(triangles), 2), dtype=np.int32)
    return points.astype(np.float32), mapped.astype(np.int32), front[alive], back[alive], kept[alive]


# --------------------------------------------------------------------------- #
# 5. split                                                                     #
# --------------------------------------------------------------------------- #


def split(
    vertices: np.ndarray, triangles: np.ndarray, front: np.ndarray, back: np.ndarray,
    names: list[str], debris_mm3: float, kept: np.ndarray | None = None,
) -> tuple[dict[str, np.ndarray], dict[str, dict[str, Any]]]:
    """Each structure's closed triangle list on the global vertex set.

    Alongside the faces, what became of each structure's minor components: the
    pieces step 2 kept (recognised by the kept id their faces carry, and never
    dropped), the pieces decimation separated at a pinch (kept if at or above
    the debris size), and the slivers under it that decimation left (dropped).
    """
    if kept is None:
        kept = np.zeros((len(triangles), 2), dtype=np.int32)
    out: dict[str, np.ndarray] = {}
    record: dict[str, dict[str, Any]] = {}
    for index, name in enumerate(names):
        fronts, backs = front == index, back == index
        faces = np.vstack([triangles[fronts], triangles[backs][:, ::-1]])
        mine = np.concatenate([kept[fronts, 0], kept[backs, 1]])
        lowest = np.argmin(faces, axis=1)
        rolled = np.where((lowest == 0)[:, None], faces,
                          np.where((lowest == 1)[:, None], faces[:, [1, 2, 0]], faces[:, [2, 0, 1]]))
        _unique, first = np.unique(rolled, axis=0, return_index=True)
        order = np.sort(first)
        faces, mine = faces[order], mine[order]
        if not len(faces):
            raise SystemExit(f"{name} has no surface left after the debris rule; refusing to write an empty structure")
        labels = _components(faces)
        sizes = np.bincount(labels)
        main = int(np.argmax(sizes))
        keep = np.ones(len(faces), dtype=bool)
        # Which kept piece, if any, each minor component belongs to, and its volume.
        owner: dict[int, int] = {}
        volume: dict[int, float] = {}
        for component in range(len(sizes)):
            if component == main:
                continue
            member = labels == component
            volume[component] = signed_volume_mm3(vertices, faces[member])
            owner[component] = int(mine[member].max())
        # A kept piece that decimation pinched apart is its largest fragment; the
        # rest are decimation's slivers like any other.
        largest: dict[int, int] = {}
        for component, piece in owner.items():
            if piece and (piece not in largest or abs(volume[component]) > abs(volume[largest[piece]])):
                largest[piece] = component
        shipped: dict[int, float] = {}
        separated: list[float] = []
        slivers = 0
        for component, piece in owner.items():
            if piece and largest[piece] == component:
                shipped[piece] = round(volume[component], 2)
            elif abs(volume[component]) < debris_mm3:
                keep[labels == component] = False
                slivers += 1
            else:
                separated.append(round(volume[component], 2))
        out[name] = faces[keep]
        record[name] = {
            "kept_shipped_mm3_by_id": shipped,
            "separated_by_decimation_mm3": separated,
            "slivers_dropped_after_decimation": slivers,
        }
    return out, record


# --------------------------------------------------------------------------- #
# the whole thing                                                              #
# --------------------------------------------------------------------------- #


def refine(
    names: list[str],
    vertex_sets: list[np.ndarray],
    quad_sets: list[np.ndarray],
    rotation: np.ndarray,
    *,
    log: Log = print,
    debris_mm3: float = DEBRIS_MM3,
    isotropic: int = ISOTROPIC_ITERATIONS,
    slice_axis: int = SLICE_AXIS_ITERATIONS,
    target_faces: int = TARGET_FACES,
) -> Refined:
    """Weld, clean, smooth, decimate and split the eighteen label surfaces."""
    vertices, quads = weld(vertex_sets, quad_sets)
    log(f"welded {len(vertices):,} global vertices from {sum(len(v) for v in vertex_sets):,}", flush=True)
    del vertex_sets, quad_sets
    gc.collect()

    face_quads, front, back, debris, shared, kept = assemble(names, vertices, quads, debris_mm3, log)
    del quads
    triangles, tri_front, tri_back, tri_kept = triangulate(vertices, face_quads, front, back, kept)
    partition = {"quads": int(len(face_quads)), "shared_quads": shared, "triangles": int(len(triangles))}
    del face_quads, front, back, kept
    triangles = triangles.astype(np.int32)
    tri_front = tri_front.astype(np.int8)
    tri_back = tri_back.astype(np.int8)
    gc.collect()
    log(f"partition: {partition['quads']:,} quads, {shared:,} shared by two structures, "
        f"{partition['triangles']:,} triangles", flush=True)

    smoothed = taubin(vertices, triangles, isotropic, slice_axis, rotation)
    used = np.zeros(len(vertices), dtype=bool)
    used[np.unique(triangles)] = True
    moved = np.linalg.norm(smoothed[used].astype(np.float64) - vertices[used].astype(np.float64), axis=1)
    movement = {
        "median_mm": round(float(np.median(moved)), 3),
        "p99_mm": round(float(np.percentile(moved, 99)), 3),
        "max_mm": round(float(moved.max()), 3),
    }
    del vertices, moved, used
    gc.collect()
    log(f"smoothed {isotropic} isotropic + {slice_axis} slice-axis iterations: vertices moved "
        f"median {movement['median_mm']} mm, p99 {movement['p99_mm']} mm, max {movement['max_mm']} mm",
        flush=True)

    referenced = np.unique(triangles)
    compact = np.full(len(smoothed), -1, dtype=np.int64)
    compact[referenced] = np.arange(len(referenced))
    smoothed, triangles = smoothed[referenced], compact[triangles].astype(np.int32)
    del referenced, compact
    gc.collect()
    before = int(len(triangles))
    smoothed, triangles, tri_front, tri_back, tri_kept = decimate(
        smoothed, triangles, tri_front, tri_back, target_faces, tri_kept,
    )
    decimation = {"target_faces": target_faces, "faces_before": before, "faces_after": int(len(triangles)),
                  "vertices_after": int(len(smoothed))}
    log(f"decimated {before:,} -> {len(triangles):,} labelled faces on {len(smoothed):,} vertices", flush=True)

    parts, fate = split(smoothed, triangles, tri_front, tri_back, names, debris_mm3, tri_kept)
    surfaces: list[Surface] = []
    topology: dict[str, dict[str, Any]] = {}
    per_structure: dict[str, Any] = {}
    for name in names:
        faces = parts[name]
        referenced = np.unique(faces)
        compact = np.full(len(smoothed), -1, dtype=np.int64)
        compact[referenced] = np.arange(len(referenced))
        surface = Surface(
            name=name,
            vertices=np.ascontiguousarray(smoothed[referenced], dtype=np.float32),
            faces=np.ascontiguousarray(compact[faces], dtype=np.int32),
        )
        measured = measure(surface)
        topology[name] = {
            "watertight": bool(measured["watertight"]),
            "components": int(measured["components"]),
            "boundary_edges": int(measured["boundary_edges"]),
            "nonmanifold_edges": int(measured["nonmanifold_edges"]),
        }
        kept = [
            {**piece, "shipped_mm3": fate[name]["kept_shipped_mm3_by_id"].get(piece["id"])}
            for piece in debris[name]["kept_minor_components"]
        ]
        per_structure[name] = {
            "triangles": int(len(faces)),
            "volume_ml": round(signed_volume_mm3(smoothed, faces) / 1000.0, 2),
            **{key: value for key, value in debris[name].items() if key != "kept_minor_components"},
            "kept_minor_components": kept,
            "separated_by_decimation_mm3": fate[name]["separated_by_decimation_mm3"],
            "slivers_dropped_after_decimation": fate[name]["slivers_dropped_after_decimation"],
        }
        surfaces.append(surface)
        log(f"  {name:<24} {len(faces):>8,} triangles, {topology[name]['components']:>3} component(s), "
            f"{topology[name]['boundary_edges']} boundary, {topology[name]['nonmanifold_edges']:>5} "
            f"non-manifold, {per_structure[name]['volume_ml']} mL", flush=True)
    report = {
        "debris_mm3": debris_mm3,
        "smoothing": {"lambda": TAUBIN_LAMBDA, "mu": TAUBIN_MU, "isotropic_iterations": isotropic,
                      "slice_axis_iterations": slice_axis, **movement},
        "partition": partition,
        "decimation": decimation,
        "structures": per_structure,
        "triangles": int(sum(len(parts[name]) for name in names)),
    }
    return Refined(surfaces=surfaces, topology=topology, report=report)
