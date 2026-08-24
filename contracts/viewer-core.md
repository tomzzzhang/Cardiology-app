# Contract: viewer-core

**Last Updated:** 2026-08-23 09:05 EDT

**Owns:** `src/viewer/**`
**Status:** implemented for the wave 1c slice. Superseded clauses are marked below; where this
page and the code disagree, the code is what shipped and this page is what was fixed.
**Spec:** `docs/build_plan.md` v1.2 — "Architecture" (2) and the whole "Viewer interaction contract".

## Responsibility

Scene, camera, and orbit. Per-structure show/hide, labels, blood-pool colouring. The independent free
anatomical cut plane with solid caps. A separate translucent sector-wedge probe indicator driven by
the same saved probe pose and fan params as the echo panel.

## Coordinate frames — keep all three explicit

| Frame | Definition |
| --- | --- |
| model / anatomical | fixed canonical pack coordinates (`meshes.canonical_pose`, `meshes.orientation`) |
| camera / screen | X right, Y up, Z toward the viewer |
| plane-local | `U`, `V`, unit normal `N` |

Labels use anatomical directions. Interaction help may use plain-language screen directions.

## The free anatomical cutter

`C` is the pack's interaction pivot: `interaction.pivot` if supplied, otherwise the model-bounds
centroid. The cutter is the oriented radial plane `{N, s}`:

```
dot(N, X - C) = s          closest point   Q = C + sN
```

- `N` is normalized; `s` is signed distance from `C`, in pack `units`.
- **The mathematical cutter is infinite.** The rendered rectangle is a helper sized from model
  bounds and never limits clipping. It is drawn deliberately LARGER than any cross-section it can
  take — a sheet of glass passed through the heart, not a window cut in one — because a rectangle
  smaller than the cut reads as if the cut stopped at its edge.
- The rectangle carries an **in-plane orientation** the mathematics does not: a cross-section reads
  as a rectangle rather than a disk, and in echo-synced mode its long edge is the sector's lateral
  axis, so it reads as the same slice the echo panel shows rather than an arbitrarily rolled one.
- Reversing the oriented plane changes which side remains visible.
- When a saved authoring view lands with an Echo-plane cut enabled, the viewer chooses the side
  that removes tissue between the actual offset plane `Q = C + sN` and the current camera. This is
  an endpoint correction, not a camera observer: manual Reverse remains sticky through ordinary
  orbit and Free cutter mode is never auto-reversed.
- Cut faces render **solid**, via stencil-buffer caps. A hollow cut is a bug, not a style.
- The cutter is runtime inspection state. It is never written into `views[]`, and it makes no claim
  to be a reachable or clinically useful echo view.

## Interaction requirements

**Navigation.** Drag orbits around `C`. Pan is a separate gesture. Wheel/pinch zooms the camera.

**`Reset view` is the CAMERA's, and nothing else's** *(owner decision, 2026-08-23; the approved
design left the split open in its section 9 and this closes it)*. It returns the camera to the
NEUTRAL PRESENTATION below — **one rest pose, whatever is on screen** — and it leaves the cut plane
exactly where it was put.

*(Corrected 2026-08-23.)* There used to be a second rest for when a view was open,
`orientationFromYawPitch(0.9, 0.35)`. A turntable pose is built about world `+Y`, which was the up
axis while the scene was rendered in model space; it is rendered in the BODY frame now, where
superior is `+Z`, so those two angles come out twelve degrees past level and rolled — measured
screen-up `-0.21` against superior, a camera on its side and slightly upside-down. `Reset view` in
Echo landed there every time. That is a stale constant rather than a rest pose, and one rest pose is
what "the opening screen and `Reset view` read one definition" was for.

The FRAMING is not folded in with it. `framingRadius` still frames a view on its heart and its
probe, and only the neutral screen on the chest: `Reset view` means "put the camera back", not "give
up the view I am on".

It used to straighten the plane too, which made "put the camera back" and "throw away the cut I
turned" one press: two intentions on one control, and the cut half is the one nobody asks for,
because the reason to press it is that the camera is somewhere unhelpful. In Echo the plane was
never the learner's to reset anyway — `Recenter` returns the probe and the plane follows it.

