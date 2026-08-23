# Contract: view rail + sweep scrubber

**Last Updated:** 2026-08-23 03:05 EDT

**Owns:** `src/views/**` — nothing, in the event. What was built lives in `src/ui/viewBand.ts`,
`src/ui/ViewBand.tsx`, `src/authoring/canonBand.ts` and `src/echo/edgeAxes.ts`.
**Status:** NOT BUILT AS SPECIFIED, and the problem it was written for is now CLOSED by something
else. The rail and canonical scrubber were superseded by owner decision on 2026-08-21. On
2026-08-23 the approved UI design answered the question they left open with a **view band** — family
tabs and view chips, 40 px, above the stage — and replaced the sweep slider with a **fan edge
slider** on the echo image's own margin.

The requirements below are what the replacement was held to, and they hold. Read it that way rather
than as a queued implementation. The clauses superseded by the 2026-08-19 interaction pass and by
the 2026-08-23 design are marked in place.
**Spec:** `docs/build_plan.md` v1.2 — "Architecture" (4); `docs/view_canon.md` (DRAFT).

## Responsibility

The view family rail, per-view presets, and the scrub control that animates the plane wedge and the
echo image **together**. This module is the **only** learner-facing driver of the saved echo wedge.

## Interface shape

```
selectView(view_id)        -> applies views[i] : wedge pose, show_hide_preset, echo_tuning, display flags
scrub(t: number)           -> t in [0, 1] along views[i].sweep; drives wedge + echo from one clock
currentView(): PackView | null
currentSweepPosition(): number | null
```

The rail is built from `pack.views[]` grouped by `family`. Families are **not enumerated in the
engine**: `docs/view_canon.md` is a DRAFT pending clinical vetting, and hardcoding its taxonomy would
freeze draft clinical content into code. Group by whatever `family` values the pack declares, and
order by pack order.

## Rules

1. **One clock.** The wedge on the model and the echo image advance from the same `t`. They cannot be
   scrubbed independently, and they cannot lag each other by a frame.
2. **Pose is derived, never re-authored.** A sweep position is `views[i].probe` transformed by
   `views[i].sweep` — `{mode, axis, range, interpolation}` over `t ∈ [0, 1]`, `slerp` or `lerp` as the
   pack declares. `mode: 'translate'` uses `mm`; `tilt` and `rotate` use `deg`. The axis passes
   through `probe.origin` unless `sweep.axis.origin` says otherwise.
3. **The sweep and its probe-side affordance are ONE control.** *(Supersedes "there is no 'nudge
   the wedge' affordance", 2026-08-19, and the probe control pad that replaced it, 2026-08-23.)*
   The **fan edge slider** on the echo image is the sweep: inside the sweep's authored band — drawn
   in blue, with the saved pose as a green tick — it writes the same `t` the slider used to, hard
   clamped to [0, 1], so every pose it reaches there is one the pack authored. There is no second
   owner and no second clock.

   The slider's unit is the SWEEP's unit, whatever the sweep's mode. That is not a detail: the
   design draws a fan, `normal-rodero`'s parasternal short axis is a TRANSLATION, and a slider that
   only ever fanned would have left that sweep with no control at all once the sweep slider was
   gone.

   Learner mode still cannot reposition a saved wedge **except** by moving the probe past what the
   view authored, which is an owner decision of 2026-08-19 as amended on 2026-08-23 and is paid for
   by the echo panel withdrawing the view's name. Arbitrary probe-pose AUTHORING still belongs to
   authoring mode: nothing a learner can do writes to `views[]`.
4. **The free anatomical cutter is not this module's business.** Selecting a view does not move the
   free cutter, and the cutter never writes back. *(Supersedes the copy-only align bridge,
   2026-08-19.)* The cutter now has an **Echo plane** mode of its own in which it follows the
   selected view's imaging plane continuously; that relationship is owned by viewer-core and reads
   the same imaging frame this module drives. Data flows probe → cutter and never the reverse.
5. **`structures_in_order` is teaching content.** Surface the ordered structures a sweep crosses;
   do not reorder, dedupe, or infer them.
6. **Display conventions come from the pack.** `probe.display.vertex`, `flip_lr`, `marker_side`, and
   `pack.display_flags` decide orientation — including the pediatric vertex-down default, the PLAX
   apex-left exception, and the stored-but-off dextrocardia profile. Apex-up/apex-down is a user
   toggle layered on top of the authored default, not a replacement for it.

   *(Implemented 2026-08-19, owner decision.)* The toggle flips **the echo panel only and never the
   3D camera**: flipping the scene is more disorienting than helpful, and "Match echo" already
   exists to reconcile the two panels. `withApexFlip` inverts `display.vertex` for the rendered
   image and changes nothing else about the frame; applying it twice is the authored value back
   exactly, which is what makes it a layer rather than a replacement. It reaches the camera through
   exactly one door — "Match echo", whose job is to make the panels agree and which therefore has to
   orient to the image on screen rather than to the one the pack authored. Settled together with the
   horizon lock (`contracts/viewer-core.md`), because they are the same question about what "up"
   means and answering them apart produces two controls that disagree.
7. **MVP release target:** every shipped view family has at least one scrubbable sweep
   (`docs/mvp_scope.md`). A view without a sweep is valid in the schema; during platform work, a
   family with no sweep is a visible content gap, not a blocker on the rail or scrubber mechanics.
8. **Draft content is visibly draft-flagged** in the rail, from `views[i].provenance.vetted.status`.

## Definition of done

Rail lists every view in the pack grouped by family; selecting a view drives wedge, echo, show/hide
preset, and display flags together; scrubbing animates wedge and echo from one clock; draft views are
flagged. Works against the stub pack — this module does not depend on the wave 1 slice.
