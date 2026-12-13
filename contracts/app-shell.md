# Contract: app shell

**Last Updated:** 2026-08-23 20:57 EDT

**Owns:** `src/App.tsx`, `src/ui/**`, `src/main.tsx`, `src/styles.css`, `index.html`,
`vite.config.ts`
**Status:** the approved 2026-08-23 layout is built — top bar, view band, stage, Model settings
strip and inspector — along with Echo and Explore, the model picker, the deep-link params and the
undismissible non-diagnostic notice. The provenance strip and the full `?a=`/`?v=`/`?s=` scheme are
still wave 2. The **view rail was superseded** (owner decision, 2026-08-21) and the **view band**
answers the question it left open: how a learner picks a view. `?view=` is the band's starting
position rather than the only route. See `contracts/view-rail-sweep-scrubber.md`.
**Spec:** `docs/build_plan.md` v1.2 — "Architecture" (7), "Repo and hosting"; `docs/mvp_scope.md` "Design direction (core screen)".

## Responsibility

URL-param deep links, responsive layout, and composition of the other modules. Normal-vs-lesion
synced-camera toggle **only if nearly free** — no split-screen investment.

## One screen is the product, in one of two modes

**Echo** is 3D viewport + echo panel + view band. **Explore** is the 3D viewport alone: no echo
panel, no probe, no probe controls, and the cutter is free because there is no probe to sync to —
which since 2026-08-23 is the ONLY place the free plane lives. See `contracts/viewer-core.md`. Beam, Level and "Match echo" have no meaning without a probe and DIM there rather
than leaving *(2026-08-23)* — a group that can be switched off keeps its space, because a control
that disappears is one the learner has to re-find, and a conditional control must never share a wrap
line with an unconditional one.

Explore is a **first-class mode, not a tool** *(owner decision, 2026-08-19, deliberately reversing
the earlier note that the free cutter is a tool rather than a global mode)*. The app is a free
heart-model explorer as well as an echo trainer. Until the learner rail exists, the learner subset
retains its first-view cold path so it cannot strand a learner with no way to choose a view.

