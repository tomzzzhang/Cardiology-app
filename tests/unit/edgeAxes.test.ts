/**
 * The two edge sliders, as tracks with numbers on them.
 *
 * The design draws the fan slider against a TILT sweep, because the sweep it
 * was drawn against is one. Two of `normal-rodero`'s four sweeps are tilts and
 * one is a translation, and the slider has to carry all of them — otherwise the
 * parasternal short axis loses its only control the moment `echo-scrub` goes.
 * So most of what is worth pinning here is that a track built from a sweep
 * agrees with `poseAtSweepValue`, whatever mode that sweep is.
 */
import { describe, expect, it } from 'vitest';
import type { ProbePose, Sweep } from '../../src/schema/packV0.ts';
import { poseAt, poseAtSweepValue } from '../../src/echo/probeFrame.ts';
import {
  AIM_LIMIT_DEG,
  FAN_LIMIT_DEG,
  SWEEP_OVERTRAVEL,
  aimTrack,
  fanTrack,
  movedAlongFan,
  scrubForSweepValue,
  sweepValueForScrub,
  TRACK_DETENT_FRACTION,
  trackFraction,
  trackValue,
  withinBand,
} from '../../src/echo/edgeAxes.ts';
import { hasLeftTrack } from '../../src/viewer/freeProbe.ts';

function probe(overrides: Partial<ProbePose> = {}): ProbePose {
  return {
    origin: [0, 0, 100],
    beam_axis: [0, 0, -1],
    lateral_axis: [1, 0, 0],
    fan: { angle_deg: 90, depth_cm: 12, focus_cm: 5 },
    display: { vertex: 'down', flip_lr: false, marker_side: 'right' },
    ...overrides,
  } as ProbePose;
}

/** B1's own range: asymmetric, so the saved pose is not the middle of it. */
const B1: Sweep = {
  mode: 'tilt',
  axis: { direction: [1, 0, 0] },
  range: { from: -18, to: 22, unit: 'deg' },
  interpolation: 'slerp',
} as Sweep;

/** C2's own range: a translation that STARTS at the authored level. */
const C2: Sweep = {
  mode: 'translate',
  axis: { direction: [0, 1, 0] },
  range: { from: 0, to: 79.7, unit: 'mm' },
  interpolation: 'lerp',
} as Sweep;

describe('fanTrack — a track carries four numbers and only one is the value', () => {
  it('draws the band at the authored range, in the sweep’s own unit', () => {
    const track = fanTrack(B1);
    expect(track.band).toEqual({ from: -18, to: 22 });
    expect(track.unit).toBe('deg');
  });

  it('travels past the band, because a real hand is not stopped there', () => {
    const track = fanTrack(B1);
    const overtravel = 40 * SWEEP_OVERTRAVEL;
    expect(track.min).toBeCloseTo(-18 - overtravel, 9);
    expect(track.max).toBeCloseTo(22 + overtravel, 9);
    expect(withinBand(track, -18 - 1)).toBe(false);
    expect(withinBand(track, 22 + 1)).toBe(false);
    expect(withinBand(track, 0)).toBe(true);
  });

  it('marks the SAVED POSE, which is the sweep’s zero and not the band’s middle', () => {
    // `poseAtSweepValue` offsets the authored pose by the value, so zero is it.
    expect(fanTrack(B1).saved).toBe(0);
    expect(fanTrack(C2).saved).toBe(0);
    // On B1 that is 45% of the band and on C2 it is the very start of it.
    expect(trackFraction(
      { ...fanTrack(B1), min: -18, max: 22 }, 0,
    )).toBeCloseTo(0.45, 9);
    expect(trackFraction({ ...fanTrack(C2), min: 0, max: 79.7 }, 0)).toBe(0);
  });

  it('falls back to a free fan in degrees for a view with no sweep', () => {
    const track = fanTrack(undefined);
    expect(track.band).toBeNull();
    expect(track.unit).toBe('deg');
    expect(track.min).toBe(-FAN_LIMIT_DEG);
    expect(track.max).toBe(FAN_LIMIT_DEG);
  });

  it('handles a reversed range without inverting the track', () => {
    const backwards = { ...B1, range: { from: 22, to: -18, unit: 'deg' } } as Sweep;
    const track = fanTrack(backwards);
    expect(track.min).toBeLessThan(track.max);
    expect(track.band).toEqual({ from: -18, to: 22 });
  });
});

describe('aimTrack — no pack authors an aim range, so it never has a band', () => {
  it('is symmetric about the saved pose', () => {
    const track = aimTrack();
    expect(track.band).toBeNull();
    expect(track.saved).toBe(0);
    expect(track.min).toBe(-AIM_LIMIT_DEG);
    expect(track.max).toBe(AIM_LIMIT_DEG);
  });
});

