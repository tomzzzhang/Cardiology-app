/**
 * The view band, against the packs on disk.
 *
 * The band is a work list, and the thing worth pinning is that it says the
 * truth about what has been done: which views the pack actually authored, which
 * canon slots are empty, and which of the empty ones are empty because nothing
 * has been placed rather than because nothing CAN be. Those are three states
 * and they were one word — " — empty" — appended to a droplist option.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validatePack } from '../../src/schema/validate.ts';
import type { Pack } from '../../src/schema/packV0.ts';
import { canonBand } from '../../src/authoring/canonBand.ts';
import { CANON_FAMILIES, VIEW_CANON } from '../../src/authoring/viewCanon.ts';
import { mergeSlots, seedsFromViews } from '../../src/authoring/slots.ts';
import { bandViewAt, canonCode, chipLabel, packBand } from '../../src/ui/viewBand.ts';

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

/** The band as the shell builds it: the canon, seeded from the pack, no overrides. */
function authoringBand(id: string) {
  const loaded = pack(id);
  const seeds = seedsFromViews(loaded.views.map((view) => ({
    name: view.name, view_id: view.view_id, probe: view.probe,
  })));
  return canonBand(
    loaded.views.map((view) => ({ viewId: view.view_id, name: view.name })),
    mergeSlots(seeds, []),
  );
}

describe('the canon itself', () => {
  it('gives every view a code that is its name’s first token', () => {
    for (const view of VIEW_CANON) {
      expect(view.name.startsWith(`${view.code} `), view.viewId).toBe(true);
    }
  });

  it('has a family tab for every family, and no family without views', () => {
    const declared = new Set(CANON_FAMILIES.map((family) => family.id));
    const used = new Set(VIEW_CANON.map((view) => view.family));
    expect([...used].sort()).toEqual([...declared].sort());
  });

  it('gives every blocked view a short reason and a measured one', () => {
    const blocked = VIEW_CANON.filter((view) => view.blocked !== null);
    // Seven of the nineteen, and the number is a fact about the substrates
    // rather than a target: `docs/view_canon.md` records each one.
    expect(blocked).toHaveLength(7);
    for (const view of blocked) {
      // Short enough for a hover card, which caps at 84 characters.
      expect(view.blocked!.short.length, view.viewId).toBeLessThanOrEqual(84);
      // And the full one says WHEN it was measured, because a substrate that
      // gains the missing anatomy makes it wrong.
      expect(view.blocked!.full, view.viewId).toContain('2026-08-22');
      expect(view.blocked!.full.length, view.viewId).toBeGreaterThan(80);
    }
  });

  it('blocks exactly the views no pack in this repository authors', () => {
    const authored = new Set(
      everyPackId().flatMap((id) => pack(id).views.map((view) => view.view_id)),
    );
    for (const view of VIEW_CANON) {
      if (view.blocked === null) continue;
      expect(authored.has(view.viewId), `${view.viewId} is blocked but authored`).toBe(false);
    }
  });
});

describe('the authoring band, on normal-rodero', () => {
  const families = authoringBand('normal-rodero');

  it('carries every canon family plus the pack’s own extras', () => {
    expect(families.map((family) => family.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'X']);
  });

  it('opens the twelve the pack authored and dashes the seven it cannot', () => {
    const chips = families.flatMap((family) => family.views);
    const openable = chips.filter((chip) => !chip.empty);
    // Twelve canon views and the ingest reference pose.
    expect(openable).toHaveLength(13);
    expect(chips.filter((chip) => chip.empty)).toHaveLength(7);
  });

  it('gives every empty chip a reason, and the blocked ones the measured one', () => {
    for (const chip of families.flatMap((family) => family.views)) {
      if (!chip.empty) {
        expect(chip.reason, chip.key).toBeNull();
        continue;
      }
      expect(chip.reason, chip.key).not.toBeNull();
    }
    const e1 = families.flatMap((family) => family.views)
      .find((chip) => chip.key === 'e1-suprasternal-long-axis');
    expect(e1!.reason!.full).toContain('no arch to');
  });

  it('points every openable chip at the right index of views[]', () => {
    const views = pack('normal-rodero').views;
    for (const chip of families.flatMap((family) => family.views)) {
      if (chip.viewIndex === null) {
        expect(chip.empty, chip.key).toBe(true);
        continue;
      }
      expect(views[chip.viewIndex].view_id, chip.key).toBe(chip.key);
    }
  });

  it('finds the chip a view index belongs to', () => {
    const found = bandViewAt(families, 0);
    expect(found?.key).toBe(pack('normal-rodero').views[0].view_id);
  });
});

describe('the authoring band, on every pack in the repository', () => {
  it('never loses a view the pack authored', () => {
    for (const id of everyPackId()) {
      const keys = new Set(authoringBand(id).flatMap((family) => family.views).map((c) => c.key));
      for (const view of pack(id).views) {
        expect(keys.has(view.view_id), `${id} / ${view.view_id}`).toBe(true);
      }
    }
  });

  it('never marks an authored view empty', () => {
    for (const id of everyPackId()) {
      const authored = new Set(pack(id).views.map((view) => view.view_id));
      for (const chip of authoringBand(id).flatMap((family) => family.views)) {
        if (!authored.has(chip.key)) continue;
        expect(chip.empty, `${id} / ${chip.key}`).toBe(false);
      }
    }
  });
});