**Which mode is the default depends on the BUILD** *(owner decision, 2026-08-23; supersedes "Echo
remains the default top-level mode")*. The learner build opens in Echo, so the
open-link-to-an-oriented-view path is unchanged for someone arriving cold. The AUTHORING build opens
in EXPLORE, because it opens on `None — full heart` — no view, no probe, and nothing for an echo
panel to image. `DEFAULT_MODE` in `src/App.tsx` is the one place that answer lives.

**The authoring build OPENS in EXPLORE, on `None — full heart`, on the neutral presentation**
*(owner decision, 2026-08-23)*: a whole upright chest with every layer drawn, the cut on and free,
no probe, and one stage column. It is what the app IS before anybody has chosen anything, and it is
the screen that makes the band's purpose obvious — the chest is there, the plane is not, and the
chips are where you get one. It is still not a pack view or an exported slot. `?view=` overrides it,
because a link that names a view is a request to be shown that view, and a view is a thing you look
at in Echo.

*(Supersedes "the echo panel is no longer UNMOUNTED for it", 2026-08-23.)* That clause put the
neutral screen in ECHO with an echo panel saying it had nothing to image, so the stage would not go
from two columns to one and back on every visit to the state the app opens in. The requirement it
served is unchanged and is met by naming the mode instead: inside Echo, picking a view still never
reflows the stage, and one column against two is now a MODE switch the user asked for.

**`Level` is the standing cost of this.** It is ECHO-ONLY by a 2026-08-19 owner decision, so on the
screen the app opens in it is dimmed — while the reason it was turned on by default was that upright
is that screen's whole claim. The camera still ARRIVES levelled, because the neutral presentation is
levelled; what is given up is staying level through the first drag. Recorded rather than resolved:
`docs/observations.md` 76.

- **Desktop / hospital desktop:** viewport and echo panel side by side, view rail persistent. This
  is the active interface target.
- **Phone portrait (deferred):** the current stacked layout is retained as a prototype, but phone
  and touch UX are paused and are not contract acceptance criteria.
- **The didactics path is sacred:** open link → pick anatomy → pick view → scrub. Target is under
  15 seconds to "oh, THAT is where that plane sits". Anything that lengthens this path needs a
  reason.
- **Provenance strip** pinned at the bottom, one line, tap to expand.

## Deep links

Query params, no SPA-routing hacks — the site is static and served from a subpath on GitHub Pages.

```
?a=<anatomy>&v=<view>&s=<sweep-pos>
```

Wired today, pending that scheme: `?mode=echo|explore` (the default is the build's — see above),
`?view=<view_id|index>`,
`?pack=<pack_id>`, `?freeze=1`, and `?polar=<scale>` — the last two developer controls, the latter
for measuring whether the echo depends on the renderer's internal sampling.

`?mode=` is written back from the **effective** mode rather than the requested one. An EXPLORE-ONLY
pack refuses Echo, so leaving `?mode=echo` in the address bar would hand out a link to a screen that
pack cannot produce.

- Params are read on load and written back as the user navigates. `replaceState`, not `pushState`:
  a mode toggle is not a navigation, and filling the back button with it would make Back mean
  something different here than everywhere else.
- **A param is omitted when it equals the BUILD's default, not when it equals a fixed value**
  *(2026-08-23)*. `?mode=` is dropped on `DEFAULT_MODE` and written otherwise, so a bare URL reopens
  the screen it was copied from; dropping it on `echo` would have handed the authoring build a link
  that says Echo and opens Explore.
- **`?view=` is REMOVED while no view is on screen** *(2026-08-23)*. It used to be written from
  `viewIndex` alone — a number the shell always has — so the authoring build's neutral screen wrote
  `?view=` for a view it was not showing, and reloading that URL opened the view.
- A link encodes anatomy + view + camera state. This is distribution mechanics, explicitly **not** a
  notes or session-export feature (`docs/mvp_scope.md` puts those out of MVP).
- **Free-cut state is not a clinical claim and is not part of the saved view.** If free-cut state is
  ever encoded in a URL it is viewer state, and restoring it must not imply the plane is a saved
  view or inherit any review state, or alter `views[]`.

## Hosting constraints

- Fully static: **no backend, no accounts**, no server-side rendering.
- GitHub Pages serves the site under `/<repository-name>/`. The base path is supplied by the Pages
  workflow as `BASE_PATH` and read by `vite.config.ts`; runtime code resolves URLs through
  `import.meta.env.BASE_URL`. **Never hardcode either value** — local development normally runs at
  `/`, while release and Pages browser checks intentionally exercise a non-root path.
- Pack budget is ~15–20 MB per pack, so pack and asset loading is async and must not block first
  paint.

## Rules

1. **The shell composes; it does not implement.** Viewer behaviour belongs to viewer-core, echo to
   echo-renderer, view selection to the rail, attribution to provenance UI. The shell wires them.
2. **What a drag moves is legible without a mode.** *(Supersedes "the active interaction target is
   explicit in the UI", 2026-08-19.)* The requirement it served stands — a drag must never silently
   manipulate a different object — and is met positionally: every movable object is drawn, and what
   is under the pointer decides. The shell no longer owns a target indicator, because there is no
   target to indicate. It does own the **top-level mode** control and the **cutter mode** name,
   both always visible. Since 2026-08-23 the cutter mode is STATED and never chosen — it is derived
   from the top-level mode — so in Echo the name is the `echo plane` readout beside `Cut` rather than
   a chip, and there is no chip there at all.
3. **What the shell surfaces about the probe is a claim, and it is withdrawn when it stops being
   true.** *(Supersedes "'Align free cut to echo view' is surfaced here, as a copy-only action".)*
   The one-shot bridge is gone; the cutter has an Echo plane mode instead. Where the shell does
   surface something new — the probe's own axes, which live on the echo panel since 2026-08-23 —
   the echo panel withdraws the view's name and its claim the moment the probe has actually moved.
   The `Free probe` TOGGLE is deleted *(owner decision, 2026-08-23)*: movement withdraws the claim,
   not a toggle's state, which is what settled item 16 already said. Nothing here edits or de-vets a
   saved pose; see `contracts/README.md`.
4. **Simulated labelling and the non-diagnostic notice are always present**, not behind a toggle.
   The notice is in the TOP BAR since 2026-08-23 — the approved design has no footer, and the bar
   has the empty run the design draws between the mode tabs and the authoring badge — so it costs no
   height and is on screen in both modes. The word `simulated` is also a chip in the echo caption,
   and the full sentence is in the inspector's Pack tab.
   **PRESENT means legible, not merely in the DOM** *(2026-08-23)*. The bar's copy was 569 px of
   0.7rem text in a lane that is about 520 px on the pack with the longest name, so it ellipsised
   before it reached "not for diagnostic use" — a notice that trails off has stopped saying the
   thing it exists to say. The bar carries the short form, which keeps all three claims: what this
   is, that the imagery is simulated, and that it is not diagnostic. The long form moved to the Pack
   tab, which is where this rule already said it was and where it was not.
5. **No user-uploaded or arbitrary patient images, ever.** Curated content only — this is the
   regulatory line in `docs/mvp_scope.md` and the shell is where an upload affordance would most
   plausibly creep in.
6. **The picker is a curated work surface, not the repository inventory.** It groups each offered
   pack by capability — labelled and echo-capable against Explore-only geometry — because that
   distinction decides which modes are available. Retained research assets may stay off-list.
   Hiding one changes presentation only: it does not delete assets, change publication or licence
   state, or exempt the pack from validation and provenance gates.
7. **An offered pack that will not ship says so where it is chosen.** The licence state of the
   pack on screen is stated always, and since 2026-08-23 the CONFIRMED case says it in the
   inspector's Pack tab rather than beside the picker — the approved top bar has room for the pack
   and its version and not for a second sentence about every pack whose rights are fine. The
   ACTIONABLE half stays beside the control that chose it: a pack whose rights are not confirmed, or
   that will not ship, is chipped in the top bar. The deployed build offers only published,
   non-fixture packs — offering a pruned pack would be offering a 404. Picker visibility and
   publication are independent explicit decisions.
8. **A mode the pack cannot support is refused, visibly, with the reason.** An EXPLORE-ONLY pack
   disables Echo and states why beside the control, and `?mode=echo` on such a pack lands in
   Explore. A pressable, inert control is worse than one that is visibly unavailable.
   **And so is a selector the MODE cannot support** *(owner decision, 2026-08-23)*. Explore is the
   heart on its own, with no probe, so there is no view for a band chip to open — pressing one
   raised the imaging presentation over a mode that draws no probe, which is a selector claiming a
   view that nothing on screen shows. The whole band is refused there: it keeps its space, dims, and
   carries the reason on every control, the same way the Display row's Beam, Level and Match echo
   dim rather than leaving.

## What is actually in the repo now

The approved 2026-08-23 layout, in five parts. A thin **top bar** — app name, model picker with the
pack's content version, Echo/Explore, the non-diagnostic notice, and the authoring badge — replacing
the header, the tagline, the standalone picker and the standalone mode switch.

**The bar is THREE ZONES and the middle one does not move** *(2026-08-23)*. It was one flex run at a
uniform gap, so the name, the model, its version, its publication state and its licence state read
as a single clump on the left while a truncated grey sentence sat alone on the right — and all four
pack-dependent things lived INSIDE the picker's bordered box, where they overflowed it (the licence
chip was clipped by its own container) and slid Echo/Explore 129 px sideways whenever the model
changed. It is a `1fr auto 1fr` grid now: identity left, the mode control at the BAR's centre rather
than at the centre of whatever was left over, disclaimers right. The state chips are beside the
picker rather than inside it, which is what rule 7 asks for and what the border was contradicting.
When a name and its chips want more room than the left zone has, the NAME gives way — the droplist
shows every name in full the moment it opens and the Pack tab carries the whole record. A 40 px **view band**
of family tabs and view chips, replacing the 21-item `authoring-slot` droplist and giving a learner
the first in-app way to choose a view. The **stage**, two equal columns in Echo and one in Explore.
A collapsed **Model settings** strip below the stage. And a 300 px **inspector** on the right,
three tabs collapsing to a 26 px rail.

**A TOGGLE IS ITS CHIP** *(owner decision, 2026-08-23)*. Every two-state control on the shelf used
to be a label wrapping a 12 px checkbox: the state lived in a square a twentieth of the control's
area, in a blue that means nothing else in this palette, while the chip around it looked identical
on or off. They are `role="switch"` chips now — grey when off, and the accent border, lifted ground
and weight of `chip--on` when on. Three steps, ordered: an OFF toggle is grey, an ACTION is at
normal chip brightness, an ON toggle is brighter still. Off is the only one of the three that is a
STATE rather than an invitation, so it is the one that recedes. `chip--off`, a quarter opaque,
remains what "unavailable in this mode" looks like and is a different question.

The centred column follows the window: `min(100vw - 40px, 1760px)` *(owner decision, 2026-12-12;
it was a fixed 1240 px, which held each image at 457 px wide at every window size)*. With both
strips shut everything fits one screen and only the inspector's list scrolls. With a strip open
the stage holds a 420 px minimum and the column scrolls for the rest, rather than crushing the
two images. The two panels share one skeleton: 32 px caption, `flex` image, 120 px shelf, 28 px
controls, 10 px inset, escape hatch bottom-right of each shelf. `tests/visual/viewer.spec.ts`
measures all of it.

`?mode=`, `?view=`, `?pack=`, `?freeze=1` and `?polar=` are read on load; `?mode=`, `?pack=` and —
since 2026-08-23 — `?view=` are written back, so the band is shareable. Each is written only when it
differs from the default that would be assumed without it, and `?view=` is removed outright while no
view is on screen. The band is the selector and `?view=` is its starting position rather than the
only route.

Not built: the pinned expandable provenance strip, the full `?a=`/`?v=`/`?s=` scheme, the
normal-vs-lesion synced-camera toggle, and the inspector's proposed fourth **Authoring** tab — the
authoring surface currently takes a second collapsed strip beside Model settings, clearly labelled
as having no drawn home yet.

Switching pack is state, not a page load: the viewer's scene effect already keys on the pack and its
glTF URL, so choosing a chip rebuilds the scene and nothing else.


