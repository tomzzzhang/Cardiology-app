/**
 * The echo panel — the image, and every axis that changes it.
 *
 * ## The governing rule, from `UI_DESIGN.2026-08-23` section 4
 *
 * **Every probe axis changes the echo image, so the probe belongs to the echo
 * panel.** The 3D view is the explanation, not the target. The probe control
 * pad used to sit over the anatomy, which put the controls on one panel and
 * their whole effect on the other; a learner adjusting a plane was reading the
 * result out of the corner of their eye.
 *
 * So the panel now carries:
 *
 * * two **edge sliders**, riding the black margin a sector leaves anyway. Aim
 *   on the bottom edge, fan on the right. An edge slider belongs on the edge of
 *   the picture rather than beside it, and the picture pays nothing for them.
 * * four **tiers** — Roll, Lift, Range, Gain — each a name, a pair of buttons
 *   and a live number. Label-above, because each one carries a value; the
 *   anatomy panel's rows are label-left, because those are groups of toggles.
 *   The two idioms cohere through the shared skeleton and are deliberately not
 *   merged.
 * * the **probe head** row: the ladder `pipeline/acoustic_windows.py` already
 *   tries, which the app previously could not even say a view had used.
 * * the **Apex switch**, bottom-right of the image. A two-position switch
 *   rather than a Flip apex button, because a switch shows where you ARE.
 *
 * ## Honesty requirements, both of them
 *
 * From `contracts/echo-renderer.md`: every simulated frame is labelled
 * simulated. The word is in the caption, unconditionally, and the full sentence
 * is in the top bar and in the inspector's Pack tab.
 *
 * The second points the other way. The probe can be moved off this view's saved
 * track, and this panel keeps rendering — but the moment the pose has actually
 * left the track it stops CLAIMING to be the view: the name goes and the draft
 * flag goes. Rendering an arbitrary plane under a saved view's name is the
 * failure the pack's refusal to author A3 and A4 exists to avoid.
 *
 * **Free probe mode is deleted** (owner decision, 2026-08-23). Movement
 * withdraws the view's name; a toggle no longer does. That is consistent with
 * settled item 16, which already said the claim goes on measured movement, but
 * it does amend Q23 and is recorded as its own decision.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Pack, ProbePose } from '../schema/packV0.ts';
import { AUTHORING_ENABLED } from '../authoring/flag.ts';
import { describePack, resolveTuning } from './acoustics.ts';
import { DEPTH_MARKER_INTERVAL_MM, echoDepthMarkers } from './depthMarkers.ts';
import { DEFAULT_POLAR, EchoRenderer, EchoRendererError, fetchVolume } from './EchoRenderer.ts';
import { frameAt, imagingFrame, withApexFlip } from './probeFrame.ts';
import { ECHO_STAGE_ASPECT } from './depthMarkers.ts';
import { trackFraction, trackValue, type EdgeTrack } from './edgeAxes.ts';
import { PROBE_HEADS, type ProbeHead } from './probeHeads.ts';
import { labelAtScreenPoint, paintLabelTint } from './structureProbe.ts';
import { structureColour } from '../viewer/palette.ts';

/**
 * Every control the echo panel now owns, supplied by the shell.
 *
 * The shell holds the pose — it is the only place the wedge on the anatomy and
 * the image here are known to be one object — so the panel is handed the values
 * and the writers rather than deriving either.
 */
export interface ProbeControls {
  /** The fan axis: the view's own sweep, extended past its authored ends. */
  fan: { track: EdgeTrack; value: number; onChange: (value: number) => void };
  /** The aim axis: the beam swinging within the imaging plane. */
  aim: { track: EdgeTrack; value: number; onChange: (value: number) => void };
  /** Roll about the beam, in degrees applied since the view was opened. */
  roll: { value: number; onStep: (sign: -1 | 1) => void };
  /** Stand-off along the beam. Positive is lifted away from the tissue. */
  lift: { value: number; onStep: (sign: -1 | 1) => void; canPress: boolean; canLift: boolean };
  /** Sector depth, in centimetres. */
  range: { value: number; onStep: (sign: -1 | 1) => void; canShorten: boolean; canLengthen: boolean };
  /** Receive gain, as a share of the pack's authored value. */
  gain: { value: number; onStep: (sign: -1 | 1) => void };
  /** Back to the saved view, on its own track. Never disabled. */
  onRecentre: () => void;
  /** Which head the sector width matches, or null when it matches none. */
  head: ProbeHead | null;
  onChooseHead: (head: ProbeHead) => void;
  /** A transition is in flight and the pose on screen is nobody's. */
  disabled: boolean;
}

