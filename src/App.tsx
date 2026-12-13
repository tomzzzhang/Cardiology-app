/**
 * The app shell: one screen, in one of two modes, composed of five parts.
 *
 * A thin top bar, a view band, the stage, a collapsed Model settings strip and
 * the inspector. `UI_DESIGN.2026-08-23` sections 2 and 5 — the centred column
 * widened 960 to 1240, the header, tagline, model picker and mode switch folded
 * into one bar, and the 21-item view droplist replaced by the band. Everything
 * fits one 1440 x 900 screen; only the inspector's list scrolls.
 *
 * It composes and does not implement — viewer behaviour is viewer-core's, the
 * echo image is echo-renderer's — with the state that is genuinely the shell's,
 * because it is the only place both panels can be seen at once:
 *
 * * **the scrub position**, so the wedge on the anatomy and the echo image are
 *   two renderings of ONE sweep position rather than two that agree;
 * * **the probe pose**, for the same reason, plus the judgement of whether it
 *   has actually left the view's track;
 * * **every probe axis**, since the approved design moves the probe's controls
 *   onto the echo panel and the pose is what they write;
 * * **which view is on screen**, which the band now chooses and which used to
 *   be readable only from a URL parameter;
 * * **Model settings**, because half of them apply to both panels and none of
 *   them belongs to either.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PackViewer, {
  type AuthoringViewerApi,
  type ProbeMeasure,
  type ViewerMode,
} from './viewer/PackViewer.tsx';
import EchoPanel, { type ProbeControls } from './echo/EchoPanel.tsx';
import type { ProbePose } from './schema/packV0.ts';
import { imagingFrame, poseAt } from './echo/probeFrame.ts';
import {
  LIFT_OFF_SKIN_LIMIT_MM,
  MIN_CLEARANCE_MM,
  NUDGE_DEG,
  PRESS_INTO_SKIN_MM,
  STANDOFF_STEP_MM,
  hasLeftTrack,
  movedAlongBeam,
  nudgedPose,
  skinStepAllowed,
  steppedFanDepth,
} from './viewer/freeProbe.ts';
import { sweepHomeT, sweepPositionOf } from './viewer/probeControl.ts';
import {
  aimTrack,
  fanTrack,
  movedAlongFan,
  scrubForSweepValue,
  sweepValueForScrub,
  withinBand,
} from './echo/edgeAxes.ts';
import { headForSector, type ProbeHead } from './echo/probeHeads.ts';
import { AUTHORING_ENABLED } from './authoring/flag.ts';
import AuthoringControls, {
  type AuthoringViewIdentity,
} from './authoring/AuthoringControls.tsx';
import { mergeSlots, seedsFromViews, type SavedSlot } from './authoring/slots.ts';
import { loadSlots } from './authoring/slotStore.ts';
import { canonBand } from './authoring/canonBand.ts';
import HintLayer from './ui/HintLayer.tsx';
import TopBar from './ui/TopBar.tsx';
import ViewBand from './ui/ViewBand.tsx';
import ModelSettingsStrip from './ui/ModelSettings.tsx';
import Inspector, { type InspectorTab } from './ui/Inspector.tsx';
import { bandViewAt, packBand, type BandView } from './ui/viewBand.ts';
import {
  clampModelSettings,
  defaultModelSettings,
  type ModelSettings,
} from './viewer/modelSettings.ts';
import { loadPackById, PackLoadError, resolveAsset, type LoadedPack } from './packs/loadPack.ts';
import { IDENTITY_TRANSFORM, rigidTransform, type RigidTransform } from './viewer/bodyFrame.ts';
import {
  DEFAULT_PACK_ID,
  LICENSE_STATE_LABEL,
  cataloguedPacks,
} from './packs/published.ts';
import { isExploreOnly } from './schema/packV0.ts';
import { SHOW_ALL, type Visibility } from './viewer/visibility.ts';

/**
 * Which pack the shell shows. `?pack=` exists so the visual suite can hold the
 * synthetic stub while the echo slice develops against the real one; the real
 * deep-link scheme (`?a=`/`?v=`/`?s=`) is `contracts/app-shell.md`, wave 2.
 */
function requestedPackId(): string {
  if (typeof window === 'undefined') return DEFAULT_PACK_ID;
  return new URLSearchParams(window.location.search).get('pack') ?? DEFAULT_PACK_ID;
}

/** The raw `?view=` parameter, whose PRESENCE is a second fact. */
function requestedView(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('view');
}

/**
 * Which view a `?view=` names, as an index or a `view_id`.
 *
 * A view nobody can open is a view nobody can review, and every view in these
 * packs is draft. Out of range falls back to the first view rather than
 * rendering nothing. Since 2026-08-23 the band is the real selector and this is
 * the starting position; the parameter is written back as the band moves, so a
 * link is always a link to what is on screen.
 */
function requestedViewIndex(pack: LoadedPack['pack']): number {
  const requested = requestedView();
  if (requested === null) return 0;

  const byId = pack.views.findIndex((view) => view.view_id === requested);
  if (byId >= 0) return byId;

  const index = Number.parseInt(requested, 10);
  return Number.isInteger(index) && index >= 0 && index < pack.views.length ? index : 0;
}

/** Whether `?view=` names a view this pack actually has, by id or by index. */
function requestedViewExists(pack: LoadedPack['pack']): boolean {
  const requested = requestedView();
  if (requested === null) return false;
  if (pack.views.some((view) => view.view_id === requested)) return true;
  const index = Number.parseInt(requested, 10);
  return /^\d+$/.test(requested) && index < pack.views.length;
}

