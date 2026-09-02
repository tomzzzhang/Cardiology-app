import * as THREE from 'three';
import { orientationLooking } from './orbit.ts';

/**
 * THE NEUTRAL PRESENTATION — one definition, and every reader reads it here.
 *
 * The app opens on it *(owner decision, 2026-08-23)* and `Reset view` returns
 * to it, so the two are the same screen by construction rather than by two
 * copies of the same numbers staying in step. They used to be two locals inside
 * the scene effect; the opening screen and the reset agreed only because nobody
 * had yet changed one of them.
 *
 * What this module owns is the CAMERA: where it rests and how much it has to
 * fit. It is deliberately not the whole default screen — which layers are
 * drawn, whether the cut is on, whether `Level` is on — because those are
 * per-control defaults that a learner changes and a reset must not take back.
 * `Reset view` is CAMERA ONLY *(owner decision, 2026-08-23)*.
 */

/**
 * The direction the neutral camera looks: the patient, from the front and a
 * little toward their left.
 *
 * The body frame is `+X` patient-left, `+Y` posterior, `+Z` superior, so a
 * camera looking POSTERIORLY stands in front of the patient. Dead-on frontal is
 * flat through three translucent shells, so it is turned about twenty degrees
 * toward the patient's left and lifted a little — which is also roughly where a
 * hand stands.
 *
 * **It is every pack's rest, not only the two that bind a `body-context`.**
 * With no registration `modelToBody` is the identity and this is the MODEL's
 * own `+Y` rather than a measured posterior — a presentation default and not an
 * anatomical claim, on exactly the footing `Level` already stands on.
 */
export const NEUTRAL_FORWARD: readonly [number, number, number] = [-0.36, 1, -0.1];

/**
 * How much of the panel the framed subject is allowed to fill.
 *
 * Shared with `Fit`, because framing the same chest twice by two formulas is
 * how the neutral screen and an explicit Fit come to disagree about the same
 * geometry. Sharing the arithmetic does not make Fit automatic: which radius is
 * handed in is the decision, and this only turns a radius into a distance.
 */
const FRAME_MARGIN = 0.85;

/** The orientation the neutral presentation rests at, levelled on the lock axis. */
export function neutralOrientation(lockAxis: THREE.Vector3): THREE.Quaternion {
  return orientationLooking(new THREE.Vector3(...NEUTRAL_FORWARD).normalize(), lockAxis);
}

/**
 * The distance at which a sphere of `radius` fills the viewport vertically.
 *
 * Vertical only, and that is the chest's case rather than an oversight: a chest
 * is tall and the stage panel is portrait at 1440 x 900, so the vertical angle
 * is the binding one. The heart's own framing considers both angles and lives
 * with the model bounds that produce it.
 */
export function frameDistance(radius: number, fovDeg: number): number {
  return (radius / Math.sin((fovDeg * Math.PI) / 360)) * FRAME_MARGIN;
}