interface EchoPanelProps {
  pack: Pack;
  /** URL of the pack's `echo_volume.asset`, already resolved by the loader. */
  volumeUrl: string;
  viewIndex?: number;
  /**
   * Scrub position, 0..1, owned by the caller.
   *
   * Lifted out of this component on purpose: the wedge in the 3D scene and the
   * echo image must be the same sweep position, and the only way to guarantee
   * that is for one value to drive both.
   */
  scrub: number;
  /** The probe, when it has left the view's saved sweep track. */
  freePose?: ProbePose | null;
  /**
   * UI-6: show the apex the other way up. The PANEL only — the pack's authored
   * `display.vertex` remains the default and this layers on top of it.
   */
  apexFlipped?: boolean;
  onApexFlip?: (flipped: boolean) => void;
  /** Whether the pose has ACTUALLY left the view's track. */
  offTrack?: boolean;
  /** An authoring animation is showing an explicitly unauthored intermediate plane. */
  transitioning?: boolean;
  /** Shared-clock fade used when a categorical display convention changes. */
  transitionOpacity?: number;
  /** Exact saved authoring pose currently on screen after a transition lands. */
  workingView?: { label: string; source: 'pack' | 'local' } | null;
  /** Every axis of the probe. Absent on a pack the shell cannot drive one for. */
  probe?: ProbeControls | null;
  /** The Gain tier's multiplier over the pack's authored `echo_tuning.gain`. */
  gainScale?: number;
  /**
   * Whether a view is on screen at all.
   *
   * False is the neutral full-heart presentation, and the panel STAYS — blank,
   * captioned, with its shelf dimmed. It used to be unmounted, which made the
   * stage jump from two columns to one and back on every visit to the neutral
   * state; a panel that is there and empty is a panel you can see is empty.
   */
  active?: boolean;
  /**
   * The transducer is off the patient by more than the contact tolerance.
   *
   * **Ultrasound does not cross an air gap**, so this panel goes black and says
   * so rather than rendering the plane the volume would have produced. That is
   * the same standing rule `scripts/check-probe-on-skin.ts` gates a pack's
   * views by, applied to what is drawn instead of to what is stored: a probe
   * that is not on the patient images nothing, and an image is exactly what a
   * reader would take this for.
   */
  offSkinMm?: number | null;
}

/**
 * `?polar=` — scale the renderer's internal polar working resolution.
 *
 * A developer control, like `?freeze=1`, and it exists for one measurement:
 * whether the PSF's coherent pass is resolution-invariant for a specular
 * boundary return. A claim about resolution invariance that cannot be measured
 * is a claim nobody will check. Clamped, because the polar targets are
 * allocated from it.
 */
function polarScale(): number {
  if (typeof window === 'undefined') return 1;
  const raw = new URLSearchParams(window.location.search).get('polar');
  if (raw === null) return 1;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? Math.min(4, Math.max(0.25, value)) : 1;
}

type Status =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'unavailable'; message: string };

/**
 * Press and hold, for the tier buttons.
 *
 * A press is a small step — small enough to settle a plane with and far too
 * small to cross a range by clicking — so holding repeats it after a pause long
 * enough that a deliberate single press does not become two. Lifted out of the
 * viewer with the buttons it belongs to.
 */
function useHold() {
  const held = useRef<{ delay: number; repeat: number } | null>(null);

  const stop = () => {
    if (!held.current) return;
    window.clearTimeout(held.current.delay);
    window.clearInterval(held.current.repeat);
    held.current = null;
  };

  useEffect(() => stop, []);

  const begin = (step: () => void) => {
    stop();
    step();
    const delay = window.setTimeout(() => {
      const repeat = window.setInterval(step, 55);
      if (held.current) held.current.repeat = repeat;
    }, 320);
    held.current = { delay, repeat: 0 };
  };

  return { begin, stop };
}

/** Width, in pixels, of the label tint layer. Its height follows the stage. */
const TINT_WIDTH = 420;

