/**
 * One thin bar, replacing the header, the tagline, the model picker and the
 * mode switch.
 *
 * `UI_DESIGN.2026-08-23` section 2, and the number it is worth is measured:
 * roughly 230 px of chrome recovered from a 900 px screen that was running
 * 1488 to 1700 px tall, so the model and its controls were never both visible.
 * An app title and a schema-version tagline are things a person reads once. The
 * pack, the mode and the build are things they read constantly.
 *
 * **The non-diagnostic notice lives here.** `contracts/app-shell.md` rule 4:
 * simulated labelling and the notice are always present and never behind a
 * toggle. The approved design has no footer, and the top bar has the empty run
 * between the mode tabs and the authoring badge that the design draws, so the
 * notice takes it — always on screen, in both modes, costing no height. The
 * word "simulated" is also on the echo caption, which is where it means the
 * most, and the full sentence is in the inspector's Pack tab.
 *
 * **THREE ZONES, and the middle one does not move** *(2026-08-23)*. The bar was
 * one flex run at a uniform gap, so the app name, the model, its version, its
 * publication state, its licence state and the mode tabs read as one
 * undifferentiated clump on the left while a truncated grey sentence sat alone
 * on the right. Worse, all four of those pack-dependent things lived INSIDE the
 * picker's bordered box: they overflowed it — the licence chip was clipped by
 * its own container — and choosing a different model slid Echo/Explore 129 px
 * sideways.
 *
 * So: identity on the left, the mode control at the bar's centre by grid rather
 * than by whatever is left over, and the disclaimers right. The state chips are
 * BESIDE the picker rather than inside it, which is what rule 7 asks for and
 * what the border was contradicting. When a name and its chips need more room
 * than the left zone has, the NAME shortens — the tabs cannot.
 */
import type { ViewerMode } from '../viewer/PackViewer.tsx';
import {
  LICENSE_STATE_LABEL,
  cataloguedPacks,
  isPublishedPack,
  type CatalogueEntry,
} from '../packs/published.ts';
import { AUTHORING_ENABLED } from '../authoring/flag.ts';

export interface TopBarProps {
  packId: string;
  packVersion: string | null;
  onChoosePack: (id: string) => void;
  mode: ViewerMode;
  onChooseMode: (mode: ViewerMode) => void;
  /** Echo is unavailable on this pack, and the button says why rather than going quiet. */
  echoRefusal: string | null;
}

const MODES: [ViewerMode, string, string][] = [
  ['echo', 'Echo', 'Anatomy beside the simulated echo, on one saved probe pose'],
  ['explore', 'Explore', 'The heart model on its own — orbit, cut and inspect. No probe.'],
];