describe('trackFraction and trackValue are inverses, and both clamp', () => {
  it('round-trips every position that is not inside the detent', () => {
    for (const track of [fanTrack(B1), fanTrack(C2), fanTrack(undefined), aimTrack()]) {
      const saved = trackFraction(track, track.saved);
      for (let i = 0; i <= 100; i += 1) {
        const fraction = i / 100;
        if (Math.abs(fraction - saved) <= TRACK_DETENT_FRACTION) continue;
        expect(trackFraction(track, trackValue(track, fraction))).toBeCloseTo(fraction, 9);
      }
    }
  });

  /*
   * The saved pose is the one position on either axis that is a VIEW, and a
   * pointer cannot reliably hit a one-pixel mark on a 6 px track. A drag that
   * lands on the green tick takes the tick exactly, so the panel gets its name
   * back rather than sitting a fraction of a degree off it under a withdrawn
   * claim.
   *
   * It has to be SMALL. A detent only covers the difference between where a
   * hand aims and where it lands; anything wider is the control refusing a
   * position somebody chose, and at 2.5% it read as a dead zone in the middle
   * of the track rather than as a magnet at one point on it.
   */
  it('is narrow enough not to read as a dead zone', () => {
    // Four pixels on a 500 px track. Two per cent of the travel is already
    // enough to feel the slider stop moving under a slow drag.
    expect(TRACK_DETENT_FRACTION).toBeLessThanOrEqual(0.01);
    expect(TRACK_DETENT_FRACTION).toBeGreaterThan(0);
  });

  it('sticks to the saved pose from either side, on every track', () => {
    for (const track of [fanTrack(B1), fanTrack(C2), fanTrack(undefined), aimTrack()]) {
      const saved = trackFraction(track, track.saved);
      for (const offset of [-TRACK_DETENT_FRACTION, -0.002, 0, 0.002, TRACK_DETENT_FRACTION]) {
        const fraction = Math.min(1, Math.max(0, saved + offset));
        if (Math.abs(fraction - saved) > TRACK_DETENT_FRACTION) continue;
        expect(trackValue(track, fraction), `${track.unit} at ${offset}`).toBe(track.saved);
      }
    }
  });

  it('lets go the moment the pointer is past the detent', () => {
    const track = aimTrack();
    const saved = trackFraction(track, track.saved);
    const justOutside = trackValue(track, saved + TRACK_DETENT_FRACTION + 0.01);
    expect(justOutside).not.toBe(track.saved);
    expect(Math.abs(justOutside - track.saved)).toBeLessThan(3);
  });

  it('refuses to report a position outside the track', () => {
    const track = fanTrack(B1);
    expect(trackFraction(track, -1000)).toBe(0);
    expect(trackFraction(track, 1000)).toBe(1);
    expect(trackValue(track, -3)).toBe(track.min);
    expect(trackValue(track, 3)).toBe(track.max);
  });
});

describe('the scrub and the fan value are one number read two ways', () => {
  it('round-trips through the sweep, on both modes', () => {
    for (const sweep of [B1, C2]) {
      for (let i = 0; i <= 10; i += 1) {
        const t = i / 10;
        expect(scrubForSweepValue(sweep, sweepValueForScrub(sweep, t))).toBeCloseTo(t, 9);
      }
    }
  });

  it('agrees with poseAt about which pose a scrub position renders', () => {
    for (const sweep of [B1, C2]) {
      for (let i = 0; i <= 10; i += 1) {
        const t = i / 10;
        const fromScrub = poseAt(probe(), sweep, t);
        const fromValue = poseAtSweepValue(probe(), sweep, sweepValueForScrub(sweep, t));
        expect(hasLeftTrack(fromScrub, fromValue), `${sweep.mode} at ${t}`).toBe(false);
      }
    }
  });
});

describe('movedAlongFan continues the sweep’s own motion past its ends', () => {
  it('is the sweep, inside the band', () => {
    const inside = movedAlongFan(probe(), B1, 10);
    const byScrub = poseAt(probe(), B1, scrubForSweepValue(B1, 10));
    expect(hasLeftTrack(inside, byScrub)).toBe(false);
  });

  it('keeps going past the end, and what it produces is NOT the view', () => {
    const past = movedAlongFan(probe(), B1, 30);
    // Beyond `to`, so no scrub position renders it: `poseAt` clamps at 1.
    expect(hasLeftTrack(past, poseAt(probe(), B1, 1))).toBe(true);
  });

  it('translates rather than turning, on a translate sweep', () => {
    const slid = movedAlongFan(probe(), C2, 100);
    expect(slid.beam_axis).toEqual(probe().beam_axis);
    expect(slid.origin[1]).toBeCloseTo(100, 9);
  });

  it('is a free fan about the lateral axis when there is no sweep', () => {
    const fanned = movedAlongFan(probe(), undefined, 12);
    // A fan turns about the lateral axis, so that axis is what survives.
    expect(fanned.lateral_axis[0]).toBeCloseTo(1, 6);
    expect(fanned.beam_axis).not.toEqual(probe().beam_axis);
  });

  it('composes, so a hand that goes out and comes back arrives', () => {
    const out = movedAlongFan(probe(), B1, 25);
    const back = movedAlongFan(out, B1, -25);
    expect(hasLeftTrack(back, probe())).toBe(false);
  });
});
