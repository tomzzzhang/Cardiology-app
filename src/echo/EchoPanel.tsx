/**
 * The echo panel — the wave 1b surface.
 *
 * Renders the simulated echo for a pack's selected view, and scrubs its sweep.
 * The scrub control here is the minimum needed to drive a sweep end to end; the
 * real view-family rail and scrubber are wave 1d
 * (`contracts/view-rail-sweep-scrubber.md`), and this is not a stand-in for
 * their interaction design.
 *
 * Honesty requirement, from `contracts/echo-renderer.md`: every simulated frame
 * is labelled simulated, with provenance one tap away. The label is rendered
 * unconditionally alongside the canvas and is not behind a prop.
 *
 * The second honesty requirement is newer and points the other way. The learner
 * can unlock the probe and turn it off this view's saved sweep track, and this
 * panel keeps rendering — but the moment the pose has actually left the track it
 * stops CLAIMING to be the view: the name goes, the draft flag goes, and the
 * provenance line says the plane is unvetted. Rendering an arbitrary plane under
 * a saved view's name is the failure the pack's refusal to author A3 and A4
 * exists to avoid, and it stays forbidden.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Pack, ProbePose } from '../schema/packV0.ts';
import { AUTHORING_ENABLED } from '../authoring/flag.ts';
import { describePack, resolveTuning } from './acoustics.ts';
import { DEPTH_MARKER_INTERVAL_MM, echoDepthMarkers } from './depthMarkers.ts';
import { DEFAULT_POLAR, EchoRenderer, EchoRendererError, fetchVolume } from './EchoRenderer.ts';
import { frameAt, imagingFrame, withApexFlip } from './probeFrame.ts';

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
   * that is for one value to drive both. Two components each holding their own
   * scrub state is precisely the drift the one-to-one match forbids.
   */
  scrub: number;
  /**
   * The probe, when the learner has unlocked it from the view's sweep track.
   *
   * The image still renders — seeing what a plane images is the whole point of
   * being able to move it — but the panel stops CLAIMING to be the saved view
   * while it is set. Rendering an arbitrary plane under a saved view's name is
   * the one thing this must not do.
   */
  freePose?: ProbePose | null;
  /**
   * UI-6: show the apex the other way up.
   *
   * The PANEL only. The pack's authored `display.vertex` remains the default
   * and this layers on top of it. Owned by the shell rather than by this
   * component because "Match echo" has to orient the 3D camera to what the
   * panel is actually SHOWING, and that is the one place both are known.
   */
  apexFlipped?: boolean;
  onApexFlip?: (flipped: boolean) => void;
  /**
   * Whether that free pose has ACTUALLY left the view's track.
   *
   * Separate from `freePose` being set, because a learner can unlock the probe
   * and never drag it — and while the pose is still the view's pose, withdrawing
   * the view's name would be retracting a claim that is still true. Computed by
   * the shell, which is the only place that holds both the free pose and the
   * pose the sweep would have produced.
   */
  offTrack?: boolean;
  /** An authoring animation is showing an explicitly unauthored intermediate plane. */
  transitioning?: boolean;
  /** Shared-clock fade used when a categorical display convention changes. */
  transitionOpacity?: number;
  /** Exact saved authoring pose currently on screen after a transition lands. */
  workingView?: { label: string; source: 'pack' | 'local' } | null;
  onScrubChange: (scrub: number) => void;
}