/** One label-above tier: a name, a pair of buttons, and the live number. */
function Tier({ name, value, glyphs, hints, onStep, can, hold, tone, testId, disabled }: {
  name: string;
  value: string;
  glyphs: [string, string];
  hints: [string, string];
  onStep: (sign: -1 | 1) => void;
  can: [boolean, boolean];
  hold: ReturnType<typeof useHold>;
  tone?: 'good';
  testId: string;
  disabled: boolean;
}) {
  return (
    <div className="tier" data-testid={`tier-${testId}`}>
      <span className="gut gut--tier">{name}</span>
      <span className="tier__pair">
        {([-1, 1] as const).map((sign, index) => (
          <button
            key={sign}
            type="button"
            className="chip chip--square"
            disabled={disabled || !can[index]}
            data-hint={hints[index]}
            title={hints[index]}
            aria-label={hints[index]}
            data-testid={`${testId}-${sign < 0 ? 'down' : 'up'}`}
            onPointerDown={(event) => {
              try {
                event.currentTarget.setPointerCapture(event.pointerId);
              } catch {
                // Nothing to hold on to; the press still works, it just cannot
                // follow a pointer that leaves the button.
              }
              hold.begin(() => onStep(sign));
            }}
            onPointerUp={hold.stop}
            onPointerCancel={hold.stop}
          >
            {glyphs[index]}
          </button>
        ))}
      </span>
      <span className={tone === 'good' ? 'val val--good num' : 'val num'}>{value}</span>
    </div>
  );
}

/**
 * One edge slider.
 *
 * A track, a band where the pack authored one, a green tick at the saved pose,
 * and a thumb. Travel continues past the band because a real hand is not
 * stopped there; the panel's own claim is what withdraws when it does.
 *
 * Pointer-driven rather than a range input, because the track is drawn along
 * the picture's edge and a range input brings its own thumb, its own track and
 * its own margins. Keyboard reach is kept by a real focusable element with the
 * slider role and arrow-key handling — a control that only a pointer can use is
 * one a hospital desktop cannot.
 */
function EdgeSlider({ track, value, onChange, vertical, label, hint, testId, disabled }: {
  track: EdgeTrack;
  value: number;
  onChange: (value: number) => void;
  vertical: boolean;
  label: string;
  hint: string;
  testId: string;
  disabled: boolean;
}) {
  const at = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = vertical
      ? 1 - (event.clientY - rect.top) / rect.height
      : (event.clientX - rect.left) / rect.width;
    onChange(trackValue(track, fraction));
  };

  const fraction = trackFraction(track, value);
  const savedAt = trackFraction(track, track.saved);
  const band = track.band === null ? null : {
    from: trackFraction(track, track.band.from),
    to: trackFraction(track, track.band.to),
  };
  const place = (f: number) => `${(f * 100).toFixed(2)}%`;

  return (
    <div
      className={vertical ? 'edge edge--fan' : 'edge edge--aim'}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={track.min}
      aria-valuemax={track.max}
      aria-valuenow={value}
      aria-disabled={disabled}
      data-hint={hint}
      title={hint}
      data-testid={testId}
      onPointerDown={(event) => {
        if (disabled) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        at(event);
      }}
      onPointerMove={(event) => { if (!disabled && event.buttons === 1) at(event); }}
      onKeyDown={(event) => {
        if (disabled) return;
        const back = event.key === 'ArrowLeft' || event.key === 'ArrowDown';
        const on = event.key === 'ArrowRight' || event.key === 'ArrowUp';
        if (!back && !on) return;
        event.preventDefault();
        onChange(Math.min(track.max, Math.max(track.min, value + (on ? track.step : -track.step))));
      }}
    >
      {/* The authored sweep range, on the one axis that carries one. */}
      {band && (
        <span
          className="edge__band"
          data-testid={`${testId}-band`}
          style={vertical
            ? { bottom: place(band.from), top: place(1 - band.to) }
            : { left: place(band.from), right: place(1 - band.to) }}
        />
      )}
      {/* The saved pose. Green, because it is the one position that is a view. */}
      <span
        className="edge__mark"
        data-testid={`${testId}-saved`}
        style={vertical ? { bottom: place(savedAt) } : { left: place(savedAt) }}
      />
      <span
        className="edge__thumb"
        style={vertical
          ? { bottom: `calc(${place(fraction)} - 7px)` }
          : { left: `calc(${place(fraction)} - 7px)` }}
      />
    </div>
  );
}

