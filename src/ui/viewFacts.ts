/**
 * What the app can say about the pose on screen, and what it cannot.
 *
 * `UI_DESIGN.2026-08-23` section 6 asks the inspector's View tab for "the
 * per-pose measurements `pipeline/acoustic_windows.py` already writes and the
 * UI shows nowhere". Six of the eight are in the pack or measurable at runtime.
 * **Two are not, and they say so rather than being quietly dropped.**
 *
 * The pipeline writes its survey to `evidence/acoustic-windows/<pack>/
 * window-survey.json`, which is repository evidence and is not served: it is
 * not under `public/`, so the running app has no way to fetch it, and a view
 * record in a pack carries no `window` block for it to have been copied into.
 * The window verdict and the MEASURED marker clock live only there. Those two
 * rows render as unavailable with that as the reason, which is the honest state
 * and is the shortest possible description of the work that would fix it.
 *
 * Everything else is derived from the pose that is actually driving the image,
 * free or locked — the same rule the off-skin badge and "Match echo" follow.
 */
import type { Pack, PackView, ProbePose } from '../schema/packV0.ts';
import { headForSector } from '../echo/probeHeads.ts';

export type FactTone = 'plain' | 'good' | 'warn' | 'unavailable';

export interface ViewFact {
  key: string;
  value: string;
  tone: FactTone;
  /** The hover card: why the number is what it is, or why there is no number. */
  hint: string;
}

export interface MeasuredProbe {
  /** Aperture to nearest heart surface, in pack units. Null when unmeasured. */
  standOffMm: number | null;
  /** Aperture to skin, only when it is past the contact tolerance. */
  offSkinMm: number | null;
}

const UNAVAILABLE_HINT =
  'Measured by pipeline/acoustic_windows.py into evidence/, which the app does not serve and no '
  + 'pack view carries.';

/**
 * The facts for one pose.
 *
 * `pose` is what is on screen. `view` is the pack record it came from, when it
 * came from one — a working view placed from the camera has no record, and the
 * rows that would have described one say so.
 */
