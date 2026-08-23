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
 * most.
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
        {current && !isPublishedPack(current.id) && (
          <span
            className="chip chip--tiny chip--bad"
            data-testid={`pack-unpublished-${current.id}`}
            title="This pack is not published and is pruned from a deployed build."
          >
            not published
          </span>
        )}
        {/*
          * The licence STATE, and only when it is not `confirmed`.
          *
          * `contracts/app-shell.md` rule 7 requires every offered pack to carry
          * its licence state where it is chosen, and the confirmed case now
          * says so in the inspector's Pack tab instead — the approved design's
          * top bar has room for the pack and its version and not for a second
          * sentence about every pack that is fine. What stays HERE is the
          * actionable half: a pack whose redistribution rights are not settled
          * says so beside the control that chose it, unmissably.
          */}
        {current && current.licenseState !== 'confirmed' && (
          <span
            className="chip chip--tiny chip--warn"
            data-testid={`pack-licence-${current.id}`}
            title="The redistribution rights for this pack are not confirmed."
          >
            {LICENSE_STATE_LABEL[current.licenseState]}
          </span>
        )}
      </label>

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

      {/* Always present, both modes, not behind a toggle. Rule 4. */}
      <p className="topbar__notice" data-testid="non-diagnostic-notice" data-hint-skip>
        Educational tool. Any echo imagery is <strong>simulated</strong>, not a recording of a
        patient, and is not for diagnostic use.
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
    </header>
  );
}
