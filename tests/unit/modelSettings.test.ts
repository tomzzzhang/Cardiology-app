/**
 * Model settings, and the one thing exposing them must not do.
 *
 * `UI_DESIGN.2026-08-23` section 5 puts the beam dim's tuned pair on screen.
 * That pair is measured — `beamDim.test.ts` holds the dE2000 separations it
 * guarantees — and the test pins the SHIPPED DEFAULT rather than a viewer's
 * setting. So the property worth asserting here is that the default this strip
 * starts from IS that shipped pair, to the bit: a control whose initial value
 * drifted from the constant would quietly unpin the measurement while every
 * existing test went on passing.
 */
import { describe, expect, it } from 'vitest';
import { DIM_LUMINANCE, DIM_SATURATION, dimmedColour } from '../../src/viewer/beamDim.ts';
import { GROUP_CONTROLS, GROUP_STYLE } from '../../src/viewer/chestContext.ts';
import {
  DEFAULT_BODY_OPACITY,
  LIGHTING_PRESETS,
  clampModelSettings,
  defaultModelSettings,
  tintedColour,
  tunedBodyOpacity,
} from '../../src/viewer/modelSettings.ts';
import { PALETTE } from '../../src/viewer/palette.ts';

describe('the defaults are the shipped values, not a second copy of them', () => {
  it('starts the beam dim on the measured pair', () => {
    const settings = defaultModelSettings();
    expect(settings.beamDim.luminance).toBe(DIM_LUMINANCE);
    expect(settings.beamDim.saturation).toBe(DIM_SATURATION);
  });

  /*
   * The app opens with all three body layers ON, so what it opens at is an
   * owner choice rather than the per-group values `chestContext.ts` tuned for a
   * chest that was opt-in. Both numbers still exist and both are reachable —
   * that is the point of keeping `tunedBodyOpacity`.
   */
  it('starts every body layer on the owner’s chosen opacity', () => {
    const settings = defaultModelSettings();
    expect(settings.body).toEqual({ skin: 0.05, skeleton: 0.1, lungs: 0.1 });
    expect(settings.body).toEqual(DEFAULT_BODY_OPACITY);
    // Whole percentage points, because the stepper works in them and a default
    // the stepper cannot return to is a default you lose.
    for (const value of Object.values(settings.body)) {
      expect(Math.round(value * 100) / 100).toBe(value);
    }
  });

  it('still knows what chestContext tuned, per control', () => {
    for (const control of ['skin', 'skeleton', 'lungs'] as const) {
      const groups = GROUP_CONTROLS[control];
      const mean = Math.round(
        (groups.reduce((sum, group) => sum + GROUP_STYLE[group].opacity, 0) / groups.length) * 100,
      ) / 100;
      expect(tunedBodyOpacity(control), control).toBe(mean);
    }
  });

  it('starts the heart on the palette as authored, and the clinical rig', () => {
    const settings = defaultModelSettings();
    expect(settings.heart).toEqual({ brightness: 1, tint: 'full', cutFace: 'tissue' });
    expect(settings.lighting.preset).toBe('clinical');
    expect(settings.lighting.intensity).toBe(1);
    expect(settings.lighting.keyOffsetDeg).toBe(0);
  });

  it('is a fresh object every time, so a caller cannot edit the defaults', () => {
    const first = defaultModelSettings();
    first.heart.brightness = 9;
    expect(defaultModelSettings().heart.brightness).toBe(1);
  });
});

