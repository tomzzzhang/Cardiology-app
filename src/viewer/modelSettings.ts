/**
 * Properties of the MODELS: set once, and left alone.
 *
 * `UI_DESIGN.2026-08-23` section 5. The distinction that earns this its own
 * strip below the stage is not "advanced" and not "rarely used" — it is a
 * different kind of statement. The controls in the two panel shelves say what
 * is on screen and where it is looked at from: which half the cut removes,
 * whether the chest is drawn, where the probe points. These say what the things
 * on screen are MADE OF. A learner changes the first constantly and the second
 * about once.
 *
 * Three of the four groups were already recorded as work with nowhere to live:
 * the lighting panel from observation 70, the cut-face treatment UI-8 calls the
 * highest-leverage single visual decision in the app, and the structure-tint
 * question in UI-13. The fourth exposes the beam dim's tuned pair.
 *
 * ## Beam dim, and the test that pins it
 *
 * `DIM_LUMINANCE` and `DIM_SATURATION` are a tuned pair, measured in dE2000
 * against the shipped palette and pinned by `tests/unit/beamDim.test.ts`. That
 * test pins the SHIPPED DEFAULT, which is what these two fields are initialised
 * from — exposing a knob does not move the default, and a viewer's session
 * setting is not a claim about what the app ships. The measured guarantee
 * belongs to the default and travels with it; a learner who winds saturation to
 * zero has chosen a greyscale model, which is a choice and not a regression.
 *
 * ## Not camera, not visibility
 *
 * Nothing here moves the camera, and nothing here decides whether something is
 * SHOWN. Skin, skeleton and lungs each have an opacity in this strip and a
 * visibility toggle in the anatomy panel's Body row, and that is deliberate:
 * "how solid is it" and "is it there" are different questions with different
 * answers, and merging them is how an opacity of zero starts meaning off.
 */
import { DIM_LUMINANCE, DIM_SATURATION } from './beamDim.ts';
import { GROUP_CONTROLS, GROUP_STYLE, type ChestControl } from './chestContext.ts';

/** How the heart's own structure colours are treated. */
export type StructureTint = 'full' | 'muted' | 'off';

/** What the stencil cap on a cut face is painted. */
export type CutFace = 'tissue' | 'blood' | 'distinct';

/** Which of the three light rigs is in use. */
export type LightingPreset = 'studio' | 'flat' | 'clinical';

export interface ModelSettings {
  heart: {
    /** A multiplier on every structure's own colour. 1 is the palette as authored. */
    brightness: number;
    tint: StructureTint;
    cutFace: CutFace;
  };
  /** Absolute opacity per body-context control, 0 to 1. */
  body: Record<ChestControl, number>;
  lighting: {
    preset: LightingPreset;
    /** A multiplier on every light in the rig. */
    intensity: number;
    /** How far round the view axis the camera-carried key light is turned. */
    keyOffsetDeg: number;
  };
  beamDim: {
    luminance: number;
    saturation: number;
  };
}

/**
 * The mean of a control's own groups, which is what `chestContext.ts` tunes.
 *
 * A control switches several groups — `skeleton` is ribs, sternum, spine and
 * shoulder — each with its own value within four percentage points of the
 * others. Four points at a quarter opaque is not a difference anybody can see,
 * and one number per control is a control a person can hold in their head.
 *
 * It is no longer what the app STARTS at: see `DEFAULT_BODY_OPACITY`.
 */
export function tunedBodyOpacity(control: ChestControl): number {
  const groups = GROUP_CONTROLS[control];
  const total = groups.reduce((sum, group) => sum + GROUP_STYLE[group].opacity, 0);
  return Math.round((total / groups.length) * 100) / 100;
}

/**
 * What the three body layers START at *(owner decision, 2026-08-23)*.
 *
 * The app now opens with all three ON — the first thing on screen is a whole
 * upright chest — and the values `chestContext.ts` tuned were tuned for a chest
 * that was opt-in and mostly looked at one layer at a time. All three at once
 * at those values is a fog. Skin is the shell you look THROUGH and gets the
 * least; bone and lung are the landmarks a transducer is placed against and get
 * twice that.
 *
 * Display choices, freely reversible, and the `Default` button in the settings
 * strip is what returns to them.
 */
