/**
 * What is under a point of the echo image: the structure the labelled volume
 * holds there.
 *
 * The renderer already knows. Every texel of the sector is a sample of the
 * pack's labelled volume, and the label is thrown away one line later when it is
 * turned into an echogenicity. This module walks the SAME path on the CPU, for
 * one screen point at a time, and stops at the label: screen -> sector polar
 * coordinates exactly as `displayPass.ts` maps them, sector -> model point
 * exactly as `scanPass.ts` casts its scanlines, model point -> voxel exactly as
 * `properties()` samples it (clamped to the grid, nearest voxel).
 *
 * It is pure and has no WebGL in it, so the name the pointer reports can be
 * tested against the volume without a browser, and so it cannot drift from the
 * image by reading back pixels that have been blurred, compressed and feathered.
 *
 * What it does NOT know: label 0 is "not tissue". The packs label walls, rings
 * and septa; a chamber's blood is the space those enclose and carries no label
 * of its own, so a point in a cavity answers `null`, not "left ventricle".
 */
import type { VolumeDescriptor } from './acoustics.ts';
import { BACKGROUND_LABEL } from './acoustics.ts';
import { samplePoint, type ImagingFrame, type Vec3 } from './probeFrame.ts';

/** The display shader maps full depth to this radius in its p-space. */
const FULL_DEPTH_RADIUS = 2;
/** The dead zone the display shader paints black at the sector's vertex. */
const DEAD_ZONE_RADIUS = 0.06;

export interface SectorPoint {
  /** Normalised lateral position across the fan, -1..1, 0 at its centre. */
  u: number;
  /** Depth from the transducer face, in mm. */
  depthMm: number;
}

type SectorFrame = Pick<ImagingFrame, 'halfAngleRad' | 'depthMm' | 'vertex' | 'flipLr'>;

/**
 * A point of the canvas -> where in the sector it is, or `null` outside it.
 *
 * `x` and `y` are fractions of the canvas, origin TOP-left, the way a pointer
 * event reports them. `aspect` is the canvas's width over its height.
 */
export function screenToSector(
  frame: SectorFrame, x: number, y: number, aspect: number,
): SectorPoint | null {
  if (!(aspect > 0) || !(frame.halfAngleRad > 0) || !(frame.depthMm > 0)) return null;
  let px = (x * 2 - 1) * aspect;
  // The shader's vUv.y is 0 at the BOTTOM of the panel; a pointer's is 0 at the top.
  let py = (1 - y) * 2 - 1;
  if (frame.flipLr) px = -px;
  if (frame.vertex !== 'down') py = -py;

  const axial = py + 1;
  const radius = Math.hypot(px, axial);
  const angle = Math.atan2(px, axial);
  if (Math.abs(angle) > frame.halfAngleRad) return null;
  if (radius > FULL_DEPTH_RADIUS || radius < DEAD_ZONE_RADIUS) return null;
  return {
    u: angle / frame.halfAngleRad,
    depthMm: (radius / FULL_DEPTH_RADIUS) * frame.depthMm,
  };
}

/** The label id the volume holds at a model-space point, clamped to the grid. */
export function labelAtModelPoint(
  descriptor: Pick<VolumeDescriptor, 'resolution' | 'meshToVolume'>,
  voxels: Uint8Array,
  point: Vec3,
): number {
  const m = descriptor.meshToVolume;
  const [width, height, depth] = descriptor.resolution;
  // Column-major 4x4, model space -> voxel space.
  const vx = m[0] * point[0] + m[4] * point[1] + m[8] * point[2] + m[12];
  const vy = m[1] * point[0] + m[5] * point[1] + m[9] * point[2] + m[13];
  const vz = m[2] * point[0] + m[6] * point[1] + m[10] * point[2] + m[14];
  const ix = Math.min(width - 1, Math.max(0, Math.floor(vx)));
  const iy = Math.min(height - 1, Math.max(0, Math.floor(vy)));
  const iz = Math.min(depth - 1, Math.max(0, Math.floor(vz)));
  // raw-u8 is x-fastest: offset = x + W * (y + H * z).
  return voxels[ix + width * (iy + height * iz)] ?? BACKGROUND_LABEL;
}

/** The label id under a point of the canvas, or `null` outside the sector. */
export function labelAtScreenPoint(
  frame: ImagingFrame,
  descriptor: Pick<VolumeDescriptor, 'resolution' | 'meshToVolume'>,
  voxels: Uint8Array,
  x: number,
  y: number,
  aspect: number,
): number | null {
  const sector = screenToSector(frame, x, y, aspect);
  if (!sector) return null;
  return labelAtModelPoint(descriptor, voxels, samplePoint(frame, sector.u, sector.depthMm));
}

/**
 * Paint the sector's labels into an RGBA buffer, one colour per label.
 *
 * `colours` is indexed by label id and holds packed 0xRRGGBB, or `undefined`
 * for a label that should stay clear — background always does. The buffer is
 * `width * height * 4` bytes, top row first, which is what `ImageData` wants.
 * Alpha is all or nothing: how strongly the tint reads over the grey image is
 * the caller's to decide, in one place, when it composites.
 */
export function paintLabelTint(
  frame: ImagingFrame,
  descriptor: Pick<VolumeDescriptor, 'resolution' | 'meshToVolume'>,
  voxels: Uint8Array,
  colours: ReadonlyArray<number | undefined>,
  width: number,
  height: number,
  out: Uint8ClampedArray,
): void {
  const aspect = width / Math.max(height, 1);
  out.fill(0);
  for (let row = 0; row < height; row += 1) {
    const y = (row + 0.5) / height;
    for (let column = 0; column < width; column += 1) {
      const label = labelAtScreenPoint(frame, descriptor, voxels, (column + 0.5) / width, y, aspect);
      if (label === null || label === BACKGROUND_LABEL) continue;
      const colour = colours[label];
      if (colour === undefined) continue;
      const at = (row * width + column) * 4;
      out[at] = (colour >> 16) & 0xff;
      out[at + 1] = (colour >> 8) & 0xff;
      out[at + 2] = colour & 0xff;
      out[at + 3] = 255;
    }
  }
}
