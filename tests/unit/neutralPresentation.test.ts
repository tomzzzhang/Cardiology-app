/**
 * The neutral presentation has ONE definition.
 *
 * The claim worth testing is not the numbers — they are a presentation choice
 * and may change — but the two properties that make the screen the app opens on
 * and the screen `Reset view` returns to the same screen: the camera faces the
 * model from the front, and it is levelled on the axis `Level` holds.
 *
 * The single-definition half cannot be asserted by calling anything; it is
 * asserted over the SOURCE, because "there is only one copy of this" is a claim
 * about the module graph rather than about any one call.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  NEUTRAL_FORWARD,
  frameDistance,
  neutralOrientation,
} from '../../src/viewer/neutralPresentation.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LEVEL_AXIS = new THREE.Vector3(0, 0, 1);

/** Where the camera sits, for a unit orbit radius about the origin. */
function eye(orientation: THREE.Quaternion): THREE.Vector3 {
  return new THREE.Vector3(0, 0, 1).applyQuaternion(orientation);
}

describe('the neutral presentation faces the patient from the front', () => {
  it('looks posteriorly — the camera stands in front of the model', () => {
    // +Y is posterior, so the camera is on the ANTERIOR side and looks along +Y.
    const forward = new THREE.Vector3(...NEUTRAL_FORWARD).normalize();
    expect(forward.y).toBeGreaterThan(0.9);
    expect(eye(neutralOrientation(LEVEL_AXIS)).y).toBeLessThan(0);
  });

  it('is turned toward the patient\'s left rather than dead-on frontal', () => {
    // Enough to give three translucent shells some depth, not so much that it
    // stops reading as a frontal view.
    const forward = new THREE.Vector3(...NEUTRAL_FORWARD).normalize();
    const degrees = Math.atan2(-forward.x, forward.y) * (180 / Math.PI);
    expect(degrees).toBeGreaterThan(10);
    expect(degrees).toBeLessThan(35);
  });

  it('is levelled: superior points up the screen', () => {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(neutralOrientation(LEVEL_AXIS));
    expect(up.dot(LEVEL_AXIS)).toBeGreaterThan(0.9);
  });

  it('refuses an up axis parallel to its own view direction rather than producing NaN', () => {
    const parallel = new THREE.Vector3(...NEUTRAL_FORWARD).normalize();
    expect(() => neutralOrientation(parallel)).toThrow(/parallel/);
  });
});

describe('framing a sphere', () => {
  it('pulls back further for a bigger subject, in proportion', () => {
    expect(frameDistance(200, 45)).toBeCloseTo(frameDistance(100, 45) * 2, 9);
  });

  it('pulls back further for a narrower field of view', () => {
    expect(frameDistance(100, 25)).toBeGreaterThan(frameDistance(100, 45));
  });

  it('deliberately crops the enclosing sphere rather than fitting it exactly', () => {
    /*
     * The margin is below 1, so the camera sits CLOSER than an exact fit and
     * the subject slightly overfills the panel. That is the point: the sphere
     * that encloses a chest is set by shoulder width, and framing it exactly
     * draws a small chest in a tall panel with air either side of it.
     *
     * Bounded on both ends, because the number this pins is a judgement about
     * how much is allowed off the edge — not an arbitrary constant.
     */
    const fov = 45;
    const exact = 100 / Math.sin((fov * Math.PI) / 360);
    expect(frameDistance(100, fov)).toBeLessThan(exact);
    expect(frameDistance(100, fov)).toBeGreaterThan(exact * 0.75);
  });
});

describe('there is one copy of it', () => {
  /*
   * The opening screen and `Reset view` both go through `restOrientation`, and
   * `restOrientation` goes through this module. What this guards is a third
   * copy appearing: the direction used to be a local constant in a 3500-line
   * effect, which is exactly where a second one gets written.
   */
  it('the viewer holds no direction constant of its own', () => {
    const viewer = readFileSync(join(repoRoot, 'src', 'viewer', 'PackViewer.tsx'), 'utf8');
    expect(viewer).not.toContain('NEUTRAL_FORWARD');
    expect(viewer).toContain('neutralOrientation(lockAxis)');
  });

  it('and the chest is framed by one formula, so Fit and the neutral screen agree', () => {
    const viewer = readFileSync(join(repoRoot, 'src', 'viewer', 'PackViewer.tsx'), 'utf8');
    expect(viewer.match(/frameDistance\(chestRadius, camera\.fov\)/g)).toHaveLength(2);
    expect(viewer).not.toMatch(/Math\.sin\(\(camera\.fov \* Math\.PI\) \/ 360\)/);
  });
});
