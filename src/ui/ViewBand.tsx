/**
 * The view band: family tabs, then the chips of the family that is open.
 *
 * `UI_DESIGN.2026-08-23` section 2. Forty pixels, above the stage, replacing a
 * twenty-one-item native droplist. Two rules the droplist could not keep:
 *
 * * **an unauthored slot stays visible, dashed, with the reason on it.** Seven
 *   of the nineteen canon views cannot be built on the substrates in this
 *   repository, and `docs/view_canon.md` says exactly why for each — no
 *   abdominal viscera, no descending aorta, no arch, no branch pulmonary
 *   artery. That was a fact recorded in a document and nowhere on screen, so
 *   seven slots looked like work waiting to be done. A chip that cannot be
 *   clicked and says why is not a gap.
 * * **what is done is visible without opening anything.** A work list whose
 *   state is hidden behind a collapsed control is a work list you have to
 *   re-read every time.
 */
import type { BandFamily, BandView } from './viewBand.ts';

export interface ViewBandProps {
  families: readonly BandFamily[];
  /** Which family's chips are shown. */
  family: string;
  onChooseFamily: (family: string) => void;
  /** The chip that is open, by `BandView.key`, or null for the full heart. */
  selected: string | null;
  onChooseView: (view: BandView) => void;
  /** Authoring only: the neutral full-heart presentation is a real state. */
  onShowFullHeart?: () => void;
  disabled?: boolean;
}

export default function ViewBand({
  families, family, onChooseFamily, selected, onChooseView, onShowFullHeart, disabled = false,
}: ViewBandProps) {
  const open = families.find((entry) => entry.id === family) ?? families[0];

  return (
    <div className="viewband" data-testid="view-band">
      <span className="gut viewband__gut">View</span>

      <div className="viewband__families" role="tablist" aria-label="View family">
        {families.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={entry.id === open?.id}
            className={entry.id === open?.id ? 'tab tab--on' : 'tab'}
            onClick={() => onChooseFamily(entry.id)}
            title={entry.label}
            data-testid={`view-family-${entry.id}`}
          >
            {entry.id}
          </button>
        ))}
      </div>

      <div className="viewband__views" role="tablist" aria-label="View">
        {open?.views.map((view) => {
          const blocked = view.empty;
          return (
            <button
              key={view.key}
              type="button"
              role="tab"
              aria-selected={view.key === selected}
              aria-disabled={blocked || disabled}
              disabled={blocked || disabled}
              className="vchip"
              data-on={view.key === selected ? 'yes' : 'no'}
              data-empty={blocked ? 'yes' : 'no'}
              data-local={view.local ? 'yes' : 'no'}
              onClick={() => { if (!blocked && !disabled) onChooseView(view); }}
              data-hint={view.reason?.short ?? view.name}
              title={view.reason?.full ?? view.name}
              data-testid={`view-chip-${view.key}`}
            >
              {view.code !== '' && <span className="vchip__code">{view.code}</span>}
              {view.label}
              {/*
                * A browser-local working definition, marked where it is chosen
                * rather than only in the panel that saved it. The pack is
                * unchanged and the pose on screen is the author's, and those
                * are two different things to know about one chip.
                */}
              {view.local && <span className="vchip__local" aria-label="local working definition">•</span>}
            </button>
          );
        })}
      </div>

      {onShowFullHeart && (
        <button
          type="button"
          className={selected === null ? 'chip chip--small chip--on' : 'chip chip--small'}
          onClick={onShowFullHeart}
          data-hint="No probe view. The model at rest."
          title="Show the full heart with no probe, no beam, no echo-synchronised cut and no echo panel."
          data-testid="view-full-heart"
        >
          Full heart
        </button>
      )}
    </div>
  );
}