export const DEFAULT_BODY_OPACITY: Readonly<Record<ChestControl, number>> = Object.freeze({
  skin: 0.05,
  skeleton: 0.1,
  lungs: 0.1,
});

/**
 * What the app ships.
 *
 * `clinical` lighting rather than `studio` *(owner decision, 2026-08-23)*: a
 * hard key and weak fills, so a cut face reads by its shading. With three body
 * layers drawn around the heart the ambient-heavy rig had no shadow left to
 * separate them by.
 */
export function defaultModelSettings(): ModelSettings {
  return {
    heart: { brightness: 1, tint: 'full', cutFace: 'tissue' },
    body: { ...DEFAULT_BODY_OPACITY },
    lighting: { preset: 'clinical', intensity: 1, keyOffsetDeg: 0 },
    beamDim: { luminance: DIM_LUMINANCE, saturation: DIM_SATURATION },
  };
}

/**
 * The three rigs, as multipliers on the parts of the one rig that exists.
 *
 * `PackViewer` lights all-directionally: a hemisphere so nothing is ever black,
 * a key riding the camera so the side turned toward you is the lit one, and six
 * axis fills so a surface turned away from both still has form. A preset is a
 * redistribution between those three, not a different rig — which is what keeps
 * the total close to the level the translucent chest was tuned against.
 *
 * * **studio** — what the app has always shipped.
 * * **flat** — nearly all ambient. Form goes; colour and outline stay, which is
 *   what a diagram wants and what a screenshot for a slide wants.
 * * **clinical** — a harder key and weaker fills, so a cut face reads by its
 *   shading rather than by its colour.
 */
export const LIGHTING_PRESETS: Readonly<Record<LightingPreset, {
  hemisphere: number; key: number; fill: number; label: string;
}>> = Object.freeze({
  studio: { hemisphere: 1, key: 1.3, fill: 0.2, label: 'The rig the app ships' },
  flat: { hemisphere: 1.7, key: 0.35, fill: 0.32, label: 'Nearly all ambient — colour, no form' },
  clinical: { hemisphere: 0.65, key: 1.9, fill: 0.1, label: 'A hard key, so shape reads by shading' },
});

/** Clamp a setting the UI could otherwise walk out of range. */
export function clampModelSettings(settings: ModelSettings): ModelSettings {
  const unit = (value: number) => Math.min(1, Math.max(0, value));
  return {
    heart: {
      brightness: Math.min(2, Math.max(0.2, settings.heart.brightness)),
      tint: settings.heart.tint,
      cutFace: settings.heart.cutFace,
    },
    body: {
      skin: unit(settings.body.skin),
      skeleton: unit(settings.body.skeleton),
      lungs: unit(settings.body.lungs),
    },
    lighting: {
      preset: settings.lighting.preset,
      intensity: Math.min(2, Math.max(0.2, settings.lighting.intensity)),
      keyOffsetDeg: ((settings.lighting.keyOffsetDeg % 360) + 360) % 360,
    },
    beamDim: {
      luminance: unit(settings.beamDim.luminance),
      saturation: unit(settings.beamDim.saturation),
    },
  };
}

/**
 * A structure's colour after the heart settings have been applied to it.
 *
 * `muted` keeps the hue and spends most of the chroma; `off` drops the claim
 * entirely and returns one neutral, which is the state UI-13 asks about — does
 * a learner read the shapes better without the app telling them which chamber
 * is which. Brightness scales what is left.
 *
 * The same arithmetic the beam dim uses, on the same 0-255 sRGB, deliberately:
 * the two are the only things in the app that transform a palette colour, and
 * they should not be two different ideas of what "less colour" means.
 */
export function tintedColour(rgb: number, settings: ModelSettings['heart']): number {
  const channels = [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff];
  const luma = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  const chroma = settings.tint === 'full' ? 1 : settings.tint === 'muted' ? 0.35 : 0;
  const scaled = channels.map((channel) => Math.min(255, Math.max(0, Math.round(
    (luma + chroma * (channel - luma)) * settings.brightness,
  ))));
  return (scaled[0] << 16) | (scaled[1] << 8) | scaled[2];
}
