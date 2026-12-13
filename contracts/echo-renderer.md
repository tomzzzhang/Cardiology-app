# Contract: echo-renderer

**Last Updated:** 2026-08-23 09:05 EDT

**Owns:** `src/echo/**`
**Status:** implemented. Scan, separable PSF and display passes run over the labelled volume with
per-view tuning; every frame is labelled simulated. Outstanding: motion, secondary rays, and
`echo_tuning` authored per view rather than defaulted.
**Spec:** `docs/build_plan.md` v1.2 — "Simulated echo work item (echo-shader spec)".

## Responsibility

Render the simulated echo image for the **selected saved view or sweep position**, from the labelled
`echo_volume` and the view's probe pose. Review status does not change the rendering path.
When the authoring presentation has no selected imaging view, this component is not mounted: a
full-heart model-only state must not silently render `views[0]` under a hidden selection.

**And every axis that changes that image** *(owner decision, 2026-08-23, with the approved UI
design)*. The probe belongs to this panel, because every probe axis changes the echo and the 3D view
is the explanation rather than the target. The panel carries:

- two **edge sliders** on the image's own black margin — aim on the bottom edge, fan on the right —
  where the fan slider is the view's own SWEEP, in the sweep's own unit and whatever its mode, with
  the authored range drawn as a blue band and the saved pose as a green tick. Travel continues past
  the band, because a real hand is not stopped there, and the claim below is what withdraws when it
  does;
- four **tiers**, Roll, Lift, Range and Gain, each a name, a pair of buttons and a live number;
- **Recenter** at the right end of the tier row, never disabled;
- the **probe-head row** — the ladder `pipeline/acoustic_windows.py` already tries. Choosing a head
  sets the sector WIDTH, which is a field of the pose. The footprint is not applied: whether a head
  fits an interspace is measured against rib geometry by the pipeline and the runtime does not ask
  it. A pose whose sector matches no rung names no head rather than the nearest one, because naming
  it would be inventing a provenance record;
- the **Apex switch**, bottom-right of the image. A two-position switch rather than a Flip apex
  button, because a switch says where you are; its label goes amber off the pack's `display.vertex`.

**OFF THE PATIENT, NOTHING IS RENDERED** *(2026-08-23)*. When the pose driving the image is further
from the skin than the contact tolerance, the canvas is CLEARED rather than rendered and the panel
says the measured distance. Ultrasound does not cross an air gap: the volume's answer for that plane
is not an image of anything, and a dark plausible-looking one would be the one forbidden move —
rendering an arbitrary plane as though it were a picture of something — dressed as a different one.
The same rule `scripts/check-probe-on-skin.ts` gates a pack's stored views by, applied to what is
drawn.

**The sector has a DEAD ZONE at its vertex**, drawn black, 3% of the sector's depth. A display
convention and not a physical claim, though a real transducer has a near field it cannot resolve: at
the apex a handful of pixels carry the whole angular span and every one of them is the same sample.
It replaces a guard that existed only to keep the arctangent away from its own singularity, and it
still does that.

**The depth ruler takes the canvas's MEASURED aspect**, which is the same number the display shader
takes. It was a constant 4:3, which the stage stopped being when both panels' images were made to
end on the same line.

**Gain is a rendering choice and the panel must not imply otherwise.** It scales the pack's authored
`echo_tuning.gain`, which `compress()` already applies before the log compression. There is no
receiver here; what gain should mean on synthetic data is open and the control says so where it is
used.

## Approach (fixed)

Convolutional ray-tracing (COLE/CRT family) — scatterer map plus separable per-scanline PSF
convolution over a ray-cast — in WebGL2, single render pass, static frames in v1. Wave physics is
offline-only. GAN/diffusion is offline-polish-only.

**Offline, per pack (build step):** voxelize the labelled mesh into `echo_volume`; labels carry
echogenicity and attenuation.

**Runtime, per frame, per scanline in polar space:** ray-march from `probe.origin` through the
volume; accumulate Beer-Lambert attenuation (acoustic shadowing, distal dropout); per sample

```
echo = scatterer_amplitude(seeded) × PSF(depth, lateral)
                                   × specular(beam · normal at label boundaries)
     + boundary_reflection
```

The specular term **multiplies**; only `boundary_reflection` is added. This is the form
`docs/build_plan.md` specifies, and it is the binding one — an earlier revision of this contract
transcribed the specular term as an addition, which would have changed the model Wave 1b implements.

**Post:** TGC, log compression + dynamic range, polar→Cartesian scan-conversion LUT, sector mask,
subtle near-field clutter.

**Depth scale:** the panel overlays one pointer-inert dot per centimetre along the screen-right fan
edge. Dot positions are radial from the displayed sector vertex and come from the exact live
`ImagingFrame.depthMm` used to render that frame, so saved sweeps, free-probe depth edits, authoring
transitions, and Flip apex cannot leave the ruler behind. Zero and an exact distal boundary are
omitted. The scale is presentation chrome outside the WebGL raster: it does not change simulated
tissue pixels, follow `flip_lr`, or reuse the probe-notch `marker_side` convention. If a valid wide
sector extends beyond the 4:3 canvas, a dot moves to the inset screen-right crop boundary and its
axial coordinate is solved again on the same radial depth circle; screen clipping must not turn a
physical scale into a decorative vertical or x-clamped row.
An imported pose that would exceed the bounded marker budget draws no ruler and makes no depth-scale
accessibility claim; arbitrary finite schema input must not create an unbounded DOM workload.