**EXPLORE's free plane now has no way back, and that is a KNOWN GAP rather than a design.** No
control was invented for it here; `docs/observations.md` 76 records it.

**Horizon lock — ECHO ONLY, and off by default.** *(Owner decision, 2026-08-19; the same question
as UI-6 and answered with it.)* Trackball orbit is the default everywhere and the ONLY option in
Explore, where free inspection is the point and the turntable was removed precisely because it could
not reach every angle. In Echo, which way is up is diagnostic rather than cosmetic, so the lock is
offered there: with it on, horizontal drag turns about **body/world `+Z` — superior** — and the
result is re-levelled after every step. Turning it on LEVELS what is on screen without moving where
the camera looks, and it stops three degrees short of the pole, where "up" has no answer.

*(Supersedes "the model's measured long axis", 2026-08-21.)* The lock used to hold
`meshes.orientation.up` carried through `canonical_pose`, and in authoring it could be REPOINTED by
saving an apical four-chamber, whose beam was taken as the long axis. Both are gone. The scene is
rendered in the patient/body frame — `+X` patient-left, `+Y` posterior, `+Z` superior — established
by a `body-context/v0` registration measured against a whole-body reference, so `Level` means one
thing on every pack and no imaging view can move it. A pack with no registration bound renders in
its own model space, where `Level` still holds `+Z`; that is honestly the model's `+Z` rather than a
claim about a patient. See `src/viewer/bodyFrame.ts` and `pipeline/body_context.py`.

**The reference chest — SCENE CONTEXT, off by default.** *(Added 2026-08-21.)* When a body
context supplies geometry, BodyParts3D thoracic structures (skin, ribs, sternum, thoracic spine,
lungs, diaphragm, clavicles) are drawn around the registered heart in body millimetres. It is a
REFERENCE COMPOSITE — one adult male's chest around somebody else's heart — and never a patient or
clinical ground truth.

**One chest per pack, and they are not the same chest.** *(Added 2026-08-22.)* A registration is a
fact about a PAIRING, so each bound pack has its own context and no context is shared.
`adult-reference-chest-bp3d` is the BodyParts3D thorax at its native size around `normal-rodero`.
`fitted-chest-bp3d-heart0102-chambers` is the same thorax scaled UNIFORMLY — one factor on all
three axes, baked into the chest geometry when the asset is built — until
`normal-vhl-heart0102-chambers` fills it at the cardiothoracic ratio BodyParts3D's own heart fills
its own thorax at. The scaling never reaches `model_to_body`, which stays rigid at scale exactly 1
so the HEART is never resized; `bodyContextV0.rigidProblem` refuses a scale there by name. A fitted
chest is still an adult male's, resized: its rib obliquity, intercostal spacing and costal cartilage
are the adult source's and are not age-correct, so a probe window indexed to an intercostal space on
one is approximate, and the descriptor says so.

The heart is the subject and the chest is scenery, and each of these is a rule:

- not pickable, not isolatable, and absent from the structure list;
- never beam-dimmed: the beam images the pack's echo volume, not the reference chest;
- never capped by the heart cutter, which is a tool for reading the heart;
- never labelled in Echo;
- never part of heart bounds, pivot, default framing or probe clearance. **Fit** is an explicit
  action and never becomes the default; `Reset view` returns to the heart's framing.

**There is no master Chest toggle** *(2026-08-23, with the approved UI design)*. Skin, skeleton and
lungs ARE the chest: if all three are off there is no chest, so a parent switch would be a fourth
state with no independent meaning — a control you have to explain. `Fit` and the row's own label dim
with the three children instead.

**All three start ON** *(owner decision, 2026-08-23, reversing the 2026-08-22 default)*. What the
app IS on first load is a whole upright chest with a heart in it, which is the thing a transducer is
placed against; making that opt-in meant the first screen was a heart floating in nothing. It is
still a composite rather than a patient, and the inspector's Pack tab and the context's own
descriptor say so.