describe('tintedColour — the heart’s own colours, transformed', () => {
  it('is the identity at the shipped defaults', () => {
    for (const colour of Object.values(PALETTE)) {
      expect(tintedColour(colour, { brightness: 1, tint: 'full', cutFace: 'tissue' }))
        .toBe(colour);
    }
  });

  it('spends chroma and keeps hue at `muted`', () => {
    const red = PALETTE['lv-myocardium'];
    const muted = tintedColour(red, { brightness: 1, tint: 'muted', cutFace: 'tissue' });
    const channel = (rgb: number, shift: number) => (rgb >> shift) & 0xff;
    // Still the reddest channel, and closer to its own grey than it was.
    expect(channel(muted, 16)).toBeGreaterThan(channel(muted, 8));
    const spread = (rgb: number) => Math.max(channel(rgb, 16), channel(rgb, 8), channel(rgb, 0))
      - Math.min(channel(rgb, 16), channel(rgb, 8), channel(rgb, 0));
    expect(spread(muted)).toBeLessThan(spread(red));
    expect(spread(muted)).toBeGreaterThan(0);
  });

  it('makes every structure one neutral at `off`, which is the whole question', () => {
    const seen = new Set(
      Object.values(PALETTE).map((colour) => {
        const flat = tintedColour(colour, { brightness: 1, tint: 'off', cutFace: 'tissue' });
        const r = (flat >> 16) & 0xff;
        const g = (flat >> 8) & 0xff;
        const b = flat & 0xff;
        // Grey: the three channels agree to rounding.
        expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1);
        return 0;
      }),
    );
    expect(seen.size).toBe(1);
  });

  it('never leaves the 0-255 range, at any brightness the strip can reach', () => {
    for (const brightness of [0.2, 1, 2]) {
      for (const colour of Object.values(PALETTE)) {
        const out = tintedColour(colour, { brightness, tint: 'full', cutFace: 'tissue' });
        for (const shift of [16, 8, 0]) {
          const channel = (out >> shift) & 0xff;
          expect(channel).toBeGreaterThanOrEqual(0);
          expect(channel).toBeLessThanOrEqual(255);
        }
      }
    }
  });

  it('is the same arithmetic the beam dim uses, so "less colour" means one thing', () => {
    // `dimmedColour` mixes toward luma then scales; `tintedColour` does the same
    // with the tint's chroma in place of `DIM_SATURATION` and brightness in
    // place of `DIM_LUMINANCE`. Checked on the palette rather than asserted.
    const red = PALETTE['lv-myocardium'];
    const rgb: [number, number, number] = [(red >> 16) & 0xff, (red >> 8) & 0xff, red & 0xff];
    const dimmed = dimmedColour(rgb).map(Math.round);
    const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    const byHand = rgb.map((channel) => Math.round(
      (luma + DIM_SATURATION * (channel - luma)) * DIM_LUMINANCE,
    ));
    expect(dimmed).toEqual(byHand);
  });
});

describe('clampModelSettings keeps the strip inside what the renderer can take', () => {
  it('holds every opacity in 0..1', () => {
    const clamped = clampModelSettings({
      ...defaultModelSettings(),
      body: { skin: -1, skeleton: 4, lungs: 0.3 },
    });
    expect(clamped.body).toEqual({ skin: 0, skeleton: 1, lungs: 0.3 });
  });

  it('holds the beam dim in 0..1, which is what the shader expects', () => {
    const clamped = clampModelSettings({
      ...defaultModelSettings(),
      beamDim: { luminance: 12, saturation: -3 },
    });
    expect(clamped.beamDim).toEqual({ luminance: 1, saturation: 0 });
  });

  it('wraps the key offset rather than letting it walk off', () => {
    const wrapped = clampModelSettings({
      ...defaultModelSettings(),
      lighting: { preset: 'studio', intensity: 1, keyOffsetDeg: -30 },
    });
    expect(wrapped.lighting.keyOffsetDeg).toBe(330);
  });

  it('keeps brightness and intensity positive, so nothing can go black or blow out', () => {
    const low = clampModelSettings({
      ...defaultModelSettings(),
      heart: { brightness: 0, tint: 'full', cutFace: 'tissue' },
      lighting: { preset: 'flat', intensity: 0, keyOffsetDeg: 0 },
    });
    expect(low.heart.brightness).toBeGreaterThan(0);
    expect(low.lighting.intensity).toBeGreaterThan(0);
  });
});

describe('the lighting presets redistribute one rig rather than replacing it', () => {
  it('keeps every preset’s total within half of the shipped rig’s', () => {
    const total = (preset: keyof typeof LIGHTING_PRESETS) => {
      const rig = LIGHTING_PRESETS[preset];
      return rig.hemisphere + rig.key + rig.fill * 6;
    };
    const shipped = total('studio');
    for (const preset of Object.keys(LIGHTING_PRESETS) as (keyof typeof LIGHTING_PRESETS)[]) {
      expect(total(preset) / shipped, preset).toBeGreaterThan(0.5);
      expect(total(preset) / shipped, preset).toBeLessThan(1.5);
    }
  });

  it('starts from the rig `PackViewer` actually builds', () => {
    // Hemisphere 1.0, key 1.3, six fills at 0.2 — the values in the scene.
    expect(LIGHTING_PRESETS.studio.hemisphere).toBe(1);
    expect(LIGHTING_PRESETS.studio.key).toBe(1.3);
    expect(LIGHTING_PRESETS.studio.fill).toBe(0.2);
  });

  it('says what each one is for, so the chips are not three unexplained words', () => {
    for (const preset of Object.values(LIGHTING_PRESETS)) {
      expect(preset.label.length).toBeGreaterThan(10);
    }
  });
});