## Inputs — and the boundary

```
views[i].probe        origin, beam_axis, lateral_axis, fan{angle_deg, depth_cm, focus_cm}, display
views[i].echo_tuning  per-view overrides (open bag of scalars in v0)
echo_volume           asset, format, resolution, mesh_to_volume, labels[], scatterer_seed
```

- The **fan geometry comes from the same `probe` the wedge uses.** The plane is derived, never stored
  twice, so wedge and echo cannot disagree.
- **The free anatomical cutter is not an input.** Moving it must not synthesize, relabel, or
  re-render an echo image. There is no code path from `{N, s}` into this module. This holds
  unchanged through the cutter's Echo plane mode, which reads the imaging frame and writes the
  cutter — the arrow of causation is probe → cutter.
- **A hand-turned probe renders, and is labelled.** *(Owner decision, 2026-08-19; amended
  2026-08-23, when the `Free probe` TOGGLE was deleted — movement withdraws the claim, not a
  toggle's state.)* When the learner moves the probe, this module renders the pose it is given,
  exactly as it renders any other. What changes is what the PANEL claims: the view's name and the
  claim beside it are withdrawn the moment the pose has actually left the saved track.
  Rendering an arbitrary plane under a saved view's name is the one thing forbidden — it is the
  failure the pack's refusal to author A3 and A4 exists to avoid.
- **An authoring view transition renders its live pose, and says what it is.** The camera, 3D wedge,
  echo-synced cutter, and echo frame consume the same eased runtime pose. During that short motion
  the panel withdraws both endpoint names and review flags and says `Transition — not a saved view`
  and `Unvetted intermediate plane — animation between saved views`. These frames are presentation
  only and the authoring store refuses to save them. Categorical display flags are not interpolated;
  the echo fades fully transparent, changes convention while invisible, then fades back in on the
  same clock. At exact landing the panel names the saved local or pack-authored working view rather
  than falsely calling it an arbitrary free probe.
- The scatterer field is **not shipped**: generate it at runtime from `scatterer_seed`,
  deterministically. Baking a scatterer channel stays a fallback if runtime generation is too costly
  on lower-end devices. Phone-specific performance is deferred, and no baked-channel field exists
  in schema v0.

## Perceptual priorities, in order

1. **Correct grey-level ordering with Rayleigh speckle.** Pericardium brightest (interface render if
   no geometry); calcified bright with shadowing; leaflets bright but view-dependent (specular);
   myocardium mid-grey textured; blood near-black. Speckle comes from PSF-convolved scatterers,
   **never additive Gaussian noise**.
2. **Attenuation artifacts** — shadowing and lateral-wall dropout via the `beam · normal` term.
3. **Sector-fan geometry, TGC, and pediatric display conventions** (per `docs/view_canon.md`).
   Pediatric probe feel: 5–12 MHz, shallow depth, focus ~4–5 cm.

## Honesty requirements

Every simulated frame is labelled **simulated**, with provenance one tap away. Stylized substrate
(shelled myocardium, sculpted leaflets, interface-only pericardium) stays flagged as stylized — the
renderer must not present it as sourced anatomy.

## Names and colours on the image

The panel can say what a point of the image is. `src/echo/structureProbe.ts` maps a canvas point
to the label the volume holds there, through the same geometry the display and scan passes use
(sector mapping, scanline direction, clamped nearest-voxel sampling), on the CPU and without
reading pixels back. Two things are built on it, both in `EchoPanel`:

- **A name under the pointer**: the structure's `display_label` and its 3D-panel colour.
- **`Colour`**: a switch on the image that tints each labelled structure with
  `structureColour()`, composited with `mix-blend-mode: color` so the luminance stays the
  renderer's. It is a teaching overlay and is off by default; a real echo is grey.

Both stand down when there is no view, when the transducer is off the patient, and during an
authoring transition. Label 0 has no name: a chamber's blood carries no label in the current
packs, so pointing at a cavity names nothing.

## Platform bar

The renderer accepts a valid saved or working pose, produces deterministic labelled output, keeps
the 3D wedge and echo frame on one geometry path, and exposes tuning without hardcoding a clinical
view. A later integration/release review decides whether a candidate content frame is
"learnable-from"; that verdict is not an acceptance criterion for renderer platform work.

## Upgrade path (must not require rearchitecture)

Keyframed motion as deformation-warped scatterers; secondary rays only if vetting flags missing
artifacts; WebGPU compute if budgets bottleneck; diffusion offline for reference stills only.

Implementation references, in order: Gao 2009 (COLE); Bürger 2013 (scatterer params, artifacts);
Amadou 2024 (labelled-volume cardiac blueprint); ImFusion patent US10565900B2 (hybrid architecture);
SlicerIGT/PLUS (mesh→scanline pattern); MUST/Field II for offline tuning only.