describe('the learner band is the pack’s own views and nothing else', () => {
  it('offers only what can be opened', () => {
    for (const id of everyPackId()) {
      const chips = packBand(pack(id)).flatMap((family) => family.views);
      expect(chips, id).toHaveLength(pack(id).views.length);
      for (const chip of chips) {
        expect(chip.empty, `${id} / ${chip.key}`).toBe(false);
        expect(chip.viewIndex, `${id} / ${chip.key}`).not.toBeNull();
      }
    }
  });

  it('groups by the family the pack itself declares', () => {
    const families = packBand(pack('normal-rodero'));
    expect(new Set(families.map((family) => family.id)))
      .toEqual(new Set(['A', 'B', 'C', 'F', 'INGEST']));
  });
});

describe('chip labels', () => {
  it('reads the canon code off an id that has one, and nothing off one that does not', () => {
    expect(canonCode('b1-apical-four-chamber')).toBe('B1');
    expect(canonCode('c2-parasternal-short-axis')).toBe('C2');
    expect(canonCode('ingest-reference-pose')).toBe('');
    expect(canonCode('stub-sweep')).toBe('');
  });

  it('drops the review state a pack name carries, because the caption says it', () => {
    expect(chipLabel('Apical four-chamber (draft)')).toBe('Apical four-chamber');
    expect(chipLabel('Ingest reference pose — not a clinical view'))
      .toBe('Ingest reference pose — not a clinical view');
  });
});

/**
 * A chip with no coordinates is greyed THROUGH, and it is still pressable.
 *
 * Two claims that pull in opposite directions and are both required. Greyed,
 * because nothing is stored in it and the chip must not look like the ones that
 * open something. Pressable, because an empty slot is exactly the one an author
 * opens in order to place the first pose for it — withholding the press would
 * make the band a list of finished work rather than a work list.
 *
 * The colour half is a property of the stylesheet, so it is asserted over the
 * source the way the neutral presentation's single definition is: "everything
 * inside an empty chip takes the chip's colour" is a claim about a rule
 * existing, not about any call.
 *
 * The browser suite cannot reach this. It runs the LEARNER build, whose band is
 * `packBand` — the pack's own views, every one of which opens something — so
 * there is no empty chip on screen for it to measure. What follows is the
 * closest thing to a gate this state has, and the rendering itself was checked
 * by hand in the authoring build.
 */
describe('an empty chip is greyed through, and still a place to work', () => {
  const styles = readFileSync(join(repoRoot, 'src', 'styles.css'), 'utf8');
  const band = readFileSync(join(repoRoot, 'src', 'ui', 'ViewBand.tsx'), 'utf8');

  it('is not disabled for being empty — only a running transition disables it', () => {
    /*
     * `inert` is the only thing that reaches either gate, and its definition
     * mentions the transition and the mode refusal and nothing else — so
     * emptiness provably cannot get in through it.
     */
    expect(band).toContain('const inert = disabled || refusal !== null;');
    expect(band).toContain('disabled={inert}');
    expect(band).toContain('onClick={() => { if (!inert) onChooseView(view); }}');
    /*
     * And emptiness reaches neither gate. The old form was
     * `disabled={blocked || disabled}` over `const blocked = view.empty`, which
     * withheld the press from every empty slot — including the six that are
     * simply unplaced and are the ones an author is going there to fill.
     */
    expect(band).not.toMatch(/disabled=\{[^}]*empty/);
    expect(band).not.toMatch(/disabled=\{[^}]*blocked/);
    expect(band).not.toMatch(/if \(![a-zA-Z]*(empty|blocked)/);
    // `data-empty` still reads `view.empty` — that is the STYLING hook, and it
    // is the whole point. What must not happen is emptiness reaching `disabled`
    // or the click guard, which the two patterns above are what check.
    expect(band).toContain("data-empty={view.empty ? 'yes' : 'no'}");
  });

  it('nothing inside it keeps a brighter colour of its own', () => {
    /*
     * The canon CODE was `--muted`, which is brighter than the empty chip's own
     * colour and close to a live chip's — so `A1` read as live on a chip with
     * nothing in it. `inherit` rather than a second constant, so the two cannot
     * drift apart again.
     */
    const rule = /\.vchip\[data-empty='yes'\] \.vchip__code,\s*\.vchip\[data-empty='yes'\] \.vchip__local \{\s*color: inherit;/;
    expect(styles).toMatch(rule);
  });

  it('says so with a colour AND a border, and claims nothing about pressing', () => {
    // Colour alone is a brightness difference on a dark bar; the dashed border
    // is what says "there is nothing here" rather than "this is quieter". And
    // `not-allowed` would be a lie now, so it is gone from this rule.
    const block = /\.vchip\[data-empty='yes'\] \{[^}]*\}/.exec(styles)?.[0] ?? '';
    expect(block).toContain('border-style: dashed');
    expect(block).toMatch(/color: #[0-9a-f]{6}/);
    expect(block).not.toContain('cursor');
  });
});