export function viewFacts(
  pack: Pack,
  view: PackView | undefined,
  pose: ProbePose | null,
  measured: MeasuredProbe,
  offTrack: boolean,
): ViewFact[] {
  const facts: ViewFact[] = [];
  const fan = pose?.fan ?? view?.probe.fan ?? null;
  const units = pack.meshes.units;

  facts.push({
    key: 'window',
    value: 'not carried by the pack',
    tone: 'unavailable',
    hint: UNAVAILABLE_HINT,
  });

  facts.push(view?.placement_landmark
    ? {
      key: 'placement',
      value: view.placement_landmark,
      tone: 'plain',
      hint: 'Where the pack says this transducer stands, in words.',
    }
    : {
      key: 'placement',
      value: pose === null ? 'no probe on screen' : 'placed by hand — not a pack record',
      tone: pose === null ? 'unavailable' : 'warn',
      hint: 'A pose placed in this session has no placement landmark until it is exported '
        + 'and ingested.',
    });

  facts.push(measured.standOffMm === null
    ? {
      key: 'stand-off',
      value: 'not measured',
      tone: 'unavailable',
      hint: 'Measured from the aperture to the nearest heart surface once the model is loaded '
        + 'and a probe is on screen.',
    }
    : {
      key: 'stand-off',
      value: `${measured.standOffMm.toFixed(2)} ${units} skin to heart`,
      tone: measured.standOffMm > 60 ? 'warn' : 'plain',
      hint: 'Aperture to the nearest heart surface. Chest wall plus however far this heart '
        + 'sits off it.',
    });

  facts.push(fan === null
    ? { key: 'range / focus', value: 'no probe on screen', tone: 'unavailable', hint: 'A range needs a pose.' }
    : {
      key: 'range / focus',
      value: `${fan.depth_cm.toFixed(2)} cm / ${fan.focus_cm.toFixed(2)} cm`,
      tone: 'plain',
      hint: 'How deep the sector reaches, and where it is focused.',
    });

  if (fan !== null) {
    const head = headForSector(fan.angle_deg);
    facts.push({
      key: 'fan',
      value: head === null
        ? `${fan.angle_deg.toFixed(0)}° — no head on the ladder`
        : `${fan.angle_deg.toFixed(0)}° ${head.name.toLowerCase()}`,
      tone: head === null ? 'warn' : 'plain',
      hint: head === null
        ? 'This sector width is between rungs of the probe ladder, so no instrument is named.'
        : head.note,
    });
  }

  facts.push(view?.indicator_clock
    ? {
      key: 'marker',
      value: `canon ${view.indicator_clock}, measured not carried`,
      tone: 'unavailable',
      hint: `The canon puts the index marker at ${view.indicator_clock}. What this pose implies `
        + `is ${UNAVAILABLE_HINT.charAt(0).toLowerCase()}${UNAVAILABLE_HINT.slice(1)}`,
    }
    : {
      key: 'marker',
      value: 'no canon clock for this view',
      tone: 'unavailable',
      hint: 'Only a canon view carries an index-marker clock.',
    });

  facts.push(measured.standOffMm === null || fan === null
    ? {
      key: 'near field',
      value: 'not measured',
      tone: 'unavailable',
      hint: 'Needs both a measured stand-off and a sector depth.',
    }
    : (() => {
      const fraction = measured.standOffMm / (fan.depth_cm * 10);
      return {
        key: 'near field',
        value: `${Math.round(fraction * 100)}% of range is stand-off`,
        tone: fraction > 0.25 ? 'warn' : 'plain',
        hint: 'The empty wedge between the transducer and the first tissue, as a share of the '
          + 'sector’s depth.',
      };
    })());

  if (measured.offSkinMm !== null) {
    facts.push({
      key: 'contact',
      value: `${measured.offSkinMm.toFixed(1)} ${units} off the skin`,
      tone: 'warn',
      hint: 'Ultrasound does not cross an air gap. This pose images nothing.',
    });
  }

  facts.push(offTrack
    ? {
      key: 'review',
      value: 'unvetted — moved by you',
      tone: 'warn',
      hint: 'A pose off the saved track has no review state, because nobody reviewed it.',
    }
    : view
      ? {
        key: 'review',
        value: view.provenance.vetted.status,
        tone: view.provenance.vetted.status === 'vetted' ? 'good' : 'warn',
        hint: 'The review state of the pack’s own record for this view.',
      }
      : {
        key: 'review',
        value: 'no pack record',
        tone: 'unavailable',
        hint: 'A pose placed in this session is not a view and has no review state.',
      });

  return facts;
}

/**
 * The Pack tab's rows, so both tabs read the same way.
 *
 * `licenceState` is here rather than beside the picker because the approved
 * design's top bar has room for the pack and its version and not for a second
 * sentence about every pack whose rights are fine. `contracts/app-shell.md`
 * rule 7 is kept by saying it here always AND by chipping the top bar whenever
 * the state is anything but `confirmed`, which is the half that is actionable.
 */
export function packFacts(
  pack: Pack, viewSummary: string, structures: number, licenceState: string,
): ViewFact[] {
  return [
    {
      key: 'pack',
      value: `${pack.meta.display_name} v${pack.meta.pack_version}`,
      tone: 'plain',
      hint: 'Which model is loaded, and which content revision of it.',
    },
    {
      key: 'schema',
      value: `v${pack.meta.schema_version} — validated`,
      tone: 'good',
      hint: 'The pack validated against the schema before anything was drawn.',
    },
    {
      key: 'structures',
      value: String(structures),
      tone: 'plain',
      hint: 'Drawable structures. A group is a name over its children and is not counted.',
    },
    {
      key: 'views',
      value: viewSummary,
      tone: 'plain',
      hint: 'Counted by family: a canon family is a single letter, and the rest name themselves.',
    },
    {
      key: 'licence state',
      value: licenceState,
      tone: licenceState === 'licence confirmed' ? 'good' : 'warn',
      hint: 'Whether the redistribution and modification rights for this pack are settled.',
    },
    {
      key: 'vetting',
      value: pack.provenance.vetted.status,
      tone: pack.provenance.vetted.status === 'vetted' ? 'good' : 'warn',
      hint: 'The review state of the pack as a whole.',
    },
  ];
}