/**
 * What `?mode=` means when it is absent — and the two builds mean different
 * things by it *(owner decision, 2026-08-23)*.
 *
 * The AUTHORING build opens on `None — full heart`: no view, no probe, and
 * therefore nothing for an echo panel to image. The mode that describes that
 * screen is EXPLORE, and naming it is the point of the ruling — the screen was
 * already this, sitting in a mode whose panel had nothing to put in it, and an
 * unnamed state drifts.
 *
 * The LEARNER build has no such state: `imagingActive` folds to a constant true
 * with the flag off, so it always has a view, and Echo stays its default so the
 * open-link-to-an-oriented-view path is unchanged for someone arriving cold.
 */
const DEFAULT_MODE: ViewerMode = AUTHORING_ENABLED ? 'explore' : 'echo';

/**
 * Which top-level mode the shell is in.
 *
 * An explicit `?mode=` wins, in both directions — a link that names a mode is a
 * request for it. Failing that, a `?view=` link is a request to be shown a
 * VIEW, and a view is a thing you look at in Echo, so it carries the mode with
 * it. Anything else is the build's default.
 *
 * **Explore** drops the probe entirely and leaves a heart model to orbit, cut
 * and inspect — a first-class mode, not a tool.
 */
function requestedMode(): ViewerMode {
  if (typeof window === 'undefined') return 'echo';
  const requested = new URLSearchParams(window.location.search).get('mode');
  if (requested === 'explore') return 'explore';
  if (requested === 'echo') return 'echo';
  return requestedView() !== null ? 'echo' : DEFAULT_MODE;
}

/**
 * Why the view band is refused in Explore.
 *
 * Explore is the heart on its own and has no probe, so there is nothing for a
 * chip to open. Said on the controls rather than left to be inferred from a band
 * that has quietly stopped responding.
 */
const EXPLORE_HAS_NO_VIEW =
  'Explore has no probe, so there is no view to open. Switch to Echo to choose one.';

/** Said on the disabled control and again in words beneath it. */
const EXPLORE_ONLY_REFUSAL =
  'This pack is EXPLORE-ONLY: geometry with no labelled echo volume, so there is nothing '
  + 'to image and Echo mode is unavailable for it.';

/**
 * The same fact, said to an AUTHOR, for whom it refuses less.
 *
 * A learner is offered Echo to look at an image, and on these packs there is no
 * image, so the mode is withheld. An author is in Echo to place a PROBE, and
 * the probe does not need a volume — the wedge on the model is the whole
 * feedback loop for a placement.
 */
const AUTHORING_NO_VOLUME_NOTE =
  'No labelled echo volume in this pack, so there is no image to render — the probe and its '
  + 'wedge on the model are the placement feedback. Authoring build only.';

/** How much one press of the Gain tier is worth, as a share of the authored gain. */
const GAIN_STEP = 0.05;
const GAIN_MIN = 0.2;
const GAIN_MAX = 3;

type PackState =
  | { status: 'loading' }
  | { status: 'ok'; loaded: LoadedPack }
  | { status: 'error'; message: string };

/** Every probe offset the shell holds, and what a fresh view resets them to. */
interface ProbeOffsets {
  /** Degrees of roll about the beam applied since the view was opened. */
  roll: number;
  /** Degrees of aim within the imaging plane. */
  aim: number;
  /** Millimetres LIFTED away from the tissue. Negative is pressed in. */
  lift: number;
  /** Where the fan slider sits while the pose is off the track, in track units. */
  fan: number;
}

const NO_OFFSETS: ProbeOffsets = { roll: 0, aim: 0, lift: 0, fan: 0 };

