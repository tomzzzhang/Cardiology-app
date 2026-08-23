/**
 * Temporary starter slots copied from the DRAFT `docs/view_canon.md`, present
 * whether a pack has authored them or not.
 *
 * ## Why the slots exist before the poses do
 *
 * Standard slots used to be derived from a pack's own `views[]`, which meant
 * that a pack with no views had no slots — and those are exactly the packs an
 * author opens the tool to work on. `normal-vhl-heart0102` carries one view and
 * it is the ingest reference pose, so the apical four-chamber the author wanted
 * to place was not offered anywhere. A slot with nothing in it is not an empty
 * gesture: it is a convenient current work list. It is not the platform's
 * definition of completeness, and custom slots remain available.
 *
 * An empty canon slot is not pack content and claims nothing. It holds no pose,
 * `Restore` is dead on it, and saving into it writes an ordinary local slot
 * that leaves for the pack through an export and an ingest like every other.
 *
 * ## Seven of the nineteen cannot be built, and each says why
 *
 * `docs/view_canon.md` records, per view and dated 2026-08-22, exactly what is
 * missing from the substrates in this repository — no abdominal viscera, no
 * descending aorta, no arch, no branch pulmonary artery, no separately tagged
 * pulmonary veins. Those findings were in a document and nowhere on screen, so
 * the view band offered seven slots that look like work waiting to be done and
 * are not. Each blocked view now carries its own measured reason, and the band
 * shows the slot dashed with the reason on it rather than hiding it: a view
 * that cannot be built on THIS substrate is still part of the canon, and it is
 * a fact about the geometry rather than about the app.
 *
 * The reasons are copied from `docs/view_canon.md`, which stays the source. A
 * pack that one day carries the missing anatomy will make one of them wrong,
 * and the honest failure mode is a sentence that has to be updated rather than
 * a slot that silently disappeared.
 *
 * ## No view defines the model's axes, and B1 least of all
 *
 * The apical four-chamber used to be special here: placing it set the model's
 * frame, and the app levelled to the axis its beam implied. That is removed
 * (owner decision, 2026-08-21), and the reason is not that the geometry was
 * wrong — the beam really does run along the cardiac long axis — but that it
 * was answering the wrong question. Where a transducer goes is a fact about an
 * acquisition window. Which way is UP is a fact about a body, and a view cannot
 * be evidence for it.
 *
 * The frame now comes from `body-context/v0`: `+X` patient-left, `+Y`
 * posterior, `+Z` superior, measured from a whole-body reference and bound to a
 * pack by an explicit rigid registration. `Level` means body `+Z` and nothing
 * else. Every row below is an imaging view and only an imaging view.
 *
 * B1 keeps every other role it had, including its relationship to the B2
 * candidates. What it lost is a claim it should never have carried.
 */

/** Why a canon view cannot be built here, short enough to hover and in full. */
export interface CanonBlocker {
  /** One line, for the hover card. */
  short: string;
  /** The measurement, for the chip's own `title`. */
  full: string;
}

export interface CanonView {
  family: string;
  /** The canon's own short code, and the first token of `name`. */
  code: string;
  /** The pack's `view_id`. Matches `views[i].view_id` where a pack authored one. */
  viewId: string;
  name: string;
  /**
   * The chip label, without the family word the family tab already carries.
   *
   * Every family-B view is apical and every family-C view is parasternal, so
   * repeating it on five chips in a row spends the width that distinguishes
   * them. These are the labels the approved design draws.
   */
  short: string;
  /** The measured reason this view is not buildable on the substrates here. */
  blocked: CanonBlocker | null;
}

/** What each family letter means, for the band's tabs. */
export const CANON_FAMILIES: readonly { id: string; label: string }[] = Object.freeze([
  { id: 'A', label: 'Subcostal (subxiphoid)' },
  { id: 'B', label: 'Apical' },
  { id: 'C', label: 'Left parasternal' },
  { id: 'D', label: 'High left parasternal' },
  { id: 'E', label: 'Suprasternal' },
  { id: 'F', label: 'Right parasternal' },
]);