**The NEUTRAL presentation rests facing the model from the front, on EVERY pack, and frames a chest
where there is one.** The rule above — `Fit` is explicit and never automatic — protects the framing
of a VIEW, and is unchanged: the moment a view is on screen the framing is the heart's and its
probe's. The neutral presentation is not a view of the heart, and framing it on the heart showed a
rib cage cropped at the panel edge.

The camera rests looking posteriorly and a little toward the patient's left, levelled. Eight of the
ten packs bind no `body-context`, so for those `modelToBody` is the identity and that direction is
the MODEL's own `+Y` rather than a measured posterior — a presentation default, not an anatomical
claim.

**It has ONE definition, in `src/viewer/neutralPresentation.ts`** *(2026-08-23)*, and both readers
read it: the screen the app opens on and `Reset view`. They are the same screen and used to agree
only because nobody had yet changed one of them — the direction was a local constant inside a
3500-line effect, and the chest framing was the same arithmetic written twice, once for this rest
and once for `Fit`. That module owns the camera — where it rests and how much it has to fit — and
deliberately not the rest of the default screen: which layers are drawn, whether the cut is on and
whether `Level` is on are per-control defaults a learner changes and a reset must not take back. It is the same footing `Level` already stands on, since `lockAxis` is scene `+Z` whether or
not a registration says it is superior. One assumption, made once, rather than a default screen that
only two packs get *(owner decision, 2026-08-23)*.

**The cut is ON for every pack.** `interaction.free_cut` says WHICH plane, not WHETHER to cut, and
only three packs author one — so keying the default on it opened six models closed. A pack that
authors none gets scene `+Z` through the pivot, which is a perfectly good plane, and the point of
the cut is to see inside.

**`Level` starts ON** *(owner decision, 2026-08-23)*, because upright is that screen's whole claim.
The reason it was off — the turntable could not reach every angle — was about an orbit CONSTRAINT
and does not apply: the lock holds one axis and leaves the rest of the sphere reachable. **The beam
dim starts OFF**: it marks the tissue a beam does not reach, and the app opens with no beam.

**How solid each layer is drawn is a MODEL SETTING** *(2026-08-23)*, not a viewer control: it is a
property of the thing rather than a statement about what is on screen. It is per layer now, where
only the skin had a control before. `chestContext.setGroupOpacity` sets a control's whole group to
one value, flattening the four-point differences `GROUP_STYLE` tunes between ribs, sternum, spine
and shoulder — a difference nobody can see at a quarter opaque, against one number a person can hold
in their head. It STARTS at 5% skin, 10% skeleton, 10% lungs *(owner decision, 2026-08-23)* rather
than at those tuned values, which were tuned for a chest that was opt-in and mostly looked at one
layer at a time; all three at once at that level is a fog.

**The one measurement the chest is allowed, and it is not clearance.** *(Added 2026-08-22.)* In the
AUTHORING build only, when a body context with a chest is bound, the viewer measures the distance
from the pose currently DRIVING the image — free or locked — to the skin, and when that exceeds the
contact tolerance it shows a plain badge naming the distance and saying the pose images nothing.
Same tolerance and same point-to-triangle distance as `scripts/check-probe-on-skin.ts`, from
`src/viewer/skinContact.ts`, so the badge and the gate cannot come to disagree.

This does not weaken the rule above. Probe CLEARANCE is how close a transducer may stand to TISSUE,
it is measured from heart geometry, and it stays that way. This is the opposite question — whether
the transducer is on the patient at all — and skin is the only surface that can answer it. Nothing
else changes: the sector is still drawn, the echo still renders, the pose is still saveable, and
the gate remains what stops an off-skin pose becoming a canon-family view in a pack. The badge is
authoring-only because an off-skin pose is a normal work-in-progress there and must never reach a
learner at all.

**A structure's id and its glTF node may differ, and the viewer resolves them.** *(Added
2026-08-22.)* `mesh_node` names the node a structure is drawn from; `id` is what everything else
calls it. They were equal in every pack until `normal-rodero`'s fourteen tagged regions were named,
which changed the ids and deliberately left the committed asset alone. The scene traversal maps node
name to structure id once, at the point the objects are built, so that the hidden set, the colours,
the hover label, the isolate and the caps all speak in ids and no consumer below that line has to
know the distinction exists.

