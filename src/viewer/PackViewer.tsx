/**
 * The anatomy viewer — viewer-core's cutting slice.
 *
 * Loads the pack's glTF, poses it by `meshes.canonical_pose`, frames the camera
 * to the model bounds, orbits around the interaction pivot `C`, opens the model
 * along the free anatomical cutter `{N, s}` with solid stencil caps, and draws
 * the probe from the same `ImagingFrame` the echo panel rasterises.
 *
 * **Interaction is direct and positional, not modal.** There is no target
 * selector. What a drag moves is decided by what is under the pointer: a cut
 * handle tips the plane, the probe's arrow scrubs the sweep, anywhere else
 * orbits the camera. The affordances are visible objects in the scene, so the
 * learner reads the answer off the picture instead of setting a mode first.
 * This supersedes the explicit heart/cut/echo selection the contract asked for
 * before anything had been used; `contracts/viewer-core.md` now describes what
 * is here.
 *
 * The cutter has two named modes rather than a one-shot align action:
 * **Echo plane**, where it continuously follows the selected view's imaging
   * plane as the sweep scrubs, and **Free**, where it is the learner's. Switching to Free adopts
 * the current plane, so the transition is continuous.
 *
 * What flows where has not changed and is not a UI question: data goes
 * probe -> cutter and never back. The cutter cannot write `views[]`, the arrow
 * writes only `t`, and every reachable probe pose is `frameAt(probe, sweep, t)`
 * for some `t` in [0, 1].
 *
 * Orbit is implemented here rather than pulled from `OrbitControls` so the
 * pivot is unambiguously `C` and the wheel's meaning stays fixed: wheel without
 * a modifier ALWAYS zooms, in every mode, and the cutter's modifier-wheel depth
 * control below has to coexist with that.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Pack, ProbePose } from '../schema/packV0.ts';
import { frameAt, imagingFrame, poseAt, withApexFlip, type ImagingFrame } from '../echo/probeFrame.ts';
import { ProbeIndicator } from './wedge.ts';
import { StencilCaps, capsAtCut, type CapSource } from './caps.ts';
import { applyBeamDim, setBeamDimTuning, setBeamFrame } from './beamDim.ts';
import {
  IDENTITY_TRANSFORM,
  frameToBody,
  pointToBody,
  vectorToBody,
  type RigidTransform,
} from './bodyFrame.ts';
import { loadChestContext, type ChestContext, type ChestControl } from './chestContext.ts';
import { SKIN_CONTACT_TOLERANCE_MM } from './skinContact.ts';
import {
  AUTHORING_GLIDE_MS,
  GLIDE_MS,
  GLIDE_WATCHDOG_SLACK_MS,
  authoringGlideEasing,
  dragOrientation,
  echoOrientation,
  levelled,
  lockedDragOrientation,
  glideStep,
  orbitPose,
  shortestTarget,
} from './orbit.ts';
import { frameDistance, neutralOrientation } from './neutralPresentation.ts';
import {
  alignedToPlane,
  cameraFacingFlip,
  clippingPlane,
  enclosingRadius,
  initialCutPlane,
  draggedOffset,
  planeAnchor,
  planeBasis,
  sampleSurface,
  tiltedNormal,
  type CutPlaneState,
} from './cutPlane.ts';
import { CutPlaneGizmo, HANDLE_IDS, handleDirection, type HandleId } from './planeHandle.ts';
import { probeTravelPath } from './probeControl.ts';
import { hitRadiusPx, isCoarsePointer, revealFor, watchPointerClass } from './pointerClass.ts';
import { projectToScreen, unitsPerPixel } from './screen.ts';
import { cineIntervalMs, nextCineState } from './cine.ts';
import { BLOOD_POOL_COLOUR, structureColour } from './palette.ts';
import { AUTHORING_ENABLED } from '../authoring/flag.ts';
import type { ViewAnchor } from '../authoring/anchor.ts';
import { echoDisplayHandoff, viewPoseTransitionStep } from './poseTransition.ts';
import type { AuthoringViewIdentity } from '../authoring/AuthoringControls.tsx';
import { LIGHTING_PRESETS, tintedColour, type ModelSettings } from './modelSettings.ts';

/**
 * What the cut plane is, stated on screen at all times.
 *
 * `echo` is not an alignment that decays — it is a live relationship, held as
 * the sweep scrubs. `free` claims no relationship to the view at all. The
 * distinction is carried by the name being on screen continuously, which beats
 * teaching it by blanking the echo panel: the plane is directly draggable now,
 * and blanking on every stray drag would be hostile.
 */
export type CutterMode = 'echo' | 'free';

/** Top-level mode. Echo is the default; Explore has no probe at all. */
export type ViewerMode = 'echo' | 'explore';

interface PackViewerProps {
  pack: Pack;
  gltfUrl: string;
  /**
   * Model -> body registration, or the identity when no context is bound.
   *
   * The scene is rendered in BODY space. Authored poses, saved slots, free
   * poses and the echo simulation all stay in MODEL space and are converted at
   * the point of use — see `bodyFrame.ts` for why the conversion is not baked
   * into `canonical_pose` instead.
   */
  modelToBody?: RigidTransform;
  /**
   * URL of the reference chest glTF, when a body context supplies one.
   *
   * Separate from `modelToBody` because the registration is what places the
   * heart and the chest is only what surrounds it: a pack can be correctly
   * registered into the body frame with no chest to show, and that is a normal
   * state rather than a degraded one.
   */
  chestGltfUrl?: string | null;
  /** Scrub position of the selected view's sweep, 0..1. Drives the probe. */
  scrub: number;
  viewIndex?: number;
  hidden?: ReadonlySet<string>;
  /** Echo mode shows the probe; Explore has none, so the cutter is always free. */
  mode?: ViewerMode;
  /**
   * The probe when it has been unlocked from the view's sweep track, or null.
   *
   * Owned by the shell so the wedge and the echo image are one pose, and typed
   * as a pose rather than as a flag because the pose IS the state: a toggle
   * plus a hidden rotation would let the two panels disagree about where the
   * probe is.
   */
  /**
   * Every keyframe's glTF URL, in order, when the pack carries motion.
   *
   * Frame 0 is `gltfUrl` — the schema requires it — so the scene is built from
   * `gltfUrl` exactly as it always was and the remaining frames are loaded
   * behind it. A pack with no motion passes nothing and pays nothing.
   */
  frameUrls?: readonly string[];
  freePose?: ProbePose | null;
  /**
   * Whether an imaging view is currently presented. `false` is the neutral
   * full-heart state: no probe, beam, echo-synchronised cut, or echo panel.
   */
  imagingActive?: boolean;
  /** Authoring selector owns the current neutral/view presentation choice. */
  onImagingActiveChange?: (active: boolean) => void;
  /**
   * The one path the probe control pad's fan buttons write through — the same
   * one the sweep slider uses. Without it the pad is not drawn, because an
   * affordance that cannot move anything is worse than no affordance.
   */
  onScrubChange?: (scrub: number) => void;
  /**
   * The only way a free probe pose leaves this component.
   *
   * Without it the unlock is not offered at all, for the same reason the arrow
   * is not drawn without `onScrubChange`: an affordance that cannot move
   * anything is worse than no affordance.
   */
  onFreePoseChange?: (pose: ProbePose | null) => void;
  /** Authoring-only presentation state, lifted so the echo can label and fade it honestly. */
  onViewTransitionChange?: (state: { active: boolean; echoOpacity: number }) => void;
  /**
   * How the models themselves are drawn: colour, opacity, lighting, beam dim.
   *
   * Properties of the models, set once, owned by the shell because half of them
   * apply to both panels. See `src/viewer/modelSettings.ts`.
   */
  modelSettings: ModelSettings;
  /** Published when the scene can answer a geometric question, and nulled when it cannot. */
  onMeasureChange?: (measure: ProbeMeasure | null) => void;
  /** AUTHORING: published so the shell can render the authoring surface below the stage. */
  onAuthoringApiChange?: (api: AuthoringViewerApi | null) => void;
  /** Exact saved authoring pose currently shown; null once the probe is changed by hand. */
  onAuthoringWorkingViewChange?: (view: AuthoringViewIdentity | null) => void;
  /**
   * A click on the model, with the structure under it — or null for empty space.
   *
   * DIRECT MANIPULATION, settled design decision 13. The list is the index and
   * the model is the surface: a learner who can see a coronary branch should be
   * able to say "only that" by pointing at it, not by finding its row among 86.
   * A sidebar-only control would be the one part of this app that acted at a
   * distance. A click without a drag was unused, so it is taken for this.
   *
   * Without the callback nothing is hit-tested and nothing is pre-highlighted,
   * for the same reason the probe arrow is not drawn without `onScrubChange`.
   */
  onStructureClick?: (id: string | null) => void;
  /**
   * UI-6, for ONE purpose: so "Match echo" matches what the panel is showing.
   *
   * The toggle flips the echo panel and never the 3D camera. But "Match echo"
   * is the control that reconciles the two, so it has to orient to the image on
   * screen rather than to the one the pack authored — otherwise the one button
   * whose job is agreement produces disagreement. Nothing else here reads it:
   * the wedge, the cut plane and the default camera are untouched.
   */
  apexFlipped?: boolean;
  /**
   * The structure the learner has isolated, for the panel's own header.
   *
   * The name rather than the id, because the header is prose and the shell
   * already holds the tree the name came from. Null means the whole model, and
   * the header falls back to naming the model.
   */
  isolatedLabel?: string | null;
}

/** Radians of plane rotation per pixel of handle drag. */
const HANDLE_RADIANS_PER_PIXEL = 0.006;

/**
 * How far the pointer may travel and still count as a CLICK rather than a drag.
 *
 * Four pixels: far enough that a hand resting on a mouse does not turn every
 * click into an orbit, and near enough that a deliberate orbit never isolates
 * something by accident. A touch screen needs the slack more than a mouse does
 * and gets the same number, because a finger that moves more than four pixels
 * was turning the heart.
 */
const CLICK_SLOP_PX = 4;

/** How much the structure under the pointer lifts, to say a click would take it. */
const HIGHLIGHT_EMISSIVE = 0x2a2a2a;



/**
 * What the shell may measure against the loaded geometry.
 *
 * Published rather than reached for. The probe's controls belong to the ECHO
 * panel now — every probe axis changes the echo image, so the 3D view is the
 * explanation and not the target — which means the shell owns the pose and the
 * presses that move it. Two of the bounds on those presses are facts about
 * geometry only this component has loaded, so it hands out exactly those two
 * and nothing else.
 *
 * Null while there is no scene. A caller with no measurement must not silently
 * treat that as "allowed" or as "refused"; both callers here take the same
 * position `freeProbe.ts` already documents — an unmeasurable bound is not a
 * refusal.
 */
export interface ProbeMeasure {
  /**
   * Distance from a MODEL-space point to the nearest HEART surface, in pack
   * units. Heart only, always: this bounds how close a transducer may stand to
   * tissue, and folding chest geometry in would let a rib decide it.
   */
  clearanceMm: (point: readonly [number, number, number]) => number;
  /**
   * Distance from a MODEL-space point to the reference chest's SKIN, or null
   * when no chest is bound. The opposite question to the one above: not how
   * close the probe may come to tissue, but whether it is on the patient.
   */
  skinDistanceMm: (point: readonly [number, number, number]) => number | null;
}

/**
 * AUTHORING: what the authoring surface needs from the scene.
 *
 * The authoring panel used to be rendered by this component, which is how it
 * came to be wired to seven of its internals. The approved design puts it below
 * the stage, outside both panels, so the shell renders it — and the wiring
 * becomes an interface instead of a closure. Null while there is no scene, for
 * the same reason as above.
 */
export interface AuthoringViewerApi {
  readAnchor: () => ViewAnchor | null;
  /** Make a stored pose the working pose, explaining the change with a camera move. */
  activatePose: (pose: ProbePose, identity: AuthoringViewIdentity) => void;
  /**
   * The neutral presentation: the model stays, every probe claim leaves.
   *
   * `moveCamera` is the difference between pressing `Full heart` — which is a
   * request to go back to the resting screen, camera included — and entering an
   * EMPTY slot, which is a request to start working on it. An author who opens
   * an empty slot is about to `Place from camera`, so taking the camera away
   * from them at that moment undoes the aim they just took.
   */
  showFullHeart: (moveCamera?: boolean) => void;
  /** Replace only the working pose. A camera-derived placement leaves the camera alone. */
  setWorkingPose: (pose: ProbePose) => void;
}

interface ViewerApi {
  setFrame: (frame: ImagingFrame) => void;
  setHidden: (hidden: ReadonlySet<string>) => void;
  setCut: (cut: { enabled: boolean; offset: number; flipped: boolean }) => void;
  setBeamDim: (strength: number) => void;
  setGhost: (on: boolean) => void;
  setPointerClass: (coarse: boolean) => void;
  /** Echo mode only: hold body/world +Z vertical under orbit. */
  setHorizonLock: (on: boolean) => void;
  /** Distance from a MODEL-space point to the nearest heart surface, in pack units. */
  clearanceMm: (point: readonly [number, number, number]) => number;
  /** BODY CONTEXT: show or hide the whole reference chest. */
  setChestVisible: (on: boolean) => void;
  /** BODY CONTEXT: show or hide one control's groups. */
  setChestGroupVisible: (control: ChestControl, on: boolean) => void;
  /** BODY CONTEXT: how solid one control's groups are drawn, 0..1. */
  setChestGroupOpacity: (control: ChestControl, opacity: number) => void;
  /** MODEL SETTINGS: structure brightness, tint, and what a cut face is painted. */
  setHeartAppearance: (settings: ModelSettings['heart']) => void;
  /** MODEL SETTINGS: how the fixed rig divides its total, and how bright it is. */
  setLighting: (settings: ModelSettings['lighting']) => void;
  /** MODEL SETTINGS: the beam dim's luminance and saturation pair. */
  setBeamDimTuning: (luminance: number, saturation: number) => void;
  /** BODY CONTEXT: explicitly frame the chest. Never automatic. */
  fitChest: () => void;
  /** BODY CONTEXT: whether the chest loaded, and why not if it did not. */
  chestState: () => { loaded: boolean; problem: string | null };
  /** Whether the cutter should be reversed for the cut to open toward the camera. */
  cutShouldFaceCamera: () => boolean;
  setMode: (mode: ViewerMode) => void;
  /** Toggle the runtime probe presentation without rebuilding the loaded model. */
  setImagingActive: (active: boolean, moveCamera: boolean) => void;
  /** Show one keyframe. Ignored until every frame has loaded. */
  setCineFrame: (index: number) => void;
  /** Returns the depth the slider should now show, in the new mode's terms. */
  setCutterMode: (mode: CutterMode) => number;
  /** A different view of the SAME model: reframe and re-aim, rebuild nothing. */
  setViewIndex: (moveCamera: boolean) => void;
  /** CAMERA ONLY, back to the neutral presentation. It does not touch the cut. */
  resetCamera: () => void;
  matchEchoOrientation: (frame: ImagingFrame) => void;
  transitionAuthoringPose: (input: {
    source: ProbePose;
    target: ProbePose;
    centre: readonly [number, number, number];
    targetFrame: ImagingFrame;
    moveCamera: boolean;
  }) => void;
  /**
   * AUTHORING ONLY: the camera ray and the model's bounding sphere, in MODEL
   * space.
   *
   * Read-only, and it exists so `src/authoring/anchor.ts` never has to know
   * about three.js, the canonical pose, or which space anything is in — the
   * conversion happens here, where the matrix is. With the authoring flag off
   * this is the constant `() => null` and the implementation below folds out of
   * the bundle, so a learner build carries no path to it at all.
   */
  viewAnchor: () => ViewAnchor | null;
}