/**
 * The provisional starter taxonomy, in the draft canon's current order.
 *
 * Names are the canon's, shortened only where the canon's own heading carries a
 * parenthetical. `view_id` follows the ids the Rodero pack already uses
 * (`b1-apical-four-chamber`, `c1-parasternal-long-axis`,
 * `c2-parasternal-short-axis`), so an authored view matches its canon slot by
 * id rather than by a name somebody retyped.
 */
export const VIEW_CANON: readonly CanonView[] = Object.freeze([
  {
    family: 'A',
    code: 'A1',
    viewId: 'a1-subcostal-coronal-situs',
    name: 'A1 Subcostal coronal situs',
    short: 'situs',
    blocked: {
      short: 'Abdominal view; both packs here are cardiac-only meshes.',
      full: 'Not encodable on either substrate (measured 2026-08-22). Every structure this '
        + 'view is named for — liver, stomach, IVC, descending aorta — is abdominal, and both '
        + 'packs are cardiac-only meshes while the body-context chests carry skin, ribs, '
        + 'cartilage, sternum, spine, clavicles, lungs and diaphragm and no abdominal viscera '
        + 'at all. There is nothing here to put in the plane.',
    },
  },
  {
    family: 'A',
    code: 'A2',
    viewId: 'a2-subcostal-sagittal-ivc',
    name: 'A2 Subcostal sagittal IVC/DAo',
    short: 'IVC/DAo',
    blocked: {
      short: 'Abdominal, like A1, and there is no IVC and no abdominal aorta.',
      full: 'Not encodable on either substrate (measured 2026-08-22), for the same reason as '
        + 'A1 plus the reason that limits A4: no intrahepatic IVC and no abdominal aorta on '
        + 'either pack.',
    },
  },
  {
    family: 'A',
    code: 'A3',
    viewId: 'a3-subcostal-coronal',
    name: 'A3 Subcostal coronal long axis',
    short: 'coronal',
    blocked: null,
  },
  {
    family: 'A',
    code: 'A4',
    viewId: 'a4-subcostal-sagittal',
    name: 'A4 Subcostal sagittal short axis',
    short: 'sagittal',
    blocked: null,
  },
  {
    family: 'A',
    code: 'A5',
    viewId: 'a5-subcostal-rao',
    name: 'A5 Subcostal right anterior oblique',
    short: 'RAO',
    blocked: null,
  },
  {
    family: 'A',
    code: 'A6',
    viewId: 'a6-subcostal-lao',
    name: 'A6 Subcostal left anterior oblique',
    short: 'LAO',
    blocked: null,
  },

  {
    family: 'B',
    code: 'B1',
    viewId: 'b1-apical-four-chamber',
    name: 'B1 Apical four-chamber',
    short: '4-chamber',
    blocked: null,
  },
  {
    family: 'B',
    code: 'B2',
    viewId: 'b2-apical-five-chamber',
    name: 'B2 Apical five-chamber',
    short: '5-chamber',
    blocked: null,
  },
  {
    family: 'B',
    code: 'B3',
    viewId: 'b3-apical-two-chamber',
    name: 'B3 Apical two-chamber',
    short: '2-chamber',
    blocked: null,
  },
  {
    family: 'B',
    code: 'B4',
    viewId: 'b4-apical-three-chamber',
    name: 'B4 Apical three-chamber',
    short: '3-chamber',
    blocked: null,
  },
  {
    family: 'B',
    code: 'B5',
    viewId: 'b5-apical-rv-focused',
    name: 'B5 Apical RV-focused',
    short: 'RV-focused',
    blocked: null,
  },

  {
    family: 'C',
    code: 'C1',
    viewId: 'c1-parasternal-long-axis',
    name: 'C1 Parasternal long axis',
    short: 'long axis',
    blocked: null,
  },
  {
    family: 'C',
    code: 'C2',
    viewId: 'c2-parasternal-short-axis',
    name: 'C2 Parasternal short axis',
    short: 'short axis',
    blocked: null,
  },

  {
    family: 'D',
    code: 'D1',
    viewId: 'd1-high-parasternal-ductal',
    name: 'D1 High parasternal ductal',
    short: 'ductal',
    blocked: {
      short: 'No descending aorta on either pack, and no ductus.',
      full: 'Not encodable on either substrate (measured 2026-08-22). The view sweeps from the '
        + 'ascending aorta to the DESCENDING aorta, and neither pack has one: in body '
        + 'millimetres normal-rodero’s whole aortic wall spans 53 mm above the valve and '
        + 'the chamber pack’s aortic lumen 54 mm, both ascending stubs with no arch and no '
        + 'descending limb, and there is no ductus. The window is reachable and there is '
        + 'nothing at the far end of it.',
    },
  },
  {
    family: 'D',
    code: 'D2',
    viewId: 'd2-high-parasternal-transverse',
    name: 'D2 High parasternal transverse',
    short: 'transverse',
    blocked: {
      short: 'No branch pulmonary artery to size on either pack.',
      full: 'Not encodable on either substrate (measured 2026-08-22). This view is about branch '
        + 'pulmonary artery calibre and the pulmonary veins. normal-rodero’s pulmonary '
        + 'artery does not cross the midline at all, so it carries no RPA; the chamber '
        + 'pack’s crosses by about 10 mm, which is a stub and not a branch you could size. '
        + 'Neither pack has separately tagged pulmonary veins.',
    },
  },

  {
    family: 'E',
    code: 'E1',
    viewId: 'e1-suprasternal-long-axis',
    name: 'E1 Suprasternal long axis',
    short: 'long axis',
    blocked: {
      short: 'No aortic arch on either pack, and no head or neck branches.',
      full: 'Not encodable on either substrate (measured 2026-08-22). There is no arch to '
        + 'image: both packs stop at an ascending stub — 53 mm of aortic wall on '
        + 'normal-rodero, 54 mm of aortic lumen on the chamber pack, neither turning over — '
        + 'and there are no head and neck branches on either. The suprasternal window itself '
        + 'is defined and searchable; what is missing is the anatomy at the end of it.',
    },
  },
  {
    family: 'E',
    code: 'E2',
    viewId: 'e2-suprasternal-short-axis',
    name: 'E2 Suprasternal short axis',
    short: 'short axis',
    blocked: {
      short: 'Needs SVC, innominate vein, RPA and four pulmonary veins. None present.',
      full: 'Not encodable on either substrate (measured 2026-08-22). It needs the SVC, the '
        + 'innominate vein, the RPA and all four pulmonary veins; neither pack carries any of '
        + 'them separately, and the crab view is four pulmonary veins or it is nothing.',
    },
  },

  {
    family: 'F',
    code: 'F1',
    viewId: 'f1-right-parasternal-bicaval',
    name: 'F1 Right parasternal bicaval',
    short: 'bicaval',
    blocked: null,
  },
  {
    family: 'F',
    code: 'F2',
    viewId: 'f2-right-parasternal-transverse',
    name: 'F2 Right parasternal transverse',
    short: 'transverse',
    blocked: {
      short: 'Needs the right pulmonary artery to place the RUPV below. Absent.',
      full: 'Not encodable on either substrate (measured 2026-08-22). Both structures it names '
        + '— the right upper pulmonary vein and the right pulmonary artery — are absent from '
        + 'both packs. normal-rodero’s fourteen formerly unnamed tagged regions were named '
        + 'on 2026-08-22 and DO include the right superior and inferior pulmonary vein inlets, '
        + 'but not the right pulmonary artery, which this view needs to place the RUPV below.',
    },
  },
]);