export default function TopBar({
  packId, packVersion, onChoosePack, mode, onChooseMode, echoRefusal,
}: TopBarProps) {
  const entries = cataloguedPacks(import.meta.env.PROD);
  const current = entries.find((entry) => entry.id === packId) ?? null;

  const groups: [string, string, CatalogueEntry[]][] = [
    ['echo', 'Labelled — echo and explore', entries.filter((entry) => entry.kind === 'echo')],
    ['explore', 'Geometry only — explore', entries.filter((entry) => entry.kind === 'explore')],
  ];

  return (
    <header className="topbar" data-testid="top-bar">
      <div className="topbar__id">
        <span className="topbar__name">Cardiology</span>

      {/*
        * The pack, and what state it is in.
        *
        * A native `<select>`, for the reason the droplist it replaces gave:
        * hospital desktops are a first-class target, and a native select is
        * keyboard-operable, screen-reader-labelled and touch-friendly on every
        * platform without any of that being re-implemented. What the design
        * adds is the VERSION beside it, because a pose is model-space
        * coordinates and which revision of the model they belong to is not a
        * detail. The licence and publication tags moved to the inspector's Pack
        * tab, where the rest of the provenance is.
        */}
        {/* The CONTROL, and its box holds only the control. The model and the
            revision of it are one identity — a pose is model-space coordinates
            and which revision they belong to is not a detail — so the version
            is in here and everything that is a STATUS is not. */}
        <label
          className="topbar__pack"
          data-hint="Which heart model is loaded."
          data-testid="pack-picker"
          data-picker={entries.length === 1 ? 'single' : 'list'}
        >
          <span className="visually-hidden">Model</span>
          {entries.length === 1 ? (
            <strong data-testid="pack-only">{entries[0].displayName}</strong>
          ) : (
            <select
              value={current ? packId : ''}
              onChange={(event) => onChoosePack(event.target.value)}
              data-hint="Which heart model is loaded."
              data-testid="pack-select"
            >
              {/* `?pack=` can name something the droplist does not offer. Showing
                  an empty selection would be the control lying about what is on
                  screen, so the pack names itself and cannot be chosen. */}
              {!current && <option value="" disabled>Not in this list — reached by ?pack=</option>}
              {groups.map(([key, heading, group]) => group.length === 0 ? null : (
                <optgroup label={heading} key={key} data-testid={`pack-group-${key}`}>
                  {group.map((entry) => (
                    <option key={entry.id} value={entry.id} data-testid={`pack-option-${entry.id}`}>
                      {entry.displayName}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
          {packVersion !== null && (
            <span className="chip chip--tiny" data-testid="pack-version">v{packVersion}</span>
          )}
        </label>

        {/*
          * WHAT IS WRONG WITH THIS PACK, and nothing when nothing is.
          *
          * `contracts/app-shell.md` rule 7 requires every offered pack to carry
          * its licence state where it is chosen, and the confirmed case says so
          * in the inspector's Pack tab instead — the approved design's top bar
          * has room for the pack and its version and not for a second sentence
          * about every pack that is fine. What stays HERE is the actionable
          * half: a pack whose redistribution rights are not settled, or that
          * will not ship, says so beside the control that chose it.
          *
          * BESIDE, not inside *(2026-08-23)*. These were in the picker's border,
          * which said they were part of the control, and on the pack that
          * carries both they overflowed it — `non-commercial` was clipped by the
          * box it was drawn in.
          */}
        {current && (!isPublishedPack(current.id) || current.licenseState !== 'confirmed') && (
          <div className="topbar__state" data-testid="pack-state">
            {!isPublishedPack(current.id) && (
              <span
                className="chip chip--tiny chip--bad"
                data-testid={`pack-unpublished-${current.id}`}
                title="This pack is not published and is pruned from a deployed build."
              >
                not published
              </span>
            )}
            {current.licenseState !== 'confirmed' && (
              <span
                className="chip chip--tiny chip--warn"
                data-testid={`pack-licence-${current.id}`}
                title="The redistribution rights for this pack are not confirmed."
              >
                {LICENSE_STATE_LABEL[current.licenseState]}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="topbar__modes" role="radiogroup" aria-label="What this screen is" data-testid="viewer-mode">
        {MODES.map(([value, label, hint]) => {
          const refused = echoRefusal !== null && value === 'echo';
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              aria-disabled={refused}
              disabled={refused}
              className={mode === value ? 'tab tab--on' : 'tab'}
              onClick={() => { if (!refused) onChooseMode(value); }}
              title={refused ? echoRefusal : hint}
              data-testid={`mode-${value}`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="topbar__right">
        {/*
          * Always present, both modes, not behind a toggle. Rule 4.
          *
          * SHORTENED so it fits *(2026-08-23)*. The long form was 569 px of
          * 0.7rem text in a lane that is about 520 px on the pack with the
          * longest name, so it ellipsised — and a notice that trails off in
          * "…and is not for diag…" is a notice that has stopped saying the one
          * thing it exists to say. What is left is the three claims: what this
          * is, that the imagery is simulated, and that it is not diagnostic.
          * The clause about a patient recording is on the echo caption's own
          * label and in the inspector's Pack tab, which is where rule 4 puts
          * the full sentence.
          */}
        <p className="topbar__notice" data-testid="non-diagnostic-notice" data-hint-skip>
          Educational tool — echo imagery is <strong>simulated</strong>, not for diagnostic use.
        </p>

        {AUTHORING_ENABLED && (
          <span
            className="chip chip--warn"
            data-testid="authoring-badge"
            title="Authoring mode is a build flag. It is off in every published build, and nothing here writes to the pack."
          >
            authoring
          </span>
        )}
      </div>
    </header>
  );
}