Load failure leaves the heart and the echo fully working and says so on screen. Colour, opacity and
default visibility are provisional and freely reversible; they are display choices, not clinical
ones.

**Lighting is all-directional and does not live in the body frame.** *(Added 2026-08-22.)* A key
light fixed in body coordinates lit the anatomy from behind — `+Y` is posterior — so the rig is now
a hemisphere fill, a key carried by the CAMERA so the side turned toward the learner is the lit one
at every orientation, and six low-intensity axis fills so no surface is ever black. Which structure
looks bright must be a fact about where the learner is standing, never about which way the body
frame points. Intensity and colour are display choices; `docs/build_plan.md` carries the deferred
lighting panel.

*(Supersedes "familiar globe-viewer orbit feel is the reference", 2026-08-19.)* A globe has a fixed
axis and is never turned over; a heart read from underneath is neither, and reading that clause as a
turntable made some orientations unreachable — there was no drag that rolled the model, and near the
poles horizontal drag spun the picture in place instead of turning the object. **Drag now rotates
about the CAMERA's own axes**, so the model follows the hand at every orientation and local X and Y
between them reach the whole rotation group; roll comes out of a curved drag. What that gives up is
the guaranteed level horizon, and `Reset` is the way back to it. See `src/viewer/orbit.ts`.

**Direct manipulation, not modal selection.** *(Supersedes "explicit target selection", 2026-08-19.
The owner used the build and replaced the mechanism; the requirement it served is unchanged.)*

The requirement is that **a drag must never silently manipulate a different object**. That is met
positionally rather than by a mode: what a drag moves is decided by what is under the pointer, and
every movable object is drawn. A cut handle tips the plane, the probe's arrow scrubs the sweep,
anywhere else orbits the camera. There is no target selector, and no state a learner has to have
set before a drag does what they meant.

**Depth along the plane normal.** With the free cutter active, a visible arrow on the plane and
Shift-wheel translate it along plane-local `N`. **Wheel without the modifier always zooms** — no
exceptions. The arrow, wheel, depth/offset readout, and reset are views of one `s`.

**Rotation.** Four handles at the edge midpoints of the rendered rectangle, one per edge direction.
Rotation holds `s` constant while rotating `N` around the heart, and a gesture **freezes its start
normal and its pivot for the duration**, applying the drag's total offset, so the result does not
depend on the pointer's sampling rate and dragging back returns the plane.

The **grabbed handle follows the pointer**: a handle can only move perpendicular to its plane, so
the drag is measured along the screen projection of `N`, not along the handle's own direction. An
edge pair therefore gives two opposite controls rather than one doubled. Where the plane is nearly
face-on the handle has no screen direction to move in, and the gesture falls back to tipping the
edge the way a picture frame tips.

**Cutter modes — and WHICH ONE is not a choice.** *(Owner decision, 2026-08-23. Supersedes the
two-state `cutter-mode` chip, which superseded the two radios, which superseded the one-shot align
bridge of 2026-08-19.)* The cutter is always in one of two named modes, the name is on screen at all
times, and the mode is **derived from the top-level mode** rather than held:

- **Echo plane** — ECHO, with a view. The cutter continuously follows that view's imaging plane as
  the sweep scrubs. The rectangle is not drawn and the handles are neither rendered nor hittable:
  the plane is not the learner's to move, and the wedge already shows where it is. The depth arrow
  is absent, because in this mode there is no depth to choose.
- **Free** — EXPLORE, and Echo with no view selected. The cutter is the learner's, handles active,
  no relationship to any view claimed.

**The free plane is EXPLORE's**, and in Echo the `cutter-mode` chip does not appear at all. In Echo
the cut IS the imaging plane: that relationship is the whole reason the two panels sit beside each
other, and a control offering to break it was offering to make the picture beside the echo stop
being a picture of the echo. Echo with no view is not a third mode — it is the absence of the thing
Echo's cut follows, and the cutter is free there because there is no plane to follow.

Deriving it also closed a hole the held version had: `setMode` forced the cutter free on the way out
to Explore and nothing set it back on the way in, so Echo → Explore → Echo landed in Echo with a
free plane.

