/**
 * The view band's data: family tabs, and the chips under the selected one.
 *
 * `UI_DESIGN.2026-08-23` section 2 replaces the 21-item native `authoring-slot`
 * droplist with a horizontal band. A droplist is a good control for a list you
 * pick from once; it is a poor one for a WORK LIST, which is what these are —
 * an author moves between them constantly, and a collapsed control shows one of
 * twenty-one items and hides which of the others are done.
 *
 * ## What a chip has to be able to say
 *
 * Four states, and the band has to distinguish all four without a legend:
 *
 * * **authored** — the pack carries this view. Opening it is opening pack
 *   content, on its own sweep, under its own name.
 * * **local** — the author has a browser-local working definition saved over,
 *   or into, this slot. The pack is unchanged; the chip says the pose is the
 *   author's.
 * * **empty and open** — nothing placed yet. A place to work.
 * * **empty and blocked** — measured as not buildable on this substrate, with
 *   the measurement on the chip. Dashed and still THERE: a view that cannot be
 *   built is still part of the canon, and hiding it would turn a fact about the
 *   geometry into a gap in the app.
 *
 * Empty is a COLOUR, never a lock *(owner decision, 2026-08-23)*. Both empty
 * states are greyed and both are enterable, because the slot with nothing in it
 * is the one an author opens in order to put something there. That holds for
 * the blocked seven too, for the reason `canonBand` already gives: a pose
 * placed into a blocked slot is a statement about the substrate that outranks
 * the document's.
 *
 * ## Two builders, and the learner one cannot see the canon
 *
 * `src/authoring/*` may not reach the learner bundle — `check-authoring-absent`
 * asserts that against the built output — so the canon-driven builder lives
 * under `authoring/` and this module holds the shape plus the builder that
 * needs nothing but the pack. That is not only a gating convenience: a learner
 * has no use for nineteen slots of which seven cannot be built and six are
 * empty. The pack's own views are the whole of what a learner can open.
 */
import type { Pack } from '../schema/packV0.ts';

/** One chip. */
export interface BandView {
  /** Stable across renders and unique within the band; also the test id suffix. */
  key: string;
  family: string;
  /** `B1`, or empty for a view whose id carries no canon code. */
  code: string;
  /** The chip's label, without the family word the tab already carries. */
  label: string;
  /** The whole name, for the hover card and the caption. */
  name: string;
  /** Index into `pack.views`, when the pack authored this view. */
  viewIndex: number | null;
  /** The authoring slot this chip stands for, when there is one. */
  slotId: string | null;
  /** A browser-local working definition is saved for it. */
  local: boolean;
  /** Nothing to open. */
  empty: boolean;
  /** Why it is empty, measured where the measurement exists. */
  reason: { short: string; full: string } | null;
}

export interface BandFamily {
  id: string;
  /** What the letter means, for the tab's hover card. */
  label: string;
  views: BandView[];
}

/**
 * The canon code a `view_id` carries, or the empty string.
 *
 * Pack ids are slugs and the canon's are `b1-apical-four-chamber` shaped, so the
 * leading letter-and-digit is the code. Deliberately narrow: an id that does not
 * match gets no code rather than a guessed one, and `ingest-reference-pose` is
 * exactly such an id.
 */
export function canonCode(viewId: string): string {
  const match = /^([a-f])(\d+)-/.exec(viewId);
  return match === null ? '' : `${match[1].toUpperCase()}${match[2]}`;
}

/** A pack view's name without the review state the caption already carries. */
export function chipLabel(name: string): string {
  return name.replace(/\s*\(draft\)\s*$/i, '').trim();
}

/**
 * The band a LEARNER sees: the pack's own views, grouped by their own family.
 *
 * No canon, no empty slots and no blocked ones. Every chip here opens
 * something, which is the only kind of chip a learner has any use for.
 */
export function packBand(pack: Pack): BandFamily[] {
  const families = new Map<string, BandFamily>();
  pack.views.forEach((view, viewIndex) => {
    const family = families.get(view.family) ?? { id: view.family, label: view.family, views: [] };
    family.views.push({
      key: view.view_id,
      family: view.family,
      code: canonCode(view.view_id),
      label: chipLabel(view.name),
      name: view.name,
      viewIndex,
      slotId: null,
      local: false,
      empty: false,
      reason: null,
    });
    families.set(view.family, family);
  });
  return [...families.values()];
}

/** Which family holds a given chip, for opening the band on what is on screen. */
export function familyOf(families: readonly BandFamily[], key: string): string | null {
  for (const family of families) {
    if (family.views.some((view) => view.key === key)) return family.id;
  }
  return null;
}

/** The chip a view index belongs to, or null when nothing on the band opens it. */
export function bandViewAt(
  families: readonly BandFamily[], viewIndex: number,
): BandView | null {
  for (const family of families) {
    const found = family.views.find((view) => view.viewIndex === viewIndex);
    if (found) return found;
  }
  return null;
}
