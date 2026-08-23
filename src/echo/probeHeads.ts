/**
 * The transducer ladder, on screen.
 *
 * `UI_DESIGN.2026-08-23` section 4, shelf row 2. These are the four heads
 * `pipeline/acoustic_windows.py` already tries, in the order it tries them, and
 * the reason they are a control rather than a fact in a file is that the app
 * currently cannot say which head a view used. The chamber pack's apical
 * three-chamber exists ONLY on the neonatal 45, and nothing on screen says so.
 *
 * A head is a sector WIDTH and a footprint. The width is the only half this app
 * can act on today: the fan angle is a field of the pose, and changing it
 * changes the image. The footprint is what decides whether a head fits between
 * two ribs, which is a question the pipeline answers against real rib geometry
 * and the runtime does not ask. It is carried here anyway, because a head is
 * not only its sector and a control that showed one number would imply it was.
 *
 * The values are the ladder's, copied from the survey the pipeline writes
 * (the `probe_ladder` block of each pack's window survey under `evidence/`). They are
 * not tuning: a phased array's sector width is a property of the instrument.
 */

export interface ProbeHead {
  key: string;
  /** What the shelf chip says. */
  label: string;
  /** What the instrument is, for the hover card. */
  name: string;
  sectorDeg: number;
  footprintMm: number;
  /** The pipeline's first choice, and the one an unannotated pose is assumed to be. */
  isDefault: boolean;
  note: string;
}

export const PROBE_HEADS: readonly ProbeHead[] = Object.freeze([
  {
    key: 'adult-70',
    label: 'Adult 70°',
    name: 'Adult cardiac phased array (S5-1 class)',
    sectorDeg: 70,
    footprintMm: 20,
    isDefault: true,
    note: 'The default. A 20 mm face is the largest of these and the least able to sit inside '
      + 'a narrow interspace, which is why the paediatric heads exist.',
  },
  {
    key: 'paed-90',
    label: 'Paed 90°',
    name: 'Paediatric phased array (S8-3 class)',
    sectorDeg: 90,
    footprintMm: 12,
    isDefault: false,
    note: 'Wide first, because a landmark outside a 70 degree sector is the commoner failure '
      + 'on these substrates.',
  },
  {
    key: 'paed-60',
    label: 'Paed 60°',
    name: 'Paediatric phased array (S8-3 class)',
    sectorDeg: 60,
    footprintMm: 12,
    isDefault: false,
    note: 'The same 12 mm face, narrowed, for an interspace the wide sector cannot clear.',
  },
  {
    key: 'neo-45',
    label: 'Neonatal 45°',
    name: 'Neonatal phased array (S12-4 class)',
    sectorDeg: 45,
    footprintMm: 9,
    isDefault: false,
    note: 'The narrowest sector on the smallest face: the deep-and-narrow setting, for a window '
      + 'that nothing wider gets through.',
  },
]);

/**
 * Which head a pose's fan angle corresponds to, or null when it matches none.
 *
 * **Null is the common and honest answer.** No pack records which head a view
 * was placed with, and several authored fan angles — `normal-rodero`'s B1 is
 * 80 degrees — sit between two rungs of the ladder, because the pipeline
 * widened the sector to contain the model rather than choosing an instrument.
 * Reporting the nearest rung would be inventing a provenance record. The chip
 * row shows no selection in that case and the View tab says the angle without
 * naming a head.
 */
export function headForSector(sectorDeg: number, toleranceDeg = 0.51): ProbeHead | null {
  return PROBE_HEADS.find((head) => Math.abs(head.sectorDeg - sectorDeg) <= toleranceDeg) ?? null;
}

/** The default rung, which is what the pipeline reaches for first. */
export function defaultHead(): ProbeHead {
  return PROBE_HEADS.find((head) => head.isDefault) ?? PROBE_HEADS[0];
}