The NAME is still on screen in both modes, which `contracts/app-shell.md` rule 2 requires. In Echo
the readout beside `Cut` says `echo plane` where a depth would be, because in that mode there is no
depth to say; in Explore the chip states the one mode there is. Crossing between modes **adopts the
current plane**, so the transition is continuous rather than a jump. The echo panel does **not**
blank when the plane is free: the mode name carries the distinction, which beats teaching it by an
absence.

With no imaging view selected, the authoring presentation has no saved echo wedge. The probe,
beam, and Echo-plane relationship are absent; the cutter is Free and starts off, leaving the whole
heart visible. This neutral runtime state is not a `views[]` entry and does not alter the pack.

**Ghost cutaway.** The half the cutter removes is drawn back as a faint translucent shell, ON by
default and behind a toggle. It shares geometry with the anatomy and carries the reversed clipping
plane, so the two halves are complementary by construction. The kept half stays near-opaque, or the
ghost shows through it and blurs the one distinction it exists to draw.

**Touch (deferred).** Existing coarse-pointer behavior remains in
`src/viewer/pointerClass.ts` as prototype evidence, but phone gesture and affordance design are
paused. It does not constrain the active mouse/trackpad interface or gate platform/release work.
Pinch zoom, two-finger pan, target sizing, and real-device behavior must be reconsidered together
when the phone/touch workstream resumes.

## The saved echo wedge

A separate object with a separate data path. Built from `views[].probe`: anchor = `probe.origin`,
basis = `beam_axis`/`lateral_axis`, extent from `probe.fan`. One source of truth, so the wedge on the
model and the echo fan match **one-to-one**.

**THE PROBE'S CONTROLS ARE THE ECHO PANEL'S** *(owner decision, 2026-08-23, with the approved UI
design)*. Every probe axis changes the echo image, so the 3D view is the explanation and not the
target. The probe control pad that used to sit over the anatomy — 101 x 88 px of eleven 18-24 px
buttons — is gone, and with it the `Free probe` toggle. What replaced it lives on the echo panel and
is described in `contracts/echo-renderer.md`; what viewer-core still owns is the wedge those
controls move.

The relationship is unchanged and is what matters here. The wedge is driven by the sweep, and the
control that drives it is an INPUT rather than a second owner: inside the sweep's authored band the
pose is `frameAt(probe, sweep, t)` by construction, hard-clamped to [0, 1], so every pose reachable
without leaving the band is one the pack authored.

**Buttons and sliders, not a drag on the model.** A revision of this slice had a curved arrow under
the probe that scrubbed the sweep, and it is gone. Positioning a transducer is not a drag: the probe
turns about three of its OWN axes, a drag has two degrees of freedom and no way to say which it
meant, and even the one motion a drag can express unambiguously is better served by a control that
steps a known amount than by a gesture whose gain depends on where the camera is.

**Leaving the track is explicit, and it is a MOTION rather than a mode.** *(Owner decision,
2026-08-23; amends the 2026-08-19 decision that introduced the `Free probe` toggle, which itself
superseded "viewer-core exposes no learner-facing control that repositions a saved wedge".)* There
is no toggle: moving the probe past what the view authored withdraws the view's name, and moving it
back restores it. The axes are unchanged:

| Control | Axis | What is preserved |
| --- | --- | --- |
| fan (the edge slider) | the probe's lateral axis, or the sweep's own | the lateral axis; the plane sweeps through the heart |
| aim (the edge slider) | the elevation normal | **the imaging plane itself** — same plane, different part of it |
| roll (the tier) | the beam axis | the beam; the plane turns about it |
| lift (the tier) | translation along the beam | the orientation entirely |

Each rotation preserves exactly one axis of the frame, and those three invariants are what the tests
pin — "left and right maintain the same plane" is a claim about geometry, not about the code.

**Stand-off is the only translation, and it is bounded by tissue.** Sliding the probe ACROSS the
chest would claim a different acoustic window, which is authored content; sliding it along the beam
only changes how far the transducer stands off. It stops before the aperture reaches the model
surface — this substrate has no chest wall, so nothing else prevents imaging from inside a ventricle
— and before the sector is pulled clear of the heart. Both stops are measured as a clearance from
the surface, so they mean the same thing on every view.