export default function PackViewer({
  pack, gltfUrl, modelToBody = IDENTITY_TRANSFORM, chestGltfUrl = null,
  scrub, viewIndex = 0, hidden, mode = 'echo', frameUrls,
  freePose = null, onScrubChange, onFreePoseChange, onStructureClick, apexFlipped = false,
  imagingActive = true, onImagingActiveChange, isolatedLabel = null,
  onViewTransitionChange, onAuthoringWorkingViewChange,
  modelSettings, onMeasureChange, onAuthoringApiChange,
}: PackViewerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  /*
   * Held in a ref rather than in the scene effect's dependencies: rebuilding
   * the whole scene because the shell re-created a closure would drop the
   * camera, the cut plane and every loaded keyframe on the floor.
   */
  const onStructureClickRef = useRef(onStructureClick);
  onStructureClickRef.current = onStructureClick;
  /**
   * What the pointer is over, for the panel header.
   *
   * The header answers "what am I looking at", and under a fine pointer the
   * most useful answer is the thing about to be clicked. It is React state
   * rather than the dataset the scene publishes, because the header is React.
   */
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const setHoveredRef = useRef(setHoveredId);
  setHoveredRef.current = setHoveredId;
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const apiRef = useRef<ViewerApi | null>(null);

  /*
   * The cut is ON for every pack *(owner decision, 2026-08-23)*.
   *
   * `interaction.free_cut` says WHICH plane, not WHETHER to cut, and only three
   * of the ten packs author one — so keying the default on it meant six models
   * opened closed while the two that matter opened open. `initialCutPlane`
   * gives a perfectly good plane to a pack that authors none: scene `+Z`
   * through the pivot. The point of the cut is to see inside, and that is as
   * true of a pack whose author did not pick a favourite angle.
   */
  const seeded = pack.interaction?.free_cut;
  const [cutEnabled, setCutEnabled] = useState(true);
  /**
   * The cutter's signed depth value.
   *
   * Its meaning follows the cutter mode, and the readout says which: in Free it
   * is `s`, the signed distance from the pivot `C`; in Echo plane it is the
   * distance from the view's imaging plane along that plane's own normal, so
   * zero is coincident with the echo. Switching modes converts the number so
   * the PLANE does not move — the transition is continuous in the thing the
   * learner is looking at, not in the digits.
   */
  const [cutOffset, setCutOffset] = useState(seeded?.offset ?? 0);
  const [cutFlipped, setCutFlipped] = useState(false);
  /** UI-2: mark the imaged tissue by dimming what the beam misses. */
  /*
   * The beam dim starts OFF *(owner decision, 2026-08-23)*.
   *
   * It marks the tissue the beam does not reach, which is a question about a
   * probe — and the app opens on the neutral full-heart presentation with no
   * probe in it. Coming on by default meant the first thing anyone saw after
   * choosing a view was two thirds of the model at 60% luminance.
   */
  const [beamDim, setBeamDim] = useState(false);
  /**
   * WHICH WAY IS UP, as an option rather than as the only behaviour.
   *
   * Echo mode only and OFF by default. Trackball orbit stays the default
   * everywhere and the only option in Explore, where free inspection is the
   * point and the turntable was removed because it could not reach every angle.
   * In Echo, which way is up is diagnostic rather than cosmetic, so the lock is
   * offered there — and it is the model's own long axis that is held vertical,
   * not world up, because those are the same thing only while the heart happens
   * to be upright.
   */
  /*
   * `Level` starts ON *(owner decision, 2026-08-23)*.
   *
   * The app opens on a whole upright chest, and upright is the claim: body `+Z`
   * held vertical under orbit is what makes it a chest rather than a shape. The
   * reason it was off — the turntable could not reach every angle — was about
   * an orbit CONSTRAINT and does not apply here, because this holds one axis
   * and leaves the rest of the sphere reachable.
   */
  const [horizonLock, setHorizonLock] = useState(true);
  /**
   * The cine axis: WHICH GEOMETRY is on screen, not where the probe is.
   *
   * A different axis from the sweep scrubber, and deliberately a different
   * control. The sweep moves one probe over one static heart; the cine moves
   * the heart itself and has nothing to do with any probe. Sharing a slider
   * between them would make one number mean two things, and would break the
   * moment a pack has both. Explore has no sweep, so in this build the two
   * never appear together — which is why the collision does not have to be
   * designed away yet.
   */
  const [cineFrame, setCineFrame] = useState(0);
  const [cinePlaying, setCinePlaying] = useState(false);
  const [cineReady, setCineReady] = useState(false);
  /**
   * Whether the half the cutter removes is drawn back as a ghost.
   *
   * On by default: a section read against the whole heart it came out of says
   * more than a section alone, and at 7% opacity the shell is faint enough not
   * to compete with the cut faces. Off, the cut is a clean section.
   */
  const [ghostCutaway, setGhostCutaway] = useState(true);
  /*
   * BODY CONTEXT: the reference chest, and there is no master toggle for it.
   *
   * Skin, skeleton and lungs ARE the chest. A parent switch would be a fourth
   * state with no independent meaning — if all three children are off there is
   * no chest — and a control you have to explain is a control that should not
   * exist.
   *
   * All three start ON *(owner decision, 2026-08-23, reversing the 2026-08-22
   * default)*. What the app IS on first load is a whole upright chest with a
   * heart inside it, which is the thing a transducer is placed against; making
   * that opt-in meant the first screen was a heart floating in nothing. It is
   * still a composite rather than a patient, and the inspector's Pack tab and
   * the context's own descriptor say so.
   */
  const [chestGroups, setChestGroups] = useState<Record<ChestControl, boolean>>({
    skin: true, skeleton: true, lungs: true,
  });
  const chestShown = chestGroups.skin || chestGroups.skeleton || chestGroups.lungs;
  const [chestFailed, setChestFailed] = useState(false);
  /*
   * AUTHORING: the loaded chest, reachable from render.
   *
   * The scene effect holds the chest in a closure, which is right for
   * everything the scene does with it. The off-skin badge is React, it is
   * recomputed when the POSE changes rather than when the scene rebuilds, and
   * the measurement it needs is on the chest — so the chest is also parked in a
   * ref, and `skinMeasurable` is the render-visible signal that there is now a
   * skin surface to measure against. Two values because a ref does not trigger
   * a render and a boolean cannot answer a distance query.
   */
  const chestRef = useRef<ChestContext | null>(null);
  const [skinMeasurable, setSkinMeasurable] = useState(false);
  /*
   * The model's reach is no longer needed in React — the depth slider it
   * bounded is gone, and the shift-wheel's clamp lives in the scene where the
   * number is measured. `setCutLimit` stays only as the signal that the model
   * has been measured.
   */
  const [coarsePointer, setCoarsePointer] = useState(isCoarsePointer);
  const [poseTransitioning, setPoseTransitioning] = useState(false);
  /**
   * PREVENT AUTO-ROTATION — a presentation preference, and it lives here now.
   *
   * *(Owner decision, 2026-08-23.)* It used to be a row of the authoring strip,
   * under a `Mode` label, among the actions that place and store a view. It is
   * not one of those: it says which way the anatomy faces while a view is
   * applied, which is the same kind of statement `Level` makes. So it is on the
   * DISPLAY row beside `Level`, and the strip is left holding only authoring
   * actions and their state.
   *
   * It stays AUTHORING-GATED. The camera move it suppresses is real in both
   * builds — every view change in Echo glides the camera to face the new plane
   * — but the learner build is archived, `check:authoring-absent` gates its
   * label and its dataset out of that bundle, and turning a paused surface's
   * control on is not a presentation decision to make in passing. The gate is
   * unchanged and the markers still name it.
   *
   * Session-only, off by default, reset on a pack change, and deliberately
   * absent from every slot and export.
   */
  const [preventAutoRotation, setPreventAutoRotation] = useState(false);
  /*
   * Read from inside the scene effect's closure, which is built once, so the
   * value has to reach it through a ref rather than through a dependency.
   */
  const preventAuthoringAutoRotationRef = useRef(false);
  preventAuthoringAutoRotationRef.current = preventAutoRotation;

  const onScrubRef = useRef(onScrubChange);
  onScrubRef.current = onScrubChange;
  const onFreePoseRef = useRef(onFreePoseChange);
  onFreePoseRef.current = onFreePoseChange;
  const onViewTransitionRef = useRef(onViewTransitionChange);
  onViewTransitionRef.current = onViewTransitionChange;
  const onAuthoringWorkingViewRef = useRef(onAuthoringWorkingViewChange);
  onAuthoringWorkingViewRef.current = onAuthoringWorkingViewChange;
  const onImagingActiveRef = useRef(onImagingActiveChange);
  onImagingActiveRef.current = onImagingActiveChange;
  const freePoseRef = useRef(freePose);
  freePoseRef.current = freePose;
  /*
   * Model settings, read through a ref inside the scene effect.
   *
   * Listing them as a dependency would rebuild the scene — a five-megabyte glTF
   * reload — every time somebody pressed the brightness button. The effects
   * below push each change into the live scene instead, which is what a
   * property of a model that is already loaded should cost.
   */
  const modelSettingsRef = useRef(modelSettings);
  modelSettingsRef.current = modelSettings;
  /*
   * WHICH VIEW, read through a ref inside the scene effect.
   *
   * It was a DEPENDENCY of that effect, which was free while `?view=` was the
   * only thing that could change it — a reload changed it, and the scene was
   * being rebuilt anyway. The view band changes it on every chip press, and the
   * effect then tore down and rebuilt the whole scene: a five-megabyte glTF
   * reload, the reference chest re-fetched from scratch, and the surface sample
   * the probe's own bounds are measured against emptied. On the chamber pack
   * that showed as the body layers going missing on the A and B views and the
   * stand-off reading `Infinity`.
   *
   * The three places inside the scene that need the view read it from here, and
   * `setViewIndex` below reframes and re-syncs the probe the way `setMode`
   * does for its own change.
   */
  const viewIndexRef = useRef(viewIndex);
  viewIndexRef.current = viewIndex;
  const imagingActiveRef = useRef(imagingActive);
  imagingActiveRef.current = imagingActive;
  const poseTransitioningRef = useRef(false);
  const holdRef = useRef<{ delay: number; repeat: number } | null>(null);
  /*
   * The scrub position is read through a ref inside the load effect, not listed
   * as a dependency. Depending on it would tear down the renderer and re-fetch
   * a five-megabyte glTF on every tick of the scrubber; the probe is updated
   * instead by the effect below, which is what the scrubber should cost.
   */
  const scrubRef = useRef(scrub);
  scrubRef.current = scrub;
  // App currently constructs a fresh Set during every free-pose frame. Key the
  // expensive scene walk on its contents, not on that incidental identity.
  const hiddenKey = [...(hidden ?? [])].sort().join('\u0000');

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      /*
       * `preserveDrawingBuffer` because this viewer draws ON DEMAND rather than
       * every frame. Without it the drawing buffer is cleared once composited,
       * so anything reading the canvas back afterwards — the visual suite, a
       * screenshot, a future export — gets a blank image even though the scene
       * is on screen.
       *
       * `stencil` is REQUIRED, not incidental: three.js has defaulted it to
       * false since r163, and without it every stencil cap silently renders
       * empty and the cut looks hollow with nothing in the console to say why.
       */
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
        stencil: true,
      });
    } catch (cause) {
      // A hospital desktop with acceleration disabled is a first-class target.
      // Report inside the viewer region; never take the surrounding shell down.
      console.warn('anatomy viewer unavailable: WebGL context creation failed.', cause);
      setStatus('unavailable');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Per-material clipping: the cutter applies to anatomy and to the stencil
    // pass, and must NOT apply to the probe, which is an instrument rather than
    // tissue and does not stop existing because a plane crossed it.
    renderer.localClippingEnabled = true;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f14);

    const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 5000);

    /*
     * Lighting: all-directional, and NOT fixed to the body.
     *
     * The previous rig was one hemisphere light and one directional light at
     * `(1, 1.4, 1)`. In the patient/body frame `+Y` is POSTERIOR, so that key
     * light sat behind the chest: the anatomy was lit from the back, and
     * orbiting round to the front put the learner on the shadowed side of
     * everything they were trying to read. A light fixed in body coordinates
     * also means the same structure is bright in one view and dark in another
     * for no anatomical reason.
     *
     * Three parts, and each is doing a different job:
     *
     * * the HEMISPHERE fills the whole scene so no surface is ever black;
     * * the KEY rides the CAMERA, so whatever the learner has turned toward
     *   themselves is the lit side, at every orientation and after any orbit;
     * * six AXIS FILLS, one down each body axis at low intensity, so a surface
     *   turned away from both the key and the sky still reads. They are what
     *   makes this all-directional rather than merely camera-lit: a rib behind
     *   the heart, or the inside of a chamber seen through a cut, still has
     *   form instead of going flat.
     *
     * Total intensity is held close to the old rig's on purpose — this is a
     * redistribution, not a brightening, and the translucent chest was tuned
     * against the old level.
     *
     * Colour, intensity and direction here are display choices and are freely
     * reversible; `docs/build_plan.md` carries the deferred idea of exposing
     * them as a lighting panel rather than fixing them in code.
     */
    /*
     * The rig is held rather than added and forgotten, because Model settings
     * redistributes it. A preset changes the SPLIT between sky, key and fills;
     * the intensity multiplies all three; the key offset turns the camera-borne
     * key about the view axis. None of it is a different rig, which is what
     * keeps the total near the level the translucent chest was tuned against.
     */
    const hemisphere = new THREE.HemisphereLight(0xdfe8ff, 0x1a2028, 1.0);
    scene.add(hemisphere);

    const key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(0.4, 0.6, 1);
    camera.add(key);
    // A light only lights what is in the scene graph, so the camera carrying it
    // has to be in the scene even though nothing renders it.
    scene.add(camera);

    const fills: THREE.DirectionalLight[] = [];
    for (const axis of [[1, 0, 0], [-1, 0, 0], [0, 1, 0],
      [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
      const fill = new THREE.DirectionalLight(0xffffff, 0.2);
      fill.position.set(axis[0], axis[1], axis[2]);
      scene.add(fill);
      fills.push(fill);
    }

    /** The key's rest position, so an offset is measured from it and not compounded. */
    const KEY_REST = key.position.clone();

    const applyLighting = (settings: ModelSettings['lighting']) => {
      const preset = LIGHTING_PRESETS[settings.preset] ?? LIGHTING_PRESETS.studio;
      hemisphere.intensity = preset.hemisphere * settings.intensity;
      key.intensity = preset.key * settings.intensity;
      for (const fill of fills) fill.intensity = preset.fill * settings.intensity;
      // About the view axis, which is `+Z` in camera space, so the key swings
      // round the rim of the picture rather than toward or away from it.
      const radians = (settings.keyOffsetDeg * Math.PI) / 180;
      key.position.set(
        KEY_REST.x * Math.cos(radians) - KEY_REST.y * Math.sin(radians),
        KEY_REST.x * Math.sin(radians) + KEY_REST.y * Math.cos(radians),
        KEY_REST.z,
      );
      schedule();
    };
    const controller = new AbortController();
    let frameHandle = 0;
    let disposed = false;

    const byStructure = new Map<string, THREE.Object3D>();
    /**
     * The ghost drawn for each structure, by structure id.
     *
     * A ghost SHARES its structure's `BufferGeometry` — that is the whole point
     * of it costing a draw call rather than a second copy of the mesh — but it
     * holds its own reference to it. Swapping a keyframe therefore has to reach
     * three places for one structure: the mesh, the ghost, and the stencil cap.
     */
    const ghostFor = new Map<string, THREE.Mesh>();
    /**
     * Geometry per keyframe, by structure id. Index 0 is the scene as built.
     *
     * Whole meshes, because the pack carries whole meshes: the schema has no
     * deformation field, since the source it was built for has no vertex
     * correspondence between frames to express one against.
     */
    const cineGeometry: Map<string, THREE.BufferGeometry>[] = [];
    const dimUniforms: ReturnType<typeof applyBeamDim>[] = [];
    /** Set once the model has loaded, and re-run whenever Model settings change. */
    let applyHeartAppearance: ((settings: ModelSettings['heart']) => void) | null = null;
    /**
     * The one colour every cut face takes in `distinct`.
     *
     * Chosen from the derived band `palette.ts` reserves for structures it has
     * never heard of, for the same reason that band exists: a cut face must not
     * be able to make a claim about sides by accident.
     */
    const CUT_FACE_DISTINCT = 0x8a8f96;
    let probe: ProbeIndicator | null = null;
    let caps: StencilCaps | null = null;
    let gizmo: CutPlaneGizmo | null = null;
    /** The half the cutter removes, put back as a faint shell. */
    const ghosts = new THREE.Group();
    let ghostOn = false;
    scene.add(ghosts);
    let bounds = new THREE.Box3();
    /**
     * The loaded glTF root, kept so model space can be recovered later.
     *
     * `meshes.canonical_pose` sits between model space and world space, and a
     * `ProbePose` is authored in MODEL space — so anything that reads the scene
     * and hands back a pose has to undo the pose matrix. Every shipped pack
     * poses by identity, which is exactly why doing it wrong here would go
     * unnoticed until the first posed pack.
     */
    let modelRoot: THREE.Object3D | null = null;
    /** Enclosing radius about `C`: frames the camera and bounds the slider. */
    let reach = 0;
    /**
     * A subsampled copy of the model's world-space vertices.
     *
     * The probe's stand-off is bounded by how close it is to TISSUE, which is
     * the physical quantity a stop should be expressed in — not by a distance
     * from the authored pose, which would let the probe sit inside the heart on
     * one view and nowhere near it on another.
     *
     * Subsampled because the bound is a clearance test, not a collision test: a
     * few thousand points spread over the surface put the nearest one within a
     * millimetre or so of the true nearest, which is finer than the 2 mm step
     * the buttons move in. The exact walk is 180k vertices and would run on
     * every repeat of a held button.
     */
    let surfacePoints: Float32Array<ArrayBuffer> = new Float32Array(0);
    /**
     * What the camera actually has to fit, which is not the same thing.
     *
     * `reach` is the model. In echo mode the probe sits OUTSIDE the model — on
     * the chest wall, by construction — and its scrub arrow sits further out
     * still, and both travel as the sweep runs. Framing on the model alone
     * leaves the transducer clipped at the panel edge and the arrow off the
     * panel entirely, which makes a control the learner cannot reach.
     */
    let framedReach = 0;
    let framed = false;
    let loaded = false;
    /**
     * The reference chest, once it has loaded. Null until then, and null
     * forever if it fails.
     *
     * Deliberately not awaited before the heart is built. Context arriving late
     * costs a redraw; a heart that waited for scenery would be a heart that a
     * failed CDN could stop from rendering at all.
     */
    let chest: ChestContext | null = null;
    let chestProblem: string | null = null;
    let chestShown = false;

    /* --- modes ------------------------------------------------------------ */
    let viewerMode: ViewerMode = mode;
    let imagingViewActive = imagingActive;
    host.dataset.imagingActive = String(imagingViewActive);
    let cutter: CutterMode = mode === 'explore' || !imagingViewActive ? 'free' : 'echo';
    let coarse = isCoarsePointer();
    /** The beam dim the learner asked for; Explore forces it off without losing it. */
    let beamStrength = 1;
    /** The frame the probe, the highlight and the echo-synced cutter share. */
    let currentFrame: ImagingFrame | null = null;

    /* --- the free anatomical cutter --------------------------------------- */
    /*
     * The pack seeds the free cutter with a MODEL-space normal, and the cutter
     * lives in body space beside the pivot it measures from. Converted here, at
     * the one place the seed enters.
     *
     * `offset` needs no conversion and that is a property of the transform
     * rather than an oversight: it is a signed distance along the normal from
     * the pivot, and a unit-scale rigid map preserves distances exactly. A
     * registration that scaled would have to rewrite this too, which is one
     * more reason `rigidTransform` refuses one.
     */
    const seededCut = pack.interaction?.free_cut;
    const cut: CutPlaneState = initialCutPlane(seededCut && {
      ...seededCut,
      normal: vectorToBody(modelToBody, seededCut.normal as [number, number, number]),
    });
    /**
     * The slider's value, in the current mode's terms. Mirrors React state; the
     * plane's actual `s` is derived from it in `applyCut`.
     */
    let depth = pack.interaction?.free_cut?.offset ?? 0;
    /**
     * The rectangle's long-edge direction.
     *
     * Not part of the cutter's mathematics — `{N, s}` has no in-plane
     * orientation — but part of what the rectangle MEANS: in echo-synced mode
     * it is the sector's lateral axis, so the rectangle reads as the same slice
     * the echo panel shows. Free mode carries whatever it last held, which is
     * what makes the switch out of echo mode continuous.
     */
    const inPlaneU = new THREE.Vector3(1, 0, 0);
    let basis = { u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0) };
    /*
     * ONE plane object, mutated in place. Materials hold a reference to this
     * array, so replacing the plane would mean walking every material on every
     * slider tick; mutating it means the next draw simply sees the new value.
     * This is the "the slider, the wheel, the readout and reset are views of one
     * `s`" requirement made structural rather than maintained by hand.
     */
    const planes: THREE.Plane[] = [new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)];
    /**
     * The same plane, reversed: the half the cutter took away.
     *
     * Mutated in place beside `planes` for the same reason — the ghost
     * materials hold a reference to this array, so the next draw simply sees
     * the new value instead of every material being walked on every tick.
     */
    const ghostPlanes: THREE.Plane[] = [new THREE.Plane(new THREE.Vector3(0, 0, -1), 0)];
    let cutActive = false;

    /* --- orbit state, pivoting on C -------------------------------------- */
    /*
     * The axis the horizon lock holds vertical: body/world +Z. Superior. Up.
     *
     * This used to be the pack's declared `meshes.orientation.up` carried
     * through `canonical_pose`, and it used to be MUTABLE, because saving an
     * apical four-chamber replaced it with the long axis that view's beam
     * implied. Both are gone (owner decision, 2026-08-21).
     *
     * The old arrangement had a real problem behind it — eight of the nine
     * packs declare `up=+y` with no derivation behind it, so levelling to the
     * declaration was levelling a guess — but it solved that problem by letting
     * an imaging view answer a question about the patient, which it cannot. A
     * transducer position says where you stand to look at a heart. It says
     * nothing about which way the patient's head is.
     *
     * Up now comes from the body frame: the scene is rendered in BODY space, so
     * superior is +Z by construction and `Level` means exactly one thing on
     * every pack, whether or not that pack has a body registration. A pack
     * without one is rendered in its own model space and Level still holds +Z;
     * it is then honestly "the model's +Z" rather than a claim about a patient,
     * which is the same thing the old code was doing minus the pretence that a
     * view had established it.
     *
     * Constant now, where it used to be mutated in place so that the authoring
     * setter could reach it. Nothing may repoint it.
     */
    const lockAxis = new THREE.Vector3(0, 0, 1);
    let pivot = new THREE.Vector3();
    let radius = 400;
    /**
     * WHERE THE CAMERA RESTS. One answer, whatever is on screen.
     *
     * The camera's orientation is held whole rather than as yaw and pitch. Two
     * angles cannot express a roll, and "match echo orientation" has to be able
     * to set an arbitrary basis; rebuilding from angles is also what created
     * the pole that pitch used to be clamped away from. See `orbit.ts`.
     *
     * *(Fixed 2026-08-23.)* With a view on screen this used to return
     * `orientationFromYawPitch(0.9, 0.35)` — a TURNTABLE pose, and a turntable
     * is built about world **+Y**. That was the up axis back when the scene was
     * rendered in model space. It is rendered in the BODY frame now, where
     * superior is **+Z**, so those two angles came out twelve degrees past level
     * and rolled: measured, the screen-up axis was -0.21 against superior, which
     * is a camera lying on its side and slightly upside-down. `Reset view` in
     * Echo landed there every time, which is not a rest pose, it is a stale
     * constant.
     *
     * So there is one rest and it is THE NEUTRAL PRESENTATION, defined in
     * `neutralPresentation.ts`. The opening screen and `Reset view` read the one
     * definition, which is what makes it impossible for them to disagree.
     *
     * What is NOT folded in here is the framing. `framingRadius` still frames a
     * view on its heart and its probe, and only the neutral screen on the chest:
     * `Reset view` is "put the camera back", not "give up the view I am on".
     */
    const restOrientation = () => neutralOrientation(lockAxis);

    let orientation = restOrientation().clone();

    const applyCamera = () => {
      const pose = orbitPose(orientation, radius);
      camera.position.copy(pivot).add(pose.offset);
      camera.up.copy(pose.up);
      camera.lookAt(pivot);
      host.dataset.cutOpenToCamera = String(
        cutActive && cameraFacingFlip(cut, pivot, camera.position) === cut.flipped,
      );
      if (AUTHORING_ENABLED) {
        host.setAttribute(
          'data-authoring-camera-orientation',
          orientation.toArray().map((value) => value.toFixed(9)).join(','),
        );
      }
    };

    /* --- explanatory view transition ------------------------------------- */
    /* One clock owns the camera and, in authoring, the transient probe pose.
     * That is what makes interruption atomic and keeps the wedge and echo on
     * the same eased progress rather than running two nearly-equal animations. */
    type Glide = {
      from: THREE.Quaternion;
      to: THREE.Quaternion;
      start: number;
      duration: number;
      moveCamera: boolean;
      pose?: {
        from: ProbePose;
        to: ProbePose;
        centre: readonly [number, number, number];
        /** A categorical echo convention gets one fully transparent paint before switching. */
        blankedAt: number | null;
      };
    };
    let glide: Glide | null = null;

    const clearHeldProbePress = () => {
      const held = holdRef.current;
      if (!held) return;
      window.clearTimeout(held.delay);
      window.clearInterval(held.repeat);
      holdRef.current = null;
    };

    const setPoseTransitionState = (active: boolean, echoOpacity = 1) => {
      if (!AUTHORING_ENABLED) return;
      poseTransitioningRef.current = active;
      if (active) clearHeldProbePress();
      if (active) host.dataset.probeTransition = 'true';
      else delete host.dataset.probeTransition;
      setPoseTransitioning(active);
      onViewTransitionRef.current?.({ active, echoOpacity });
    };

    /**
     * Open an echo-synchronised cut toward the camera at a saved-view landing.
     *
     * This is deliberately an endpoint operation, not a camera observer. A
     * learner may orbit around to inspect the retained half and their manual
     * Reverse choice must remain sticky; only an app-driven saved-view change
     * gets to choose the initially presented side again.
     *
     * Mutate the scene before publishing React state so the destination frame
     * itself is correct. The state update then keeps the button and the next
     * effect-driven `setCut` call in agreement with what was drawn.
     */
    const reconcileEchoCutFacingCamera = () => {
      if (!cutActive || cutter !== 'echo') return;
      const next = cameraFacingFlip(cut, pivot, camera.position);
      if (next !== cut.flipped) {
        cut.flipped = next;
        applyCut();
      }
      setCutFlipped(next);
    };

    const stepGlide = (now: number) => {
      if (!glide) return false;
      const active = glide;
      const elapsed = now - active.start;
      const step = AUTHORING_ENABLED && active.pose
        ? glideStep(
          active.from,
          active.to,
          elapsed,
          active.duration,
          authoringGlideEasing,
        )
        : glideStep(active.from, active.to, elapsed, active.duration);
      if (active.moveCamera) {
        orientation.copy(step.orientation);
        applyCamera();
      }
      let displayFadeDone = true;
      if (AUTHORING_ENABLED && active.pose) {
        const poseStep = viewPoseTransitionStep(
          active.pose.from,
          active.pose.to,
          elapsed,
          active.duration,
          active.pose.centre,
        );
        const handoff = echoDisplayHandoff(
          active.pose.from.display,
          active.pose.to.display,
          elapsed,
          active.duration,
        );
        if (handoff.changed && handoff.phase === 'target' && active.pose.blankedAt === null) {
          /*
           * A dropped frame can cross the mathematical zero-opacity instant.
           * Force one real painted source frame at zero before the categorical
           * convention changes, so vertex/left-right can never flash at full
           * opacity merely because the renderer was busy.
           */
          const blankPose = structuredClone(poseStep.pose) as ProbePose;
          blankPose.display = structuredClone(active.pose.from.display);
          publishAuthoringPose(blankPose, false);
          active.pose.blankedAt = now;
          setPoseTransitionState(true, 0);
          return true;
        }

        let echoOpacity = handoff.opacity;
        if (active.pose.blankedAt !== null) {
          const fadeIn = Math.min(1, Math.max(0, (now - active.pose.blankedAt) / 150));
          echoOpacity = authoringGlideEasing(fadeIn);
          displayFadeDone = fadeIn >= 1;
        }
        publishAuthoringPose(poseStep.pose, false);
        setPoseTransitionState(true, echoOpacity);
      }
      if (step.done && displayFadeDone) {
        clearGlideWatchdog();
        if (AUTHORING_ENABLED && active.pose) reconcileEchoCutFacingCamera();
        glide = null;
        delete host.dataset.cameraGlide;
        if (AUTHORING_ENABLED && active.pose) setPoseTransitionState(false, 1);
        return false;
      }
      return true;
    };

    const cancelGlide = (finishPose: boolean) => {
      const active = glide;
      if (!active) return;
      clearGlideWatchdog();
      if (AUTHORING_ENABLED && finishPose && active.pose) {
        publishAuthoringPose(structuredClone(active.pose.to) as ProbePose, false);
        reconcileEchoCutFacingCamera();
      }
      glide = null;
      delete host.dataset.cameraGlide;
      if (AUTHORING_ENABLED && active.pose) setPoseTransitionState(false, 1);
    };

    /**
     * The transition's WALL-CLOCK backstop, because the animation clock is not
     * one.
     *
     * `stepGlide` is the only thing that ends a transition, and it runs on
     * `requestAnimationFrame`. A browser pauses rAF whenever the page is not
     * being painted — a background tab, an occluded window, a minimised one —
     * so a glide started just before the page went away simply stops, halfway,
     * and stays there. Every probe control is disabled while a transition is in
     * flight, including the one that would undo it, so the surface comes back
     * permanently dead with no way out but a reload. Measured on 2026-08-23:
     * selecting a view in a hidden tab left all eleven pad buttons, Recall and
     * the sweep slider `disabled` and `Free probe` `disabled` while `checked`,
     * indefinitely.
     *
     * `setTimeout` is throttled in a hidden tab but never paused, so a timer is
     * the one clock that still runs when the frame clock does not. It lands the
     * transition exactly where the frame clock would have: the target pose is
     * published bit for bit by `cancelGlide(true)`, and the camera is snapped to
     * the orientation the glide was heading for rather than left mid-turn.
     */
    let glideWatchdog = 0;

    function clearGlideWatchdog() {
      if (glideWatchdog === 0) return;
      window.clearTimeout(glideWatchdog);
      glideWatchdog = 0;
    }

    const armGlideWatchdog = (durationMs: number) => {
      clearGlideWatchdog();
      glideWatchdog = window.setTimeout(() => {
        glideWatchdog = 0;
        const active = glide;
        if (!active) return;
        if (active.moveCamera) {
          orientation.copy(active.to);
          applyCamera();
        }
        cancelGlide(true);
        draw();
      }, durationMs + GLIDE_WATCHDOG_SLACK_MS);
    };

    const glideTo = (target: THREE.Quaternion) => {
      // A direct camera command takes over, but the selected view remains the
      // selected view: finish its probe pose before changing camera course.
      cancelGlide(true);
      glide = {
        from: orientation.clone(),
        to: shortestTarget(orientation, target),
        start: performance.now(),
        duration: GLIDE_MS,
        moveCamera: true,
      };
      // Announced on the host so a caller can tell a move is in flight.
      host.dataset.cameraGlide = 'true';
      armGlideWatchdog(GLIDE_MS);
      schedule();
    };

    const glideToAuthoringPose = AUTHORING_ENABLED ? (input: {
      source: ProbePose;
      target: ProbePose;
      /** MODEL-space pivot for the glide; converted to body before the camera uses it. */
      centre: readonly [number, number, number];
      /** MODEL-space frame; `echoOrientation` needs it in body space. */
      targetFrame: ImagingFrame;
      moveCamera: boolean;
    }) => {
      // Selection retargets from the currently rendered intermediate pose; it
      // does not finish or queue the superseded destination.
      cancelGlide(false);
      const source = structuredClone(input.source) as ProbePose;
      const target = structuredClone(input.target) as ProbePose;
      publishAuthoringPose(source, false);
      glide = {
        from: orientation.clone(),
        to: input.moveCamera
          ? shortestTarget(
            orientation, echoOrientation(frameToBody(modelToBody, input.targetFrame)),
          )
          : orientation.clone(),
        start: performance.now(),
        duration: AUTHORING_GLIDE_MS,
        moveCamera: input.moveCamera,
        pose: { from: source, to: target, centre: input.centre, blankedAt: null },
      };
      if (input.moveCamera) host.dataset.cameraGlide = 'true';
      else delete host.dataset.cameraGlide;
      setPoseTransitionState(true, 1);
      armGlideWatchdog(AUTHORING_GLIDE_MS);
      schedule();
    } : null;

    /**
     * Distance at which the model bounds fill the viewport.
     *
     * Both field of view angles are considered and the tighter one wins: with a
     * wide short viewport the horizontal angle is the binding constraint, and
     * framing on the vertical alone crops the heart left and right.
     *
     * The enclosing radius is measured about the PIVOT, not about the bounds
     * centre. The camera looks at `C`, so a sphere centred anywhere else is not
     * the sphere being framed: fitting the bounds sphere and then aiming
     * elsewhere spends the difference between the two centres on empty margin,
     * which is why the first version of this drew a small heart in a large
     * panel. `enclosingRadius` is exactly that radius and also bounds the depth
     * slider, so the two controls agree on how big the model is.
     */
    const framingRadius = () => {
      /*
       * THE NEUTRAL PRESENTATION FRAMES THE CHEST.
       *
       * The standing rule — `Fit` is explicit and never automatic — protects
       * the HEART's framing, and it is unchanged: the moment a view is on
       * screen, the framing is the heart's and its probe's. This state is not a
       * view of the heart. It is a picture of a chest with a heart in it
       * *(owner decision, 2026-08-23)*, and framing it on the heart showed a
       * rib cage cropped at the panel edge.
       */
      if (!imagingViewActive && chest !== null && chestShown) {
        const chestRadius = chest.radiusAbout(pivot);
        if (chestRadius > 0) return frameDistance(chestRadius, camera.fov);
      }
      // No chest to frame, so the model is what there is — which is what the
      // lines below already compute.
      const fit = framedReach || reach;
      if (fit === 0) return radius;
      const vertical = (camera.fov * Math.PI) / 180;
      const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
      return (fit / Math.sin(Math.min(vertical, horizontal) / 2)) * 1.05;
    };

    /**
     * Recompute what the camera has to fit.
     *
     * The probe's whole travel, not its pose at the current `t`: the framing is
     * set once and must not re-zoom as the sweep scrubs, which would make the
     * heart breathe under the scrubber.
     */
    const measureFraming = () => {
      framedReach = reach;
      if (viewerMode !== 'echo' || !imagingViewActive) return;
      const view = pack.views[viewIndexRef.current];
      if (!view) return;
      /*
       * The travel path comes back in MODEL space and `pivot` is in BODY
       * space, so the points are converted before the distance is taken.
       *
       * With an identity registration the two spaces coincide and the missing
       * conversion was invisible. With a real one the raw comparison measures
       * the distance from the heart to the body origin — about 1.2 metres —
       * which the cap below then silently absorbs, so the symptom would have
       * been a camera that quietly stopped fitting the probe rather than an
       * error anyone could see.
       */
      for (const point of probeTravelPath(view.probe, view.sweep)) {
        const world = pointToBody(modelToBody, point as [number, number, number]);
        framedReach = Math.max(framedReach, new THREE.Vector3(...world).distanceTo(pivot));
      }
      /*
       * Capped, and the cap is the interesting part. A probe sits on the chest
       * wall, so fitting its whole travel exactly would pull the camera back
       * far enough to shrink the heart to a third of the panel — and the heart
       * is what the learner came to look at. This buys back enough room for the
       * transducer and its scrub arrow while the anatomy stays the subject. The
       * number is a judgement call between two things the learner needs at once
       * and is logged in `docs/observations.md`.
       */
      framedReach = Math.min(framedReach, reach * 1.5);
    };

    /* --- screen-space affordances ----------------------------------------- */

    /** Where each live handle is on the panel, in CSS pixels. */
    const handleScreenPositions = (): { id: HandleId; x: number; y: number }[] => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!gizmo || !gizmo.handlesEnabled || !cutActive || width === 0) return [];
      const out: { id: HandleId; x: number; y: number }[] = [];
      for (const id of HANDLE_IDS) {
        const world = gizmo.handlePositions.get(id);
        if (!world) continue;
        const point = projectToScreen(world, camera, width, height);
        if (point.inFront) out.push({ id, x: point.x, y: point.y });
      }
      return out;
    };

    /**
     * Keep the cut handles the size of their own hit targets.
     *
     * They are drawn in world space and grabbed in screen space, so the two
     * numbers have to be derived from one: a handle that draws smaller than it
     * grabs swallows drags meant for the camera, and one that draws larger
     * misses when aimed at.
     */
    const rescaleAffordances = () => {
      const height = host.clientHeight;
      if (height === 0) return;
      if (!gizmo) return;
      const anchor = planeAnchor(cut, pivot);
      gizmo.setScreenScale(
        unitsPerPixel(camera, camera.position.distanceTo(anchor), height), hitRadiusPx(coarse),
      );
    };

    /**
     * Reveal the affordances for a pointer at `(x, y)` in panel pixels, or at
     * `null` for "the pointer is not here".
     *
     * The fine/coarse rule is `pointerClass.revealFor` and lives there; this
     * only measures distances and hands them over. On a coarse pointer every
     * distance resolves to full opacity, which is why a finger never has to
     * find an invisible control.
     */
    const applyReveal = (x: number | null, y: number | null) => {
      rescaleAffordances();
      const reveal = new Map<HandleId, number>();
      let hovered: HandleId | null = null;
      let nearest = Infinity;
      const grab = hitRadiusPx(coarse);

      for (const handle of handleScreenPositions()) {
        const distance = x === null || y === null
          ? Infinity
          : Math.hypot(handle.x - x, handle.y - y);
        reveal.set(handle.id, revealFor(distance, coarse));
        if (distance <= grab && distance < nearest) {
          nearest = distance;
          hovered = handle.id;
        }
      }
      gizmo?.setHandleReveal(reveal, hovered);

      // The depth arrow follows the same reveal rule, from the same module.
      const depthAway = x === null || y === null ? Infinity : depthDistance(x, y);
      gizmo?.setDepthReveal(
        revealFor(hovered === null ? depthAway : Infinity, coarse),
        hovered === null && depthAway <= grab,
      );
      schedule();
    };

    /**
     * What the pointer is over, in the order a drag resolves it.
     *
     * Hit-tested at pointerdown rather than read off a hover state, because a
     * coarse pointer has no hover: the first contact a finger makes with the
     * screen is already the press.
     */
    /** Distance in panel pixels from `(x, y)` to a projected world segment. */
    const distanceToSegment = (
      from: THREE.Vector3, to: THREE.Vector3, x: number, y: number,
    ): number => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      const a = projectToScreen(from, camera, width, height);
      const b = projectToScreen(to, camera, width, height);
      if (!a.inFront || !b.inFront) return Infinity;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lengthSq = dx * dx + dy * dy;
      if (lengthSq < 1e-9) return Math.hypot(a.x - x, a.y - y);
      const u = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / lengthSq));
      return Math.hypot(a.x + dx * u - x, a.y + dy * u - y);
    };

    const depthDistance = (x: number, y: number): number => {
      if (!gizmo || !gizmo.handlesEnabled || !cutActive || host.clientWidth === 0) return Infinity;
      const ends = gizmo.depthEnds();
      return distanceToSegment(ends.from, ends.to, x, y);
    };

    const hitTest = (x: number, y: number):
      | { kind: 'handle'; id: HandleId }
      | { kind: 'depth' }
      | null => {
      const grab = hitRadiusPx(coarse);
      let best: HandleId | null = null;
      let bestDistance = grab;
      for (const handle of handleScreenPositions()) {
        const distance = Math.hypot(handle.x - x, handle.y - y);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = handle.id;
        }
      }
      /*
       * The cut handles are the only thing in the panel a drag can grab.
       *
       * The probe used to have one — an arrow that scrubbed the sweep — and it
       * is gone. Positioning a transducer is not a drag: the probe turns about
       * three of its OWN axes, a drag has two degrees of freedom and no way to
       * say which it meant, and even the one motion a drag can express
       * unambiguously is better served by a button that steps a known amount.
       * The probe control pad is the control now, and a drag anywhere that is
       * not a cut handle orbits the camera.
       */
      if (best !== null) return { kind: 'handle', id: best };

      /*
       * The depth arrow. Tested after the edge handles because they are drawn
       * on top and are the smaller target: a drag aimed at a handle that
       * happens to pass near the shaft must move the handle.
       */
      if (depthDistance(x, y) <= grab) return { kind: 'depth' };
      return null;
    };

    /*
     * WHICH STRUCTURE IS UNDER THE POINTER.
     *
     * Only visible meshes are tested, so a click cannot isolate something the
     * learner cannot see — which is the whole point of the gesture. The
     * raycaster does not honour clipping planes, so with the cutter on it can
     * return a structure whose near half has been clipped away; that is a known
     * limitation rather than a design, and it is recorded in the observations
     * rather than papered over with a second depth pass.
     */
    const raycaster = new THREE.Raycaster();
    const structureAt = (x: number, y: number): string | null => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (width === 0 || height === 0) return null;
      raycaster.setFromCamera(
        new THREE.Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1),
        camera,
      );
      const targets = [...byStructure.values()].filter((object) => object.visible);
      const hit = raycaster.intersectObjects(targets, false)[0];
      return hit ? hit.object.name : null;
    };

    /**
     * Pre-highlight what a click would isolate.
     *
     * The same rule the cut handles follow, and from the same reasoning: a fine
     * pointer gets the affordance revealed on approach, and a coarse pointer
     * gets nothing here at all, because a touch screen has no hover and the
     * first contact a finger makes is already the press.
     */
    let highlighted: string | null = null;
    const setHighlight = (id: string | null): void => {
      if (id === highlighted) return;
      for (const candidate of [highlighted, id]) {
        if (candidate === null) continue;
        const object = byStructure.get(candidate);
        if (!(object instanceof THREE.Mesh)) continue;
        const material = object.material as THREE.MeshStandardMaterial;
        material.emissive?.setHex(candidate === id ? HIGHLIGHT_EMISSIVE : 0x000000);
      }
      highlighted = id;
      setHoveredRef.current(id);
      if (id === null) delete host.dataset.hoveredStructure;
      else host.dataset.hoveredStructure = id;
      schedule();
    };

    /*
     * Where the affordances are, published on the host element.
     *
     * A test seam, and a deliberate one: "the handles are present and hittable
     * under a coarse pointer" is a gate, and a gate that can only be checked by
     * guessing at pixel coordinates is not a gate. These are the same numbers
     * the hit test uses, so a test that drags to them exercises the real
     * dispatch rather than a parallel one. The probe control pad needs no such
     * seam — it is buttons, and a test can click a button.
     */
    const publishAffordances = (): void => {
      host.dataset.pointerClass = coarse ? 'coarse' : 'fine';
      host.dataset.cutterMode = cutter;
      host.dataset.viewerMode = viewerMode;
      /*
       * HOW LEVEL THE CAMERA IS: screen-up against superior, 1 when upright.
       *
       * A seam in BOTH builds, deliberately. "The rest pose is level" is a claim
       * nothing could check: the only published orientation is the authoring
       * one, which `check-authoring-absent` keeps out of the learner bundle by
       * name, so `Reset view` landing twelve degrees past level and rolled went
       * unnoticed until somebody looked at it. One number, and it is the number
       * that was wrong.
       */
      host.dataset.cameraLevel = camera.up.dot(lockAxis).toFixed(3);
      const handles = handleScreenPositions();
      if (handles.length > 0) {
        host.dataset.cutHandles = JSON.stringify(
          handles.map((handle) => ({
            id: handle.id, x: Math.round(handle.x), y: Math.round(handle.y),
          })),
        );
      } else {
        delete host.dataset.cutHandles;
      }
      host.dataset.probeLock = freePoseRef.current ? 'free' : 'onTrack';

    };

    const draw = () => {
      renderer.autoClear = true;
      renderer.render(scene, camera);
      if (caps?.enabled) {
        // The caps passes add to the image the anatomy pass just produced.
        renderer.autoClear = false;
        caps.render(renderer, camera);
        renderer.autoClear = true;
      }
      publishAffordances();
    };

    /*
     * One scheduler for both cases. The viewer draws ON DEMAND — a static scene
     * has no reason to burn a frame every 16 ms — so an animation is expressed
     * as "this draw wants another one after it" rather than as a second loop
     * that would have to be started, stopped and reconciled with this one.
     */
    const schedule = () => {
      if (disposed || frameHandle !== 0) return;
      frameHandle = requestAnimationFrame((now) => {
        frameHandle = 0;
        const again = stepGlide(now);
        draw();
        if (again) schedule();
      });
    };

    /**
     * Push the cutter's state into the clipping plane, the caps and the gizmo.
     *
     * The mode decides where `s` comes from, and this is the only place it does:
     *
     * * **Echo plane** — `N` is the view's imaging-plane normal and the
     *   rectangle's long edge is the sector's lateral axis, both refreshed on
     *   every frame the sweep produces, so the cutter FOLLOWS rather than having
     *   been aligned once. The slider then slides the cut along that plane's own
     *   normal, which is a real thing a learner wants and is not a reason to
     *   leave the mode.
     * * **Free** — `s` is the slider, straight through, and `N` is whatever the
     *   handles last made it.
     */
    const applyCut = () => {
      if (cutter === 'echo' && currentFrame) {
        const copied = alignedToPlane(
          new THREE.Vector3(...currentFrame.normal),
          new THREE.Vector3(...currentFrame.origin),
          pivot,
        );
        cut.normal.copy(copied.normal);
        cut.offset = copied.offset + depth;
        inPlaneU.set(...currentFrame.lateral);
      } else {
        cut.offset = depth;
      }

      planes[0].copy(clippingPlane(cut, pivot));
      host.dataset.cutActive = String(cutActive);
      host.dataset.cutFlipped = String(cut.flipped);
      host.dataset.cutOpenToCamera = String(
        cutActive && cameraFacingFlip(cut, pivot, camera.position) === cut.flipped,
      );
      // The ghost is the other half-space of the same plane.
      ghostPlanes[0].copy(planes[0]).negate();
      ghosts.visible = cutActive && ghostOn;
      caps?.setPlane(planeAnchor(cut, pivot), cut.normal);
      if (gizmo) {
        gizmo.handlesEnabled = cutter === 'free';
        basis = gizmo.update(planeAnchor(cut, pivot), cut.normal, inPlaneU, cut.flipped);
        inPlaneU.copy(basis.u);
        /*
         * Echo-synced: the rectangle is not drawn at all. The wedge already
         * shows where that plane is, and a second outline on the same plane
         * says there are two objects there when the whole claim of the mode is
         * that the cut IS the echo's plane. It comes back in Free mode, where
         * the plane is a separate object again and has to be grabbable.
         */
        gizmo.visible = cutActive && cutter === 'free';
      }
      if (caps) caps.enabled = cutActive;
      for (const object of byStructure.values()) {
        if (!(object instanceof THREE.Mesh)) continue;
        const material = object.material as THREE.Material;
        const next = cutActive ? planes : [];
        // three.js recompiles when clipping switches between "some" and "none",
        // so only touch the material when the count actually changes.
        if ((material.clippingPlanes?.length ?? 0) !== next.length) {
          material.clippingPlanes = next;
          material.needsUpdate = true;
        }
      }
    };

    /** The probe and its arrow exist only in echo mode, and only with a sweep. */
    const syncProbeObjects = () => {
      const view = pack.views[viewIndexRef.current];
      /*
       * EXPLORE HAS NO PROBE, in any build. Echo is where a probe lives.
       *
       * Both halves of that are load-bearing. A transducer floating beside the
       * model in the mode that is defined as "the heart on its own" is a mode
       * saying two things at once — the owner's rule, and the same reasoning
       * that made isolate Explore-only.
       *
       * And in ECHO an authoring pose is drawn even when the pack has no
       * `views[]`. That is the five packs with no `echo_volume`, which are
       * exactly the ones with no authored pose: an author is in Echo to place a
       * PROBE, and a placement needs no volume — the wedge on the model is the
       * feedback. Without this the tool would place blind on the packs it
       * exists for. Folded out with the flag off, where a pack with no views
       * cannot reach Echo at all.
       */
      const authoringPose = AUTHORING_ENABLED && freePoseRef.current !== null;
      const wanted = loaded
        && viewerMode === 'echo'
        && imagingViewActive
        && (view !== undefined || authoringPose);

      if (!wanted) {
        if (probe) {
          scene.remove(probe.object);
          probe.dispose();
          probe = null;
        }
        host.dataset.probe = 'absent';
        return;
      }

      if (!probe && currentFrame) {
        probe = new ProbeIndicator(currentFrame);
        scene.add(probe.object);
      }
      /*
       * A test seam, for the same reason the cut handles and the structure
       * count have one: "Explore draws no probe" is a rule, and checking it by
       * reading pixels out of a WebGL canvas measures the readback as much as
       * the scene. This is the scene's own answer.
       */
      host.dataset.probe = probe ? 'present' : 'absent';
    };

    /**
     * Apply one pose-derived frame to every 3D consumer.
     *
     * Takes a MODEL-space frame and converts once, here. Every consumer below
     * — the probe indicator, the wedge it carries, the beam-dim uniforms and
     * the echo-synced cutter — draws in body space, so this is the single
     * boundary between the space poses are authored in and the space the scene
     * is rendered in. `currentFrame` holds the BODY-space frame, because every
     * later reader of it is a renderer.
     *
     * One conversion rather than four is not tidiness: four would be four
     * chances for one consumer to be left in model space, and with an identity
     * registration that mistake is invisible.
     */
    const applyImagingFrame = (modelFrame: ImagingFrame, requestDraw: boolean) => {
      const frame = frameToBody(modelToBody, modelFrame);
      currentFrame = frame;
      if (AUTHORING_ENABLED) syncProbeObjects();
      probe?.update(frame);
      for (const uniforms of dimUniforms) setBeamFrame(uniforms, frame);
      if (cutter === 'echo') applyCut();
      if (requestDraw) schedule();
    };

    /** Publish the exact transient pose used by both the 3D and echo panels. */
    const publishAuthoringPose = (pose: ProbePose, requestDraw: boolean) => {
      freePoseRef.current = pose;
      onFreePoseRef.current?.(pose);
      applyImagingFrame(imagingFrame(pose), requestDraw);
    };

    /* --- input ------------------------------------------------------------ */
    let horizonLocked = false;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    /** Where the press started, so a pointerup can tell a click from a drag. */
    let pressX = 0;
    let pressY = 0;

    /**
     * The state a gesture freezes at pointerdown.
     *
     * A rotation gesture freezes its pivot so the plane cannot drift from a
     * continuously recomputed one, and it freezes the START NORMAL for a
     * related reason: the rotation is applied to it from the drag's TOTAL
     * offset, so the same gesture lands in the same place whatever rate the
     * pointer was sampled at, and dragging back to where you started returns
     * the plane. The arrow freezes `t` and its screen tangent for exactly the
     * same reason.
     */
    let gesture:
      | {
          kind: 'handle';
          normal: THREE.Vector3;
          direction: THREE.Vector3;
          right: THREE.Vector3;
          up: THREE.Vector3;
          startX: number;
          startY: number;
        }
      | {
          kind: 'depth';
          startOffset: number;
          normal: THREE.Vector3;
          right: THREE.Vector3;
          up: THREE.Vector3;
          unitsPerPixel: number;
          startX: number;
          startY: number;
        }
      | { kind: 'camera' }
      | null = null;

    /** Pointer position in panel pixels. */
    const localPoint = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    const onPointerDown = (event: PointerEvent) => {
      dragging = true;
      pressX = event.clientX;
      pressY = event.clientY;
      // The learner's hand outranks an animation in flight. The selected pose
      // lands exactly, while the camera stays where the hand took control.
      cancelGlide(true);
      lastX = event.clientX;
      lastY = event.clientY;

      const local = localPoint(event);
      const hit = hitTest(local.x, local.y);

      if (hit?.kind === 'handle') {
        gesture = {
          kind: 'handle',
          normal: cut.normal.clone(),
          direction: handleDirection(hit.id, basis.u, basis.v),
          right: new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
          up: new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion),
          startX: event.clientX,
          startY: event.clientY,
        };
        // Hold the grabbed handle lit for the whole drag, so the object being
        // moved stays identified while the pointer wanders off it.
        gizmo?.setHandleReveal(
          new Map(HANDLE_IDS.map((id) => [id, id === hit.id ? 1 : 0.35])), hit.id,
        );
      } else if (hit?.kind === 'depth') {
        gesture = {
          kind: 'depth',
          startOffset: depth,
          normal: cut.normal.clone(),
          right: new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
          up: new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion),
          // Frozen with the rest of the gesture, so the plane does not change
          // gear if the camera moves under a drag that is already running.
          unitsPerPixel: unitsPerPixel(
            camera,
            camera.position.distanceTo(planeAnchor(cut, pivot)),
            host.clientHeight,
          ),
          startX: event.clientX,
          startY: event.clientY,
        };
        gizmo?.setDepthReveal(1, true);
      } else {
        gesture = { kind: 'camera' };
      }

      renderer.domElement.setPointerCapture(event.pointerId);
      schedule();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!dragging || !gesture) {
        const local = localPoint(event);
        applyReveal(local.x, local.y);
        // A handle under the pointer outranks the anatomy behind it: what a
        // press does there is tip the plane, so that is what to pre-announce.
        if (onStructureClickRef.current && !coarse) {
          setHighlight(hitTest(local.x, local.y) ? null : structureAt(local.x, local.y));
        }
        return;
      }
      // A drag has begun; the click it might have been is off, and so is the
      // hint that it was coming.
      setHighlight(null);

      if (gesture.kind === 'handle') {
        /*
         * Tip `N` about the frozen pivot, holding `s`. Only reachable in Free
         * mode, because the handles are neither drawn nor hittable when the
         * cutter is following the echo plane.
         */
        cut.normal.copy(tiltedNormal(
          gesture.normal,
          gesture.direction,
          gesture.right,
          gesture.up,
          event.clientX - gesture.startX,
          event.clientY - gesture.startY,
          HANDLE_RADIANS_PER_PIXEL,
        ));
        applyCut();
      } else if (gesture.kind === 'depth') {
        /*
         * Slide the plane along its own normal. It writes the same `s` the
         * readout shows and the shift-wheel writes — one value, and now one
         * control in the picture rather than a slider outside it.
         */
        onCutOffset(draggedOffset(
          gesture.startOffset,
          gesture.normal,
          gesture.right,
          gesture.up,
          event.clientX - gesture.startX,
          event.clientY - gesture.startY,
          gesture.unitsPerPixel,
        ));
      } else {
        /*
         * No clamp anywhere: the model turns all the way over. See `orbit.ts`.
         * With the horizon LOCKED — Echo mode only, off by default — horizontal
         * drag turns about the model's own long axis instead and the result is
         * re-levelled, so the heart cannot accumulate roll while a trainee is
         * being taught which way up it goes.
         */
        orientation = horizonLocked
          ? lockedDragOrientation(
            orientation, event.clientX - lastX, event.clientY - lastY, lockAxis,
          )
          : dragOrientation(
            orientation, event.clientX - lastX, event.clientY - lastY,
          );
        applyCamera();
      }

      lastX = event.clientX;
      lastY = event.clientY;
      schedule();
    };

    const onPointerUp = (event: PointerEvent) => {
      const wasCamera = dragging && gesture?.kind === 'camera';
      dragging = false;
      gesture = null;
      if (renderer.domElement.hasPointerCapture(event.pointerId)) {
        renderer.domElement.releasePointerCapture(event.pointerId);
      }
      const local = localPoint(event);
      /*
       * A CLICK WITHOUT A DRAG ISOLATES what is under it, and empty space shows
       * everything again.
       *
       * Only a gesture that would have orbited the camera can become a click: a
       * press that grabbed a cut handle or the depth arrow was aiming at that
       * object, and a short one is a nudge that did nothing rather than a click
       * on the anatomy behind it.
       */
      const travel = Math.hypot(event.clientX - pressX, event.clientY - pressY);
      if (wasCamera && travel <= CLICK_SLOP_PX && onStructureClickRef.current) {
        onStructureClickRef.current(structureAt(local.x, local.y));
      }
      applyReveal(local.x, local.y);
    };

    const onPointerLeave = () => {
      if (dragging) return;
      setHighlight(null);
      applyReveal(null, null);
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      cancelGlide(true);
      /*
       * Wheel WITHOUT a modifier always zooms — in every mode, no exceptions.
       * Shift-wheel translates the cutter along `N`, and only when the cutter
       * is actually on; otherwise the modifier falls through to zoom rather
       * than silently doing nothing.
       */
      if (event.shiftKey && cutActive) {
        const step = reach * 0.02;
        onCutOffset(Math.max(-reach, Math.min(reach, depth - Math.sign(event.deltaY) * step)));
        return;
      }
      /*
       * Zoom step per notch. Deliberately small: a wheel that crosses the whole
       * useful range of distances in three notches is a wheel that cannot be
       * used to look at something slightly closer.
       */
      radius = Math.max(40, Math.min(3000, radius * (1 + Math.sign(event.deltaY) * 0.04)));
      applyCamera();
      applyReveal(null, null);
      schedule();
    };

    /*
     * The wheel writes back through React state rather than mutating `cut`
     * directly, so the depth arrow and readout move with it. One `s`, two
     * interaction paths, no reconciliation step.
     */
    let onCutOffset: (value: number) => void = () => {};

    const element = renderer.domElement;
    element.addEventListener('pointerdown', onPointerDown);
    element.addEventListener('pointermove', onPointerMove);
    element.addEventListener('pointerup', onPointerUp);
    element.addEventListener('pointercancel', onPointerUp);
    element.addEventListener('pointerleave', onPointerLeave);
    element.addEventListener('wheel', onWheel, { passive: false });

    const resize = () => {
      const { clientWidth, clientHeight } = host;
      if (clientWidth === 0 || clientHeight === 0) return;
      renderer.setSize(clientWidth, clientHeight, false);
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      // Frame once, when the model and a real viewport size are both known.
      if (!framed && !bounds.isEmpty()) {
        /*
         * And POINT it once, at the same moment. The rest pose depends on what
         * is on screen, and the first frame is the one the neutral presentation
         * is judged by — a pack with no chest used to get the oblique heart
         * rest here and only the two with one were ever turned to the front.
         */
        orientation = restOrientation().clone();
        radius = framingRadius();
        framed = true;
        applyCamera();
      }
      rescaleAffordances();
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    /* --- load ------------------------------------------------------------- */
    new GLTFLoader().load(
      gltfUrl,
      (gltf) => {
        if (controller.signal.aborted || disposed) return;

        const pose = pack.meshes.canonical_pose;
        gltf.scene.position.set(...(pose.position as [number, number, number]));
        gltf.scene.rotation.set(
          ...(pose.rotation_euler_xyz_deg.map((d) => (d * Math.PI) / 180) as [number, number, number]),
        );
        gltf.scene.scale.setScalar(pose.scale);
        /*
         * `model_to_body` sits OUTSIDE `canonical_pose`, as its own parent.
         *
         * Two transforms, two owners, and keeping them separate is the point.
         * `canonical_pose` is the pack's statement about presenting its own
         * mesh; the body registration is a fact about pairing that pack with a
         * reference body, and it lives in the body-context document with its
         * own residuals and its own licence. Multiplying them together here
         * would work and would lose that distinction the first time anyone
         * needed to read one back out.
         *
         * The composition is what `modelRoot.matrixWorld` then IS, so
         * `viewAnchor`'s existing world-to-model inverse keeps working with no
         * change: it inverts whatever the chain happens to be.
         */
        const bodyRoot = new THREE.Group();
        bodyRoot.matrixAutoUpdate = false;
        const r = modelToBody.rotation;
        bodyRoot.matrix.set(
          r[0], r[1], r[2], modelToBody.translation[0],
          r[3], r[4], r[5], modelToBody.translation[1],
          r[6], r[7], r[8], modelToBody.translation[2],
          0, 0, 0, 1,
        );
        bodyRoot.add(gltf.scene);
        gltf.scene.updateMatrixWorld(true);
        bodyRoot.updateMatrixWorld(true);

        const bloodPool = new Set(
          pack.meshes.structures.filter((s) => s.blood_pool).map((s) => s.id),
        );
        /*
         * Which structures the PACK says it has identified. Not "which ones the
         * palette knows": every BodyParts3D part is identified and none of them
         * is in the palette, and rendering those two states the same grey said
         * something false about 82 of 86 structures (observation 24).
         */
        const unidentified = new Set(
          pack.meshes.structures.filter((s) => !s.identified).map((s) => s.id),
        );
        /*
         * NODE NAME -> STRUCTURE ID, resolved once, at the only boundary where
         * the two are ever different.
         *
         * `mesh_node` is the glTF node a structure is drawn from and `id` is
         * what the rest of the app calls it, and everything downstream of this
         * traversal — the hidden set, the colour, the hover label, the isolate,
         * the caps, the echo's label table — speaks in ids. They were equal in
         * every pack until `normal-rodero`'s fourteen tagged regions were named
         * on 2026-08-22: the names changed, the committed asset did not,
         * because its bytes are pinned by two view-candidate evidence sets and
         * by the pack's public-Git rights record.
         *
         * This viewer treated the node's name AS the id, so the moment they
         * diverged the hidden set named structures the scene had never heard of
         * and isolating one chamber drew fifteen. Translating here, once, is
         * what `mesh_node` is for; the alternative was to leave every consumer
         * to remember which of the two names it was holding.
         */
        const idForNode = new Map(
          pack.meshes.structures
            .filter((structure) => structure.mesh_node !== null)
            .map((structure) => [structure.mesh_node as string, structure.id]),
        );
        const capSources: CapSource[] = [];
        /*
         * The palette colour each structure started with.
         *
         * Brightness and tint are recomputed FROM this rather than applied to
         * whatever the material currently holds: a multiplier applied to an
         * already-multiplied colour compounds, and a tint that had already
         * spent the chroma cannot get it back.
         */
        const baseColour = new Map<string, number>();

        gltf.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          // From here down `object.name` IS the structure id, so that no code
          // below this line has to know the distinction exists.
          object.name = idForNode.get(object.name) ?? object.name;
          byStructure.set(object.name, object);
          const isPool = bloodPool.has(object.name);
          const colour = structureColour(object.name, isPool, !unidentified.has(object.name));
          baseColour.set(object.name, colour);
          object.material = new THREE.MeshStandardMaterial({
            // Blood pool reads as lumen, not tissue: translucent and cool, so a
            // cast-shaped pack cannot be mistaken for a wall-shaped one.
            color: colour,
            roughness: 0.55,
            metalness: 0.05,
            /*
             * TRANSLUCENT ONLY WHERE IT MEANS SOMETHING — blood pool, and
             * nothing else.
             *
             * Unnamed structures used to be drawn at 0.95 opacity, as a hint
             * that they had not been identified. That hint cost more than it
             * was worth. A `transparent` material goes into three.js's
             * transparent pass, which sorts per OBJECT and never per triangle;
             * with `DoubleSide` geometry that makes a mesh's own far surface
             * blend over its near one in an order that changes as the camera
             * turns. On a pack of fourteen unnamed structures it was a
             * shimmer. On BodyParts3D, where all 86 are unnamed, it read as
             * structures popping in and out of existence under orbit.
             *
             * Five per cent of alpha was never visible anyway. If "we have not
             * identified this" needs saying, it needs saying in something a
             * viewer can actually see — a hue or a hatch — and that is a
             * palette decision, not a reason to keep a rendering hazard.
             *
             * Blood pool stays genuinely translucent at 0.45, because seeing
             * the wall through the lumen is the whole point of it, and it is a
             * handful of objects rather than most of them.
             */
            transparent: isPool,
            opacity: isPool ? 0.45 : 1,
            side: THREE.DoubleSide,
          });
          dimUniforms.push(applyBeamDim(object.material));
          /*
           * The removed half, as a ghost. It shares the SAME geometry — a
           * second Mesh over one BufferGeometry costs a draw call, not a second
           * copy of 180k vertices — and carries the reversed clipping plane, so
           * the two halves are exactly complementary by construction rather
           * than by two numbers being kept in agreement.
           *
           * `depthWrite: false` because a ghost must not hide the cut face
           * behind it; unlit because a faintly shaded shell reads as tissue,
           * and this is a hint about what was taken away.
           */
          const ghost = new THREE.Mesh(object.geometry, new THREE.MeshBasicMaterial({
            color: colour,
            transparent: true,
            opacity: 0.07,
            depthWrite: false,
            side: THREE.DoubleSide,
            clippingPlanes: ghostPlanes,
          }));
          ghost.matrixAutoUpdate = false;
          ghost.matrix.copy(object.matrixWorld);
          ghost.renderOrder = -1;
          ghosts.add(ghost);
          ghostFor.set(object.name, ghost);
          /*
           * BLOOD POOL IS NOT CAPPED.
           *
           * A cast source models a chamber as a solid — BodyParts3D's left
           * ventricular cavity is a 98 mL lump of geometry — so capping it at
           * the cut plane paints a solid disc of "blood" across the opening and
           * the chamber reads as filled. It is filled, in the file. It is not
           * filled in a heart.
           *
           * Leaving the cut face open is the honest rendering: the clip removes
           * the near half of the cast and the learner looks straight into the
           * chamber, through the translucent lumen shell, at the wall and the
           * papillary muscles behind it. Tissue still caps, because tissue cut
           * across really does present a face.
           *
           * Nothing else changes for these structures — they still draw, still
           * ghost, still clip. The cap is the only thing withheld.
           */
          if (capsAtCut({ blood_pool: isPool })) {
            capSources.push({
              id: object.name,
              geometry: object.geometry,
              matrix: object.matrixWorld.clone(),
              color: new THREE.Color(colour),
            });
          }
        });
        /*
         * HEART APPEARANCE: brightness, tint, and what a cut face is painted.
         *
         * All three recompute from the palette colour the structure started
         * with, so any combination is reachable from any other. The cap colour
         * follows the surface for `tissue`, takes the blood-pool colour for
         * `blood` — which is what a cavity reads as on the echo beside it — and
         * takes one neutral for `distinct`, which says "this is a section" and
         * nothing about what was cut.
         */
        applyHeartAppearance = (settings: ModelSettings['heart']) => {
          for (const [id, base] of baseColour) {
            const tinted = tintedColour(base, settings);
            const object = byStructure.get(id);
            if (object instanceof THREE.Mesh) {
              (object.material as THREE.MeshStandardMaterial).color.setHex(tinted);
            }
            const ghost = ghostFor.get(id);
            if (ghost) (ghost.material as THREE.MeshBasicMaterial).color.setHex(tinted);
            caps?.setColour(id, new THREE.Color(
              settings.cutFace === 'tissue' ? tinted
                : settings.cutFace === 'blood' ? tintedColour(BLOOD_POOL_COLOUR, settings)
                  : tintedColour(CUT_FACE_DISTINCT, settings),
            ));
          }
          schedule();
        };
        applyHeartAppearance(modelSettingsRef.current.heart);
        applyLighting(modelSettingsRef.current.lighting);
        for (const uniforms of dimUniforms) {
          setBeamDimTuning(
            uniforms,
            modelSettingsRef.current.beamDim.luminance,
            modelSettingsRef.current.beamDim.saturation,
          );
        }

        scene.add(bodyRoot);
        modelRoot = gltf.scene;

        bounds = new THREE.Box3().setFromObject(gltf.scene);
        const centre = bounds.getCenter(new THREE.Vector3());
        /*
         * `C` is interaction.pivot when supplied, else the model-bounds
         * centroid — and the pack states it in MODEL space, so it is carried
         * through `canonical_pose` before anything in world space uses it. The
         * pose is identity in today's packs, which is exactly why doing this
         * wrong here would go unnoticed until the first posed pack.
         */
        pivot = pack.interaction?.pivot
          ? new THREE.Vector3(...(pack.interaction.pivot as [number, number, number]))
              .applyMatrix4(gltf.scene.matrixWorld)
          : centre;
        reach = enclosingRadius(gltf.scene, pivot);
        surfacePoints = sampleSurface(gltf.scene);
        measureFraming();
        radius = framingRadius();

        // The cap quad only has to cover the model's cross-section from any
        // angle; the bounding-sphere diameter is the smallest size that always
        // does. The clipping itself remains infinite — this is just a mesh.
        const span = bounds.getBoundingSphere(new THREE.Sphere()).radius * 2.2;
        caps = new StencilCaps(capSources, span);
        caps.setClippingPlanes(planes);
        dimUniforms.push(caps.beamUniforms);

        // The cutter, drawn as the rectangle a cross-section actually is, with
        // the four edge handles that turn it.
        gizmo = new CutPlaneGizmo(reach);
        scene.add(gizmo.object);
        // Seed the long edge from the pack's own plane so the first frame is
        // not an arbitrary roll.
        inPlaneU.copy(planeBasis(cut.normal).u);

        const view = pack.views[viewIndexRef.current];
        if (view) {
          currentFrame = frameToBody(modelToBody, freePoseRef.current
            ? imagingFrame(freePoseRef.current)
            : frameAt(view.probe, view.sweep, scrubRef.current));
          for (const uniforms of dimUniforms) setBeamFrame(uniforms, currentFrame);
        }

        loaded = true;
        syncProbeObjects();

        /*
         * The reference chest, loaded BEHIND the standing heart.
         *
         * Deliberately after `loaded = true`: the heart is already framed and
         * interactive by this point, and the chest is scenery. If this never
         * resolves, everything above it still works — which is the requirement,
         * not a happy accident of ordering.
         *
         * It arrives visible since 2026-08-23, because the owner's call is now
         * that a whole upright chest IS what the app is on first load. When it
         * lands into the neutral presentation it also takes the camera: the
         * scene was framed and pointed at a heart, and this screen is a picture
         * of a chest.
         */
        if (chestGltfUrl) {
          loadChestContext(chestGltfUrl)
            .then((context) => {
              if (controller.signal.aborted || disposed) {
                context.dispose();
                return;
              }
              chest = context;
              chestRef.current = context;
              if (AUTHORING_ENABLED) setSkinMeasurable(context.hasSkinSurface);
              context.setVisible(chestShown);
              scene.add(context.object);
              host.dataset.chest = 'loaded';
              for (const [control, opacity] of Object.entries(modelSettingsRef.current.body)) {
                context.setGroupOpacity(control as ChestControl, opacity);
              }
              if (framed && !imagingViewActive && chestShown) {
                orientation = restOrientation().clone();
                radius = framingRadius();
                applyCamera();
              }
              schedule();
            })
            .catch((error: unknown) => {
              if (controller.signal.aborted || disposed) return;
              chestProblem = (error as Error).message;
              host.dataset.chest = 'failed';
              // Nothing else happens. The heart and the echo are untouched.
              schedule();
            });
        } else {
          host.dataset.chest = 'absent';
        }

        /*
         * The remaining keyframes, loaded BEHIND the standing scene.
         *
         * Frame 0 is already built, framed and interactive; the rest arrive
         * afterwards and only then does the cine control come alive. Loading
         * them first would hold the viewer black for the whole set, and the
         * first frame alone is a perfectly good static model in the meantime.
         *
         * Only geometry is taken from them. Materials, ghosts, caps and the
         * camera framing all stay frame 0's, so playback swaps the surfaces and
         * changes nothing else — in particular the camera does not re-frame per
         * frame, which would make the heart pulse in the viewport for reasons
         * that have nothing to do with the heart.
         */
        cineGeometry.push(new Map([...byStructure].flatMap(([id, object]) =>
          object instanceof THREE.Mesh ? [[id, object.geometry] as const] : [])));
        const rest = (frameUrls ?? []).slice(1);
        if (rest.length > 0) {
          const loader = new GLTFLoader();
          Promise.all(rest.map((url) => loader.loadAsync(url)))
            .then((frames) => {
              if (controller.signal.aborted || disposed) return;
              for (const frame of frames) {
                const geometry = new Map<string, THREE.BufferGeometry>();
                frame.scene.traverse((object) => {
                  if (object instanceof THREE.Mesh) geometry.set(object.name, object.geometry);
                });
                cineGeometry.push(geometry);
              }
              host.dataset.cineFrames = String(cineGeometry.length);
              setCineReady(true);
            })
            .catch(() => {
              // A missing frame leaves the pack a static model rather than a
              // broken one. `validate:packs` checks every frame file exists, so
              // reaching here means a transport failure, not a bad pack.
              host.dataset.cineFrames = 'failed';
            });
        }
        applyCut();
        applyCamera();
        resize();
        applyReveal(null, null);
        host.dataset.viewerReady = 'true';
        setStatus('ready');
      },
      undefined,
      (cause) => {
        if (controller.signal.aborted) return;
        console.warn('anatomy viewer: glTF load failed.', cause);
        setStatus('unavailable');
      },
    );

    apiRef.current = {
      clearanceMm: (point) => {
        /*
         * The caller holds a MODEL-space probe origin; `surfacePoints` is the
         * sampled heart surface in BODY space. Converting the one point is both
         * cheaper and safer than converting the few thousand surface samples,
         * and it keeps this API model-space like every other pose-shaped input.
         *
         * HEART ONLY, and it must stay that way: this bounds how close the
         * transducer may stand to tissue, and folding chest geometry into it
         * would let a rib decide the probe stand-off.
         */
        const world = pointToBody(modelToBody, point as [number, number, number]);
        let nearest = Infinity;
        for (let i = 0; i < surfacePoints.length; i += 3) {
          const dx = surfacePoints[i] - world[0];
          const dy = surfacePoints[i + 1] - world[1];
          const dz = surfacePoints[i + 2] - world[2];
          const squared = dx * dx + dy * dy + dz * dz;
          if (squared < nearest) nearest = squared;
        }
        return nearest === Infinity ? Infinity : Math.sqrt(nearest);
      },
      /*
       * Which half to remove, so the cut opens TOWARD the viewer.
       *
       * `clippingPlane` keeps `dot(N, X - C) <= s`, so it discards the `+N`
       * half. That is the right half to lose when the camera is on the `+N`
       * side and the wrong one when it is not — and on the wrong side the
       * learner sees an intact heart from the back of the cut and reasonably
       * concludes the cutter is broken. (Until the cap quads were depth-tested
       * this was invisible, because the cut faces painted straight over the
       * tissue in front of them.)
       *
       * Evaluated when the cut is set up and at saved-view transition endpoints,
       * rather than continuously: a cut that flipped itself halfway through a
       * manual orbit would be worse than one facing the wrong way, and `Reverse`
       * is right there.
       */
      cutShouldFaceCamera: () => {
        return cameraFacingFlip(cut, pivot, camera.position);
      },
      setFrame: (frame) => {
        applyImagingFrame(frame, true);
      },
      setHidden: (next) => {
        let index = 0;
        for (const [id, object] of byStructure) {
          object.visible = !next.has(id);
          caps?.setVisible(id, !next.has(id));
          const ghost = ghosts.children[index];
          if (ghost) ghost.visible = !next.has(id);
          index += 1;
        }
        /*
         * A test seam, for the same reason the cut handles have one: "isolating
         * a structure actually takes the others off the model" is a gate, and
         * checking it by reading pixels out of a WebGL canvas measures the
         * readback as much as the scene. This is the scene's own answer.
         */
        const drawn = [...byStructure.keys()].filter((id) => !next.has(id));
        host.dataset.drawnStructures = String(drawn.length);
        host.dataset.structureCount = String(byStructure.size);
        // A highlight on something no longer drawn would outlive its object.
        if (highlighted !== null && next.has(highlighted)) setHighlight(null);
        schedule();
      },
      setCut: (next) => {
        cutActive = next.enabled;
        depth = next.offset;
        cut.flipped = next.flipped;
        applyCut();
        applyReveal(null, null);
        schedule();
      },
      setHorizonLock: (on) => {
        horizonLocked = on;
        host.dataset.horizonLock = on ? 'on' : 'off';
        /*
         * Turning it ON levels what is already on screen rather than jumping to
         * a canonical pose: the learner keeps looking at what they were looking
         * at and the horizon comes straight under it. `levelled` moves the
         * screen's up and never the view direction, which is what makes that
         * true rather than merely close.
         */
        if (on) {
          const level = levelled(orientation, lockAxis);
          if (level) {
            orientation = level;
            applyCamera();
          }
        }
        schedule();
      },
      setPointerClass: (next) => {
        coarse = next;
        applyReveal(null, null);
      },
      /**
       * A different view of the SAME model.
       *
       * Everything the scene holds — the glTF, the chest, the caps, the surface
       * sample — belongs to the pack and not to the view, so none of it is
       * rebuilt. What changes is what the camera has to fit, where the probe
       * is, and which plane the echo-synced cutter follows.
       */
      setViewIndex: (moveCamera) => {
        const view = pack.views[viewIndexRef.current];
        if (view) {
          currentFrame = frameToBody(modelToBody, freePoseRef.current
            ? imagingFrame(freePoseRef.current)
            : frameAt(view.probe, view.sweep, scrubRef.current));
          for (const uniforms of dimUniforms) setBeamFrame(uniforms, currentFrame);
        }
        measureFraming();
        if (framed) {
          radius = framingRadius();
          applyCamera();
        }
        syncProbeObjects();
        applyCut();
        /*
         * Turning the model to face the new view's plane is the same
         * explanation an authoring transition gives, and opening a view without
         * one leaves the reader to work out what moved. Camera only.
         *
         * NOT WHEN A POSE TRANSITION IS ALREADY CARRYING IT *(2026-08-23)*.
         * `glideTo` opens with `cancelGlide(true)`, which lands the pose
         * instantly and then eases the camera alone — so this line, arriving one
         * commit after `transitionAuthoringPose` started, was tearing the probe
         * off the clock the camera was on. It is the same destination either
         * way: the pose glide is already aimed at this view's frame.
         */
        if (moveCamera && currentFrame && !preventAuthoringAutoRotationRef.current
          && glide?.pose === undefined) {
          glideTo(echoOrientation(currentFrame));
        }
        reconcileEchoCutFacingCamera();
        schedule();
      },
      setMode: (next) => {
        cancelGlide(true);
        const wasFramedFor = framedReach;
        viewerMode = next;
        measureFraming();
        // Explore has no probe, so it can hold the model closer. Re-frame only
        // when the thing to fit actually changed.
        if (framed && framedReach !== wasFramedFor) {
          radius = framingRadius();
          applyCamera();
        }
        if (next === 'explore' || !imagingViewActive) cutter = 'free';
        // Explore has no beam, so nothing is marked as outside one — and the
        // learner's own choice is kept, not overwritten, so it returns with the
        // mode.
        const strength = next === 'explore' || !imagingViewActive ? 0 : beamStrength;
        for (const uniforms of dimUniforms) uniforms.uBeamDim.value = strength;
        syncProbeObjects();
        applyCut();
        applyReveal(null, null);
        schedule();
      },
      /*
       * Switching modes moves the NUMBER, never the plane.
       *
       * Echo -> Free adopts the plane the learner is looking at, expressed as
       * `s` from the pivot, so the rectangle does not jump at the moment it
       * becomes draggable. Free -> Echo re-acquires the view's plane, and the
       * depth resets to zero because zero is now "coincident with the echo".
       */
      setCutterMode: (next) => {
        if (next === cutter) return depth;
        depth = next === 'free' ? cut.offset : 0;
        cutter = next;
        applyCut();
        applyReveal(null, null);
        schedule();
        return depth;
      },
      /*
       * AUTHORING ONLY. Folded to `() => null` with the flag off, which drops
       * the body — and with it every reference the authoring modules have into
       * the scene — out of the learner bundle.
       *
       * The radius is the EXACT enclosing radius about the bounds centre, the
       * same walk `reach` uses about `C`, rather than the half-diagonal of the
       * bounding box. The box diagonal overstates an elongated heart by a long
       * way, and a standoff derived from an overstated radius parks the
       * transducer needlessly far out.
       */
      viewAnchor: AUTHORING_ENABLED
        ? () => {
          if (!loaded || !modelRoot || bounds.isEmpty()) return null;
          const centreWorld = bounds.getCenter(new THREE.Vector3());
          const radiusWorld = enclosingRadius(modelRoot, centreWorld);

          const toModel = new THREE.Matrix4().copy(modelRoot.matrixWorld).invert();
          const centre = centreWorld.clone().applyMatrix4(toModel);
          const forward = new THREE.Vector3(0, 0, -1)
            .applyQuaternion(camera.quaternion).transformDirection(toModel);
          const right = new THREE.Vector3(1, 0, 0)
            .applyQuaternion(camera.quaternion).transformDirection(toModel);

          // `canonical_pose.scale` is a single uniform number by schema, so one
          // division carries a world length back into model units.
          const scale = pack.meshes.canonical_pose.scale || 1;

          return {
            forward: [forward.x, forward.y, forward.z],
            right: [right.x, right.y, right.z],
            centre: [centre.x, centre.y, centre.z],
            radius: radiusWorld / scale,
          };
        }
        : () => null,
      /*
       * BODY CONTEXT: the reference chest.
       *
       * Every one of these acts on scenery. None of them touches `bounds`,
       * `reach`, `framedReach`, `pivot` or `surfacePoints` — the chest must not
       * be able to move the camera's default framing or decide how close the
       * probe may stand to tissue — except `fitChest`, which is an EXPLICIT
       * action the learner asks for and which never becomes the default.
       */
      setChestVisible: (on) => {
        const was = chestShown;
        chestShown = on;
        chest?.setVisible(on);
        // The neutral presentation frames the CHEST, so whether there is one
        // changes what the camera has to fit.
        if (framed && was !== on && !imagingViewActive) {
          radius = framingRadius();
          applyCamera();
        }
        schedule();
      },
      setChestGroupVisible: (control, on) => {
        chest?.setGroupVisible(control, on);
        schedule();
      },
      setChestGroupOpacity: (control, opacity) => {
        chest?.setGroupOpacity(control, opacity);
        schedule();
      },
      setHeartAppearance: (settings) => applyHeartAppearance?.(settings),
      setLighting: (settings) => applyLighting(settings),
      setBeamDimTuning: (luminance, saturation) => {
        for (const uniforms of dimUniforms) setBeamDimTuning(uniforms, luminance, saturation);
        schedule();
      },
      fitChest: () => {
        if (!chest || !chestShown) return;
        // Frames the chest without touching `radius`'s own inputs, so `Reset`
        // still returns to the heart's framing exactly.
        const chestRadius = chest.radiusAbout(pivot);
        if (chestRadius <= 0) return;
        radius = frameDistance(chestRadius, camera.fov);
        applyCamera();
        schedule();
      },
      chestState: () => (chest === null
        ? { loaded: false, problem: chestProblem }
        : { loaded: true, problem: null }),
      setGhost: (on) => {
        ghostOn = on;
        ghosts.visible = cutActive && ghostOn;
        schedule();
      },
      setBeamDim: (strength) => {
        beamStrength = strength;
        const value = viewerMode === 'explore' || !imagingViewActive ? 0 : strength;
        for (const uniforms of dimUniforms) uniforms.uBeamDim.value = value;
        schedule();
      },
      resetCamera: () => {
        radius = framingRadius();
        glideTo(restOrientation());
      },
      /*
       * CAMERA ONLY, and structurally so: `echoOrientation` takes an
       * ImagingFrame and returns a rotation. It cannot reach the wedge, the
       * view or the pack, and nothing here writes to any of them — the free
       * cutter's `{N, s}` and the saved `views[]` are both untouched.
       */
      // Takes a MODEL-space frame, like every other pose-shaped input on this
      // API, and converts before the camera reads it. The camera lives in body
      // space; the caller holds the pose the echo panel is drawing.
      matchEchoOrientation: (frame) => glideTo(
        echoOrientation(frameToBody(modelToBody, frame)),
      ),
      setImagingActive: (next, moveCamera) => {
        cancelGlide(false);
        imagingViewActive = next;
        host.dataset.imagingActive = String(next);

        if (!next) {
          /*
           * The cutter goes FREE, because there is no imaging plane for it to
           * follow. It does not go OFF: the app opens on this state and the cut
           * is a default *(owner decision, 2026-08-23)*, so what it shows is a
           * whole upright chest with the heart opened along a free plane rather
           * than a closed shape inside a shell. `cutEnabled` is the React state
           * that decides, and the effect below re-applies it.
           */
          cutter = 'free';
          ghosts.visible = cutActive && ghostOn;
        }

        measureFraming();
        if (framed) {
          radius = framingRadius();
          applyCamera();
          if (!next && moveCamera) glideTo(restOrientation());
        }

        const strength = viewerMode === 'echo' && next ? beamStrength : 0;
        for (const uniforms of dimUniforms) uniforms.uBeamDim.value = strength;
        syncProbeObjects();
        applyCut();
        applyReveal(null, null);
        schedule();
      },
      transitionAuthoringPose: AUTHORING_ENABLED && glideToAuthoringPose
        ? (input) => glideToAuthoringPose(input)
        : () => {},
      setCineFrame: (index) => {
        const geometry = cineGeometry[index];
        if (!geometry) return;
        for (const [id, replacement] of geometry) {
          const object = byStructure.get(id);
          if (object instanceof THREE.Mesh) object.geometry = replacement;
          const ghost = ghostFor.get(id);
          if (ghost) ghost.geometry = replacement;
          caps?.setGeometry(id, replacement);
        }
        schedule();
      },
    };
    onCutOffset = (value) => setCutOffset(value);

    return () => {
      chest?.dispose();
      chest = null;
      chestRef.current = null;
      if (AUTHORING_ENABLED) setSkinMeasurable(false);
      delete host.dataset.chest;
      disposed = true;
      controller.abort();
      clearGlideWatchdog();
      /*
       * UNCONDITIONALLY, and the React state as well as the ref.
       *
       * This used to run only when a pose glide was in flight, and it used to
       * set the ref alone. The ref is what the handlers read; the STATE is what
       * `disabled` reads. A scene rebuilt mid-transition therefore left every
       * probe control disabled for good, because the only code that clears the
       * state lives in the animation loop this teardown just cancelled.
       */
      if (AUTHORING_ENABLED) {
        poseTransitioningRef.current = false;
        setPoseTransitioning(false);
        onViewTransitionRef.current?.({ active: false, echoOpacity: 1 });
      }
      apiRef.current = null;
      if (frameHandle !== 0) cancelAnimationFrame(frameHandle);
      observer.disconnect();
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('pointerup', onPointerUp);
      element.removeEventListener('pointercancel', onPointerUp);
      element.removeEventListener('pointerleave', onPointerLeave);
      element.removeEventListener('wheel', onWheel);
      // Ghost geometry is SHARED with the anatomy mesh, which the scene walk
      // below disposes. Only the materials belong to the ghosts.
      for (const ghost of ghosts.children) {
        if (ghost instanceof THREE.Mesh) (ghost.material as THREE.Material).dispose();
      }
      probe?.dispose();
      caps?.dispose();
      gizmo?.dispose();
      /*
       * Keyframe geometry is NOT reached by the scene walk below: only one
       * frame is attached to a mesh at a time, so the other nine would leak.
       * Frame 0's entry is shared with the scene and disposing it twice is
       * harmless — `dispose()` on an already-disposed geometry is a no-op.
       */
      for (const frame of cineGeometry) {
        for (const geometry of frame.values()) geometry.dispose();
      }
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const material = object.material;
          if (Array.isArray(material)) material.forEach((m) => m.dispose());
          else material.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      delete host.dataset.viewerReady;
      delete host.dataset.cameraGlide;
      if (AUTHORING_ENABLED) delete host.dataset.probeTransition;
      if (AUTHORING_ENABLED) host.removeAttribute('data-authoring-camera-orientation');
      delete host.dataset.cutHandles;
    };
    // `mode` and `viewIndex` are read once here to seed the scene and are
    // applied thereafter through `setMode` and `setViewIndex`; listing either
    // would reload a five-megabyte glTF for a change that moves a camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltfUrl, pack, modelToBody, chestGltfUrl]);

  /*
   * The cine axis.
   *
   * `cineDirection` is a ref rather than state because it is not something the
   * screen shows: playback bouncing off the end of a half-cycle is a fact about
   * the next tick, and rendering on it would re-render every frame for nothing.
   */
  const cineDirection = useRef<1 | -1>(1);
  const keyframes = pack.meshes.keyframes;
  /** The cine is Explore's. Echo has a probe and a sweep, and this is neither. */
  const cineAvailable = keyframes !== undefined && mode === 'explore';
  const cineCount = keyframes?.frames.length ?? 0;

  // A new pack starts at rest on its first frame. Carrying a frame index across
  // packs would land on a frame the next pack may not have.
  useEffect(() => {
    setCineFrame(0);
    setCinePlaying(false);
    setCineReady(false);
    cineDirection.current = 1;
  }, [gltfUrl]);

  useEffect(() => {
    apiRef.current?.setCineFrame(cineFrame);
  }, [cineFrame, cineReady, status]);

  // Playing stops when the control is not on screen, so leaving Explore does
  // not leave a clock running against a viewer nobody is looking at.
  useEffect(() => {
    if (!cineAvailable) setCinePlaying(false);
  }, [cineAvailable]);

  useEffect(() => {
    if (!cinePlaying || !cineReady || cineCount < 2) return;
    const loop = keyframes?.loop ?? false;
    const timer = window.setInterval(() => {
      setCineFrame((current) => {
        const next = nextCineState({ frame: current, direction: cineDirection.current },
          cineCount, loop);
        cineDirection.current = next.direction;
        return next.frame;
      });
    }, cineIntervalMs(keyframes?.fps));
    return () => window.clearInterval(timer);
  }, [cinePlaying, cineReady, cineCount, keyframes]);

  /*
   * The probe follows the scrubber — or the free pose, when there is one. Same
   * frame the echo renders either way, which is what keeps the wedge and the
   * image one object rather than two that agree.
   */
  useEffect(() => {
    const view = pack.views[viewIndex];
    if (!view) {
      // AUTHORING: a pose placed on a pack with no views still drives the
      // wedge, in Echo. Folded out with the flag off.
      if (AUTHORING_ENABLED && freePose) apiRef.current?.setFrame(imagingFrame(freePose));
      return;
    }
    apiRef.current?.setFrame(
      freePose ? imagingFrame(freePose) : frameAt(view.probe, view.sweep, scrub),
    );
  }, [scrub, pack, viewIndex, status, freePose]);

  useEffect(() => {
    apiRef.current?.setHidden(new Set(hiddenKey === '' ? [] : hiddenKey.split('\u0000')));
  }, [hiddenKey, status]);

  useEffect(() => {
    apiRef.current?.setCut({ enabled: cutEnabled, offset: cutOffset, flipped: cutFlipped });
  }, [cutEnabled, cutOffset, cutFlipped, status]);

  /*
   * Open the cut toward the viewer when it is switched on, and once the model
   * is ready. Not on every change: the learner's own `Reverse` has to stick.
   */
  useEffect(() => {
    if (status !== 'ready' || !cutEnabled) return;
    const shouldFlip = apiRef.current?.cutShouldFaceCamera();
    if (shouldFlip !== undefined) setCutFlipped(shouldFlip);
  }, [cutEnabled, status]);

  useEffect(() => {
    apiRef.current?.setBeamDim(beamDim ? 1 : 0);
  }, [beamDim, status]);

  useEffect(() => {
    apiRef.current?.setGhost(ghostCutaway);
  }, [ghostCutaway, status]);

  /* --- body context: the reference chest -------------------------------- */

  useEffect(() => {
    apiRef.current?.setChestVisible(chestShown);
  }, [chestShown, status]);

  useEffect(() => {
    for (const [control, on] of Object.entries(chestGroups)) {
      apiRef.current?.setChestGroupVisible(control as ChestControl, on);
    }
  }, [chestGroups, status, chestShown]);

  useEffect(() => {
    for (const [control, opacity] of Object.entries(modelSettings.body)) {
      apiRef.current?.setChestGroupOpacity(control as ChestControl, opacity);
    }
  }, [modelSettings.body, status, chestShown]);

  /**
   * Entering the imaging presentation sets the cut up for it, however it was
   * entered.
   *
   * `beginAuthoringImaging` did this for the one route that existed when it was
   * written — an author choosing a view from the droplist while the neutral
   * full-heart presentation was on screen. Since the shell opens on the pack's
   * first view, the common route is now the prop arriving true just after
   * mount, which that function never sees. The panel came up with the cut off
   * and the cutter free while the design's default screen has an echo-plane cut
   * open.
   *
   * ONCE per scene, and only once the scene is ready: the prop arrives true
   * while the glTF is still loading, so a plain false-to-true edge would fire
   * against a viewer that has no cutter yet and never fire again. After that a
   * deliberate Free plane survives everything, and re-entering the imaging
   * presentation from the neutral one is `beginAuthoringImaging`'s.
   */
  const cutSeededRef = useRef(false);
  useEffect(() => { cutSeededRef.current = false; }, [gltfUrl, pack]);
  useEffect(() => {
    if (cutSeededRef.current) return;
    if (!imagingActive || mode !== 'echo' || status !== 'ready') return;
    cutSeededRef.current = true;
    const adopted = apiRef.current?.setCutterMode('echo');
    if (adopted !== undefined) setCutOffset(adopted);
    setCutEnabled(true);
  }, [gltfUrl, imagingActive, mode, pack, status]);

  /*
   * The imaging presentation reaches the scene through the API too.
   *
   * `imagingActive` was only ever raised from inside this component — by
   * `beginAuthoringImaging`, which pushes it into the scene itself — so the
   * prop and the scene could not disagree. The shell raises it now, on the
   * pack's first view, and without this the scene never heard: it drew no
   * probe, no wedge and no beam on a screen that was showing a view.
   *
   * `moveCamera` is false: the shell's own choice of view is what moved, and
   * `setViewIndex` below is what explains it.
   */
  useEffect(() => {
    if (status !== 'ready') return;
    apiRef.current?.setImagingActive(imagingActive, false);
  }, [imagingActive, status]);

  /*
   * A view change reaches the scene through the API, not through a rebuild.
   *
   * Skipped on the very first run for a scene: the effect that builds it has
   * already seeded itself from `viewIndexRef`, and gliding the camera at that
   * moment would fight the initial framing.
   */
  const seededViewRef = useRef<number | null>(null);
  useEffect(() => {
    if (status !== 'ready') return;
    if (seededViewRef.current === null) {
      seededViewRef.current = viewIndex;
      return;
    }
    if (seededViewRef.current === viewIndex) return;
    seededViewRef.current = viewIndex;
    apiRef.current?.setViewIndex(mode === 'echo');
  }, [viewIndex, status, mode]);

  useEffect(() => { seededViewRef.current = null; }, [gltfUrl, pack]);

  /* --- model settings: pushed into the live scene, never rebuilding it ---- */

  useEffect(() => {
    apiRef.current?.setHeartAppearance(modelSettings.heart);
  }, [modelSettings.heart, status]);

  useEffect(() => {
    apiRef.current?.setLighting(modelSettings.lighting);
  }, [modelSettings.lighting, status]);

  useEffect(() => {
    apiRef.current?.setBeamDimTuning(
      modelSettings.beamDim.luminance, modelSettings.beamDim.saturation,
    );
  }, [modelSettings.beamDim, status]);

  /*
   * Whether the context failed, polled once the chest has had a chance to load.
   *
   * Polled rather than pushed because the load is fire-and-forget inside the
   * scene effect — deliberately, so that a failure cannot block the heart. The
   * cost of that choice is that React has to ask; the benefit is that a context
   * that never resolves cannot leave the viewer waiting.
   */
  useEffect(() => {
    if (status !== 'ready' || !chestGltfUrl) return undefined;
    const poll = window.setInterval(() => {
      const state = apiRef.current?.chestState();
      if (state?.problem) {
        setChestFailed(true);
        window.clearInterval(poll);
      } else if (state?.loaded) {
        window.clearInterval(poll);
      }
    }, 400);
    return () => window.clearInterval(poll);
  }, [status, chestGltfUrl]);

  /*
   * The lock is Echo's, so leaving Echo drops it rather than carrying a mode's
   * behaviour into a mode that does not offer it. Explore's orbit is a
   * trackball, always, and free inspection is the point there.
   */
  useEffect(() => {
    apiRef.current?.setHorizonLock(mode === 'echo' && horizonLock);
  }, [horizonLock, mode, status]);

  useEffect(() => {
    apiRef.current?.setMode(mode);
  }, [mode, status]);

  useEffect(() => {
    apiRef.current?.setPointerClass(coarsePointer);
  }, [coarsePointer, status]);

  // The pointer class really does change under a running page.
  useEffect(() => watchPointerClass(setCoarsePointer), []);

  const view = pack.views[viewIndex];
  const echoMode = mode === 'echo';
  const imagingEchoMode = echoMode && imagingActive;

  /**
   * AUTHORING ONLY: how far the pose on screen is from the patient, when that
   * is more than contact.
   *
   * `scripts/check-probe-on-skin.ts` gates the poses a PACK carries, and by
   * design it cannot reach two things: a free pose, which is not in any pack,
   * and the `INGEST` family, which is excluded by definition because an ingest
   * reference pose is derived from a bounding sphere and claims no window. The
   * exclusion is right and stays. What was wrong is what the viewer then did
   * with such a pose — `normal-vhl-heart0102-chambers`'s reference pose sits
   * 92.31 mm off the skin and was drawn a full sector with a simulated echo
   * under it, which is a picture of nothing presented exactly like a picture of
   * something.
   *
   * So the viewer states the measurement instead. Same tolerance and same
   * point-to-triangle distance as the gate, from `skinContact.ts`, so the two
   * cannot come to disagree about what contact means; measured on whatever pose
   * is DRIVING the image, free or locked, for the same reason "Match echo"
   * faces the plane on screen rather than the one the pack authored.
   *
   * AUTHORING only, and not because a learner deserves less of the truth — the
   * opposite. A pose off the skin is a normal work-in-progress here, where the
   * job is moving a transducer until it is right, so it is labelled rather than
   * refused. It must never reach a learner at all, which is what the gate and
   * the archived learner build are for. With the flag off this whole block
   * folds away.
   *
   * Null whenever there is nothing to say: no body context bound, no chest
   * loaded yet, no probe on screen, or a transducer that is in contact.
   */
  const offSkinMm = useMemo(() => {
    if (!AUTHORING_ENABLED) return null;
    if (!imagingEchoMode || !skinMeasurable) return null;
    const chest = chestRef.current;
    if (chest === null) return null;

    const origin = freePose !== null
      ? imagingFrame(freePose).origin
      : view !== undefined ? frameAt(view.probe, view.sweep, scrub).origin : null;
    if (origin === null) return null;

    const [x, y, z] = pointToBody(modelToBody, origin);
    const distance = chest.distanceToSkinMm(new THREE.Vector3(x, y, z));
    if (distance === null || distance <= SKIN_CONTACT_TOLERANCE_MM) return null;
    return distance;
  }, [imagingEchoMode, skinMeasurable, freePose, view, scrub, modelToBody]);

  /**
   * WHICH PLANE THE CUT FOLLOWS IS NOT A CHOICE — it is which mode you are in.
   *
   * *(Owner decision, 2026-08-23. Supersedes the two-state `cutter-mode` chip,
   * which superseded the two radios, which superseded the one-shot align
   * bridge.)* **The free plane is EXPLORE's.** In Echo the cut is always the
   * imaging plane: that is the whole relationship the mode exists to show, and
   * a control that could break it was offering to make the picture beside the
   * echo stop being a picture of the echo.
   *
   * So it is derived rather than held. There is no state to get out of step
   * with the mode, and the round trip Echo → Explore → Echo cannot land back in
   * Echo with a free plane, which is what the held version did: `setMode`
   * forced `free` on the way out and nothing set `echo` on the way back.
   *
   * With no view selected there is no imaging plane to follow, so the cutter is
   * free there too — in Echo as well as Explore. That is not a third mode; it
   * is the absence of the thing Echo's cut follows.
   */
  const cutterMode: CutterMode = imagingEchoMode ? 'echo' : 'free';

  /*
   * And it reaches the scene from one place. `setCutterMode` returns the depth
   * the readout should now show and is a no-op when the mode is unchanged, so
   * this is safe to run on every mode and view change.
   */
  useEffect(() => {
    if (status !== 'ready') return;
    const adopted = apiRef.current?.setCutterMode(cutterMode);
    if (adopted !== undefined) setCutOffset(adopted);
  }, [cutterMode, status]);

  /**
   * In Echo plane mode the cut IS the imaging plane, so there is no depth to
   * choose. The Cut checkbox stays live in both modes — turning the cut off to
   * see the whole heart WITH the echo fan on it is a thing worth doing.
   */
  const depthLocked = cutterMode === 'echo';

  /**
   * The class every two-state chip on the shelf wears.
   *
   * `on` is the STATE and `available` is whether the control means anything
   * here — two different questions that the old checkbox answered with one
   * `disabled` attribute and a blue square. `chip--off` is a quarter opaque and
   * says "not in this mode"; `chip--on` says "this is switched on".
   */
  const toggleClass = (on: boolean, available = true): string =>
    `chip${on ? ' chip--on' : ''}${available ? '' : ' chip--off'}`;

  /*
   * A different model, or a new revision of the same one, starts on the default
   * presentation. Keyed on the PACK and not on the view: holding the anatomy
   * still while saved views come and go is the whole point of the toggle, so a
   * view change must not clear it.
   */
  useEffect(() => { setPreventAutoRotation(false); }, [gltfUrl, pack.meta.pack_version]);

  // A new model or same-id pack revision cannot inherit presentation state.
  useEffect(() => {
    poseTransitioningRef.current = false;
    setPoseTransitioning(false);
    if (AUTHORING_ENABLED) onViewTransitionRef.current?.({ active: false, echoOpacity: 1 });
    if (AUTHORING_ENABLED) onAuthoringWorkingViewRef.current?.(null);
  }, [gltfUrl, pack.meta.pack_version, viewIndex]);

  /** Enter the authoring imaging presentation before publishing a probe pose. */
  const beginAuthoringImaging = () => {
    if (!AUTHORING_ENABLED) return true;
    const wasActive = imagingActiveRef.current;
    if (!wasActive) {
      imagingActiveRef.current = true;
      onImagingActiveRef.current?.(true);
      apiRef.current?.setImagingActive(true, false);
      if (mode === 'echo') {
        const adopted = apiRef.current?.setCutterMode('echo');
        if (adopted !== undefined) setCutOffset(adopted);
        setCutEnabled(true);
        apiRef.current?.setCut({
          enabled: true,
          offset: adopted ?? cutOffset,
          flipped: cutFlipped,
        });
      }
    }
    return wasActive;
  };

  /** Authoring `None`: the loaded model remains, while every probe claim leaves. */
  const showFullHeart = (moveCamera = true) => {
    if (!AUTHORING_ENABLED) return;
    imagingActiveRef.current = false;
    onImagingActiveRef.current?.(false);
    onAuthoringWorkingViewRef.current?.(null);
    freePoseRef.current = null;
    onFreePoseRef.current?.(null);
    setCutEnabled(false);
    const adopted = apiRef.current?.setCutterMode('free');
    if (adopted !== undefined) setCutOffset(adopted);
    apiRef.current?.setImagingActive(
      false,
      moveCamera && !preventAuthoringAutoRotationRef.current,
    );
  };

  /**
   * AUTHORING: make a stored view the working pose and explain the change by
   * turning the camera toward its imaging plane, unless automatic rotation is
   * prevented. In that mode the same clock moves the probe and echo while the
   * anatomy camera stays exactly where the author fixed it.
   *
   * When camera motion is enabled, it shares the pose's duration and easing.
   * Preventing auto-rotation removes only that camera update; wedge, cutter,
   * and echo still share the one pose clock. Intermediate probe poses exist
   * only long enough to render the transition: nothing here stores, exports
   * or names them as views. The final frame is an exact clone of the stored
   * pose rather than an approximation accumulated over time.
   */
  const activateAuthoringPose = (pose: ProbePose, identity: AuthoringViewIdentity) => {
    const target = structuredClone(pose) as ProbePose;
    const api = apiRef.current;
    const anchor = api?.viewAnchor();
    if (!api || !anchor || status !== 'ready') return;
    const wasActive = beginAuthoringImaging();
    const source = wasActive
      ? (freePoseRef.current
        ?? (view
          ? (view.sweep ? poseAt(view.probe, view.sweep, scrubRef.current) : view.probe)
          : target))
      : target;
    onAuthoringWorkingViewRef.current?.(identity);
    api.transitionAuthoringPose({
      source,
      target,
      centre: anchor.centre,
      targetFrame: withApexFlip(imagingFrame(target), apexFlipped),
      moveCamera: !preventAuthoringAutoRotationRef.current,
    });
  };

  /**
   * The three authoring entry points, held in refs.
   *
   * The API published to the shell must be stable across renders — it goes into
   * an effect's dependency list — and these three close over half the
   * component. A ref refreshed every render is the shape that gives a stable
   * identity and a current implementation at once.
   */
  const setWorkingPose = (pose: ProbePose) => {
    if (poseTransitioningRef.current) return;
    beginAuthoringImaging();
    freePoseRef.current = pose;
    onAuthoringWorkingViewRef.current?.(null);
    onFreePoseChange?.(pose);
  };
  const activateAuthoringPoseRef = useRef(activateAuthoringPose);
  activateAuthoringPoseRef.current = activateAuthoringPose;
  const showFullHeartRef = useRef(showFullHeart);
  showFullHeartRef.current = showFullHeart;
  const setWorkingPoseRef = useRef(setWorkingPose);
  setWorkingPoseRef.current = setWorkingPose;

  /**
   * What the shell may measure against this geometry, published while there is
   * a scene to measure.
   *
   * The probe's controls are the echo panel's now, so the presses that move it
   * are the shell's, and two of the bounds on those presses are facts about
   * loaded geometry. Rather than reaching into the scene from outside, the two
   * questions are handed out as functions and nothing else is.
   *
   * Keyed on `status` so the shell is told the moment there is something to ask
   * and the moment there stops being; `apiRef` is a ref and a ref changing is
   * not a render.
   */
  useEffect(() => {
    const api = apiRef.current;
    if (status !== 'ready' || api === null) {
      onMeasureChange?.(null);
      return;
    }
    const chest = chestRef.current;
    onMeasureChange?.({
      clearanceMm: (point) => api.clearanceMm(point),
      skinDistanceMm: (point) => {
        if (chest === null) return null;
        const [x, y, z] = pointToBody(modelToBody, point as [number, number, number]);
        return chest.distanceToSkinMm(new THREE.Vector3(x, y, z));
      },
    });
    return () => onMeasureChange?.(null);
  }, [status, skinMeasurable, chestFailed, modelToBody, onMeasureChange]);

  /**
   * AUTHORING: the same seam for the authoring surface, which the shell now
   * renders below the stage rather than this component rendering inside its
   * own control row.
   */
  useEffect(() => {
    if (!AUTHORING_ENABLED) return;
    if (status !== 'ready') {
      onAuthoringApiChange?.(null);
      return;
    }
    onAuthoringApiChange?.({
      readAnchor: () => apiRef.current?.viewAnchor() ?? null,
      activatePose: (pose, identity) => activateAuthoringPoseRef.current(pose, identity),
      showFullHeart: (moveCamera) => showFullHeartRef.current(moveCamera),
      setWorkingPose: (pose) => setWorkingPoseRef.current(pose),
    });
    return () => onAuthoringApiChange?.(null);
  }, [status, onAuthoringApiChange]);

  /*
   * WHAT AM I LOOKING AT — the CAPTION, and it names the VIEW.
   *
   * It used to name the model, which the top bar now carries; a caption that
   * repeated it spent thirty-two pixels saying the same thing twice. What
   * belongs here, in order of what the reader is most likely to be asking: the
   * structure under the pointer, then the one they isolated, then the view on
   * screen, then — with no view — the model.
   */
  const structureLabel = (id: string | null): string | null =>
    id === null
      ? null
      : pack.meshes.structures.find((structure) => structure.id === id)?.display_label ?? id;
  const hoveredLabel = structureLabel(hoveredId);
  /*
   * The model's own name is in the TOP BAR, so a caption that repeated it spent
   * thirty-two pixels saying the same thing twice — and truncated doing it.
   */
  const viewLabel = imagingActive && view !== undefined ? view.name : 'Full heart';
  const title = hoveredLabel ?? isolatedLabel ?? viewLabel;
  const note = hoveredLabel !== null
    ? 'under the pointer'
    : isolatedLabel !== null ? 'showing only this' : 'anatomy';

  /*
   * The BODY row dims as a whole when nothing it switches is on.
   *
   * There is no master Chest toggle any more. Skin, skeleton and lungs ARE the
   * chest: if all three are off there is no chest, so a parent control would be
   * a fourth state with no independent meaning — a control you have to explain.
   * What the parent was actually doing for `Fit` is done here instead, by the
   * three children it would have had.
   */
  const anyBodyLayer = chestGroups.skin || chestGroups.skeleton || chestGroups.lungs;
  const bodyAvailable = chestGltfUrl !== null && !chestFailed;

  return (
    <section className="pnl anatomy-panel" data-testid="anatomy-panel">
      {/*
        * THE CAPTION. Thirty-two pixels, fixed, and never content-sized.
        *
        * Both panels' captions are this height whatever is in them, which is
        * what puts the two images on the same line. The old pair were sized by
        * their contents, so a long structure name made one panel's canvas start
        * lower than the other's — measured at 278 px of drift when the chest
        * was ticked.
        */}
      <header className="panel-head anatomy__header">
        {/* The full name in `title`: the caption truncates by design, and the
            ellipsis must not be the only place the whole name exists. */}
        <strong data-testid="anatomy-title" title={title}>{title}</strong>
        <span className="panel-head__note" data-testid="anatomy-note">{note}</span>
      </header>

      <div
        className="anatomy"
        ref={hostRef}
        data-testid="anatomy-viewer"
        data-status={status}
        role={status === 'ready' ? 'img' : undefined}
        aria-label={status === 'ready' ? `${pack.meta.display_name}, 3D anatomy` : undefined}
      >
        {status === 'unavailable' && (
          <p className="viewer__message" data-testid="anatomy-unavailable">
            The 3D anatomy view needs WebGL, which this browser did not provide. The rest of the
            page still works.
          </p>
        )}

        {/*
          * AUTHORING: the transducer is not on the patient.
          *
          * A plain badge with the measured number in it, not a modal and not a
          * refusal — placing a probe means passing through poses that are not
          * yet right, and an authoring tool that argued with every one of them
          * would be unusable. What it must not do is let the sector and the
          * echo under it go on looking like an image of something.
          *
          * It is still on the ANATOMY panel, and section 9 of the approved
          * design lists that as open: every probe control is on the echo now,
          * so this sits on the panel you are not looking at while you cause it.
          * Left where it is rather than moved on a guess.
          */}
        {AUTHORING_ENABLED && offSkinMm !== null && (
          <p
            className="viewer__off-skin"
            data-testid="off-skin-badge"
            data-off-skin-mm={offSkinMm.toFixed(2)}
          >
            <strong>Off the patient — this pose images nothing.</strong>
            {' '}
            The transducer is {offSkinMm.toFixed(1)} mm from the skin, past the{' '}
            {SKIN_CONTACT_TOLERANCE_MM} mm contact tolerance; ultrasound does not cross an air gap.
          </p>
        )}

        {/*
          * The cine strip, over the bottom of the image.
          *
          * Section 7's fourth unplaced control. It renders only for a pack with
          * `meshes.keyframes` and no published pack has any, so it is the
          * lowest-priority of the four; an overlay strip is where the design
          * proposes it and it costs the shelf nothing.
          */}
        {cineAvailable && cineCount > 1 && (
          <div className="cine" data-testid="cine-controls">
            <button
              type="button"
              className="chip chip--small"
              onClick={() => setCinePlaying((playing) => !playing)}
              disabled={!cineReady}
              data-hint="Play the cardiac phase frames this pack carries."
              title={
                cineReady
                  ? keyframes?.loop
                    ? 'Play the cycle on a loop'
                    : 'Play back and forth — these frames are half a cycle, so a loop '
                      + 'would snap the heart open at the end'
                  : 'Loading the remaining frames'
              }
              data-testid="cine-play"
            >
              {cinePlaying ? 'Pause' : 'Play'}
            </button>

            <label className="cine__scrub" data-hint="Which geometry frame is shown.">
              <span className="visually-hidden">Cardiac phase</span>
              <input
                type="range"
                min={0}
                max={cineCount - 1}
                step={1}
                value={cineFrame}
                disabled={!cineReady}
                onChange={(event) => {
                  setCinePlaying(false);
                  setCineFrame(Number(event.target.value));
                }}
                aria-label="Cardiac phase — which geometry frame is shown"
                data-hint="Which geometry frame is shown."
                data-testid="cine-scrub"
              />
            </label>

            <output className="cine__readout num" data-testid="cine-readout">
              {cineReady
                ? `${cineFrame + 1}/${cineCount} · ${keyframes?.frames[cineFrame]?.label ?? ''}`
                : `loading ${cineCount} frames…`}
            </output>

            {/* What the motion is and is not, on screen rather than in a
                tooltip. A learner watching a heart move will read it as a
                recording of a beat unless told otherwise, and this one is half
                a beat with no stated rate. */}
            <span className="cine__note">
              {keyframes?.coverage}
              {keyframes?.fps === undefined && ' · no rate stated by the source'}
            </span>
          </div>
        )}
      </div>

      {/*
        * THE SHELF. A hundred and twenty pixels, three fixed rows, identical in
        * height to the echo panel's two.
        *
        * Grouped by what the controls DO rather than by when they were added.
        * The rule the rows exist to keep: no conditional control ever shares a
        * wrap line with one that is always present. Ticking Chest used to move
        * `Level` 278 px left and 74 px down and grow the page by 37; a group
        * that can be switched off now keeps its space and dims.
        */}
      <div className="shelf" data-testid="anatomy-shelf">
        <div className="row" data-testid="row-cut">
          <span className="gut">Cut</span>
          <button
            type="button"
            role="switch"
            aria-checked={cutEnabled}
            className={toggleClass(cutEnabled)}
            onClick={() => setCutEnabled(!cutEnabled)}
            data-hint="Cut the model open on the plane."
            title="Cut the model open on the plane."
            data-testid="cut-enabled"
          >
            Cut
          </button>

          {/* The readout, and no slider: the depth arrow in the scene replaced
              it. A slider is a fine control for a number and a poor one for a
              plane — it sits outside the picture, so the reader has to look
              away from the thing they are moving. Shift-wheel still works, and
              this is the one value all of them write. */}
          <output
            className="val val--fixed num"
            title={depthLocked
              ? 'The cut IS the imaging plane in Echo plane mode, so there is no depth to choose.'
              : 'How far the cut plane sits from the pivot, along its own normal.'}
            data-testid="cut-readout"
          >
            {depthLocked ? 'echo plane' : `${cutOffset.toFixed(1)} ${pack.meshes.units}`}
          </output>

          <button
            type="button"
            role="switch"
            aria-checked={ghostCutaway}
            className={toggleClass(ghostCutaway, cutEnabled)}
            onClick={() => setGhostCutaway(!ghostCutaway)}
            disabled={!cutEnabled}
            data-hint="Draw the half the cut removes as a faint shell."
            title="Draw the half the cut removes as a faint shell."
            data-testid="ghost-cutaway"
          >
            Ghost
          </button>

          <button
            type="button"
            className={cutEnabled ? 'chip' : 'chip chip--off'}
            onClick={() => setCutFlipped((value) => !value)}
            disabled={!cutEnabled}
            data-hint="Swap which half of the model the cut removes."
            title="Swap which half of the model the cut removes."
            data-testid="cut-flip"
          >
            Reverse
          </button>

          {/*
            * WHAT THE PLANE FOLLOWS — stated, never chosen.
            *
            * *(Owner decision, 2026-08-23.)* The free plane is EXPLORE's, so in
            * ECHO there is no chip here at all: there is one thing the cut can
            * be doing and a two-state control offering to stop it was offering
            * to make the picture beside the echo stop being a picture of the
            * echo. The name is still on screen in Echo — the readout beside
            * `Cut` says `echo plane` where a depth would be, because in that
            * mode there is no depth to say.
            *
            * Design section 7 proposed this chip as the home for `cutter-mode`.
            * It is still the home; what changed is that only one mode ever
            * reaches it.
            */}
          {!imagingEchoMode && (
            <span
              className="chip chip--off"
              data-testid="cutter-mode"
              data-mode="free"
              title="No probe, so there is no imaging plane to follow: the cut is yours."
              data-hint="No probe here, so the cut is yours to turn."
            >
              Free plane
            </span>
          )}
        </div>

        <div className="row row--sub" data-testid="row-body">
          <span className={anyBodyLayer ? 'gut' : 'gut gut--off'}>Body</span>

          {bodyAvailable ? (
            <>
              {(['skin', 'skeleton', 'lungs'] as ChestControl[]).map((control) => (
                <button
                  key={control}
                  type="button"
                  role="switch"
                  aria-checked={chestGroups[control]}
                  className={toggleClass(chestGroups[control])}
                  onClick={() => setChestGroups((previous) => ({
                    ...previous, [control]: !previous[control],
                  }))}
                  data-hint={`Draw the reference chest's ${control}.`}
                  title={`Draw the registered reference chest's ${control} around the heart.`}
                  data-testid={`chest-${control}`}
                >
                  {control === 'skin' ? 'Skin' : control === 'skeleton' ? 'Skeleton' : 'Lungs'}
                </button>
              ))}

              {/* Dims with the three above it, because there is nothing to fit
                  when nothing is drawn — and the row label dims with it. */}
              <button
                type="button"
                className={anyBodyLayer ? 'chip' : 'chip chip--off'}
                onClick={() => apiRef.current?.fitChest()}
                disabled={!anyBodyLayer}
                data-hint="Frame the whole chest. Reset view gives the heart back."
                title="Frame the whole chest. Reset view returns to the heart."
                data-testid="chest-fit"
              >
                Fit
              </button>

              {!anyBodyLayer && <span className="val">nothing drawn</span>}
            </>
          ) : (
            <span className="val" data-testid="chest-unavailable">
              {chestFailed
                ? 'the reference chest could not be loaded'
                : 'no reference chest is bound to this pack'}
            </span>
          )}
        </div>

        <div className="row" data-testid="row-display">
          <span className={imagingEchoMode ? 'gut' : 'gut gut--off'}>Display</span>

          <button
            type="button"
            role="switch"
            aria-checked={beamDim && imagingEchoMode}
            className={toggleClass(beamDim && imagingEchoMode, imagingEchoMode)}
            onClick={() => setBeamDim(!beamDim)}
            disabled={!imagingEchoMode}
            data-hint="Dim the tissue the beam does not reach."
            title="Dim the tissue the beam does not reach."
            data-testid="beam-dim"
          >
            Beam
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={horizonLock && echoMode}
            className={toggleClass(horizonLock && echoMode, echoMode)}
            onClick={() => setHorizonLock(!horizonLock)}
            disabled={!echoMode || poseTransitioning}
            data-hint="Hold body up (+Z, superior) vertical while orbiting."
            title="Hold body up (+Z, superior) vertical while orbiting"
            data-testid="horizon-lock"
          >
            Level
          </button>

          {/*
            * BESIDE `Level`, because it is the same kind of statement: which way
            * the anatomy faces *(owner decision, 2026-08-23; it used to sit in
            * the authoring strip under a `Mode` label, among the actions that
            * place and store a view)*.
            *
            * AUTHORING-GATED, and this is not the runtime-conditional control
            * the fixed-row rule forbids sharing a wrap line: `AUTHORING_ENABLED`
            * is a build constant, so the row has the same contents for the whole
            * life of the page and nothing moves under the hand. In the learner
            * bundle the branch, its label and its dataset are eliminated
            * entirely, which is what `check:authoring-absent` asserts.
            *
            * **Labelled `Hold`, and the full name is in the hint.** The row has
            * 60 px free in Echo, where the panel is half the stage; a checkbox
            * chip reading `Prevent auto-rotation` is 166 px with its gap, and it
            * pushed `Reset view` clean off the end of a row that clips. There is
            * nowhere to take 106 px from: `DISPLAY` needs its whole 46 px gutter
            * — the shorter `PROBE` is why the echo panel's row could narrow to
            * 36 — and the escape hatch cannot leave the flow without the row
            * needing the same width back as padding. So the WORDS moved to the
            * hint, the title and the accessible name, all three of which still
            * say `Prevent auto-rotation`. Measured, not judged by eye:
            * `docs/observations.md` 76 carries the numbers.
            *
            * A two-state chip rather than a checkbox, because a checkbox costs
            * 18 px of box that this row does not have — the same form the Cut
            * row's `cutter-mode` chip used, with `role="switch"` so it announces
            * as the toggle it is.
            */}
          {AUTHORING_ENABLED && (
            <button
              type="button"
              role="switch"
              aria-checked={preventAutoRotation}
              aria-label="Prevent auto-rotation"
              className={toggleClass(preventAutoRotation)}
              data-prevent-auto-rotation={preventAutoRotation ? 'true' : 'false'}
              // Never mid-transition: the clock that is running owns the camera,
              // and changing the policy under it lands somewhere neither setting
              // asked for.
              disabled={poseTransitioning || status !== 'ready'}
              onClick={() => setPreventAutoRotation((held) => !held)}
              data-hint={'Prevent auto-rotation: applying a saved view moves the probe without '
                + 'turning the anatomy.'}
              title={
                'Prevent auto-rotation. Keep the current anatomy angle while saved views move '
                + 'the probe, cut plane and live echo. Manual camera controls remain available. '
                + 'Authoring build only.'
              }
              data-testid="authoring-prevent-auto-rotation"
            >
              Hold
            </button>
          )}

          {/* CAMERA ONLY. It turns the model to face the echo's imaging plane
              and does not touch the wedge, the selected view, or anything in
              the pack. The frame it faces is the one ON SCREEN, not the one the
              pack authored: whatever is driving the image is what this faces. */}
          <button
            type="button"
            className={imagingEchoMode && (view !== undefined || freePose !== null)
              ? 'chip'
              : 'chip chip--off'}
            disabled={!imagingEchoMode || (view === undefined && freePose === null)}
            onClick={() => {
              const frame = freePose !== null
                ? imagingFrame(freePose)
                : view
                  ? frameAt(view.probe, view.sweep, scrub)
                  : null;
              if (frame) apiRef.current?.matchEchoOrientation(withApexFlip(frame, apexFlipped));
            }}
            data-hint="Turn the model to face the echo's imaging plane. Camera only."
            title="Turn the model to face the echo's imaging plane. Camera only."
            data-testid="match-echo"
          >
            Match echo
          </button>

          {/*
            * THE ESCAPE HATCH, bottom-right of the shelf — and it is the
            * CAMERA's *(owner decision, 2026-08-23; design section 9 asked
            * whether to split it and this is the answer)*.
            *
            * It returns to THE NEUTRAL PRESENTATION, which is where the app
            * opens, and both read the one definition in
            * `neutralPresentation.ts` so they cannot disagree.
            *
            * It no longer resets the cut plane. A reset that also straightened
            * the plane made "put the camera back" and "throw away the cut I
            * turned" one press, which is two different intentions on one
            * control — and in Echo the plane is not the learner's to reset at
            * all, because `Recenter` returns the probe and the plane follows
            * it. What that leaves is a known gap, recorded as
            * `docs/observations.md` 76: EXPLORE's free plane has no way back,
            * and inventing one here is not this run's decision.
            */}
          <button
            type="button"
            className="chip shelf__escape"
            onClick={() => apiRef.current?.resetCamera()}
            data-hint="Camera back to the neutral presentation. The cut stays where you put it."
            title="Camera back to the neutral presentation. The cut stays where you put it."
            data-testid="cut-reset"
          >
            Reset view
          </button>
        </div>
      </div>
    </section>
  );
}