export default function App() {
  const [packState, setPackState] = useState<PackState>({ status: 'loading' });
  const [packId, setPackId] = useState<string>(requestedPackId);
  const [mode, setMode] = useState<ViewerMode>(requestedMode);

  /** Which of the pack's views is on screen. The band writes it; `?view=` seeds it. */
  const [viewIndex, setViewIndex] = useState(0);
  /*
   * One scrub position for the whole screen. The wedge drawn on the anatomy and
   * the echo image are two renderings of the SAME sweep position.
   */
  const [scrub, setScrub] = useState(0.5);
  /**
   * The probe when it has been moved off its view's sweep track, or null.
   *
   * Runtime state that dies with the session. There is no path from it into
   * `views[]` — see `src/viewer/freeProbe.ts` for what leaving the track gives
   * up and what it does not.
   */
  const [freePose, setFreePose] = useState<ProbePose | null>(null);
  const [offsets, setOffsets] = useState<ProbeOffsets>(NO_OFFSETS);
  const [gainScale, setGainScale] = useState(1);
  const [apexFlipped, setApexFlipped] = useState(false);

  const [viewTransition, setViewTransition] = useState({ active: false, echoOpacity: 1 });
  /**
   * Whether a probe view is on screen, or the neutral full-heart presentation.
   *
   * **The app opens on the neutral state** *(owner decision, 2026-08-23)*: a
   * whole upright chest with every layer drawn and no probe in it, beside an
   * echo panel that says it has nothing to image. That is what the app IS
   * before anybody has chosen anything, and it is the screen that makes the
   * band's purpose obvious — the chest is there, the plane is not, and the
   * chips are where you get one.
   *
   * A `?view=` link is a request to be shown a view, so its presence overrides
   * this. Nothing else does: the pack's first view is no longer opened for you.
   *
   * The learner build has no neutral state and never has: `imagingActive` is
   * `!AUTHORING_ENABLED || …`, which folds to a constant true with the flag
   * off, and the whole nullable path leaves with it.
   */
  const [imagingViewActive, setImagingViewActive] = useState(
    !AUTHORING_ENABLED || requestedView() !== null,
  );
  const [workingAuthoringView, setWorkingAuthoringView] = useState<AuthoringViewIdentity | null>(
    null,
  );

  const [visibility, setVisibility] = useState<Visibility>(SHOW_ALL);
  const [modelSettings, setModelSettingsRaw] = useState<ModelSettings>(defaultModelSettings);
  const setModelSettings = useCallback(
    (next: ModelSettings) => setModelSettingsRaw(clampModelSettings(next)),
    [],
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [authoringOpen, setAuthoringOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('view');
  const [bandFamily, setBandFamily] = useState('B');

  /** Published by the viewer while there is geometry to ask questions of. */
  const [measure, setMeasure] = useState<ProbeMeasure | null>(null);
  const [authoringApi, setAuthoringApi] = useState<AuthoringViewerApi | null>(null);
  /**
   * AUTHORING: what the browser-local store holds for this pack.
   *
   * Read HERE rather than inside the authoring panel, because the view band
   * draws it and the panel lives in a strip that is collapsed by default. With
   * the read inside the panel, the band came up saying every canon view was
   * unplaced on a pack that has twelve of them, until the strip had been opened
   * once. The panel writes to the store and asks for a reread; the shell holds
   * the copy everything reads.
   */
  const [savedSlots, setSavedSlots] = useState<readonly SavedSlot[]>([]);
  const [activeSlotId, setActiveSlotId] = useState('');

  /*
   * Explore has no probe at all, so it cannot have one off its track.
   * Re-locking on the way in means coming back to Echo lands on the saved view
   * rather than on whatever pose was left behind in another mode.
   *
   * AUTHORING keeps the pose across the mode switch, and only authoring does.
   * Five packs carry no views, so placing a probe on them happens in Explore —
   * the only mode they have — and dropping the pose on the way in would throw
   * away the thing the author just placed.
   */
  useEffect(() => {
    if (mode === 'explore' && !AUTHORING_ENABLED) setFreePose(null);
  }, [mode]);

  /*
   * The URL follows the EFFECTIVE mode, not the requested one. An Explore-only
   * pack refuses Echo — unless this is an authoring build, where Echo is where
   * a probe is placed and a placement needs no volume.
   */
  const shownMode: ViewerMode =
    packState.status === 'ok' && isExploreOnly(packState.loaded.pack) && !AUTHORING_ENABLED
      ? 'explore'
      : mode;

  const bodyContext = packState.status === 'ok' ? packState.loaded.bodyContext : null;
  /*
   * The chest asset, resolved against the context's own directory. Null when no
   * context is bound, and null when a bound context ships no geometry — a
   * registration without a chest is a perfectly good state.
   */
  const chestGltfUrl = bodyContext?.state === 'bound'
    && bodyContext.context.context_assets.length > 0
    ? `${import.meta.env.BASE_URL}body-context/`
      + `${bodyContext.context.context_id}/`
      + `${bodyContext.context.context_assets[0].gltf}`
    : null;
  /*
   * Memoised on the loaded pack rather than rebuilt per render: the viewer's
   * scene effect lists it as a dependency, and a fresh object identity every
   * render would rebuild the whole scene — a five-megabyte glTF reload — on
   * every state change in the shell.
   */
  const modelToBody: RigidTransform = useMemo(() => {
    if (bodyContext?.state !== 'bound') return IDENTITY_TRANSFORM;
    try {
      return rigidTransform(
        bodyContext.context.model_to_body.rotation_row_major,
        bodyContext.context.model_to_body.translation_mm,
      );
    } catch {
      // Already schema-validated, so unreachable in practice. Falling back to
      // the identity rather than throwing keeps a bad descriptor from taking
      // down a heart that does not need it to render.
      return IDENTITY_TRANSFORM;
    }
  }, [bodyContext]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    /*
     * Written back against the BUILD's default rather than against `echo`, so
     * a bare URL reopens the screen it was copied from. With the authoring
     * default at Explore, deleting the param on Echo would have handed out a
     * link that says Echo and opens Explore.
     */
    if (shownMode === DEFAULT_MODE) url.searchParams.delete('mode');
    else url.searchParams.set('mode', shownMode);
    window.history.replaceState(null, '', url);
  }, [shownMode]);

  useEffect(() => {
    const controller = new AbortController();
    /*
     * Probe poses are model-space coordinates. Carrying one across a pack
     * switch would put the old model's plausible-looking numbers onto the new
     * model and could then save them under the new pack id.
     */
    setFreePose(null);
    setOffsets(NO_OFFSETS);
    setGainScale(1);
    setViewTransition({ active: false, echoOpacity: 1 });
    setWorkingAuthoringView(null);
    setSavedSlots([]);
    setActiveSlotId('');
    setPackState({ status: 'loading' });

    loadPackById(packId, { signal: controller.signal })
      .then((loaded) => setPackState({ status: 'ok', loaded }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPackState({
          status: 'error',
          message: error instanceof PackLoadError ? error.message : String(error),
        });
      });

    return () => controller.abort();
  }, [packId]);

  /*
   * The pack is written back into the URL the way the mode is. The default pack
   * leaves no param, so a plain link stays plain.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (packId === DEFAULT_PACK_ID) url.searchParams.delete('pack');
    else url.searchParams.set('pack', packId);
    window.history.replaceState(null, '', url);
  }, [packId]);

  // A pack change resets the isolate: the ids in it belong to the old pack.
  useEffect(() => { setVisibility(SHOW_ALL); }, [packId]);

  const readStore = useCallback(() => {
    if (!AUTHORING_ENABLED) return;
    // A store that will not open is not a reason for the app to stop: the pack's
    // own views are still there and the band still draws them.
    void loadSlots(packId).then(setSavedSlots).catch(() => setSavedSlots([]));
  }, [packId]);
  useEffect(readStore, [readStore]);

  const loadedPack = packState.status === 'ok' ? packState.loaded.pack : null;

  /*
   * A freshly loaded pack opens on the view the link named, at the position
   * that view was SAVED at — which is not the middle of its sweep unless the
   * range happens to be symmetric. See `sweepHomeT`.
   */
  useEffect(() => {
    if (loadedPack === null) return;
    const index = requestedViewIndex(loadedPack);
    setViewIndex(index);
    setScrub(sweepHomeT(loadedPack.views[index]?.sweep));
    // A link naming a view this pack does not have opens the neutral screen,
    // not the first view under a name nobody asked for.
    setImagingViewActive(!AUTHORING_ENABLED || requestedViewExists(loadedPack));
  }, [loadedPack]);

  const view = loadedPack?.views[viewIndex];

  /*
   * The view is written back into the URL, so the band is shareable — and it is
   * REMOVED when there is no view on screen.
   *
   * It used to be written from `viewIndex` alone, which is a number the shell
   * always has, so the authoring build's neutral screen wrote `?view=` for a
   * view it was not showing. Reloading that URL then opened the view. With
   * Explore as the authoring default *(owner decision, 2026-08-23)* that became
   * a MODE that drifted: open bare in Explore, copy the address, reopen in
   * Echo. A link has to encode what is on screen, and on that screen the answer
   * is "no view".
   *
   * Unchanged in the learner build, where `imagingViewActive` folds to a
   * constant true and there is always a view.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    /*
     * Not while the pack is still loading. This effect runs on mount, before
     * there is a pack, and it used to delete `view` then — so by the time the
     * pack arrived and asked what the link had named, the answer was gone. A
     * `?view=` link and a plain reload both opened the neutral screen. The same
     * wait lets a model switch carry the view across when the new pack has it.
     */
    if (loadedPack === null) return;
    const url = new URL(window.location.href);
    if (view === undefined || !imagingViewActive) url.searchParams.delete('view');
    else url.searchParams.set('view', view.view_id);
    window.history.replaceState(null, '', url);
  }, [loadedPack, view, imagingViewActive]);

  /**
   * Whether the probe has ACTUALLY left the track, not merely whether it is
   * held as a free pose.
   *
   * A pose can be replaced wholesale with one that is still exactly the view's,
   * and while that is true the panel would be withdrawing a claim that still
   * holds. The distinction matters in the direction that costs nothing: the
   * moment it moves, the claim goes.
   */
  const onTrackPose = useMemo(() => {
    if (view === undefined) return null;
    return view.sweep ? poseAt(view.probe, view.sweep, scrub) : view.probe;
  }, [view, scrub]);
  const offTrack = imagingViewActive && freePose !== null && onTrackPose !== null
    && hasLeftTrack(freePose, onTrackPose);

  /**
   * A pose that is back ON the track stops being a free pose.
   *
   * Dragging the fan slider out past the authored band and back in returns the
   * probe to a plane the pack really did save, and the app should say so rather
   * than leaving the view's name withdrawn because the pose happens to be held
   * in the free slot. `sweepPositionOf` asks the whole question — is there ANY
   * scrub position that renders this pose — and verifies its own answer against
   * `poseAt`, so a value that solves the arithmetic without reproducing the
   * pose is reported as off the track.
   *
   * Not during a transition: those frames are presentation-only and arrive
   * every animation frame, and re-locking mid-flight would end the animation.
   */
  useEffect(() => {
    if (viewTransition.active || freePose === null || view === undefined) return;
    const t = sweepPositionOf(freePose, view.probe, view.sweep);
    if (t === null) return;
    setScrub(t);
    setFreePose(null);
    setOffsets(NO_OFFSETS);
    setWorkingAuthoringView(null);
  }, [freePose, viewTransition.active, view]);

  /* --- the probe's axes, which the echo panel now carries ------------------ */

  /** The pose every press acts on: the free one, or the view's own. */
  const currentPose = freePose ?? onTrackPose;

  const fan = useMemo(() => fanTrack(view?.sweep), [view]);
  const aim = useMemo(() => aimTrack(), []);
  const fanValue = freePose === null && view?.sweep
    ? sweepValueForScrub(view.sweep, scrub)
    : offsets.fan;

  /*
   * The fan slider's position, read through a ref by the mover below.
   *
   * While the probe is ON the track the slider reads the SCRUB; the moment
   * anything takes it off, the offsets take over. Without carrying the value
   * across that handover the slider jumps back to the saved pose the first time
   * an unrelated axis moves — press Aim after scrubbing three quarters of the
   * way along a translate sweep and the fan readout snapped from 75.7 mm to 0
   * while the probe stayed where it was.
   */
  const fanValueRef = useRef(0);
  fanValueRef.current = fanValue;

  /** One press moved the pose, so it is no longer the pack's own working view. */
  const moveProbe = useCallback((next: ProbePose | null, patch: Partial<ProbeOffsets>) => {
    if (next === null) return;
    setWorkingAuthoringView(null);
    setFreePose(next);
    setOffsets((current) => ({ ...current, fan: fanValueRef.current, ...patch }));
  }, []);

  /**
   * How far into the body the aperture is, SIGNED, in pack units.
   *
   * Positive is inside the skin, negative is off the patient. The chest can
   * only give an unsigned point-to-surface distance, so the sign is recovered
   * from the beam: the beam points INTO the body by construction, so if moving
   * a hair along it takes the aperture FURTHER from the skin, the aperture is
   * already inside it.
   *
   * Null when no chest is bound, which is five of the ten packs. The caller
   * falls back to the heart's own near stop there, which is the only surface
   * those packs have.
   */
  const signedSkinDepthMm = useCallback((pose: ProbePose): number | null => {
    if (measure === null) return null;
    const here = measure.skinDistanceMm(pose.origin as [number, number, number]);
    if (here === null) return null;
    const ahead = measure.skinDistanceMm(
      movedAlongBeam(pose, 0.5).origin as [number, number, number],
    );
    if (ahead === null) return null;
    return ahead > here ? here : -here;
  }, [measure]);

  /**
   * The one stop that holds whatever else does: the aperture is never inside
   * the heart.
   *
   * A barrier rather than a trap, exactly as `standOffStepAllowed` was — from
   * inside, every move lands inside, and a land-outside-only rule would kill
   * both buttons and leave the probe stuck there.
   */
  const clearsTheHeart = useCallback((from: ProbePose, to: ProbePose) => {
    if (measure === null) return true;
    const after = measure.clearanceMm(to.origin as [number, number, number]);
    if (!Number.isFinite(after) || after >= MIN_CLEARANCE_MM) return true;
    const before = measure.clearanceMm(from.origin as [number, number, number]);
    return Number.isFinite(before) && after > before;
  }, [measure]);

  /**
   * How far the Lift pair may still go, in each direction.
   *
   * **Two clicks of give inward, forty millimetres of air outward.** A
   * transducer presses into skin by a couple of millimetres and no further, and
   * it comes off the patient freely — at which point it images nothing, which
   * is a thing to SHOW rather than to prevent.
   *
   * The inward cap is counted on `offsets.lift`, which is the number ON SCREEN,
   * so the control and its own readout cannot disagree about when it stops. It
   * is measured from the pose the view saved, and `scripts/check-probe-on-skin`
   * guarantees that pose is on the skin — so from a view, two clicks is two
   * clicks. A pose that is NOT on the skin, placed from the camera or lifted
   * away, is a different case and the measurement is what answers it: while the
   * aperture is still outside the skin, pressing in is approaching the patient
   * and is not capped at all.
   *
   * The outward cap is the measurement's, because how much air there is has
   * nothing to do with where the view started.
   */
  const liftRoom = useMemo(() => {
    if (currentPose === null) return { press: true, lift: true };
    const inward = movedAlongBeam(currentPose, STANDOFF_STEP_MM);
    const outward = movedAlongBeam(currentPose, -STANDOFF_STEP_MM);
    const depth = signedSkinDepthMm(currentPose);

    const approaching = depth !== null && depth < 0;
    const pressedIn = offsets.lift <= -PRESS_INTO_SKIN_MM;

    return {
      press: clearsTheHeart(currentPose, inward)
        && (approaching || !pressedIn)
        && (depth === null || approaching
          || skinStepAllowed(depth, signedSkinDepthMm(inward) ?? undefined)),
      lift: clearsTheHeart(currentPose, outward)
        && (depth === null
          ? offsets.lift < LIFT_OFF_SKIN_LIMIT_MM
          : skinStepAllowed(depth, signedSkinDepthMm(outward) ?? undefined)),
    };
  }, [clearsTheHeart, currentPose, offsets.lift, signedSkinDepthMm]);

  /** Back to the saved view, on its own track, with every offset dropped. */
  const recentre = useCallback(() => {
    setFreePose(null);
    setOffsets(NO_OFFSETS);
    setWorkingAuthoringView(null);
    setScrub(sweepHomeT(view?.sweep));
  }, [view]);

  const probeControls: ProbeControls | null = useMemo(() => {
    if (shownMode !== 'echo' || !imagingViewActive || currentPose === null) return null;
    const sweep = view?.sweep;
    const disabled = viewTransition.active;

    return {
      fan: {
        track: fan,
        value: fanValue,
        onChange: (value) => {
          const clamped = Math.min(fan.max, Math.max(fan.min, value));
          /*
           * Inside the authored band with nothing else moved, this IS the
           * sweep: the scrub is what changes and the pose stays exactly
           * `poseAt(probe, sweep, t)`, which is what lets the panel keep the
           * view's name. Outside it, the same motion continues past the end as
           * a free pose, because a real hand is not stopped there.
           */
          if (freePose === null && sweep && withinBand(fan, clamped)) {
            setScrub(scrubForSweepValue(sweep, clamped));
            return;
          }
          moveProbe(movedAlongFan(currentPose, sweep, clamped - fanValue), { fan: clamped });
        },
      },
      aim: {
        track: aim,
        value: offsets.aim,
        onChange: (value) => {
          const clamped = Math.min(aim.max, Math.max(aim.min, value));
          moveProbe(nudgedPose(currentPose, 'aim', clamped - offsets.aim), { aim: clamped });
        },
      },
      roll: {
        value: offsets.roll,
        onStep: (sign) => moveProbe(
          nudgedPose(currentPose, 'rotate', sign * NUDGE_DEG),
          { roll: offsets.roll + sign * NUDGE_DEG },
        ),
      },
      lift: {
        value: offsets.lift,
        canPress: liftRoom.press,
        canLift: liftRoom.lift,
        /*
         * The ONE translation offered, and it is not the one that would be a
         * problem: sliding the probe ACROSS the chest would claim a different
         * acoustic window, which is authored content. Sliding it along the beam
         * only changes how far the transducer stands off the tissue.
         */
        onStep: (sign) => {
          if (sign < 0 ? !liftRoom.press : !liftRoom.lift) return;
          moveProbe(
            movedAlongBeam(currentPose, -sign * STANDOFF_STEP_MM),
            { lift: offsets.lift + sign * STANDOFF_STEP_MM },
          );
        },
      },
      range: {
        value: currentPose.fan.depth_cm,
        canShorten: steppedFanDepth(currentPose, -1) !== null,
        canLengthen: steppedFanDepth(currentPose, 1) !== null,
        onStep: (sign) => moveProbe(steppedFanDepth(currentPose, sign), {}),
      },
      gain: {
        value: gainScale,
        onStep: (sign) => setGainScale((current) => Math.min(
          GAIN_MAX, Math.max(GAIN_MIN, current + sign * GAIN_STEP),
        )),
      },
      onRecentre: recentre,
      head: headForSector(currentPose.fan.angle_deg),
      /*
       * Choosing a head sets the SECTOR WIDTH, which is a field of the pose and
       * changes the image — so it takes the pose off the saved track and the
       * panel says so. The footprint is not applied: whether a head fits an
       * interspace is measured against rib geometry by the pipeline, and the
       * runtime does not ask that question.
       */
      onChooseHead: (head: ProbeHead) => moveProbe(
        { ...currentPose, fan: { ...currentPose.fan, angle_deg: head.sectorDeg } },
        {},
      ),
      disabled,
    };
  }, [
    aim, currentPose, fan, fanValue, freePose, gainScale, imagingViewActive, liftRoom,
    moveProbe, offsets, recentre, shownMode, view, viewTransition.active,
  ]);

  /* --- the view band ------------------------------------------------------- */

  /*
   * AUTHORING: the pack's authored views, reduced to frozen slot seeds.
   *
   * Memoised because a fresh array on every render would reload the authoring
   * panel's state on every render. Folded to a constant empty array with the
   * flag off, which drops the reference and lets the whole slots module leave
   * the bundle.
   */
  const authoringSeeds = useMemo(
    () => (AUTHORING_ENABLED && loadedPack
      ? seedsFromViews(loadedPack.views.map((packView) => ({
        name: packView.name,
        view_id: packView.view_id,
        probe: packView.probe,
      })))
      : []),
    [loadedPack],
  );

  /** Seeds plus whatever was saved over or beside them — what the band draws. */
  const slots = useMemo(
    () => (AUTHORING_ENABLED ? mergeSlots(authoringSeeds, savedSlots) : []),
    [authoringSeeds, savedSlots],
  );

  /*
   * The band an AUTHOR sees is the whole canon; the band a LEARNER sees is the
   * pack's own views. The ternary folds with the flag, which is what keeps
   * `canonBand` and the canon it imports out of a learner bundle.
   */
  const bandFamilies = useMemo(
    () => {
      if (loadedPack === null) return [];
      /*
       * The canon builder never sees the `Pack` — the authoring gate asserts
       * that against its source — so it is handed the reduced shape it needs,
       * in the pack's own order, exactly as `seedsFromViews` is.
       */
      return AUTHORING_ENABLED
        ? canonBand(
          loadedPack.views.map((entry) => ({ viewId: entry.view_id, name: entry.name })),
          slots,
        )
        : packBand(loadedPack);
    },
    [loadedPack, slots],
  );

  /*
   * Which chip is open — and a chip can be open with nothing on screen.
   *
   * The slot wins wherever there is one, INCLUDING when no imaging view is
   * active *(2026-08-23)*. Entering an empty slot is a real state: the band has
   * to keep it lit while the author aims the camera and places a pose into it,
   * and the earlier `if (!imagingViewActive) return null` made the chip go dark
   * the instant it was pressed.
   */
  const selectedBandView = useMemo(() => {
    if (activeSlotId !== '') {
      for (const family of bandFamilies) {
        const bySlot = family.views.find((entry) => entry.slotId === activeSlotId);
        if (bySlot) return bySlot;
      }
    }
    if (!imagingViewActive) return null;
    return bandViewAt(bandFamilies, viewIndex);
  }, [activeSlotId, bandFamilies, imagingViewActive, viewIndex]);

  /* Open the band on the family holding what is on screen. */
  useEffect(() => {
    if (selectedBandView === null) return;
    setBandFamily(selectedBandView.family);
  }, [selectedBandView]);

  /*
   * AUTHORING: the panel acts on whatever the band has open, including on the
   * view the app opened by itself.
   *
   * `activeSlotId` was written only by a chip press, so after a cold open — or
   * a `?view=` link — the strip said "nothing — choose a view on the band" with
   * a view plainly on the band, and `Place from camera`, `Recall` and
   * `Save centre` were all dead. Seeded from what is rendered, and only while a
   * view IS rendered, so choosing `Full heart` still clears it.
   */
  useEffect(() => {
    if (!AUTHORING_ENABLED || !imagingViewActive || activeSlotId !== '') return;
    const chip = bandViewAt(bandFamilies, viewIndex);
    if (chip?.slotId) setActiveSlotId(chip.slotId);
  }, [activeSlotId, bandFamilies, imagingViewActive, viewIndex]);

  useEffect(() => {
    if (bandFamilies.length === 0) return;
    if (!bandFamilies.some((family) => family.id === bandFamily)) {
      setBandFamily(bandFamilies[0].id);
    }
  }, [bandFamilies, bandFamily]);

  const chooseBandView = useCallback((chosen: BandView) => {
    if (loadedPack === null) return;
    setActiveSlotId(chosen.slotId ?? '');
    setOffsets(NO_OFFSETS);
    setWorkingAuthoringView(null);

    /*
     * AN EMPTY CHIP IS A PLACE TO WORK *(owner decision, 2026-08-23)*.
     *
     * It is greyed because nothing is stored in it, and it is pressable because
     * an author opens it in order to put something there. What it must NOT do
     * is claim a view: with no pose, raising `imagingViewActive` would leave the
     * previous view's probe and echo on screen under the new chip's name, which
     * is the app showing one thing and saying another.
     *
     * So the probe claim leaves and the CAMERA stays. The author has usually
     * just aimed it, because `Place from camera` is the next thing they press;
     * `Full heart` is the control that means "put the resting screen back",
     * camera included, and this is not that.
     */
    if (chosen.empty) {
      setImagingViewActive(false);
      setFreePose(null);
      authoringApi?.showFullHeart(false);
      return;
    }

    setImagingViewActive(true);

    /*
     * A view the PACK authored is opened as pack content: the index moves, the
     * probe locks to that view's own sweep, and the scrub goes to where the
     * pose was saved. That is the whole of it for a learner.
     */
    if (chosen.viewIndex !== null) {
      setViewIndex(chosen.viewIndex);
      setScrub(sweepHomeT(loadedPack.views[chosen.viewIndex]?.sweep));
      setFreePose(null);
    }

    /*
     * AUTHORING: a slot may hold a browser-local working definition over — or
     * instead of — the pack's pose, and that is what should be applied. The
     * viewer explains the change with a camera move on the shared clock.
     */
    if (!AUTHORING_ENABLED || chosen.slotId === null) return;
    const slot = slots.find((entry) => entry.slotId === chosen.slotId);
    /*
     * THE PACK'S OWN POSE COUNTS TOO *(fixed 2026-08-23)*.
     *
     * This read used to be
     * `slot?.saved?.pose ?? (chosen.viewIndex === null ? slot?.pose : null)`,
     * which handed the transition a pose only for a local working definition or
     * a slot the pack does not carry. Choosing an ordinary pack view therefore
     * fell out of this function before `activatePose`, and the probe, the wedge
     * and the echo SNAPPED to the new view while the camera eased toward it on
     * its own — the two clocks `contracts/viewer-core.md` says cannot exist.
     *
     * The droplist this band replaced did not have the bug: it applied
     * `restoredPose(slot)`, which is the saved pose or the pack's. This restores
     * that, and `restoredPose`'s own order — a local override outranks the pack
     * pose for the same slot — is what the `??` chain says.
     */
    const pose = slot?.saved?.pose ?? slot?.pose ?? null;
    if (!slot || !pose || !authoringApi) return;
    authoringApi.activatePose(structuredClone(pose) as ProbePose, {
      label: slot.saved?.label ?? slot.label,
      source: slot.saved ? 'local' : 'pack',
    });
  }, [authoringApi, loadedPack, slots]);

  const showFullHeart = useCallback(() => {
    setActiveSlotId('');
    setOffsets(NO_OFFSETS);
    authoringApi?.showFullHeart();
  }, [authoringApi]);

  /* --- what the inspector's View tab measures ------------------------------ */

  const measured = useMemo(() => {
    if (measure === null || currentPose === null || !imagingViewActive) {
      return { standOffMm: null, offSkinMm: null };
    }
    const origin = imagingFrame(currentPose).origin as [number, number, number];
    const skin = measure.skinDistanceMm(origin);
    return {
      standOffMm: measure.clearanceMm(origin),
      offSkinMm: skin !== null && skin > 5 ? skin : null,
    };
  }, [currentPose, imagingViewActive, measure]);

  return (
    /*
     * `data-pack-status` is the shell's own load seam.
     *
     * It was an attribute of the CONTENT PACK panel, which is now a tab of the
     * inspector and therefore behind a click. Whether the pack loaded is a fact
     * about the whole screen rather than about one tab of it, so it is stated
     * where the screen is.
     */
    <main className="shell" data-testid="app-shell" data-pack-status={packState.status}>
      {/*
        * One hover hint for every control, after a three-second pause. It reads
        * the `title` each control already carries, so nothing here has to be
        * re-authored — see `src/ui/HintLayer.tsx`.
        */}
      <HintLayer />

      <TopBar
        packId={packId}
        packVersion={loadedPack?.meta.pack_version ?? null}
        onChoosePack={setPackId}
        mode={shownMode}
        onChooseMode={setMode}
        echoRefusal={loadedPack !== null && isExploreOnly(loadedPack) && !AUTHORING_ENABLED
          ? EXPLORE_ONLY_REFUSAL
          : null}
      />

      <div className="shell__body">
        <div className="shell__inner" data-inspector={inspectorOpen ? 'open' : 'shut'}>
          <div className="shell__column">
            {packState.status === 'loading' && (
              <p className="shell__message">Loading…</p>
            )}

            {packState.status === 'error' && (
              <pre className="panel__error" data-testid="pack-error">{packState.message}</pre>
            )}

            {packState.status === 'ok' && loadedPack !== null && (() => {
              const pack = loadedPack;
              const exploreOnly = isExploreOnly(pack);
              const echoVolume = pack.echo_volume;
              const frameUrls = pack.meshes.keyframes?.frames.map((frame) =>
                resolveAsset(packState.loaded, frame.gltf));
              /*
               * One column when there is no second panel to put beside it —
               * Explore always, and Echo on a pack with no volume, which only
               * an authoring build can reach.
               */
              /*
               * One column only when there is no second PANEL to put beside
               * it. The neutral presentation keeps both, with the echo blank:
               * a stage that went from two columns to one and back on every
               * visit to the state the app opens in is a stage that moves
               * under the hand for a reason nobody asked for.
               */
              const solo = shownMode === 'explore' || echoVolume === undefined;
              /*
               * EXPLORE ONLY, and structurally rather than by hiding a button.
               * Echo is a claim about one saved probe pose imaging a whole
               * heart, so in Echo nothing is hidden: `hiddenIds` is empty and
               * no click handler is passed, so the gesture does not exist
               * there either. The state SURVIVES the trip.
               */
              const hiddenIds = shownMode === 'explore'
                ? new Set(
                  pack.meshes.structures
                    .filter((structure) => structure.mesh_node !== null
                      && (visibility.hidden.has(structure.id)
                        || (visibility.isolated !== null
                          && visibility.isolated !== structure.id)))
                    .map((structure) => structure.id),
                )
                : new Set<string>();

              return (
                <>
                  <ViewBand
                    families={bandFamilies}
                    family={bandFamily}
                    onChooseFamily={setBandFamily}
                    selected={selectedBandView?.key ?? null}
                    onChooseView={chooseBandView}
                    onShowFullHeart={AUTHORING_ENABLED ? showFullHeart : undefined}
                    disabled={viewTransition.active}
                    refusal={shownMode === 'explore' ? EXPLORE_HAS_NO_VIEW : null}
                  />

                  {exploreOnly && (
                    <p className="shell__refusal" data-testid="echo-refusal">
                      {AUTHORING_ENABLED ? AUTHORING_NO_VOLUME_NOTE : EXPLORE_ONLY_REFUSAL}
                    </p>
                  )}

                  <div className={solo ? 'stage stage--solo' : 'stage'}>
                    <PackViewer
                      pack={pack}
                      modelToBody={modelToBody}
                      chestGltfUrl={chestGltfUrl}
                      gltfUrl={resolveAsset(packState.loaded, pack.meshes.gltf)}
                      scrub={scrub}
                      viewIndex={viewIndex}
                      mode={shownMode}
                      frameUrls={frameUrls}
                      freePose={freePose}
                      imagingActive={!AUTHORING_ENABLED || imagingViewActive}
                      hidden={hiddenIds}
                      apexFlipped={apexFlipped}
                      modelSettings={modelSettings}
                      isolatedLabel={shownMode === 'explore' && visibility.isolated !== null
                        ? pack.meshes.structures
                          .find((structure) => structure.id === visibility.isolated)
                          ?.display_label ?? null
                        : null}
                      onScrubChange={setScrub}
                      onFreePoseChange={setFreePose}
                      onMeasureChange={setMeasure}
                      onImagingActiveChange={AUTHORING_ENABLED ? setImagingViewActive : undefined}
                      onViewTransitionChange={AUTHORING_ENABLED ? setViewTransition : undefined}
                      onAuthoringWorkingViewChange={AUTHORING_ENABLED
                        ? setWorkingAuthoringView
                        : undefined}
                      onAuthoringApiChange={AUTHORING_ENABLED ? setAuthoringApi : undefined}
                      /*
                       * A click on the model isolates what is under it; empty
                       * space shows everything. Explore only: in Echo a click
                       * has nothing to do, so no handler is passed and nothing
                       * is hit-tested or pre-highlighted.
                       */
                      onStructureClick={shownMode === 'explore'
                        ? (id) => setVisibility((current) => (id === null
                          ? SHOW_ALL
                          : current.isolated === id
                            ? SHOW_ALL
                            : { isolated: id, hidden: new Set() }))
                        : undefined}
                    />

                    {shownMode === 'echo' && echoVolume !== undefined && (
                      <EchoPanel
                        pack={pack}
                        volumeUrl={resolveAsset(packState.loaded, echoVolume.asset)}
                        scrub={scrub}
                        viewIndex={viewIndex}
                        freePose={freePose}
                        offTrack={offTrack}
                        transitioning={AUTHORING_ENABLED && viewTransition.active}
                        transitionOpacity={AUTHORING_ENABLED ? viewTransition.echoOpacity : 1}
                        workingView={AUTHORING_ENABLED ? workingAuthoringView : null}
                        apexFlipped={apexFlipped}
                        onApexFlip={setApexFlipped}
                        probe={probeControls}
                        gainScale={gainScale}
                        active={!AUTHORING_ENABLED || imagingViewActive}
                        offSkinMm={measured.offSkinMm}
                      />
                    )}
                  </div>

                  <ModelSettingsStrip
                    open={settingsOpen}
                    onToggle={() => setSettingsOpen((open) => !open)}
                    settings={modelSettings}
                    onChange={setModelSettings}
                    onReset={() => setModelSettingsRaw(defaultModelSettings())}
                    bodyAvailable={chestGltfUrl !== null}
                    beamAvailable={shownMode === 'echo' && imagingViewActive}
                  />

                  {/*
                    * AUTHORING, and it is a PLACEHOLDER home.
                    *
                    * The approved design has no home for the authoring panel at
                    * all — section 7 names it "the biggest gap" and proposes a
                    * fourth inspector tab that has not been drawn. Losing it
                    * was not an option: the authoring build's whole purpose is
                    * authoring. So it takes a second collapsed strip, the same
                    * idiom as Model settings, collapsed by default so the
                    * screen still fits. When the Authoring tab is drawn this
                    * strip goes.
                    */}
                  {AUTHORING_ENABLED && (
                    <section
                      className="strip"
                      data-testid="authoring-strip"
                      data-open={authoringOpen ? 'yes' : 'no'}
                    >
                      <button
                        type="button"
                        className="strip__toggle"
                        onClick={() => setAuthoringOpen((open) => !open)}
                        aria-expanded={authoringOpen}
                        data-hint="Place, store and export views. Authoring build only."
                        title="Place a probe, store it as a view, and take the file away. This strip is a placeholder home: the approved design has no drawing for the authoring surface yet."
                        data-testid="authoring-strip-toggle"
                      >
                        <span className="strip__caret" aria-hidden="true">
                          {authoringOpen ? '▾' : '▸'}
                        </span>
                        <span className="gut">Authoring</span>
                        {!authoringOpen && (
                          <span className="val strip__summary">
                            place · store · file — no drawn home yet
                          </span>
                        )}
                      </button>

                      {authoringOpen && (
                        <AuthoringControls
                          packId={pack.meta.id}
                          packVersion={pack.meta.pack_version}
                          packSchemaVersion={pack.meta.schema_version}
                          seeds={authoringSeeds}
                          template={view
                            ? { fan: view.probe.fan, display: view.probe.display }
                            : undefined}
                          standoffOverrideMm={pack.interaction?.authoring_standoff_mm}
                          activeSlotId={activeSlotId}
                          onActiveSlotIdChange={setActiveSlotId}
                          saved={savedSlots}
                          onStoreChanged={readStore}
                          readAnchor={() => authoringApi?.readAnchor() ?? null}
                          currentPose={freePose}
                          transitioning={viewTransition.active}
                          ready={authoringApi !== null}
                          onActivatePose={(pose, identity) =>
                            authoringApi?.activatePose(pose, identity)}
                          onShowFullHeart={showFullHeart}
                          onPose={(pose) => authoringApi?.setWorkingPose(pose)}
                        />
                      )}
                    </section>
                  )}
                </>
              );
            })()}
          </div>

          {packState.status === 'ok' && loadedPack !== null && (
            <Inspector
              open={inspectorOpen}
              onToggle={() => setInspectorOpen((open) => !open)}
              tab={inspectorTab}
              onChooseTab={setInspectorTab}
              pack={loadedPack}
              structuresLive={shownMode === 'explore'}
              visibility={visibility}
              onVisibilityChange={setVisibility}
              view={view}
              licenceState={LICENSE_STATE_LABEL[
                cataloguedPacks(false).find((entry) => entry.id === packId)?.licenseState
                ?? 'unconfirmed'
              ]}
              pose={imagingViewActive ? currentPose : null}
              measured={measured}
              offTrack={offTrack}
            />
          )}
        </div>
      </div>
    </main>
  );
}
