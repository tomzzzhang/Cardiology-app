/**
 * The structure list's five sets, against the packs on disk.
 *
 * The thing this exists to stop is the one the design names: a vessel's inlet
 * and its border are ONE opening seen twice, and in an alphabetical column they
 * sat eleven rows apart and could be shown and hidden independently. So the
 * property that matters is not "there are five groups" — it is that no pack,
 * present or future, can produce a grouping in which a pair is split, a
 * structure is dropped, or a swatch disagrees with the heading above it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validatePack } from '../../src/schema/validate.ts';
import type { Pack } from '../../src/schema/packV0.ts';
import { groupStructures, groupedCount, vesselStem } from '../../src/ui/structureGroups.ts';
import { PALETTE, structureColour } from '../../src/viewer/palette.ts';
import { structureCount } from '../../src/viewer/visibility.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function pack(id: string): Pack {
  const raw: unknown = JSON.parse(
    readFileSync(join(repoRoot, 'public', 'packs', id, 'pack.json'), 'utf8'),
  );
  const result = validatePack(raw);
  if (!result.ok) throw new Error(`${id} does not validate`);
  return result.pack;
}

function everyPackId(): string[] {
  return readdirSync(join(repoRoot, 'public', 'packs'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

describe('vesselStem — which structures are two halves of one thing', () => {
  it('pairs an inlet with its border by the stem they share', () => {
    expect(vesselStem('superior-vena-cava-inlet'))
      .toEqual({ stem: 'superior-vena-cava', part: 'inlet' });
    expect(vesselStem('superior-vena-cava-border'))
      .toEqual({ stem: 'superior-vena-cava', part: 'border' });
  });

  it('says nothing about a structure that is not half of anything', () => {
    expect(vesselStem('lv-myocardium')).toBeNull();
    expect(vesselStem('aortic-valve-ring')).toBeNull();
    expect(vesselStem('aortic-wall')).toBeNull();
  });
});

describe('the five sets, on normal-rodero', () => {
  const groups = groupStructures(pack('normal-rodero'));

  it('is the design’s five, in the design’s order', () => {
    expect(groups.map((group) => group.label)).toEqual([
      'Myocardium', 'Valve rings', 'Great vessel walls',
      'Right atrial inlets', 'Left atrial inlets',
    ]);
  });

  it('counts what the design counts', () => {
    expect(groups.map((group) => group.count)).toEqual([4, 4, 2, 4, 10]);
    expect(groupedCount(groups)).toBe(structureCount(pack('normal-rodero')));
  });

  it('puts each vessel’s two halves on ONE row, as two chips', () => {
    const inlets = groups.filter((group) => group.label.endsWith('inlets'));
    for (const group of inlets) {
      for (const row of group.rows) {
        expect(row.ids, row.key).toHaveLength(2);
        expect(row.chips.map((chip) => chip.part), row.key).toEqual(['inlet', 'border']);
        expect(row.chips.map((chip) => chip.label), row.key).toEqual(['in', 'bd']);
      }
    }
    // Two right-atrial vessels and five left-atrial ones.
    expect(inlets[0].rows).toHaveLength(2);
    expect(inlets[1].rows).toHaveLength(5);
  });

  it('labels a vessel row without the half’s own word', () => {
    const right = groups.find((group) => group.label === 'Right atrial inlets')!;
    expect(right.rows.map((row) => row.label).sort())
      .toEqual(['Inferior vena cava', 'Superior vena cava']);
  });

  it('takes each inlet’s colour from the atrium it opens into', () => {
    const right = groups.find((group) => group.label === 'Right atrial inlets')!;
    const left = groups.find((group) => group.label === 'Left atrial inlets')!;
    for (const row of right.rows) expect(row.colour).toBe(PALETTE['ra-myocardium']);
    for (const row of left.rows) expect(row.colour).toBe(PALETTE['la-myocardium']);
  });
});

describe('the grouping cannot lose or split anything, on any pack', () => {
  it('accounts for every drawable structure exactly once', () => {
    for (const id of everyPackId()) {
      const loaded = pack(id);
      const seen = groupStructures(loaded).flatMap((group) => group.rows).flatMap((row) => row.ids);
      const drawable = loaded.meshes.structures
        .filter((structure) => structure.mesh_node !== null)
        .map((structure) => structure.id);
      expect(new Set(seen).size, `${id}: a structure is in two rows`).toBe(seen.length);
      expect([...seen].sort(), id).toEqual([...drawable].sort());
    }
  });

  it('never puts the two halves of one vessel in different rows', () => {
    for (const id of everyPackId()) {
      const rows = groupStructures(pack(id)).flatMap((group) => group.rows);
      const rowOf = new Map<string, string>();
      for (const row of rows) for (const structureId of row.ids) rowOf.set(structureId, row.key);
      for (const structureId of rowOf.keys()) {
        const vessel = vesselStem(structureId);
        if (vessel === null) continue;
        const other = vessel.part === 'inlet'
          ? `${vessel.stem}-border`
          : `${vessel.stem}-inlet`;
        if (!rowOf.has(other)) continue;
        expect(rowOf.get(structureId), `${id} / ${vessel.stem}`).toBe(rowOf.get(other));
      }
    }
  });

  it('gives every row the colour the model draws that structure in', () => {
    for (const id of everyPackId()) {
      const loaded = pack(id);
      const byId = new Map(loaded.meshes.structures.map((structure) => [structure.id, structure]));
      for (const row of groupStructures(loaded).flatMap((group) => group.rows)) {
        const structure = byId.get(row.ids[0])!;
        expect(row.colour, `${id} / ${row.key}`).toBe(structureColour(
          structure.id, structure.blood_pool === true, structure.identified !== false,
        ));
      }
    }
  });

  it('gives a pack it has never seen a group rather than dropping it', () => {
    // BodyParts3D is 86 parts with none of the suffixes this module knows.
    const groups = groupStructures(pack('anatomy-bodyparts3d-heart'));
    expect(groups.length).toBeGreaterThan(0);
    expect(groupedCount(groups)).toBe(structureCount(pack('anatomy-bodyparts3d-heart')));
  });
});

describe('the filter narrows rows, never halves of a row', () => {
  it('keeps a whole vessel or none of it', () => {
    const groups = groupStructures(pack('normal-rodero'), 'vena cava');
    const rows = groups.flatMap((group) => group.rows);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.ids).toHaveLength(2);
  });

  it('drops a group with nothing left in it rather than showing an empty heading', () => {
    const groups = groupStructures(pack('normal-rodero'), 'ventric');
    expect(groups.map((group) => group.label)).toEqual(['Myocardium']);
    expect(groups[0].rows).toHaveLength(2);
  });

  it('matches nothing, and says so by returning nothing', () => {
    expect(groupStructures(pack('normal-rodero'), 'zzzz')).toEqual([]);
  });
});
