/**
 * The authoring surface: place a view, recall it, store it, export it.
 *
 * `contracts/authoring-mode.md` — "Gating". This component is rendered behind
 * `AUTHORING_ENABLED`, which is a build-time literal, so with the flag off the
 * `&&` folds to `false`, the reference to this module disappears, and Rollup
 * drops the file and everything it imports. There is no disabled state and no
 * hidden route: in a learner build the surface does not exist, which
 * `scripts/check-authoring-absent.ts` asserts against the built bundle.
 *
 * ## The word is VIEW, not "slot"
 *
 * On screen these are **views** — the schema's word for a saved probe position.
 * The draft canon supplies temporary starter labels, not required content. "Slot" survives in the
 * code only because `PackView` already means the schema type and two things
 * called `View` in one file is worse than one honest piece of jargon; the type
 * `Slot` means "a place a pose can be stored", and it is never shown.
 *
 * ## The layout follows the order the work happens in
 *
 * Four labelled rows: choose the **view** you are placing, **place** the probe,
 * **store** what you placed, and take the **file** away. The first version put
 * the placement button beside the view selector, which reads as though it
 * anchors *to the selected view* — the opposite of what it does. Grouping by
 * what a control acts ON is what stops that.
 *
 * ## What this does NOT do
 *
 * * **It never sees the `Pack`.** It is handed a pack id, content version, schema version, a
 *   fan-and-display template and frozen seeds. There is no object here that
 *   `views[]` could be written through — the same structural guarantee
 *   `freeProbe.ts` makes, for the same reason.
 * * **Storing a working definition never edits the pack.** The authored pose
 *   stays where it was, and the restore action can recover that value bit for
 *   bit. The UI treats the browser-local pose as the view being defined rather
 *   than labelling it as an override.
 * * **No view here defines the model's axes.** It used to: saving the apical
 *   four-chamber set the levelling axis and wrote a cardiac frame into the
 *   export. That is removed (owner decision, 2026-08-21). The patient/body
 *   frame comes from `body-context/v0` — `+X` patient-left, `+Y` posterior,
 *   `+Z` superior — and `Level` holds body `+Z`. Saving, selecting, recalling
 *   or importing any view, B1 included, cannot move it.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ProbePose } from '../schema/packV0.ts';
import { anchoredPose, defaultTemplate, type AnchorReport, type ViewAnchor } from './anchor.ts';
import {
  MAX_CUSTOM_SLOTS, mergeSlots, nextCustomSlotId, restoredPose,
  type SavedSlot, type Slot, type SlotSeed,
} from './slots.ts';
import { deleteSlot, saveSlot } from './slotStore.ts';
import { buildExport, exportFileName, readExport } from './exportFile.ts';

export interface AuthoringControlsProps {
  packId: string;
  packVersion: string;
  packSchemaVersion: string;
  /** Draft starter views plus whatever this pack authored, frozen by the caller. */
  seeds: readonly SlotSeed[];
  template?: Pick<ProbePose, 'fan' | 'display'>;
  standoffOverrideMm?: number;
  /**
   * WHICH VIEW is being worked on — owned by the shell, not by this panel.
   *
   * `authoring-slot`, the twenty-one-item droplist that used to live at the top
   * of this component, is replaced by the view band above the stage
   * (`UI_DESIGN.2026-08-23` section 7). The band is the selector now, so the
   * selection is a prop and every control below acts on whatever it names.
   */
  activeSlotId: string;
  /** Applying a stored view is the band's job; this reports a slot the panel created. */
  onActiveSlotIdChange: (slotId: string) => void;
  /**
   * What the browser-local store holds for this pack, READ BY THE SHELL.
   *
   * The store used to be read here and the merge published upward, which put
   * the view band's contents behind this panel being mounted — and the panel
   * lives in a strip that is collapsed by default, so the band came up saying
   * every canon view was unplaced on a pack that has twelve of them. The shell
   * reads the store and merges; this panel writes to it and asks for a reread.
   */
  saved: readonly SavedSlot[];
  /** Called after every write, so the shell's copy and the store agree. */
  onStoreChanged: () => void;
  readAnchor: () => ViewAnchor | null;
  /** The pose on screen right now — what "Save centre" would store. */
  currentPose: ProbePose | null;
  /** A presentation-only path is on screen and must never enter the saved store. */
  transitioning?: boolean;
  /** Populated views cannot be applied until the model and transition clock exist. */
  ready?: boolean;
  /** Publish the authoring-only automatic-camera policy to the viewer. */
  onPreventAutoRotationChange: (prevent: boolean) => void;
  /** Replace the working pose from a stored view and face its imaging plane. */
  onActivatePose: (pose: ProbePose, view: AuthoringViewIdentity) => void;
  /** Clear the applied imaging view and return to the unobstructed anatomy presentation. */
  onShowFullHeart: () => void;
  /** Replace only the working pose; camera-derived placement must leave the camera alone. */
  onPose: (pose: ProbePose) => void;
}

