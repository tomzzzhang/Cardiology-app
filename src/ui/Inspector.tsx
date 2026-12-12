/**
 * The inspector: three tabs on the right, collapsing to a 26 px rail.
 *
 * `UI_DESIGN.2026-08-23` section 6.
 *
 * * **Structures** is Explore's. In Echo it says why it is empty rather than
 *   going blank: the sector is a claim about one probe pose imaging a WHOLE
 *   heart, so hiding a chamber would show an echo of a heart that is not the
 *   heart beside it. That rule predates the design and is unchanged; what is
 *   new is that the tab says it out loud where the list would have been.
 * * **View** is new, and it exists because `pipeline/acoustic_windows.py`
 *   measures eight things per pose and the app showed none of them.
 * * **Pack** is the CONTENT PACK panel moved up, plus the echo attribution the
 *   design dropped by accident. That attribution is a CC BY obligation, not a
 *   nicety, and it is here beside the licence it belongs to.
 */
import { useMemo, useState } from 'react';
import type { Pack, PackView, ProbePose } from '../schema/packV0.ts';
import { describeViewCounts } from '../schema/packV0.ts';
import { groupStructures, groupedCount } from './structureGroups.ts';
import { packFacts, viewFacts, type MeasuredProbe, type ViewFact } from './viewFacts.ts';
import {
  hide,
  isEverythingVisible,
  isolate,
  show,
  showAll,
  structureCount,
  type Visibility,
} from '../viewer/visibility.ts';

export type InspectorTab = 'structures' | 'view' | 'pack';

export interface InspectorProps {
  open: boolean;
  onToggle: () => void;
  tab: InspectorTab;
  onChooseTab: (tab: InspectorTab) => void;
  pack: Pack;
  /** Explore shows the list; Echo says why it does not. */
  structuresLive: boolean;
  visibility: Visibility;
  onVisibilityChange: (next: Visibility) => void;
  view: PackView | undefined;
  /** What the catalogue says about this pack's redistribution rights. */
  licenceState: string;
  pose: ProbePose | null;
  measured: MeasuredProbe;
  offTrack: boolean;
}

const TABS: [InspectorTab, string, string][] = [
  ['structures', 'Structures', 'What the model is made of, grouped, with a colour each'],
  ['view', 'View', 'What was measured about the pose on screen'],
  ['pack', 'Pack', 'Where this model came from, and what may be done with it'],
];