**Recentre** — the middle of the cross — returns the probe to the saved track at the current sweep
position without locking it.

The unlock is paid for by labelling rather than by hiding: see `contracts/README.md` for what is
withdrawn and what is restored. Nothing about it can write to `views[]`, and locking again returns
the probe to `frameAt(probe, sweep, t)` exactly.

**Authoring selection has one explanatory transition, not two clocks.** Choosing any populated slot
immediately applies that view — the pack's own pose as well as a local working definition over it
*(corrected 2026-08-23; the band that replaced the droplist narrowed this to local slots only, so an
ordinary pack view snapped its probe, wedge and echo while the camera eased toward it, which is
precisely the two clocks this clause forbids)*. A second camera glide is never started over a
running pose glide: `glideTo` cancels what is in flight, and arriving one commit later it tore the
probe off the clock the camera was on. Camera orientation and the runtime pose share one elapsed-time
clock and easing curve, so the wedge, beam dim, echo-synced cutter, and echo image cannot drift from
one another. The aperture travels around the interaction centre rather than linearly through the
heart, and the beam follows interpolated endpoint aim points so it continues to face the anatomy.
Pointer or wheel camera input ends the animation, lands the chosen pose exactly, and leaves the
camera to the user; probe controls and all pose-saving controls are disabled while an intermediate
plane is visible. The authoring-only depth rocker changes only `fan.depth_cm`, never the aperture or
imaging plane. The authoring-only **Prevent auto-rotation** toggle removes the camera from automatic
saved-view transitions: the probe/cutter/echo transition continues while the current anatomy angle
stays exact. Manual orbit and the explicit camera controls remain available, and the toggle itself
never moves the heart. This path is flag-gated authoring UI, not the deferred learner rail.

*(Moved 2026-08-23, owner decision.)* It lives on the anatomy panel's **DISPLAY row, beside
`Level`**, and no longer on the authoring strip. It says which way the anatomy faces, which is the
same kind of statement `Level` makes, and it is not an authoring ACTION. It stays authoring-gated:
the camera move it suppresses is real in both builds, but the learner build is archived and
`check:authoring-absent` gates its label and its dataset out of that bundle by name.

It is labelled **`Hold`** and its full name is in the hint, the title and the accessible name. That
is a measurement, not a preference: the Display row has 60 px free in Echo, where the panel is half
the stage, and a checkbox chip reading `Prevent auto-rotation` is 166 px with its gap — it pushed
`Reset view` clean off the end of a row that clips. `docs/observations.md` 76 carries the numbers
and what would have to change to get the words back.

## Per-structure visibility, and ISOLATE as the gesture

*(Owner decision, 2026-08-19. `docs/observations.md` entries 24, 25 and 31 are the reasoning: two
of the best packs on the shelf could not be looked at at all.)*

**EXPLORE ONLY** *(owner decision, 2026-08-19)*. Echo is a claim about one saved probe pose
imaging a whole heart: the wedge, the beam dim and the echo raster are all statements about what the
beam crosses, and a learner who had isolated one coronary branch would be reading an echo of a heart
that is not the heart beside it. So in Echo the structure list does not render, nothing is hidden,
and no click handler is passed — the gesture does not exist there rather than being disabled. Since
2026-08-23 the inspector's Structures TAB is still there in Echo and says that sentence where the
list would have been, which going blank never did. The
state survives the trip: switching to Echo and back returns the learner to what they had isolated,
because the isolate is a statement about the model rather than about the mode.

**Isolate is primary; hide is the exception.** Hiding converges only when there is one thing in the
way — the KIT pericardium is exactly that case, and one action takes the lid off. Showing one of 86
structures by hiding 85 never converges, so "show me only this" is the gesture, and the number of
actions it takes does not depend on how many structures the pack has. `Show all` is the escape from
any state, and isolating what is already isolated is the same escape at the point of the mistake.