/** The truthful label/source carried with a pose while it is on screen. */
export interface AuthoringViewIdentity {
  label: string;
  source: 'pack' | 'local';
}

const identityOf = (slot: Slot): AuthoringViewIdentity => ({
  // Standard rows keep the canon label in the selector, but a mounted review
  // file's own label is the more precise identity of the pose being shown.
  label: slot.saved?.label ?? slot.label,
  source: slot.saved ? 'local' : 'pack',
});

export default function AuthoringControls({
  packId, packVersion, packSchemaVersion, seeds, template, standoffOverrideMm,
  activeSlotId, onActiveSlotIdChange, saved, onStoreChanged,
  readAnchor, currentPose, transitioning = false, ready = true,
  onPreventAutoRotationChange,
  onActivatePose, onShowFullHeart, onPose,
}: AuthoringControlsProps) {
  const setActiveSlotId = onActiveSlotIdChange;
  const [report, setReport] = useState<AnchorReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  /** Session-only presentation preference; deliberately absent from slot/export state. */
  const [preventAutoRotation, setPreventAutoRotation] = useState(false);

  const slots = mergeSlots(seeds, saved);
  const active = activeSlotId === ''
    ? null
    : slots.find((slot) => slot.slotId === activeSlotId) ?? null;

  const fail = useCallback((error: unknown) => {
    setProblem(error instanceof Error ? error.message : String(error));
    setNotice(null);
  }, []);

  /* --- the store -------------------------------------------------------- */

  /** Every write ends here, so the shell's copy and the store cannot drift. */
  const refresh = useCallback(async () => { onStoreChanged(); }, [onStoreChanged]);

  useEffect(() => {
    setConfirming(null);
    setReport(null);
    setProblem(null);
    setNotice(null);
  }, [packId, seeds]);

  useEffect(() => {
    setPreventAutoRotation(false);
    onPreventAutoRotationChange(false);
  }, [packId, packVersion, onPreventAutoRotationChange]);

  // An armed overwrite cannot survive into an unauthored transition frame.
  useEffect(() => {
    if (transitioning) setConfirming(null);
  }, [transitioning]);

  /* --- place ------------------------------------------------------------ */

  const placeFromCamera = () => {
    const anchor = readAnchor();
    if (!anchor) {
      setProblem('The model has not finished loading, so there is nothing to aim at yet.');
      setReport(null);
      return;
    }
    try {
      /*
       * The fan comes from the view being placed, when that view has one.
       *
       * Falling back to the pack's first view would copy the four-chamber's
       * sector width and depth onto a parasternal short axis, which is a
       * different claim about a different window. The pack-level template is
       * the fallback, and a model-derived default is the fallback for that.
       */
      const authored = active?.pose ?? null;
      const chosen = authored
        ? { fan: authored.fan, display: authored.display }
        : template ?? defaultTemplate(anchor.radius);
      const result = anchoredPose(anchor, chosen, standoffOverrideMm ?? null);
      setProblem(null);
      setNotice(null);
      setReport(result.report);
      onPose(result.pose);
    } catch (error) {
      fail(error);
      setReport(null);
    }
  };

  const recall = () => {
    if (!active) return;
    const pose = restoredPose(active);
    if (!pose) {
      setProblem('Nothing is stored for that view yet. Place the probe and save it.');
      return;
    }
    setProblem(null);
    setReport(null);
    const identity = identityOf(active);
    setNotice(`Selected ${identity.label}.`);
    onActivatePose(pose, identity);
  };

  /*
   * CHOOSING a view is the band's, and applying it is the shell's.
   *
   * The droplist used to do both here, in its change event rather than an
   * effect, so that refreshing storage or renaming a row could not
   * unexpectedly move the probe. That rule survives the move: the shell applies
   * a view only from a chip press, and nothing in this component moves the
   * probe except the two buttons that say they do.
   */

  /* --- store ------------------------------------------------------------ */

  const commitSave = async (slot: Slot) => {
    if (transitioning) {
      setProblem('Wait for the selected view to finish moving before saving.');
      return;
    }
    if (!currentPose) return;
    try {
      await saveSlot({
        packId,
        packVersion,
        slotId: slot.slotId,
        kind: slot.kind,
        label: slot.label,
        pose: structuredClone(currentPose) as ProbePose,
        savedAt: new Date().toISOString(),
      });
      setConfirming(null);
      setProblem(null);
      setNotice(
        slot.overridden || slot.authored !== null
          ? `Saved the working definition for ${slot.label}. The loaded pack is unchanged.`
          : `Saved ${slot.label}.`,
      );
      await refresh();
    } catch (error) {
      fail(error);
    }
  };

  const addWorkingView = async () => {
    if (transitioning) {
      setProblem('Wait for the selected view to finish moving before saving.');
      return;
    }
    if (!currentPose) return;
    const slotId = nextCustomSlotId(slots);
    if (slotId === null) {
      setProblem(`All ${MAX_CUSTOM_SLOTS} working views are in use. Delete one, or overwrite it.`);
      return;
    }
    const label = draftName.trim() || `Working view ${slotId.replace('custom-', '')}`;
    try {
      await saveSlot({
        packId,
        packVersion,
        slotId,
        kind: 'custom',
        label,
        pose: structuredClone(currentPose) as ProbePose,
        savedAt: new Date().toISOString(),
      });
      setDraftName('');
      setProblem(null);
      setNotice(`Saved ${label}.`);
      setActiveSlotId(slotId);
      await refresh();
    } catch (error) {
      fail(error);
    }
  };

  const rename = async (slot: Slot) => {
    const label = draftName.trim();
    if (!slot.saved || label === '') {
      setRenaming(null);
      return;
    }
    try {
      await saveSlot({ ...slot.saved, label });
      setRenaming(null);
      setDraftName('');
      setNotice(`Renamed to ${label}.`);
      await refresh();
    } catch (error) {
      fail(error);
    }
  };

  const removeSaved = async (slot: Slot) => {
    if (transitioning || !ready) return;
    try {
      await deleteSlot(packId, slot.slotId);
      setConfirming(null);
      setProblem(null);
      setNotice(slot.authored !== null
        ? `Reverted ${slot.label} to the pose the pack authored.`
        : `Cleared ${slot.label}.`);
      if (slot.authored !== null) {
        onActivatePose(structuredClone(slot.authored) as ProbePose, {
          label: slot.label,
          source: 'pack',
        });
      } else {
        onShowFullHeart();
      }
      if (slot.kind === 'custom' || slot.kind === 'orphan') setActiveSlotId('');
      await refresh();
    } catch (error) {
      fail(error);
    }
  };

  /* --- file ------------------------------------------------------------- */

  const exportViews = () => {
    if (saved.length === 0) {
      setProblem('Nothing has been saved for this pack, so there is nothing to export.');
      return;
    }
    try {
      const exportedAt = new Date().toISOString();
      const document = buildExport({
        packId,
        packVersion,
        packSchemaVersion,
        slots: saved,
        exportedAt,
      });
      const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = exportFileName(packId, exportedAt);
      link.hidden = true;
      window.document.body.append(link);
      link.click();
      link.remove();
      // Keep the Blob alive until the browser has consumed the synthetic click.
      // Immediate revocation races the download in embedded browsers.
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setProblem(null);
      setNotice(`Exported ${saved.length} view(s), every pose schema-validated.`);
    } catch (error) {
      fail(error);
    }
  };

  const importViews = async (file: File) => {
    const result = readExport(await file.text(), packId, packVersion);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    try {
      for (const slot of result.slots) await saveSlot(slot);
      setProblem(null);
      setNotice(`Imported ${result.slots.length} view(s).`);
      await refresh();
    } catch (error) {
      fail(error);
    }
  };

  /* --- render ----------------------------------------------------------- */

  const canSave = !transitioning && currentPose !== null && active !== null;

  const state = active === null
    ? 'Full heart. No view selected.'
    : active.overridden
      ? 'Working definition. The loaded pack is unchanged.'
      : active.kind === 'orphan'
        ? 'Stored under an id this build does not use. Clear it or export it.'
        : active.pose === null
          ? 'Nothing placed yet.'
          : active.saved
            ? 'Stored locally.'
            : 'From the pack.';

  return (
    <div
      className="authoring"
      data-testid="authoring-controls"
      data-pack={packId}
      data-prevent-auto-rotation={preventAutoRotation ? 'true' : 'false'}
    >
      {/*
        * WHICH VIEW is no longer asked here. The band above the stage is the
        * selector (`UI_DESIGN.2026-08-23` section 7), so this line only STATES
        * what the band has chosen and what state it is in — from the pack,
        * stored locally, overridden, orphaned, or still empty.
        */}
      <p className="authoring__state" data-testid="authoring-slot-state">
        <span className="authoring__label">Editing</span>
        <strong>{active?.label ?? 'nothing — choose a view on the band'}</strong>
        <span>{state}</span>
      </p>

      {/* Presentation only: the stored pose still moves; the anatomy camera does not. */}
      <div className="authoring__row">
        <span className="authoring__label">Mode</span>
        <label
          className="authoring__toggle"
          data-hint="Applying a saved view moves the probe without turning the anatomy."
          title={
            'Keep the current anatomy angle while saved views move the probe, cut plane, '
            + 'and live echo. Manual camera controls remain available.'
          }
        >
          <input
            type="checkbox"
            checked={preventAutoRotation}
            onChange={(event) => {
              const prevent = event.target.checked;
              setPreventAutoRotation(prevent);
              onPreventAutoRotationChange(prevent);
            }}
            disabled={transitioning || !ready}
            data-testid="authoring-prevent-auto-rotation"
          />
          Prevent auto-rotation
        </label>
      </div>

      {/* 2. PLACE the probe. Acts on the PROBE, not on the view above. */}
      <div className="authoring__row">
        <span className="authoring__label">Place</span>
        <button
          type="button"
          className="authoring__button"
          onClick={placeFromCamera}
          disabled={transitioning || !ready || !active}
          data-hint="Put the probe on the axis you are looking down."
          data-testid="authoring-anchor"
          title={
            'Put the probe on the axis you are looking down, aimed at the model, at a '
            + 'standoff derived from the model and the fan angle. Then adjust with the pad '
            + 'on the image.'
          }
        >
          Place from camera
        </button>
        <button
          type="button"
          className="authoring__button"
          onClick={recall}
          disabled={!ready || transitioning || !active || active.pose === null}
          data-hint="Put the probe back exactly where this view has it."
          data-testid="authoring-restore"
          title="Put the probe back exactly where this view has it. The pose is replaced, not merged."
        >
          Recall
        </button>
      </div>

      {/*
        * 3. STORE. Kept apart by a rule, because Save centre overwrites.
        *
        * It sits OUTSIDE the probe control pad with the other buttons rather
        * than inside it: the pad's buttons repeat while held and are pressed
        * dozens of times in a placing session, and a destructive control
        * adjacent to those is a mis-click waiting for a tired hand. It is
        * confirmed before it writes — the press arms it and names what will be
        * overwritten, and a second press does it.
        */}
      <div className="authoring__row authoring__row--danger">
        <span className="authoring__label">Store</span>
        {confirming === active?.slotId ? (
          <>
            <span className="authoring__confirm" data-testid="authoring-confirm">
              {active.authored !== null
                ? `Replace the working definition for ${active.label}?`
                : `Overwrite ${active.label}?`}
            </span>
            <button
              type="button"
              className="authoring__button authoring__button--danger"
              onClick={() => void commitSave(active)}
              disabled={transitioning}
              data-testid="authoring-save-confirm"
            >
              Overwrite
            </button>
            <button
              type="button"
              className="authoring__button"
              onClick={() => setConfirming(null)}
              data-testid="authoring-save-cancel"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="authoring__button authoring__button--danger"
              onClick={() => { setConfirming(active?.slotId ?? null); setNotice(null); }}
              disabled={!canSave}
              data-hint="Store the pose on screen into the selected view."
            data-testid="authoring-save-centre"
              title={
                transitioning
                  ? 'The pose on screen is an unauthored transition frame and cannot be saved.'
                  : canSave
                  ? 'Write the pose on screen into the selected view. Confirmed before it '
                    + 'writes. A pack view is stored as a browser-local working definition; '
                    + 'the loaded pack itself is never edited.'
                  : 'There is no pose on screen to save. Place the probe first.'
              }
            >
              Save centre
            </button>
          </>
        )}

        {active?.saved && confirming !== active.slotId && (
          <button
            type="button"
            className="authoring__button"
            onClick={() => void removeSaved(active)}
            disabled={transitioning || !ready}
            data-testid="authoring-revert"
            title={active.authored !== null
              ? 'Drop the browser-local working definition. The pack’s authored pose was never '
                + 'changed, so this restores it exactly.'
              : 'Clear what is stored for this view.'}
          >
            {active.authored !== null ? 'Restore pack pose' : 'Clear'}
          </button>
        )}
      </div>

      {/* 3b. A view of the author's own, named. */}
      <div className="authoring__row">
        <span className="authoring__label">New</span>
        <input
          className="authoring__input"
          type="text"
          value={draftName}
          placeholder={renaming ? 'New name' : 'Name a working view'}
          onChange={(event) => setDraftName(event.target.value)}
          aria-label={renaming ? 'New name for this view' : 'Name for a new working view'}
          data-hint="Name for a new working view."
          data-testid="authoring-name"
        />
        {renaming === active?.slotId ? (
          <button
            type="button"
            className="authoring__button"
            onClick={() => void rename(active)}
            data-testid="authoring-rename-commit"
          >
            Rename
          </button>
        ) : (
          <>
            <button
              type="button"
              className="authoring__button"
              onClick={() => void addWorkingView()}
              disabled={transitioning || currentPose === null}
              data-hint="Store the pose on screen as a view of your own."
              data-testid="authoring-add-slot"
              title={
                transitioning
                  ? 'The pose on screen is an unauthored transition frame and cannot be saved.'
                  : 'Store the pose on screen as a view of your own, outside the canon. '
                    + `${MAX_CUSTOM_SLOTS} maximum.`
              }
            >
              Save as new
            </button>
            {active?.saved && (
              <button
                type="button"
                className="authoring__button"
                onClick={() => { setRenaming(active.slotId); setDraftName(active.label); }}
                data-testid="authoring-rename"
              >
                Rename
              </button>
            )}
          </>
        )}
      </div>

      {/* 4. FILE. Off this machine and back. */}
      <div className="authoring__row">
        <span className="authoring__label">File</span>
        <button
          type="button"
          className="authoring__button"
          onClick={exportViews}
          data-hint="Write every stored pose to one JSON file."
          data-testid="authoring-export"
          title={
            'Write one JSON file with every stored pose for this pack, plus the model axes '
            + 'the four-chamber implies. Each pose is validated against the schema first; a '
            + 'file that would not validate is not written.'
          }
        >
          Export
        </button>
        <label
          className="authoring__button authoring__button--file"
          data-hint="Read a previously exported file back in."
        >
          Import
          <input
            type="file"
            accept="application/json,.json"
            className="authoring__file"
            disabled={transitioning}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void importViews(file);
            }}
            data-testid="authoring-import"
          />
        </label>
        <span className="authoring__count" data-testid="authoring-count">
          {`${saved.length} stored`}
        </span>
      </div>

      {/*
        * The placement report names the one monotonic adjustment the explicit
        * gesture may make. It changes only the local working pose: saving and
        * exporting are still required before a separate ingest can change a
        * pack, and a sufficient source depth is never reduced.
        */}
      {report !== null && (
        <p
          className={report.contains ? 'authoring__note' : 'authoring__note authoring__note--warn'}
          data-testid="authoring-report"
        >
          {`Standoff ${report.standoffMm.toFixed(1)} mm`}
          {report.overrideMm !== null
            ? ` (pack override; derived was ${report.derivedMm.toFixed(1)})`
            : ' (derived)'}
          {report.depthShortCm !== null
            ? `. Fan depth expanded from ${report.sourceDepthCm.toFixed(1)} cm to `
              + `${report.appliedDepthCm.toFixed(1)} cm, the measured minimum that reaches the `
              + 'far side. Working pose only; the loaded pack is unchanged.'
            : report.contains
              ? '. The fan contains the model. Fan depth was not changed.'
              : '. Fan depth reaches the far side, but the fan angle does not contain the model '
                + 'at this standoff. The loaded pack is unchanged.'}
        </p>
      )}

      {transitioning && (
        <p className="authoring__note" data-testid="authoring-transition-note">
          Moving between saved views. This intermediate plane cannot be saved.
        </p>
      )}

      {notice !== null && (
        <p className="authoring__note" data-testid="authoring-notice">{notice}</p>
      )}

      {problem !== null && (
        <p className="authoring__note authoring__note--bad" data-testid="authoring-problem">
          {problem}
        </p>
      )}
    </div>
  );
}
