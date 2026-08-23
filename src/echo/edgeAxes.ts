/**
 * The two axes that ride the echo image's own edges, as tracks with numbers on
 * them.
 *
 * `UI_DESIGN.2026-08-23` section 4: **every probe axis changes the echo image,
 * so the probe belongs to the echo panel**, and the two axes that turn the
 * plane get sliders on the margin a sector leaves anyway rather than buttons
 * beside the picture. This module is what those sliders are sliding along.
 *
 * ## A track, not a range input's `min` and `max`
 *
 * A track carries four numbers and only one of them is the value:
 *
 * * **the ends**, which are how far the hand may go;
 * * **the band**, which is the range the pack AUTHORED, drawn in blue and
 *   present on the one axis that carries a sweep;
 * * **the saved mark**, drawn as a green tick, which is where the pose the pack
 *   saved actually sits — and which is NOT the middle of the band. B1's tilt
 *   runs -18 to 22 degrees, so its saved pose is 45% of the way along, and C2's
 *   translation starts at its saved level, so its mark is at the very end;
 * * **the value**, which is where the probe is now.
 *
 * Travel continues past the band on purpose. A pose out there is not the saved
 * view and the panel says so; being unable to reach it would be the app
 * pretending the hand cannot move.
 *
 * ## The fan slider carries the sweep, whatever mode the sweep is
 *
 * The design draws the fan slider as a tilt, because the sweep it was drawn
 * against is one. Two of `normal-rodero`'s four sweeps are tilts and one is a
 * TRANSLATION — the parasternal short axis slides base to apex — and a fan
 * slider that only ever fanned would leave that sweep with no control at all
 * once `echo-scrub` is gone. So the slider's meaning is "this view's sweep,
 * extended past its ends", and its unit is the sweep's own unit. Only a view
 * with no sweep at all falls back to a free fan in degrees.
 */
import type { ProbePose, Sweep } from '../schema/packV0.ts';
import { poseAtSweepValue } from './probeFrame.ts';
import { nudgedPose } from '../viewer/freeProbe.ts';

/**
 * How far the aim slider travels either side of the saved pose, in degrees.
 *
 * **Cowork's invention, not a measurement** — `UI_DESIGN.2026-08-23` section 9
 * lists it as open alongside the fan and lift ranges. It is here as one named
 * constant rather than as a number in a component so that answering the
 * question is an edit in one place.
 */
export const AIM_LIMIT_DEG = 30;

/** The same, for a view that carries no sweep for the fan slider to extend. */
export const FAN_LIMIT_DEG = 40;

/**
 * How far past each end of an authored sweep the fan slider still travels, as a
 * fraction of the sweep's own span.
 *
 * Forty per cent each side puts the authored band across the middle 56% of the
 * track, which is what the design draws.
 */
export const SWEEP_OVERTRAVEL = 0.4;

/** One edge slider's geometry, in whatever unit the axis is measured in. */
export interface EdgeTrack {
  min: number;
  max: number;
  /** The authored sweep's own ends, or null on an axis that carries no sweep. */
  band: { from: number; to: number } | null;
  /** Where the pose the pack saved sits on this track. */
  saved: number;
  /** What the numbers are, for the readout. */
  unit: string;
  /** A step fine enough to settle a plane with. */
  step: number;
}

/**
 * The fan slider's track for one view.
 *
 * With a sweep the unit is the sweep's own and the band is its authored range;
 * without one the unit is degrees of free fan and there is no band, because
 * there is nothing authored to draw.
 */
export function fanTrack(sweep: Sweep | undefined): EdgeTrack {
  if (sweep === undefined) {
    return {
      min: -FAN_LIMIT_DEG,
      max: FAN_LIMIT_DEG,
      band: null,
      saved: 0,
      unit: 'deg',
      step: 0.5,
    };
  }
  const { from, to, unit } = sweep.range;
  const span = Math.abs(to - from);
  const overtravel = span * SWEEP_OVERTRAVEL;
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  return {
    min: low - overtravel,
    max: high + overtravel,
    band: { from: low, to: high },
    // The saved pose is the sweep's zero by construction — `poseAtSweepValue`
    // offsets the authored pose by the value, so zero IS the authored pose.
    saved: 0,
    unit,
    step: Math.max(0.05, span / 400),
  };
}

/** The aim slider's track. No pack authors an aim range, so it never has a band. */
export function aimTrack(): EdgeTrack {
  return { min: -AIM_LIMIT_DEG, max: AIM_LIMIT_DEG, band: null, saved: 0, unit: 'deg', step: 0.5 };
}

/** Where a value sits along a track, 0 at `min` and 1 at `max`. */
export function trackFraction(track: EdgeTrack, value: number): number {
  const span = track.max - track.min;
  if (!Number.isFinite(span) || Math.abs(span) < 1e-9) return 0.5;
  return Math.min(1, Math.max(0, (value - track.min) / span));
}

/**
 * How close to the saved pose a drag has to land before it takes it exactly.
 *
 * A DETENT, as a fraction of the whole track. The saved pose is the one
 * position on either axis that is a VIEW, and a pointer cannot reliably hit a
 * one-pixel mark on a 6 px track — so a drag that lands on the green tick gets
 * the tick, and the panel gets its name back instead of sitting a fraction of a
 * degree off it under a withdrawn claim.
 *
 * **Eight tenths of a per cent**, which is four pixels on a 500 px fan track.
 * It was 2.5% — twelve pixels — and that read as a dead zone rather than as a
 * magnet: a slow drag across the middle of the track stopped moving. A detent
 * only has to cover the difference between where a hand aims and where it
 * lands, and four pixels is that difference; anything wider is the control
 * refusing a position somebody chose.
 */
export const TRACK_DETENT_FRACTION = 0.008;

/** The inverse, for a pointer landing somewhere along the track. */
export function trackValue(track: EdgeTrack, fraction: number): number {
  const clamped = Math.min(1, Math.max(0, fraction));
  const saved = trackFraction(track, track.saved);
  if (Math.abs(clamped - saved) <= TRACK_DETENT_FRACTION) return track.saved;
  return track.min + (track.max - track.min) * clamped;
}

/** Whether a fan value is inside the authored band, and so still the saved view. */
export function withinBand(track: EdgeTrack, value: number): boolean {
  if (track.band === null) return value === track.saved;
  return value >= track.band.from && value <= track.band.to;
}

/** The scrub position an in-band fan value corresponds to. */
export function scrubForSweepValue(sweep: Sweep, value: number): number {
  const span = sweep.range.to - sweep.range.from;
  if (!Number.isFinite(span) || Math.abs(span) < 1e-9) return 0;
  return Math.min(1, Math.max(0, (value - sweep.range.from) / span));
}

/** The fan value a scrub position corresponds to. The inverse of the above. */
export function sweepValueForScrub(sweep: Sweep, t: number): number {
  return sweep.range.from + (sweep.range.to - sweep.range.from) * Math.min(1, Math.max(0, t));
}

/**
 * Move a pose ALONG the fan axis by a signed amount of the track's own unit.
 *
 * With a sweep this is the sweep's own motion, so a hand that runs past the
 * authored end keeps doing the thing the sweep was doing. Without one it is a
 * free fan about the probe's lateral axis, which is the motion a sweep would
 * have performed had the view authored one.
 */
export function movedAlongFan(pose: ProbePose, sweep: Sweep | undefined, by: number): ProbePose {
  if (sweep === undefined) return nudgedPose(pose, 'fan', by);
  return poseAtSweepValue(pose, sweep, by);
}