**Grouping comes from the PACK.** viewer-core reads `Structure.parent` and renders whatever tree it
finds — including none, which is a flat list and is what every pack here but two declares. There is
no anatomical vocabulary anywhere in `src/viewer/visibility.ts`: enumerating chambers or vessel
families in engine code would freeze one draft of anatomy into the build, the same reason
`docs/view_canon.md`'s view families are not enumerated there. A `parent` may name a GROUP — a
structure with no mesh — and hiding or isolating a group applies to its whole subtree.

**A click on the model isolates what is under it; a click on empty space shows everything.**
Direct manipulation, settled design decision 13: the list is the index and the model is the surface,
and a sidebar-only control would be the one part of this app that acted at a distance. A click is a
press that travelled four pixels or less and would otherwise have orbited — a press that grabbed a
cut handle was aiming at the handle. Hover PRE-HIGHLIGHTS what a click would take, under the same
rule the cut handles follow. The retained coarse-pointer prototype omits pre-highlight because
touch has no hover, but that behavior is not a current acceptance criterion.

Two limits, both known rather than designed. The raycast does not honour clipping planes, so with
the cutter on a click can reach a structure whose near half has been clipped away. And the structure
list is one flat scrolling tree with no collapse, which at BodyParts3D's depth of six is a lot of
indentation.

## The structure palette has THREE states

*(Owner decision, 2026-08-19. `docs/observations.md` entry 24 is the reasoning.)*
`structureColour` is the single place a surface, its stencil cap and the beam dim read colour from,
so this is one function with three branches:

1. **Named, and in `PALETTE`** — the palette's colour, unchanged. These carry meaning: left heart
   red, right heart blue.
2. **Identified, but not in `PALETTE`** — a DERIVED muted colour, deterministic from the structure
   id and therefore the same in every session on every machine. All 86 BodyParts3D parts are here:
   every one of them is identified, from the source's own concept map, and they simply do not share
   slugs with a palette keyed to the Rodero substrate. One grey for all 86 said something false
   about them.
3. **Not identified at all** — the neutral grey, and nothing else may use it. Grey means one thing —
   "we declined to identify this" — and it only means that while nothing else can say it. *(Updated
   2026-08-22: Rodero's tags 11 to 24 were the repository's only occupants of this state until an
   owner decision named all fourteen from the source's own element labels. Nothing is in state
   three now. The grey is unchanged and stays reserved, because what it communicates depends on
   being available for the next substrate that genuinely has something nobody has read — not on
   anything currently using it.)*

**The fourteen atrial inlets take their atrium's colour, in `PALETTE`, and share it deliberately.**
*(Added 2026-08-22.)* They are the seven openings of the atria — two venae cavae, four pulmonary
veins, the appendage — each present as an inlet and its border. Fourteen distinct colours do not
exist in this system and two searches established it: no salt in four thousand lifts the worst
derived sibling pair above 4.8 dE2000 against a bar of 7.5, and a constrained search of the palette
found room for two of the fourteen. So each takes its atrium's colour EXACTLY, no new colour value
enters `PALETTE`, and every tuned separation here is untouched. Two ids on one colour are zero apart
by construction and by intent, which is why `tests/unit/beamDim.test.ts` measures distinct colours
rather than ids. The colour says which atrium; the pointer says which vein.

The state comes from `Structure.identified` in the pack, never from whether the palette happens to
know the slug: those are different questions and conflating them is what produced state 2's problem.

**The derived band cannot claim a side.** Chroma 14–26 against the palette's 44–62, lightness held
mid-range, and the hue arcs within 28° of the palette's left-red and right-blue excluded outright —
desaturating alone is not enough, because a muted slate blue is still blue to a learner who has been
taught what blue means. Within what is left, sibling structures have to be tellable apart, and that
is MEASURED in dE2000 over the packs in the repository (`tests/unit/palette.test.ts`), not judged by
eye. The derivation is a pure function of the id and cannot see that two structures are siblings, so
it cannot guarantee separation; the salt is chosen to maximise the worst pair, which as shipped is
8.2 dE2000 against a just-noticeable difference of 2.3.

**None of the three states is translucent**, and that is deliberate rather than an omission — see
the rule below. The brief that asked for three states described state 3 as "grey and translucent,
exactly as now, it must not change"; as of `b3bce93` it is grey and OPAQUE, because near-opaque
translucency is a depth-ordering hazard that made structures pop in and out under orbit
(`docs/observations.md` entry 34). "It must not change" is the instruction that was followed.

