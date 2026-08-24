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
 *   seven slots looked like work waiting to be done. A chip that says what is
 *   missing is not a gap.
 *
 *   **Greyed all the way through, and still a place to work** *(owner decision,
 *   2026-08-23)*. The chip dimmed and the canon code inside it did not, so `A1`
 *   sat at `--muted` on a chip whose label was four steps darker — half the chip
 *   reading as live while the other half said it was not. Everything inside an
 *   empty chip takes the chip's colour now.
 *
 *   What is NOT withheld is the press. An empty slot is where an author goes to
 *   place the first pose for it, so it is greyed to say there is nothing stored
 *   and enterable so that something can be. The blocked seven are enterable for
 *   the same reason `canonBand` lets a placed pose outrank their measured
 *   reason: an author who places one anyway has made a statement about the
 *   substrate that beats the document's.
 * * **what is done is visible without opening anything.** A work list whose
 *   state is hidden behind a collapsed control is a work list you have to
 *   re-read every time.
 *
 * **In EXPLORE the whole band is refused** *(owner decision, 2026-08-23)*.
 * Explore is the heart on its own, with no probe — so there is no view for a
 * chip to open, and pressing one used to raise the imaging presentation over a
 * mode that draws no probe, which is a selector claiming a view that nothing on
 * screen shows. It keeps its space and dims, with the reason on every control
 * rather than a row that has quietly stopped responding: same shape
 * `contracts/app-shell.md` rule 8 gives Echo on an EXPLORE-ONLY pack, and the
 * same reason the Display row's Beam, Level and Match echo dim rather than
 * leaving.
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
  /** Transient: a saved-view transition is on screen and owns the clock. */
  disabled?: boolean;
  /**
   * Standing: this screen cannot show a view at all, and why.
   *
   * Different from `disabled` in kind, not only in duration. A transition ends
   * on its own and says nothing about the band; a refusal is a fact about the
   * mode, so it is stated on every control rather than left to be inferred from
   * a row that has quietly stopped responding — the same shape
   * `contracts/app-shell.md` rule 8 gives the mode tabs themselves.
   */
  refusal?: string | null;
}

export default function ViewBand({
  families, family, onChooseFamily, selected, onChooseView, onShowFullHeart, disabled = false,
  refusal = null,
}: ViewBandProps) {
  const open = families.find((entry) => entry.id === family) ?? families[0];
  /*
   * One word for both, because to a hand on the band they are the same thing.
   * They differ in what they SAY, which is why the reason travels separately.
   */
  const inert = disabled || refusal !== null;

  return (
    <div className="viewband" data-testid="view-band" data-refused={refusal !== null ? 'yes' : 'no'}>
      <span className={inert ? 'gut viewband__gut gut--off' : 'gut viewband__gut'}>View</span>

      <div className="viewband__families" role="tablist" aria-label="View family">
        {families.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={entry.id === open?.id}
            aria-disabled={inert}
            disabled={inert}
            className={entry.id === open?.id ? 'tab tab--on' : 'tab'}
            onClick={() => { if (!inert) onChooseFamily(entry.id); }}
            title={refusal ?? entry.label}
            data-testid={`view-family-${entry.id}`}
          >
            {entry.id}
          </button>
        ))}
      </div>

      <div className="viewband__views" role="tablist" aria-label="View">
        {open?.views.map((view) => (
          <button
            key={view.key}
            type="button"
            role="tab"
            aria-selected={view.key === selected}
            /*
             * `disabled` is the TRANSITION's, and only the transition's. An
             * empty chip is greyed, never disabled: a slot with nothing in it
             * is the one an author opens in order to put something there.
             */
            aria-disabled={inert}
            disabled={inert}
            className="vchip"
            data-on={view.key === selected ? 'yes' : 'no'}
            data-empty={view.empty ? 'yes' : 'no'}
            data-local={view.local ? 'yes' : 'no'}
            onClick={() => { if (!inert) onChooseView(view); }}
            data-hint={refusal ?? view.reason?.short ?? view.name}
            title={refusal ?? view.reason?.full ?? view.name}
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
        ))}
      </div>

      {onShowFullHeart && (
        <button
          type="button"
          className={selected === null ? 'chip chip--small chip--on' : 'chip chip--small'}
          aria-disabled={inert}
          disabled={inert}
          onClick={() => { if (!inert) onShowFullHeart(); }}
          data-hint={refusal ?? 'No probe view. The model at rest.'}
          title={refusal
            ?? 'Show the full heart with no probe, no beam, no echo-synchronised cut and no echo panel.'}
          data-testid="view-full-heart"
        >
          Full heart
        </button>
      )}
    </div>
  );
}
