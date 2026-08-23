/**
 * The structure list, in five sets, with each vessel's two halves on ONE row.
 *
 * `UI_DESIGN.2026-08-23` section 6. Twenty-four rows in one alphabetical column
 * put "Left superior pulmonary vein border" eleven rows from "Left superior
 * pulmonary vein inlet", and those two are one opening seen twice. The pair
 * could separate, and did.
 *
 * Three axes, none of them carrying more than it can:
 *
 * * **colour** says which chamber — the inlets take their atrium's own colour,
 *   which `palette.ts` decided when the fourteen tagged regions were named;
 * * **the group** says what kind of thing it is;
 * * **the two chips** say which part, and they cannot separate because they are
 *   one row.
 *
 * ## Derived from the id's shape, not from a list of anatomy
 *
 * The pack declares no hierarchy — `parent` is null on all twenty-four — so the
 * grouping has to come from somewhere. It comes from the SUFFIX of the
 * structure id, which is structural rather than anatomical: `-myocardium`,
 * `-valve-ring`, `-wall`, and the `-inlet`/`-border` pair that shares a stem.
 * The one anatomical question left — which atrium an inlet opens into — is
 * answered by asking the PALETTE, which already hues each inlet to its atrium
 * and is the module that owns that claim. Nothing here decides it a second
 * time, so the swatch and the group can never disagree.
 *
 * A structure whose id fits none of those patterns lands in a final group
 * rather than being dropped. A pack this module has never seen gets a flat list
 * of its own structures, which is what it had before.
 */
import { PALETTE, structureColour } from '../viewer/palette.ts';
import type { Pack } from '../schema/packV0.ts';

/** Which half of a vessel a row's chip stands for. */
export type VesselPart = 'inlet' | 'border';

export interface StructureChip {
  id: string;
  part: VesselPart;
  label: string;
}

export interface StructureRow {
  /** The row's own key: a structure id, or the stem two of them share. */
  key: string;
  label: string;
  colour: number;
  /** Every structure this row stands for. One for most rows, two for a vessel. */
  ids: string[];
  /** The two halves, when this row is a vessel. Empty otherwise. */
  chips: StructureChip[];
}

export interface StructureGroup {
  key: string;
  label: string;
  rows: StructureRow[];
  /** How many structures the group holds, which is not how many rows it has. */
  count: number;
}

const GROUP_LABELS: Record<string, string> = {
  myocardium: 'Myocardium',
  'valve-rings': 'Valve rings',
  'vessel-walls': 'Great vessel walls',
  'ra-inlets': 'Right atrial inlets',
  'la-inlets': 'Left atrial inlets',
  inlets: 'Inlets',
  other: 'Other structures',
};

/** The order the sets appear in, outermost anatomy last. */
const GROUP_ORDER = [
  'myocardium', 'valve-rings', 'vessel-walls', 'ra-inlets', 'la-inlets', 'inlets', 'other',
];

/** The stem an `-inlet` or `-border` id shares with its other half, or null. */
export function vesselStem(id: string): { stem: string; part: VesselPart } | null {
  if (id.endsWith('-inlet')) return { stem: id.slice(0, -'-inlet'.length), part: 'inlet' };
  if (id.endsWith('-border')) return { stem: id.slice(0, -'-border'.length), part: 'border' };
  return null;
}

/** A vessel row's label: the half's own label without the half's own word. */
function stemLabel(label: string, part: VesselPart): string {
  const suffix = part === 'inlet' ? ' inlet' : ' border';
  return label.toLowerCase().endsWith(suffix)
    ? label.slice(0, label.length - suffix.length)
    : label;
}

/**
 * Which group a structure belongs to.
 *
 * The atrium question is asked of the palette rather than of the id, so a pack
 * whose inlets are coloured differently groups differently and the swatch and
 * the heading still agree.
 */
function groupKeyFor(id: string, colour: number): string {
  if (id.endsWith('-myocardium')) return 'myocardium';
  if (id.endsWith('-valve-ring')) return 'valve-rings';
  if (vesselStem(id) !== null) {
    if (colour === PALETTE['ra-myocardium']) return 'ra-inlets';
    if (colour === PALETTE['la-myocardium']) return 'la-inlets';
    return 'inlets';
  }
  if (id.endsWith('-wall')) return 'vessel-walls';
  return 'other';
}

/**
 * Group a pack's drawable structures.
 *
 * Only drawable ones: a group node is a name over its children, and this list
 * is what the model actually contains. `query` narrows by label, on the ROW
 * rather than on the structure, so filtering can never show one half of a
 * vessel and hide the other.
 */
export function groupStructures(pack: Pack, query = ''): StructureGroup[] {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, Map<string, StructureRow>>();

  for (const structure of pack.meshes.structures) {
    if (structure.mesh_node === null) continue;
    const colour = structureColour(
      structure.id, structure.blood_pool === true, structure.identified !== false,
    );
    const key = groupKeyFor(structure.id, colour);
    const rows = groups.get(key) ?? new Map<string, StructureRow>();

    const vessel = vesselStem(structure.id);
    if (vessel === null) {
      rows.set(structure.id, {
        key: structure.id,
        label: structure.display_label,
        colour,
        ids: [structure.id],
        chips: [],
      });
    } else {
      const row = rows.get(vessel.stem) ?? {
        key: vessel.stem,
        label: stemLabel(structure.display_label, vessel.part),
        colour,
        ids: [],
        chips: [],
      };
      row.ids.push(structure.id);
      row.chips.push({
        id: structure.id,
        part: vessel.part,
        label: vessel.part === 'inlet' ? 'in' : 'bd',
      });
      // `in` before `bd`, whatever order the pack lists them in.
      row.chips.sort((a, b) => (a.part === 'inlet' ? -1 : 1) - (b.part === 'inlet' ? -1 : 1));
      rows.set(vessel.stem, row);
    }
    groups.set(key, rows);
  }

  return GROUP_ORDER
    .filter((key) => groups.has(key))
    .map((key) => {
      const rows = [...groups.get(key)!.values()]
        .filter((row) => needle === '' || row.label.toLowerCase().includes(needle));
      return {
        key,
        label: GROUP_LABELS[key] ?? key,
        rows,
        count: rows.reduce((sum, row) => sum + row.ids.length, 0),
      };
    })
    .filter((group) => group.rows.length > 0);
}

/** How many drawable structures a grouping is showing, for the header count. */
export function groupedCount(groups: readonly StructureGroup[]): number {
  return groups.reduce((sum, group) => sum + group.count, 0);
}
