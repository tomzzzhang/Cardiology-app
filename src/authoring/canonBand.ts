/**
 * The view band an AUTHOR sees: the whole canon, plus whatever else the pack or
 * the author has.
 *
 * The authoring band is a work list, so it shows the work that has not been
 * done as well as the work that has — the nineteen canon slots whether or not
 * this pack has authored them, the views a pack carries that the canon does not
 * list (every pack's ingest reference pose), and the author's own saved working
 * views. That is the same set `slots.ts` already merges for the droplist this
 * replaces; what is new is that the band can show state on each of them instead
 * of appending " — empty" to a string.
 *
 * Seven of the nineteen carry a MEASURED reason they cannot be built here, from
 * `viewCanon.ts`. They stay on the band, dashed, with the measurement on them —
 * and enterable *(owner decision, 2026-08-23)*, on the same footing as the
 * `reason` rule below: the document says what could not be built, and an author
 * who places a pose anyway has said otherwise.
 *
 * This module is under `src/authoring/` because it imports the canon, and
 * `scripts/check-authoring-absent.ts` asserts that nothing under that directory
 * except the flag reaches a learner build. `src/ui/viewBand.ts` holds the shape
 * and the learner's pack-only builder.
 *
 * ## It never sees the `Pack`
 *
 * The same structural guarantee every other module here makes, and
 * `tests/unit/authoringGate.test.ts` enforces it against the source: hold the
 * pack and `views[]` is one property access away, and "nothing in this unit
 * writes `views[]`" stops being a property of the module graph and becomes a
 * promise about the code. It is handed the reduced shape it actually needs —
 * an id and a name per authored view, in the pack's own order — exactly as
 * `seedsFromViews` is.
 */
import type { BandFamily, BandView } from '../ui/viewBand.ts';
import { canonCode, chipLabel } from '../ui/viewBand.ts';
import { CANON_FAMILIES, VIEW_CANON } from './viewCanon.ts';
import { standardSlotId, type Slot } from './slots.ts';

/** The family the author's own working views and any orphans live under. */
const WORKING_FAMILY = 'W';

/** Views a pack carries that the canon does not list get their own family tab. */
const OTHER_FAMILY = 'X';

/** One authored view, reduced to what a band chip needs. Never a `PackView`. */
export interface BandSeed {
  viewId: string;
  name: string;
}

/**
 * Build the authoring band.
 *
 * `slots` is what `mergeSlots` already produced, so "is there a local override"
 * and "is there an authored pose" are answered by the module that owns those
 * questions rather than re-derived here. `authored` is the pack's own views in
 * the pack's own order, so an index into it is an index into `views[]` — which
 * is what the shell needs back to open one.
 */
export function canonBand(
  authored: readonly BandSeed[], slots: readonly Slot[],
): BandFamily[] {
  const indexOf = new Map(authored.map((seed, index) => [seed.viewId, index]));
  const bySlotId = new Map(slots.map((slot) => [slot.slotId, slot]));

  const families: BandFamily[] = CANON_FAMILIES.map((family) => ({
    id: family.id,
    label: family.label,
    views: VIEW_CANON.filter((view) => view.family === family.id).map((view): BandView => {
      const slot = bySlotId.get(standardSlotId(view.viewId)) ?? null;
      const pose = slot?.pose ?? null;
      return {
        key: view.viewId,
        family: view.family,
        code: view.code,
        label: view.short,
        name: view.name,
        viewIndex: indexOf.get(view.viewId) ?? null,
        slotId: standardSlotId(view.viewId),
        local: slot?.saved !== null && slot?.saved !== undefined,
        empty: pose === null,
        /*
         * The measured reason wins over "not placed yet" only while the slot is
         * genuinely empty. An author who places a pose into a blocked slot
         * anyway has made a statement about the substrate that outranks the
         * document's, and the chip stops arguing with them.
         */
        reason: pose !== null
          ? null
          : view.blocked ?? {
            short: 'Not placed on this pack yet.',
            full: 'This canon view has no pose on this pack. Place the probe and save it.',
          },
      };
    }),
  }));

  /* Everything the pack authored that the canon does not list. */
  const canonIds = new Set(VIEW_CANON.map((view) => view.viewId));
  const others: BandView[] = authored
    .map((seed, viewIndex) => ({ seed, viewIndex }))
    .filter(({ seed }) => !canonIds.has(seed.viewId))
    .map(({ seed, viewIndex }): BandView => {
      const slot = bySlotId.get(standardSlotId(seed.viewId)) ?? null;
      return {
        key: seed.viewId,
        family: OTHER_FAMILY,
        code: canonCode(seed.viewId),
        label: chipLabel(seed.name),
        name: seed.name,
        viewIndex,
        slotId: standardSlotId(seed.viewId),
        local: slot?.saved !== null && slot?.saved !== undefined,
        empty: false,
        reason: null,
      };
    });
  if (others.length > 0) {
    families.push({ id: OTHER_FAMILY, label: 'In this pack, outside the canon', views: others });
  }

  /*
   * The author's own, and the orphans.
   *
   * Orphans are stored under an id nothing here matches any more. They are
   * counted in the total and they go into the export, so a row that showed
   * nowhere would be a pose leaving in a file that no screen ever admitted to
   * holding — the same argument `slots.ts` makes for keeping them in the
   * droplist.
   */
  const working: BandView[] = slots
    .filter((slot) => slot.kind === 'custom' || slot.kind === 'orphan')
    .map((slot): BandView => ({
      key: slot.slotId,
      family: WORKING_FAMILY,
      code: slot.kind === 'orphan' ? 'orphan' : '',
      label: slot.label,
      name: slot.kind === 'orphan'
        ? `${slot.label} — stored under an id this build no longer uses`
        : slot.label,
      viewIndex: null,
      slotId: slot.slotId,
      local: true,
      empty: slot.pose === null,
      reason: null,
    }));
  if (working.length > 0) {
    families.push({ id: WORKING_FAMILY, label: 'Working views (yours)', views: working });
  }

  return families;
}