export default function EchoPanel({
  pack, volumeUrl, viewIndex = 0, scrub, freePose = null, offTrack = false,
  transitioning = false, transitionOpacity = 1, workingView = null,
  apexFlipped = false, onApexFlip, probe = null, gainScale = 1,
  active = true, offSkinMm = null,
}: EchoPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<EchoRenderer | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  /*
   * NAMING WHAT IS ON THE IMAGE.
   *
   * The 3D panel is coloured and named; the echo beside it was grey and mute,
   * so the one question the panel exists to answer — what am I looking at —
   * had no answer on the panel itself. The labelled volume the renderer samples
   * already holds it. The same bytes are kept here and read on the CPU through
   * `structureProbe.ts`, which walks the renderer's own geometry, so the name
   * under the pointer and the tint are the image's labels and not a second
   * opinion about them.
   */
  const tintRef = useRef<HTMLCanvasElement>(null);
  const [voxels, setVoxels] = useState<Uint8Array | null>(null);
  const [tinted, setTinted] = useState(false);
  const [hover, setHover] = useState<{
    id: string; name: string; colour: number; left: number; top: number; side: 'left' | 'right';
  } | null>(null);
  /*
   * The canvas's own aspect, measured.
   *
   * The depth dots are placed by the same polar-to-Cartesian relationship the
   * display shader uses, and that relationship takes the output aspect. The
   * stage was fixed at 4:3 when the dots were written and is `flex-grow` now,
   * so a constant put them well inside the fan's real edge.
   */
  const [aspect, setAspect] = useState(ECHO_STAGE_ASPECT);
  const hold = useHold();

  const view = pack.views[viewIndex];
  // Compile-time gates: learner builds must not carry the authoring-only labels
  // or presentation state merely because this shared panel can render them.
  const showTransition = AUTHORING_ENABLED && transitioning;
  const shownWorkingView = AUTHORING_ENABLED ? workingView : null;
  const shownOpacity = showTransition ? Math.min(1, Math.max(0, transitionOpacity)) : 1;
  const descriptor = useMemo(() => describePack(pack), [pack]);
  /** Label id -> the structure the pack says it is, with the 3D panel's colour. */
  const labelled = useMemo(() => {
    const byId = new Map(pack.meshes.structures.map((structure) => [structure.id, structure]));
    const entries: ({ id: string; name: string; colour: number } | undefined)[] = [];
    for (const label of pack.echo_volume?.labels ?? []) {
      const structure = byId.get(label.structure);
      if (!structure) continue;
      entries[label.id] = {
        id: structure.id,
        name: structure.display_label,
        colour: structureColour(structure.id, structure.blood_pool, structure.identified),
      };
    }
    return entries;
  }, [pack]);
  /*
   * The pack's authored tuning, with the Gain tier's multiplier over it.
   *
   * `gain` is a real field of `EchoTuning` and `compress()` already applies it
   * before the log compression, so this is not a new rendering path. What it is
   * NOT is receive amplification: there is no receiver here, and section 9 of
   * the approved design leaves open what gain should mean on synthetic data.
   * The control says so where it is used rather than implying a machine.
   */
  const tuning = useMemo(() => {
    const base = resolveTuning(view?.echo_tuning);
    return gainScale === 1 ? base : { ...base, gain: base.gain * gainScale };
  }, [view, gainScale]);

  /** One displayed frame drives both the simulated raster and its physical ruler. */
  const displayedFrame = useMemo(() => view
    ? withApexFlip(
      freePose ? imagingFrame(freePose) : frameAt(view.probe, view.sweep, scrub),
      apexFlipped,
    )
    : null, [apexFlipped, freePose, scrub, view]);
  const depthMarkers = useMemo(
    () => displayedFrame ? echoDepthMarkers(displayedFrame, aspect) : [],
    [aspect, displayedFrame],
  );

  // Set up the renderer and upload the volume once per pack.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !view || !active) return;

    const controller = new AbortController();
    let renderer: EchoRenderer | null = null;
    setStatus({ kind: 'loading' });

    (async () => {
      try {
        renderer = new EchoRenderer(canvas);
        const scale = polarScale();
        if (scale !== 1) {
          renderer.setPolarResolution({
            scanlines: Math.round(DEFAULT_POLAR.scanlines * scale),
            samples: Math.round(DEFAULT_POLAR.samples * scale),
          });
        }
        const voxels = await fetchVolume(volumeUrl, { signal: controller.signal });
        if (controller.signal.aborted) return;
        renderer.setVolume(descriptor, voxels);
        setVoxels(voxels);
        rendererRef.current = renderer;
        setStatus({ kind: 'ready' });
      } catch (cause) {
        if (controller.signal.aborted) return;
        // WebGL2 or float targets may be missing — a hospital desktop with
        // acceleration disabled is a first-class target. Report and stay
        // mounted; the labelling must not disappear with the image.
        renderer?.dispose();
        rendererRef.current = null;
        setStatus({
          kind: 'unavailable',
          message: cause instanceof EchoRendererError ? cause.message : String(cause),
        });
      }
    })();

    return () => {
      controller.abort();
      rendererRef.current?.dispose();
      rendererRef.current = null;
      setVoxels(null);
      setHover(null);
    };
  }, [active, descriptor, volumeUrl, view]);

  /** Redraw for the latest pose without rebuilding the size observer. */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || status.kind !== 'ready' || !view || !displayedFrame) return;

    const draw = () => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(canvas.clientWidth * ratio);
      const height = Math.round(canvas.clientHeight * ratio);
      if (width === 0 || height === 0) return;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      setAspect(width / Math.max(height, 1));
      /*
       * OFF THE PATIENT: nothing is drawn. Ultrasound does not cross an air
       * gap, so the volume's answer for this plane is not an image of anything
       * and rendering it would be the panel's one forbidden move dressed as a
       * different one.
       */
      if (offSkinMm !== null) renderer.clear();
      else renderer.render(displayedFrame, tuning);
      canvas.dataset.echoFrame = String(Number(canvas.dataset.echoFrame ?? '0') + 1);
    };

    drawRef.current = draw;
    draw();
    return () => {
      if (drawRef.current === draw) drawRef.current = () => {};
    };
  }, [displayedFrame, offSkinMm, status, tuning, view]);

  /*
   * The resize half is not optional: the canvas is laid out by CSS, so at first
   * paint its backing store is still the 300x150 default and a one-shot measure
   * inside the render effect captures that.
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !view) return;
    const observer = new ResizeObserver(() => drawRef.current());
    observer.observe(canvas);
    return () => observer.disconnect();
    /*
     * `active` is a dependency because the canvas is not mounted while the
     * panel is blank. On `view` alone, a panel that started blank and was then
     * given the view the shell already held never attached the observer, and
     * the backing store kept its first size: after a window resize the image
     * was stretched to the new box.
     */
  }, [active, view]);

  /*
   * THE NEUTRAL STATE, and the panel stays for it.
   *
   * No view is on screen — the full-heart presentation — so there is no plane
   * and no image. The panel keeps its place, its caption says what it is, and
   * its shelf dims. Unmounting it made the stage jump from two columns to one
   * and back on every visit to a state the app opens in.
   */
  const blank = !active || view === undefined;

  const echoTitle = blank ? 'No view — choose one on the band' : showTransition
    ? 'Transition — not a saved view'
    : shownWorkingView
      ? `${shownWorkingView.label} — authoring working view`
      : offTrack ? 'Free plane — not a saved view' : view!.name;
  /*
   * What the panel is CLAIMING, beside the name and in the same breath. Green
   * while the image is the pack's own view; amber the moment it is not.
   */
  const claim = blank
    ? 'nothing to image'
    : offSkinMm !== null
      ? 'off the patient — images nothing'
      : showTransition
        ? 'unauthored intermediate plane'
        : offTrack
          ? 'moved — no longer the saved view'
          : shownWorkingView
            ? shownWorkingView.source === 'local' ? 'local working definition' : 'from the pack'
            : view!.provenance.vetted.status === 'vetted' ? 'vetted' : 'from the pack — draft';

  const hasDepthScale = !blank && offSkinMm === null
    && status.kind === 'ready' && displayedFrame && depthMarkers.length > 0;
  const echoImageLabel = showTransition
    ? 'Simulated echocardiogram, unauthored transition between saved views'
    : shownWorkingView
      ? `Simulated echocardiogram, ${shownWorkingView.label}, authoring working view`
      : offTrack
        ? 'Simulated echocardiogram, free plane, not a saved view'
        // `view` can be undefined for one render when a pack with fewer views
        // replaces this one, before the shell has reset its index. `blank`
        // covers the two uses above; this one was not behind it, and the
        // throw took the whole page with it.
        : `Simulated echocardiogram, ${view?.name ?? 'no view'}`;
  const echoAriaLabel = hasDepthScale
    ? `${echoImageLabel}. Depth scale: one dot per centimetre; full depth ${(displayedFrame.depthMm / 10).toFixed(1)} centimetres.`
    : echoImageLabel;

  /*
   * Names and tint follow the image, and stand down wherever the image is not
   * a picture of the labels: no view, off the patient (nothing is drawn), and
   * the unauthored planes an authoring transition passes through.
   */
  const nameable = !blank && offSkinMm === null && status.kind === 'ready'
    && !showTransition && voxels !== null && displayedFrame !== null;

  useEffect(() => {
    const canvas = tintRef.current;
    if (!canvas || !tinted || !nameable || !voxels || !displayedFrame) return;
    /*
     * A fixed, modest width. The tint is composited with `mix-blend-mode:
     * color`, which keeps the grey image's own luminance — the speckle and the
     * edges stay the renderer's — and takes only hue from this layer, so the
     * layer needs the labels' resolution and not the screen's.
     */
    const width = TINT_WIDTH;
    const height = Math.max(1, Math.round(width / Math.max(aspect, 1e-3)));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return;
    const image = context.createImageData(width, height);
    paintLabelTint(
      displayedFrame, descriptor, voxels, labelled.map((entry) => entry?.colour),
      width, height, image.data,
    );
    context.putImageData(image, 0, 0);
  }, [aspect, descriptor, displayedFrame, labelled, nameable, tinted, voxels]);

  const nameAt = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!nameable || !voxels || !displayedFrame) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    const label = labelAtScreenPoint(displayedFrame, descriptor, voxels, x, y, box.width / box.height);
    const entry = label === null ? undefined : labelled[label];
    setHover(entry
      ? {
        ...entry,
        left: event.clientX - box.left,
        top: event.clientY - box.top,
        // Past the middle the name sits to the pointer's left, inside the panel.
        side: x > 0.5 ? 'left' as const : 'right' as const,
      }
      : null);
  };
  const shownHover = nameable ? hover : null;

  const apexOnPackDefault = !apexFlipped;
  /* The sector width on screen, for the row that has to say no head matches it. */
  const currentSectorDeg = Math.round(
    (freePose ?? view?.probe)?.fan.angle_deg ?? 0,
  );

  return (
    <section
      className="pnl echo"
      data-testid="echo-panel"
      data-status={status.kind}
      {...(AUTHORING_ENABLED
        ? { 'data-transitioning': showTransition ? 'true' : 'false' }
        : {})}
    >
      <header className="panel-head echo__header">
        {/* The name is the view's CLAIM, withdrawn the moment the probe leaves
            the saved track. The full string is in `title` because the caption
            is a fixed 32 px and truncates by design. */}
        <strong data-testid="echo-view-name" title={echoTitle}>{echoTitle}</strong>
        <span
          className={offTrack || showTransition || offSkinMm !== null || blank
            ? 'panel-head__claim panel-head__claim--warn'
            : 'panel-head__claim panel-head__claim--good'}
          data-testid="echo-claim"
        >
          {claim}
        </span>
        {/* The standing safeguard, in the caption. `WORKFLOW.md` requires that
            simulated echo is labelled simulated; the full sentence is in the
            top bar and in the inspector's Pack tab. */}
        <span
          className="chip chip--tiny chip--warn panel-head__note--label"
          title="Simulated — not a recording of a patient"
          data-testid="echo-simulated"
        >
          simulated
        </span>
      </header>

      <div className="echo__stage">
        {!blank && (
          <canvas
            ref={canvasRef}
            className="echo__canvas"
            style={{ opacity: shownOpacity }}
            data-testid="echo-canvas"
            {...(AUTHORING_ENABLED
              ? { 'data-transition-opacity': shownOpacity.toFixed(3) }
              : {})}
            role="img"
            aria-label={echoAriaLabel}
            onPointerMove={nameAt}
            onPointerLeave={() => setHover(null)}
            data-hover-structure={shownHover?.id ?? ''}
          />
        )}
        {nameable && tinted && (
          <canvas
            ref={tintRef}
            className="echo__tint"
            style={{ opacity: shownOpacity }}
            data-testid="echo-tint"
            aria-hidden="true"
          />
        )}
        {shownHover && (
          <span
            className="echo__name"
            style={{ left: shownHover.left, top: shownHover.top }}
            data-testid="echo-structure-name"
            data-side={shownHover.side}
          >
            <span
              className="echo__name-swatch"
              style={{ background: `#${shownHover.colour.toString(16).padStart(6, '0')}` }}
              aria-hidden="true"
            />
            {shownHover.name}
          </span>
        )}
        {!blank && (
          <button
            type="button"
            role="switch"
            aria-checked={tinted}
            className={tinted ? 'chip chip--on echo__tint-toggle' : 'chip echo__tint-toggle'}
            onClick={() => setTinted((on) => !on)}
            disabled={!nameable}
            data-hint="Tint the image with the 3D model's colours. Point at the image for a name."
            title="Colour each labelled structure on the echo the way the 3D model colours it. A teaching overlay: a real echo is grey."
            data-testid="echo-tint-toggle"
          >
            Colour
          </button>
        )}

        {blank && (
          <p className="echo__message echo__message--quiet" data-testid="echo-no-view">
            No view on screen. Choose one on the band above, and the plane it saved is what
            renders here.
          </p>
        )}

        {/*
          * OFF THE PATIENT. The canvas is cleared rather than rendered, and the
          * reason is over it: ultrasound does not cross an air gap, so there is
          * no image and a dark plausible-looking one would be worse than none.
          */}
        {!blank && offSkinMm !== null && (
          <p
            className="echo__message echo__off-skin"
            data-testid="echo-off-skin"
            data-off-skin-mm={offSkinMm.toFixed(2)}
          >
            <strong>Off the patient.</strong>
            {' '}
            The transducer is {offSkinMm.toFixed(1)} mm from the skin. Ultrasound does not cross
            an air gap, so this pose images nothing. Press it back down, or Recenter.
          </p>
        )}
        {hasDepthScale && (
          <div
            className="echo__depth-markers"
            style={{ opacity: shownOpacity }}
            data-testid="echo-depth-markers"
            data-depth-mm={displayedFrame.depthMm}
            data-interval-mm={DEPTH_MARKER_INTERVAL_MM}
            data-marker-count={depthMarkers.length}
            aria-hidden="true"
          >
            {depthMarkers.map((marker) => (
              <span
                key={marker.depthMm}
                className="echo__depth-marker"
                style={{ left: `${marker.leftPercent}%`, top: `${marker.topPercent}%` }}
                data-depth-mm={marker.depthMm}
              />
            ))}
          </div>
        )}

        {probe && (
          <>
            <span className="echo__readout num" data-testid="echo-axis-readout">
              {`aim ${probe.aim.value.toFixed(1)}° · fan ${probe.fan.value.toFixed(1)}${
                probe.fan.track.unit === 'deg' ? '°' : ` ${probe.fan.track.unit}`}`}
            </span>
            <EdgeSlider
              track={probe.fan.track}
              value={probe.fan.value}
              onChange={probe.fan.onChange}
              vertical
              label="Fan the imaging plane through the heart"
              hint="Fan the plane through the heart. The blue band is the authored sweep."
              testId="probe-fan-slider"
              disabled={probe.disabled}
            />
            <EdgeSlider
              track={probe.aim.track}
              value={probe.aim.value}
              onChange={probe.aim.onChange}
              vertical={false}
              label="Aim the beam within the imaging plane"
              hint="Aim the beam within the same plane. The plane does not move."
              testId="probe-aim-slider"
              disabled={probe.disabled}
            />
          </>
        )}

        {/*
          * The Apex switch: a two-position switch, not a button.
          *
          * A button says what would happen; a switch says where you are, which
          * is the question a learner looking at an unfamiliar sector actually
          * has. Its label goes amber when the panel is off the pack's authored
          * `display.vertex`, because that is a departure from content and not a
          * preference the pack knows about.
          */}
        {onApexFlip && (
          <div className="apex" data-testid="apex-switch" data-off={blank ? 'yes' : 'no'}>
            <span className={apexOnPackDefault ? 'gut apex__label' : 'gut apex__label apex__label--warn'}>
              Apex
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={apexFlipped}
              aria-label="Where the apex sits in the image"
              className="apex__track"
              data-position={apexFlipped ? 'up' : 'down'}
              onClick={() => onApexFlip(!apexFlipped)}
              disabled={showTransition || blank}
              data-hint={apexOnPackDefault
                ? 'Apex where the pack authored it. Press to show it the other way up.'
                : 'Apex flipped from the pack’s own convention. Press to put it back.'}
              title="Where the apex sits in the image. The panel only — the model does not move."
              data-testid="apex-flip"
            >
              <span className="apex__end apex__end--up" aria-hidden="true">▲</span>
              <span className="apex__end apex__end--down" aria-hidden="true">▼</span>
              <span className="apex__knob" aria-hidden="true" />
            </button>
          </div>
        )}

        {status.kind === 'unavailable' && (
          <p className="echo__message" data-testid="echo-unavailable">
            The simulated echo needs WebGL2 with float render targets, which this browser did not
            provide. Everything else on this page still works.
            <br />
            <small>{status.message}</small>
          </p>
        )}
      </div>

      <div className="shelf echo__shelf">
        <div className="tiers" data-testid="probe-tiers">
          {probe ? (
            <>
              <Tier
                name="Roll"
                value={`${probe.roll.value.toFixed(1)}°`}
                glyphs={['↺', '↻']}
                hints={[
                  'Roll the probe anticlockwise about its beam, turning the imaging plane',
                  'Roll the probe clockwise about its beam, turning the imaging plane',
                ]}
                can={[true, true]}
                onStep={probe.roll.onStep}
                hold={hold}
                testId="probe-roll"
                disabled={probe.disabled}
              />
              <Tier
                name="Lift"
                value={`${probe.lift.value.toFixed(1)} mm`}
                glyphs={['↓', '↑']}
                hints={[
                  'Press the probe closer to the tissue. It stops before it reaches it.',
                  'Lift the probe away from the tissue.',
                ]}
                can={[probe.lift.canPress, probe.lift.canLift]}
                onStep={probe.lift.onStep}
                hold={hold}
                tone="good"
                testId="probe-lift"
                disabled={probe.disabled}
              />
              <Tier
                name="Range"
                value={`${probe.range.value.toFixed(2)} cm`}
                glyphs={['−', '+']}
                hints={[
                  'Shorten the sector. It stops at the focus.',
                  'Deepen the sector without moving the probe.',
                ]}
                can={[probe.range.canShorten, probe.range.canLengthen]}
                onStep={probe.range.onStep}
                hold={hold}
                testId="probe-range"
                disabled={probe.disabled}
              />
              <Tier
                name="Gain"
                value={`${Math.round(probe.gain.value * 100)}%`}
                glyphs={['−', '+']}
                hints={[
                  'Less gain. A rendering choice on synthetic data, not receive amplification.',
                  'More gain. A rendering choice on synthetic data, not receive amplification.',
                ]}
                can={[true, true]}
                onStep={probe.gain.onStep}
                hold={hold}
                testId="probe-gain"
                disabled={probe.disabled}
              />
              {/* The escape hatch of this shelf, at the right end of the tier
                  row. Never disabled: the way back must be reachable from every
                  state, including the ones the other controls refuse. */}
              <button
                type="button"
                className="chip chip--good shelf__escape"
                onClick={probe.onRecentre}
                data-hint="Put the probe back on this view's saved track."
                title="Put the probe back where this view saved it, on its own sweep. Nothing is merged."
                data-testid="probe-recentre"
              >
                Recenter
              </button>
            </>
          ) : (
            <span className="val">
              {blank ? 'no view on screen' : 'no probe on this pack'}
            </span>
          )}
        </div>

        <div className="row" data-testid="row-probe-head">
          <span className="gut">Probe</span>
          {PROBE_HEADS.map((head) => (
            <button
              key={head.key}
              type="button"
              className={probe?.head?.key === head.key ? 'chip chip--on' : 'chip'}
              disabled={!probe || probe.disabled}
              onClick={() => probe?.onChooseHead(head)}
              data-hint={`${head.name}, ${head.footprintMm} mm face.`}
              title={`${head.name}. ${head.note}`}
              data-testid={`probe-head-${head.key}`}
            >
              {head.label}
            </button>
          ))}
          {/* A READOUT, not a control. Every control on a shelf is 28 px and
              this is neither pressable nor 28 px, so it is typed as the number
              it is. */}
          {probe !== null && probe.head === null && (
            <span
              className="val num"
              title={`The sector on screen is ${currentSectorDeg} degrees, which is between rungs `
                + 'of the ladder — no pack records which head a view was placed with, and the '
                + 'pipeline widens a sector to contain the model rather than choosing an '
                + 'instrument. Naming the nearest head would be inventing a provenance record.'}
              data-hint={`${currentSectorDeg}° sector — between rungs of the ladder.`}
              data-testid="probe-head-unmatched"
            >
              {`${currentSectorDeg}°`}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
