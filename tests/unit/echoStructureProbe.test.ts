import { describe, expect, it } from 'vitest';
import {
  labelAtModelPoint,
  labelAtScreenPoint,
  paintLabelTint,
  screenToSector,
} from '../../src/echo/structureProbe.ts';
import type { ImagingFrame } from '../../src/echo/probeFrame.ts';

const HALF = (40 * Math.PI) / 180;

/** A probe at the origin looking down +Y, fanning in X, 100 mm deep. */
const frame = (overrides: Partial<ImagingFrame> = {}): ImagingFrame => ({
  origin: [0, 0, 0],
  beam: [0, 1, 0],
  lateral: [1, 0, 0],
  normal: [0, 0, 1],
  halfAngleRad: HALF,
  depthMm: 100,
  focusMm: 60,
  vertex: 'down',
  flipLr: false,
  markerSide: 'right',
  ...overrides,
});

/** A 10^3 grid of 10 mm voxels covering x -50..50, y 0..100, z -50..50. */
const descriptor = {
  resolution: [10, 10, 10] as [number, number, number],
  meshToVolume: [0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 0.1, 0, 5, 0, 5, 1],
};

function volume(fill: (x: number, y: number, z: number) => number): Uint8Array {
  const voxels = new Uint8Array(1000);
  for (let z = 0; z < 10; z += 1) {
    for (let y = 0; y < 10; y += 1) {
      for (let x = 0; x < 10; x += 1) voxels[x + 10 * (y + 10 * z)] = fill(x, y, z);
    }
  }
  return voxels;
}

describe('echo structure probe', () => {
  it('maps the canvas centre line to the middle of the fan at half depth', () => {
    // Vertex down: the vertex is at the bottom edge, full depth at the top edge.
    const middle = screenToSector(frame(), 0.5, 0.5, 1);
    expect(middle?.u).toBeCloseTo(0, 9);
    expect(middle?.depthMm).toBeCloseTo(50, 9);
    expect(screenToSector(frame(), 0.5, 0.25, 1)?.depthMm).toBeCloseTo(75, 9);
  });

  it('honours vertex-up and the left-right flip the way the display shader does', () => {
    expect(screenToSector(frame({ vertex: 'up' }), 0.5, 0.25, 1)?.depthMm).toBeCloseTo(25, 9);
    const right = screenToSector(frame(), 0.6, 0.5, 1);
    const flipped = screenToSector(frame({ flipLr: true }), 0.6, 0.5, 1);
    expect(right!.u).toBeGreaterThan(0);
    expect(flipped!.u).toBeCloseTo(-right!.u, 9);
    expect(flipped!.depthMm).toBeCloseTo(right!.depthMm, 9);
  });

  it('answers null outside the fan, beyond full depth and in the dead zone', () => {
    expect(screenToSector(frame(), 0.02, 0.9, 1)).toBeNull();
    expect(screenToSector(frame(), 0.5, 0.999, 1)).toBeNull();
    // A wide canvas: the top corners lie beyond radius 2.
    expect(screenToSector(frame({ halfAngleRad: 1.2 }), 0.99, 0.01, 2)).toBeNull();
  });

  it('reads the voxel x-fastest and clamps to the grid', () => {
    const voxels = volume((x, y, z) => (x === 7 && y === 2 && z === 5 ? 9 : 0));
    // Model (25, 25, 5) -> voxel (7.5, 2.5, 5.5).
    expect(labelAtModelPoint(descriptor, voxels, [25, 25, 5])).toBe(9);
    expect(labelAtModelPoint(descriptor, voxels, [35, 25, 5])).toBe(0);
    const edge = volume((x) => (x === 9 ? 4 : 0));
    expect(labelAtModelPoint(descriptor, edge, [900, 50, 0])).toBe(4);
  });

  it('names the label under a screen point through the same frame the renderer casts', () => {
    // Depth 30..40 mm is label 3, everything else background.
    const voxels = volume((_x, y) => (y === 3 ? 3 : 0));
    // Centre line, depth 35 mm: radius 0.7 of 2, so 0.35 of the height above the bottom.
    expect(labelAtScreenPoint(frame(), descriptor, voxels, 0.5, 1 - 0.35, 1)).toBe(3);
    expect(labelAtScreenPoint(frame(), descriptor, voxels, 0.5, 1 - 0.55, 1)).toBe(0);
    expect(labelAtScreenPoint(frame(), descriptor, voxels, 0.02, 0.9, 1)).toBeNull();
  });

  it('paints only described, non-background labels, and leaves the rest clear', () => {
    const voxels = volume((_x, y) => (y === 3 ? 3 : y === 6 ? 6 : 0));
    const colours: (number | undefined)[] = [];
    colours[3] = 0xd94f4f;
    const out = new Uint8ClampedArray(20 * 20 * 4);
    paintLabelTint(frame(), descriptor, voxels, colours, 20, 20, out);
    const pixel = (column: number, row: number) => Array.from(out.slice((row * 20 + column) * 4, (row * 20 + column) * 4 + 4));
    // Row 13 centre is y = 0.675: depth 32.5 mm, label 3.
    expect(pixel(10, 13)).toEqual([0xd9, 0x4f, 0x4f, 255]);
    // Label 6 has no colour, background has none, outside the fan has none.
    expect(pixel(10, 7)[3]).toBe(0);
    expect(pixel(10, 10)[3]).toBe(0);
    expect(pixel(0, 19)[3]).toBe(0);
  });
});