/**
 * `?polar=` — scale the renderer's internal polar working resolution.
 *
 * A developer control, like `?freeze=1`, and it exists for one measurement:
 * the PSF's coherent pass normalises by `sqrt(sum(w^2))`, which makes
 * INDEPENDENT scatterers resolution-invariant, while a specular boundary return
 * is correlated across the kernel and so is not. Whether that matters can only
 * be settled by rendering the same view at different sampling and comparing, and
 * a claim about resolution invariance that cannot be measured is a claim nobody
 * will check. See `tests/perf/echo-fill.mjs` and `docs/observations.md`.
 *
 * Clamped, because the polar targets are allocated from it: a typo should not
 * ask the driver for a 40k-wide render target.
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

export default function EchoPanel({
  pack, volumeUrl, viewIndex = 0, scrub, freePose = null, offTrack = false, onScrubChange,
  transitioning = false, transitionOpacity = 1, workingView = null,
  apexFlipped = false, onApexFlip,
}: EchoPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<EchoRenderer | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const [status, setStatus] = useState<Status>({ kind: 'loading' });

  const view = pack.views[viewIndex];
  // Compile-time gates: learner builds must not carry the authoring-only
  // labels or presentation state merely because this shared panel can render
  // them in an authoring build.
  const showTransition = AUTHORING_ENABLED && transitioning;
  const shownWorkingView = AUTHORING_ENABLED ? workingView : null;
  const shownOpacity = showTransition
    ? Math.min(1, Math.max(0, transitionOpacity))
    : 1;
  const descriptor = useMemo(() => describePack(pack), [pack]);
  const tuning = useMemo(() => resolveTuning(view?.echo_tuning), [view]);
  /** One displayed frame drives both the simulated raster and its physical ruler. */
  const displayedFrame = useMemo(() => view
    ? withApexFlip(
      freePose ? imagingFrame(freePose) : frameAt(view.probe, view.sweep, scrub),
      apexFlipped,
    )
    : null, [apexFlipped, freePose, scrub, view]);
  const depthMarkers = useMemo(
    () => displayedFrame ? echoDepthMarkers(displayedFrame) : [],
    [displayedFrame],
  );

  // Set up the renderer and upload the volume once per pack.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !view) return;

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
        rendererRef.current = renderer;
        setStatus({ kind: 'ready' });
      } catch (cause) {
        if (controller.signal.aborted) return;
        // WebGL2 or float targets may be missing — a hospital desktop with
        // acceleration disabled is a first-class target. Report and stay mounted;
        // the disclaimer and provenance must not disappear with the image.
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
    };
  }, [descriptor, volumeUrl, view]);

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
      renderer.render(displayedFrame, tuning);
      canvas.dataset.echoFrame = String(Number(canvas.dataset.echoFrame ?? '0') + 1);
    };

    drawRef.current = draw;
    draw();
    return () => {
      if (drawRef.current === draw) drawRef.current = () => {};
    };
  }, [displayedFrame, status, tuning, view]);

  /*
   * The resize half is not optional: the canvas is laid out by CSS, so at first
   * paint its backing store is still the 300x150 default and a one-shot measure
   * inside the render effect captures that. It is deliberately separate from
   * pose redraws so a live view transition does not churn ResizeObservers.
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !view) return;
    const observer = new ResizeObserver(() => drawRef.current());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [view]);

  if (!view) return null;

  const sweep = view.sweep;
  const sweepValue = sweep
    ? sweep.range.from + (sweep.range.to - sweep.range.from) * scrub
    : null;
  const echoImageLabel = showTransition
    ? 'Simulated echocardiogram, unauthored transition between saved views'
    : shownWorkingView
      ? `Simulated echocardiogram, ${shownWorkingView.label}, authoring working view`
      : offTrack
        ? 'Simulated echocardiogram, free probe, not a saved view'
        : `Simulated echocardiogram, ${view.name}`;
  const echoTitle = showTransition
    ? 'Transition — not a saved view'
    : shownWorkingView
      ? `${shownWorkingView.label} — authoring working view`
      : offTrack ? 'Free probe — not a saved view' : view.name;
  const hasDepthScale = status.kind === 'ready' && displayedFrame && depthMarkers.length > 0;
  const echoAriaLabel = hasDepthScale
    ? `${echoImageLabel}. Depth scale: one dot per centimetre; full depth ${(displayedFrame.depthMm / 10).toFixed(1)} centimetres.`
    : echoImageLabel;

  return (
    <section
      className="echo"
      data-testid="echo-panel"
      data-status={status.kind}
      {...(AUTHORING_ENABLED
        ? { 'data-transitioning': showTransition ? 'true' : 'false' }
        : {})}
    >
      <header className="panel-head echo__header">
        {/*
          * The name is the view's CLAIM, so it is withdrawn the moment the
          * probe leaves the saved track. The image still renders — the point of
          * being able to move the probe is to see what the plane images — but
          * it is no longer this view, and saying so is what makes unlocking the
          * probe defensible at all.
          */}
        {/*
          * The full name in `title`, the same way the anatomy caption carries
          * it. The pair truncates by design — a header that wrapped would make
          * one panel taller than the other and move its canvas — and the
          * anatomy side has said the whole name on hover since it was written
          * while this side never did. It cut "Ingest reference pose — not a
          * clinical ..." exactly before the word that matters. */}
        <h2 data-testid="echo-view-name" title={echoTitle}>{echoTitle}</h2>
        {/*
          * The red "Simulated — not a recording of a patient" banner is gone
          * from here (owner, 2026-08-19: the flags are being reworked as a set
          * before this is put in front of anyone else). The WORD is not gone:
          * WORKFLOW.md's standing safeguard is that simulated echo is labelled
          * simulated, so it moved to the provenance line under the image, in
          * ordinary type rather than in a banner.
          */}
        <p
          className="panel-head__note panel-head__note--label"
          title="Simulated — not a recording of a patient"
          data-testid="echo-panel-note"
        >
          Simulated
        </p>
      </header>

      <div className="echo__stage">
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
        />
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
                style={{
                  left: `${marker.leftPercent}%`,
                  top: `${marker.topPercent}%`,
                }}
                data-depth-mm={marker.depthMm}
              />
            ))}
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

      {/*
        * UI-6, and it is the PANEL that flips.
        *
        * The pack's authored `display.vertex` is the default and stays it; this
        * is a preference laid over it, and pressing it twice is the authored
        * value back exactly. The 3D camera does not move: flipping the scene is
        * more disorienting than helpful, and "Match echo" is the control that
        * reconciles the two panels when a learner wants them to agree.
        */}
      {onApexFlip && (
        <div className="echo__display">
          <button
            type="button"
            className={apexFlipped ? 'echo__flip echo__flip--on' : 'echo__flip'}
            aria-pressed={apexFlipped}
            onClick={() => onApexFlip(!apexFlipped)}
            disabled={showTransition}
            data-testid="apex-flip"
            title="Show the apex the other way up. The panel only — the model does not move."
          >
            Flip apex
          </button>
          <span className="echo__display-note">
            {apexFlipped
              ? 'flipped — the pack authors the other way up'
              : 'as the pack authored it'}
          </span>
        </div>
      )}

      {sweep && (
        <div className="echo__scrub">
          <label htmlFor="echo-scrub" data-hint="Move the probe along this view's saved sweep.">
            {freePose
              ? `Sweep (${sweep.mode}) — the probe is off this track`
              : `Sweep (${sweep.mode}) ${sweepValue?.toFixed(1)} ${sweep.range.unit}`}
          </label>
          <input
            id="echo-scrub"
            data-hint="Move the probe along this view's saved sweep."
            data-testid="echo-scrub"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={scrub}
            // The sweep does not drive a probe that has left its track. Disabled
            // rather than removed, so the control stays where the learner left
            // it and its state says why it does nothing.
            disabled={freePose !== null}
            onChange={(event) => onScrubChange(Number(event.target.value))}
          />
        </div>
      )}

      <footer className="echo__provenance" data-testid="echo-provenance">
        {/*
          * Provenance is a statement about THIS image. A free pose has none —
          * no one reviewed it, because no one authored it — so the draft flag
          * is replaced rather than carried over onto a plane it was never
          * granted to. The pack's own attribution stays: the anatomy is still
          * the anatomy, whatever plane is cutting it.
          */}
        {/* The standing safeguard, in ordinary type: WORKFLOW.md requires that
            simulated echo is labelled simulated, and it is — here and in the
            panel header — rather than in the red banner that used to sit over
            the image. */}
        <span data-testid="echo-simulated">Simulated — not a recording of a patient</span>
        {' · '}
        <span>
          {showTransition
            ? 'Unvetted intermediate plane — animation between saved views'
            : shownWorkingView
              ? shownWorkingView.source === 'local'
                ? 'Local authoring view — loaded pack unchanged; mounting did not promote review'
                : 'Pack-authored pose opened for authoring — loaded pack unchanged'
            : offTrack
            ? 'Unvetted plane — moved by you, not a reviewed view'
            : view.provenance.vetted.status === 'vetted' ? 'Vetted' : 'Draft — not vetted'}
        </span>
        {' · '}
        <span>{pack.provenance.creator}</span>
        {' · '}
        <a href={pack.provenance.license_url} rel="noreferrer noopener">
          {pack.provenance.license}
        </a>
      </footer>
    </section>
  );
}