function Facts({ facts, testId }: { facts: readonly ViewFact[]; testId: string }) {
  return (
    <div className="facts" data-testid={testId}>
      {facts.map((fact) => (
        <div
          key={fact.key}
          className="facts__row"
          data-tone={fact.tone}
          data-hint={fact.hint}
          data-testid={`fact-${fact.key.replace(/[^a-z]+/gi, '-')}`}
        >
          <span className="facts__key">{fact.key}</span>
          <span
            className={fact.value.length > 90 ? 'facts__value facts__value--long num' : 'facts__value num'}
            title={fact.value.length > 90 ? fact.value : undefined}
          >
            {fact.value}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function Inspector({
  open, onToggle, tab, onChooseTab, pack, structuresLive, visibility, onVisibilityChange,
  view, pose, measured, offTrack, licenceState,
}: InspectorProps) {
  const [query, setQuery] = useState('');

  const groups = useMemo(
    () => groupStructures(pack, structuresLive ? query : ''),
    [pack, query, structuresLive],
  );
  /** The Echo legend: every group, cut down to what the echo volume labels. */
  const legend = useMemo(() => {
    const imaged = new Set((pack.echo_volume?.labels ?? []).map((label) => label.structure));
    return groupStructures(pack)
      .map((group) => ({
        ...group,
        rows: group.rows.filter((row) => row.ids.some((id) => imaged.has(id))),
      }))
      .filter((group) => group.rows.length > 0);
  }, [pack]);

  const total = useMemo(() => structureCount(pack), [pack]);
  const shown = groupedCount(groups);
  const isolatedLabel = visibility.isolated === null
    ? null
    : pack.meshes.structures
      .find((structure) => structure.id === visibility.isolated)?.display_label
      ?? visibility.isolated;

  if (!open) {
    return (
      <button
        type="button"
        className="grip"
        onClick={onToggle}
        data-hint="Open the inspector."
        title="Open the inspector: structures, the pose's measurements, and the pack."
        data-testid="inspector-grip"
      >
        <span aria-hidden="true">‹</span>
        <span className="grip__label">Structures · View · Pack</span>
      </button>
    );
  }

  return (
    <aside className="inspector" data-testid="inspector" data-tab={tab}>
      <div className="inspector__tabs" role="tablist" aria-label="Inspector">
        {TABS.map(([value, label, hint]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            className={tab === value ? 'tab tab--on' : 'tab'}
            onClick={() => onChooseTab(value)}
            title={hint}
            data-testid={`inspector-tab-${value}`}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="chip chip--square inspector__collapse"
          onClick={onToggle}
          data-hint="Collapse the inspector to its rail."
          title="Collapse the inspector to its rail. The stage takes the width."
          data-testid="inspector-collapse"
        >
          ›
        </button>
      </div>

      <div className="pnl inspector__body">
        {tab === 'structures' && !structuresLive && (
          <div className="structures" data-testid="structure-legend">
            {/*
              * A LEGEND, not a control. Hiding stays Explore's, for the reason
              * the note gives; but the colours are on screen in Echo too — on
              * the 3D heart, and on the image when `Colour` is on — and with
              * no list here there was no key to them. Only what the echo
              * volume labels is listed, because only that can show on the image.
              */}
            <p className="inspector__empty" data-testid="structures-echo-note">
              The colours on the model, and on the echo when Colour is on. Hiding a structure is
              an Explore control: in Echo the sector is one probe pose imaging a whole heart.
            </p>
            {legend.map((group) => (
              <div key={group.key} className="structures__group">
                <div className="gut structures__group-head">
                  <span>{group.label}</span>
                </div>
                {group.rows.map((row) => (
                  <div
                    key={row.key}
                    className="structures__row"
                    data-testid={`legend-row-${row.key}`}
                  >
                    <span
                      className="structures__swatch"
                      style={{ background: `#${row.colour.toString(16).padStart(6, '0')}` }}
                      aria-hidden="true"
                    />
                    <span className="structures__name structures__name--static" title={row.label}>
                      {row.label}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {tab === 'structures' && structuresLive && (
          <div className="structures" data-testid="structure-panel">
            <div className="structures__head">
              <label className="structures__filter" data-hint="Narrow the list by name. The model does not change.">
                <span className="visually-hidden">Filter structures</span>
                <input
                  type="search"
                  value={query}
                  placeholder="Filter…"
                  onChange={(event) => setQuery(event.target.value)}
                  data-hint="Narrow the list by name. The model does not change."
                  data-testid="structure-filter"
                />
              </label>
              <span className="val" data-testid="structure-count">
                {query.trim() === '' ? `${total}` : `${shown} of ${total}`}
              </span>
              <button
                type="button"
                className="chip chip--small"
                disabled={isEverythingVisible(visibility)}
                onClick={() => onVisibilityChange(showAll())}
                data-hint="Bring every structure back."
                data-testid="structure-show-all"
              >
                All
              </button>
            </div>

            {/* How to get the rest back. An isolate is easy to reach and, on a
                model with no other structures on screen, easy to be stuck in. */}
            {isolatedLabel !== null && (
              <p className="inspector__empty" data-testid="structure-isolated">
                Showing only <strong>{isolatedLabel}</strong>. Click it again, or empty space on
                the model, for the whole heart.
              </p>
            )}

            {groups.map((group) => (
              <div key={group.key} className="structures__group">
                <div className="gut structures__group-head">
                  <span>{group.label}</span>
                  <span>{group.count}</span>
                </div>
                {group.rows.map((row) => {
                  const isolated = row.ids.length === 1 && visibility.isolated === row.ids[0];
                  const hidden = row.ids.every((id) => visibility.hidden.has(id));
                  return (
                    <div
                      key={row.key}
                      className="structures__row"
                      data-hidden={hidden ? 'yes' : 'no'}
                      data-testid={`structure-row-${row.key}`}
                    >
                      <span
                        className="structures__swatch"
                        style={{ background: `#${row.colour.toString(16).padStart(6, '0')}` }}
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        className={isolated ? 'structures__name structures__name--on' : 'structures__name'}
                        onClick={() => onVisibilityChange(isolate(visibility, row.ids[0]))}
                        data-hint={isolated ? 'Showing only this — click again for the whole model' : 'Show only this'}
                        title={row.label}
                        data-testid={`structure-isolate-${row.ids[0]}`}
                      >
                        {row.label}
                      </button>
                      {/*
                        * The two halves, on ONE row and as two chips. They are
                        * one opening seen twice, and in an alphabetical column
                        * they sat eleven rows apart and could be shown and
                        * hidden independently by accident.
                        */}
                      {row.chips.map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          className={visibility.isolated === chip.id
                            ? 'chip chip--tiny chip--on'
                            : 'chip chip--tiny'}
                          onClick={() => onVisibilityChange(isolate(visibility, chip.id))}
                          data-hint={chip.part === 'inlet'
                            ? 'The opening itself. Show only this.'
                            : 'The rim around the opening. Show only this.'}
                          title={`${row.label} ${chip.part}`}
                          data-testid={`structure-part-${chip.id}`}
                        >
                          {chip.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="structures__eye"
                        aria-pressed={hidden}
                        onClick={() => {
                          let next = visibility;
                          for (const id of row.ids) next = hidden ? show(next, id) : hide(next, id);
                          onVisibilityChange(next);
                        }}
                        data-hint={hidden ? 'Show this again.' : 'Take this off the model.'}
                        title={hidden ? 'Show' : 'Hide'}
                        data-testid={`structure-hide-${row.ids[0]}`}
                      >
                        {hidden ? '◌' : '●'}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
            {groups.length === 0 && <p className="inspector__empty">Nothing matches that.</p>}
          </div>
        )}

        {tab === 'view' && (
          <Facts facts={viewFacts(pack, view, pose, measured, offTrack)} testId="view-facts" />
        )}

        {tab === 'pack' && (
          <>
            <Facts
              facts={packFacts(
                pack, describeViewCounts(pack), structureCount(pack), licenceState,
              )}
              testId="pack-facts"
            />
            {/*
              * THE ATTRIBUTION, and it is a licence obligation.
              *
              * `echo-provenance` was the footer of the echo panel and the design
              * has no footer, so it was dropped by accident. CC BY requires the
              * creator to be named wherever the work is used; a design revision
              * does not discharge that. It is here, beside the licence it is a
              * condition of, in one block so the two cannot be separated again.
              */}
            <div className="facts facts--provenance" data-testid="echo-provenance">
              <div className="facts__row">
                <span className="facts__key">licence</span>
                <span className="facts__value">
                  <a href={pack.provenance.license_url} rel="noreferrer noopener">
                    {pack.provenance.license}
                  </a>
                </span>
              </div>
              <div className="facts__row">
                <span className="facts__key">creator</span>
                <span className="facts__value">{pack.provenance.creator}</span>
              </div>
              <div className="facts__row">
                <span className="facts__key">source</span>
                <span className="facts__value">
                  <a href={pack.provenance.source_url} rel="noreferrer noopener">
                    {pack.provenance.source}
                  </a>
                </span>
              </div>
              {/*
                * THE FULL SENTENCE, which `contracts/app-shell.md` rule 4 says
                * lives here. It did not, until 2026-08-23: this note carried
                * half of it and the top bar carried the other half, and when the
                * bar's copy was shortened to stop it ellipsising there was
                * nowhere the whole thing was written down. Here there is room
                * for it, and this is where a reader who wants the provenance
                * already is.
                */}
              <p className="facts__note" data-testid="echo-simulated-note">
                Educational tool. Any echo imagery is simulated — not a recording of a patient —
                and is not for diagnostic use.
                {offTrack && ' · Unvetted plane — moved by you, not a reviewed view'}
              </p>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