## Blood pool is drawn, and is not capped

`Structure.blood_pool` marks a cast of the lumen rather than tissue. Two rules follow, and the second
one is not cosmetic.

- **It renders translucent and cool**, so a cast-shaped pack cannot be mistaken for a wall-shaped one.
- **It gets NO stencil cap at the cut plane.** A cast source models a chamber as a solid — BodyParts3D's
  left ventricular cavity is 98 mL of geometry — so capping it paints a solid disc across the opening
  and the chamber reads as filled. It is filled in the file and it is not filled in a heart. Leaving
  the cut face open is the honest rendering: the clip removes the near half of the cast and the
  learner looks into the chamber at the wall behind it. Tissue still caps, because tissue cut across
  really does present a face.

Nothing else about a blood-pool structure changes: it draws, it ghosts, it clips. The cap is the only
thing withheld.

**Blood pool is the ONLY thing drawn translucent.** A `transparent` material goes into three.js's
transparent pass, which sorts per object and never per triangle; with `DoubleSide` geometry that
makes a mesh's own far surface blend over its near one in an order that flips as the camera turns.
Unnamed structures were once drawn at 0.95 opacity as an "unidentified" hint, and on a pack where
every structure is unnamed that read as structures popping in and out of existence under orbit
(`docs/observations.md` entry 34). Near-opaque translucency buys nothing a viewer can see and costs
correct depth ordering: if a structure needs marking as unidentified, mark it in a hue or a hatch.

## The cine axis — keyframed geometry in Explore

A pack may carry `meshes.keyframes`: N whole meshes plus a phase axis or a frame rate. The viewer
plays them in **Explore only**, with a play/pause and a frame scrub.

- **It is not the sweep, and it does not share the sweep's control.** The sweep moves one probe over
  one static heart. The cine moves the heart and has no probe in it. One slider meaning both would
  change meaning under the learner as they switched modes.
- **Playback bounces unless the pack says its frames meet end to end.** `keyframes.loop` is a pack
  field, not an assumption: half a cycle played on a loop shows the heart snapping from end-systole
  back to end-diastole, a motion no heart makes, presented as though it had been recorded.
- **Frames swap geometry and nothing else.** Materials, ghosts, stencil caps and the camera framing
  all stay frame 0's, so the heart does not re-frame in the viewport for reasons that have nothing to
  do with the heart. Swapping a frame reaches three places for each structure — the mesh, its ghost,
  and its cap — because all three hold their own reference to the geometry they share.
- **Frames load behind a standing scene.** Frame 0 is `meshes.gltf` and is built, framed and
  interactive first; the cine control comes alive only when the rest have arrived. A frame that
  fails to load leaves a static model rather than a broken one.
- **The rate is not a physiological claim.** Where the pack states no `fps`, playback runs at a
  legibility default and the control says the source stated no rate.

Motion in the ECHO renderer is deliberately not this. `src/echo/shaders/scanPass.ts` is O(depth²)
per scanline and says a restructure comes first; a moving echo is a separate task with a real
performance design in front of it.

## The direction data flows

**Probe → cutter, never the reverse.** The Echo plane mode reads the imaging frame the wedge and the
echo are built from and writes the cutter; there is no path back. Moving the free cutter does not
synthesize or relabel an echo image — there is no code path from `{N, s}` into the echo renderer.

The one-shot **Align free cut to echo view** bridge this contract used to specify no longer exists;
the Echo plane mode replaces it, and is a live relationship rather than a copy that decays.

## Definition of done

Orbit/zoom around `C` with no polar clamp; positional drag dispatch with every movable object drawn;
infinite clipping with solid caps and an optional ghost of the removed half; two named cutter modes,
each derived from the top-level mode rather than chosen;
depth control synchronized across slider, wheel and readout; pointer-class handling in one place.
Works against the stub pack — viewer-core does not depend on the wave 1 model-pipeline slice.
Outstanding for the desktop platform: labels and measurement. Pinch zoom, two-finger pan, and
coarse-pointer interaction belong to the deferred phone/touch workstream.
