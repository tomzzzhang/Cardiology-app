import { existsSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { UNPUBLISHED_PACKS, cataloguedPacks } from '../../src/packs/published.ts';

/**
 * Wave 0 visual-regression seed.
 *
 * Two layers, on purpose:
 *  1. deterministic assertions that hold on any platform (canvas present, not
 *     blank, stub pack validated) — these gate CI from the first run;
 *  2. a tolerance-based screenshot comparison, which becomes a real gate once
 *     Linux baselines are committed (see `playwright.config.ts`).
 *
 * `?freeze=1` stops the hello-world animation so frames are reproducible.
 */
test.beforeEach(async ({ page }) => {
  /*
   * Sixty seconds, for every test in this file.
   *
   * The default screen draws a whole reference chest — three translucent shells
   * — as well as the heart and its per-structure stencil cap pass, on every
   * frame, since 2026-08-23. Under headless software GL with several workers
   * running, that is enough to cross a 30 s budget on whichever test happens to
   * be unlucky; five different ones flaked across four runs and every one of
   * them passed in isolation. Sprinkling `test.slow()` where it lands is
   * chasing the symptom — the whole file got heavier, so the whole file gets
   * the room. `test.slow()` stays on the handful that were already slow, and
   * still triples this.
   */
  test.setTimeout(60_000);
  await page.goto('?freeze=1');
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });
  /*
   * `ready` is the HEART. The reference chest is loaded behind it, deliberately
   * — the heart is framed and interactive before the scenery arrives — and when
   * it lands into the neutral presentation it reframes the camera and redraws.
   *
   * Every test below that samples pixels has to be after that, or it races the
   * second draw and compares a background-coloured first frame against a real
   * one. Two tests flaked exactly that way. The default pack always binds a
   * context, so this always resolves; `failed` is the honest other outcome and
   * settles the scene just as well.
   */
  await expect(page.getByTestId('anatomy-viewer'))
    .toHaveAttribute('data-chest', /^(loaded|failed)$/, { timeout: 30_000 });
});

/**
 * The structure count, read only once it is actually a count.
 *
 * `Number(await getAttribute(...))` on an attribute that is not set yet returns
 * `Number(null)` — which is `0`, not `NaN`. Every assertion built on it then
 * waits for `data-drawn-structures` to become `"0"`, which it never does, and
 * the test fails on a timeout that looks like a rendering bug and is really a
 * read that happened one frame too early. `a drag orbits and does not isolate
 * anything` failed exactly once this way under parallel workers and passed in
 * isolation and on a clean re-run, so the mechanism was never captured; this
 * removes the dependency rather than claiming the diagnosis.
 *
 * Waiting on the attribute matching a positive integer is what makes it safe:
 * the wait cannot succeed on an unset attribute, so the value that comes back
 * is always a real one.
 */
async function structureCount(page: Page): Promise<number> {
  const viewer = page.getByTestId('anatomy-viewer');
  await expect(viewer).toHaveAttribute('data-structure-count', /^[1-9][0-9]*$/);
  return Number(await viewer.getAttribute('data-structure-count'));
}

/**
 * Enter Explore and wait until the viewer says it is actually there.
 *
 * Clicking the control and waiting for the panel proves React re-rendered. It
 * does not prove the SCENE has switched, and the tests below then drag on that
 * scene and count what it drew.
 */
async function enterExplore(page: Page): Promise<void> {
  await page.getByTestId('mode-explore').click();
  /*
   * Fifteen seconds, not the default five. Switching mode re-frames the camera
   * and redraws a 24-structure scene with a stencil cap pass per structure and
   * three translucent chest shells; under headless software GL with the suite
   * running in parallel, the React flush and the frame that publishes the new
   * mode landed past five seconds once in a five-test run and passed alone.
   */
  await expect(page.getByTestId('anatomy-viewer'))
    .toHaveAttribute('data-viewer-mode', 'explore', { timeout: 15_000 });
  // The structure list is a tab of the inspector since 2026-08-23, and the
  // inspector opens on `View`. Nothing below can see the list until it is the
  // tab that is showing.
  await openInspector(page, 'structures');
  await expect(page.getByTestId('structure-panel')).toBeVisible();
}

/**
 * Set a two-state chip, and assert it took.
 *
 * Every toggle on the shelf is a `role="switch"` CHIP since 2026-08-23 — a chip
 * that is on, rather than a chip wrapping a 12 px checkbox — so `check()` and
 * `uncheck()`, which want an input element, no longer apply to any of them.
 * Idempotent the way `check()` was: it presses only when the state is not
 * already the one asked for.
 */
async function setToggle(page: Page, testId: string, on: boolean): Promise<void> {
  const control = page.getByTestId(testId);
  if (await control.getAttribute('aria-checked') !== String(on)) await control.click();
  await expect(control, testId).toHaveAttribute('aria-checked', String(on));
}

/** What a two-state chip says it is — the attribute a screen reader reads. */
function expectToggle(page: Page, testId: string, on: boolean) {
  return expect(page.getByTestId(testId), testId).toHaveAttribute('aria-checked', String(on));
}

/**
 * Get to the FREE cut plane, which since 2026-08-23 means: go to Explore.
 *
 * There is no cutter-mode control any more. The two radios became a two-state
 * chip, and the chip became nothing: the free plane is Explore's and in Echo the
 * cut is always the imaging plane *(owner decision, 2026-08-23)*. So "choose
 * Free" is "leave Echo", and the assertion that it worked is the viewer's own
 * published mode rather than a control's state.
 */
async function freeCutter(page: Page): Promise<void> {
  await enterExplore(page);
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-cutter-mode', 'free');
}

/** Show one inspector tab, opening the inspector first if it is on its rail. */
async function openInspector(page: Page, tab: 'structures' | 'view' | 'pack'): Promise<void> {
  if (await page.getByTestId('inspector-grip').count() > 0) {
    await page.getByTestId('inspector-grip').click();
  }
  await page.getByTestId(`inspector-tab-${tab}`).click();
}

/* -------------------------------------------------------------------------- */
/* the fan edge slider, which is the sweep                                     */
/* -------------------------------------------------------------------------- */

/**
 * Where the fan slider sits, in the track's own unit.
 *
 * The sweep scrubber was an `<input type=range>` beside the image and is now an
 * edge slider ON it (`UI_DESIGN.2026-08-23` section 4), so `inputValue()` has
 * nothing to read. The value is published as `aria-valuenow`, which is both the
 * accessible value and the one this suite asserts on — a test seam that is also
 * the thing a screen reader announces cannot quietly stop being true.
 */
async function fanValue(page: Page): Promise<number> {
  const raw = await page.getByTestId('probe-fan-slider').getAttribute('aria-valuenow');
  return Number(raw);
}

/** Put the fan slider at a fraction of its travel, by pointer, as a hand would. */
async function setFan(page: Page, fraction: number): Promise<void> {
  const box = await page.getByTestId('probe-fan-slider').boundingBox();
  if (!box) throw new Error('the fan slider is not on screen');
  // The track runs bottom-to-top, so 0 is the bottom of the box.
  const y = box.y + box.height * (1 - fraction);
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.up();
}

/** One keyboard step of the fan slider, which is what a hospital desktop has. */
async function stepFan(page: Page, direction: 'up' | 'down', times = 1): Promise<void> {
  const slider = page.getByTestId('probe-fan-slider');
  await slider.focus();
  for (let press = 0; press < times; press += 1) {
    await slider.press(direction === 'up' ? 'ArrowUp' : 'ArrowDown');
  }
}

test('renders a non-blank WebGL canvas', async ({ page }) => {
  const canvas = page.locator('.anatomy canvas');
  await expect(canvas).toBeVisible();

  const distinctColours = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.anatomy canvas');
    if (!canvas) return 0;
    const scratch = document.createElement('canvas');
    scratch.width = 64;
    scratch.height = 64;
    const context = scratch.getContext('2d');
    if (!context) return 0;
    context.drawImage(canvas, 0, 0, 64, 64);
    const { data } = context.getImageData(0, 0, 64, 64);
    const seen = new Set<string>();
    for (let i = 0; i < data.length; i += 4) {
      seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    }
    return seen.size;
  });

  // A blank or failed context yields a single flat colour.
  expect(distinctColours).toBeGreaterThan(8);
});

test('loads and validates the stub content pack', async ({ page }) => {
  // The shell now defaults to the real Rodero pack, so the stub is requested
  // explicitly. Keeping a stub-backed assertion is deliberate: it is the only
  // pack whose contents are fixed by this repository, so it is the only one
  // that can pin loader behaviour without depending on ingest output.
  await page.goto('?freeze=1&pack=stub');
  await expect(page.getByTestId('app-shell'))
    .toHaveAttribute('data-pack-status', 'ok', { timeout: 15_000 });
  await openInspector(page, 'pack');
  const facts = page.getByTestId('pack-facts');
  await expect(facts).toContainText('Synthetic stub pack');
  await expect(facts).toContainText('validated');
  await expect(page.getByTestId('pack-error')).toHaveCount(0);
});

test('renders the simulated echo over the real labelled volume', async ({ page }) => {
  const panel = page.getByTestId('echo-panel');
  await expect(panel).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });

  // The "simulated" label is a contract requirement (contracts/echo-renderer.md
  // "Honesty requirements"), not decoration. It must be on screen with the image.
  // The standing safeguard: simulated echo is labelled simulated. The word is
  // in the caption unconditionally, the full sentence is in the top bar, and
  // the attribution is with the licence in the inspector's Pack tab. All three
  // have to be reachable and the first two have to be on screen without one.
  await expect(page.getByTestId('echo-simulated')).toHaveText('simulated');
  await expect(page.getByTestId('non-diagnostic-notice'))
    .toContainText('not for diagnostic use');
  await expect(page.getByTestId('echo-claim')).toContainText('draft');
  await openInspector(page, 'pack');
  await expect(page.getByTestId('echo-simulated-note'))
    .toContainText('not a recording of a patient');
  await expect(page.getByTestId('echo-provenance')).toContainText('CC-BY-4.0');
  // The CC BY attribution is a licence obligation, so it is beside the licence.
  await expect(page.getByTestId('echo-provenance')).toContainText('Rodero');

  // The sector must contain real grey-level STRUCTURE. A renderer that
  // saturated to a flat white fan — which an earlier revision did — would pass
  // any "canvas is not blank" check, so this asserts a spread of mid-greys
  // rather than merely more than one colour.
  const greys = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="echo-canvas"]');
    if (!canvas) return null;
    const scratch = document.createElement('canvas');
    scratch.width = 128;
    scratch.height = 128;
    const context = scratch.getContext('2d');
    if (!context) return null;
    context.drawImage(canvas, 0, 0, 128, 128);
    const { data } = context.getImageData(0, 0, 128, 128);
    let dark = 0;
    let mid = 0;
    let bright = 0;
    for (let i = 0; i < data.length; i += 4) {
      const value = data[i];
      if (value < 24) dark += 1;
      else if (value > 232) bright += 1;
      else mid += 1;
    }
    return { dark, mid, bright, total: data.length / 4 };
  });

  expect(greys).not.toBeNull();
  // Blood and the region outside the sector are dark; tissue is mid-grey.
  expect(greys!.dark).toBeGreaterThan(greys!.total * 0.2);
  expect(greys!.mid).toBeGreaterThan(greys!.total * 0.05);
});

test('calibrates the echo with one-centimetre depth dots on the screen-right fan edge', async ({ page }) => {
  await expect(page.getByTestId('echo-panel')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });

  const scale = page.getByTestId('echo-depth-markers');
  await expect(scale).toBeVisible();
  await expect(scale).toHaveAttribute('data-interval-mm', '10');
  await expect(page.getByTestId('echo-canvas')).toHaveAttribute(
    'aria-label',
    /Depth scale: one dot per centimetre; full depth [\d.]+ centimetres\./,
  );

  const result = await scale.evaluate((element) => {
    const stage = element.parentElement?.getBoundingClientRect();
    const depthMm = Number(element.getAttribute('data-depth-mm'));
    const markers = [...element.querySelectorAll<HTMLElement>('.echo__depth-marker')].map(
      (marker) => {
        const rect = marker.getBoundingClientRect();
        return {
          depthMm: Number(marker.dataset.depthMm),
          left: Number.parseFloat(marker.style.left),
          top: Number.parseFloat(marker.style.top),
          box: {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          },
          background: getComputedStyle(marker).backgroundColor,
        };
      },
    );
    return {
      depthMm,
      markerCount: Number(element.getAttribute('data-marker-count')),
      stage: stage && {
        left: stage.left,
        right: stage.right,
        top: stage.top,
        bottom: stage.bottom,
      },
      markers,
    };
  });

  // Integer centimetres strictly inside the live depth: never the vertex, and
  // never a half-clipped dot on an exact distal boundary.
  let expectedCount = 0;
  for (let depthMm = 10; depthMm < result.depthMm - 1e-9; depthMm += 10) {
    expectedCount += 1;
  }
  expect(result.markerCount).toBe(expectedCount);
  expect(result.markers).toHaveLength(expectedCount);
  expect(result.markers.map((marker) => marker.depthMm)).toEqual(
    result.markers.map((_marker, index) => (index + 1) * 10),
  );

  // Assert rendered CSS geometry, not merely inline coordinates. Every dot is
  // an actual visible 3 px square and its whole box stays inside the stage.
  expect(result.stage).not.toBeNull();
  for (const marker of result.markers) {
    expect(marker.box.width).toBeCloseTo(3, 3);
    expect(marker.box.height).toBeCloseTo(3, 3);
    expect(marker.background).not.toBe('rgba(0, 0, 0, 0)');
    expect(marker.box.left).toBeGreaterThanOrEqual(result.stage!.left - 0.01);
    expect(marker.box.right).toBeLessThanOrEqual(result.stage!.right + 0.01);
    expect(marker.box.top).toBeGreaterThanOrEqual(result.stage!.top - 0.01);
    expect(marker.box.bottom).toBeLessThanOrEqual(result.stage!.bottom + 0.01);
  }

  /*
   * The default B1 presentation is vertex-down, so a radial screen-right ruler
   * travels UP as depth increases, always.
   *
   * It travels OUT only while the fan's own edge is on screen. The stage is
   * `flex-grow` since 2026-08-23 rather than a fixed 4:3 box, and at 1440 x 900
   * it is portrait — an 80 degree sector runs off the sides well before full
   * depth. `echoDepthMarkers` pins x at the crop boundary there and recomputes
   * the axial coordinate from the SAME depth circle, which is why the dot stays
   * on its own depth rather than merely being clamped. So: `left` never goes
   * backwards, and once a dot is pinned every deeper one is pinned too.
   */
  let pinned = false;
  for (let index = 1; index < result.markers.length; index += 1) {
    const previous = result.markers[index - 1];
    const marker = result.markers[index];
    expect(marker.top).toBeLessThan(previous.top);
    expect(marker.left).toBeGreaterThanOrEqual(previous.left - 1e-9);
    if (pinned) expect(marker.left).toBeCloseTo(previous.left, 6);
    else if (Math.abs(marker.left - previous.left) < 1e-9) pinned = true;
    else expect(marker.left).toBeGreaterThan(previous.left);
  }
});

test('renders the sector vertex-down, the paediatric default for family B', async ({ page }) => {
  /*
   * `docs/view_canon.md` makes vertex-DOWN the paediatric convention for the
   * subcostal and apical families — transducer mark at the BOTTOM of the image,
   * the fan opening upward — and the shipped apical four-chamber declares it.
   * The renderer honoured the flag backwards and drew the deployed view
   * vertex-up, which no assertion here could see: every check on this canvas
   * was about grey levels, and a vertically mirrored sector has exactly the
   * same ones.
   *
   * So the assertion is about SHAPE. A sector is narrow at its vertex and wide
   * at full depth, so the extent of lit pixels across the panel grows away from
   * the vertex. Measuring that near the top and near the bottom says which way
   * up the fan is, independently of what is inside it.
   */
  await expect(page.getByTestId('echo-panel')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });

  const width = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="echo-canvas"]');
    if (!canvas) return null;
    const size = 128;
    const scratch = document.createElement('canvas');
    scratch.width = size;
    scratch.height = size;
    const context = scratch.getContext('2d');
    if (!context) return null;
    context.drawImage(canvas, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);

    // Horizontal extent of lit pixels on one row, in columns.
    const litSpan = (row: number) => {
      let first = -1;
      let last = -1;
      for (let column = 0; column < size; column += 1) {
        if (data[(row * size + column) * 4] > 16) {
          if (first < 0) first = column;
          last = column;
        }
      }
      return first < 0 ? 0 : last - first + 1;
    };

    // Averaged over a band, so one speckle-free row cannot decide it.
    const band = (from: number, to: number) => {
      let total = 0;
      for (let row = from; row < to; row += 1) total += litSpan(row);
      return total / (to - from);
    };

    return { top: band(4, 20), bottom: band(size - 20, size - 4) };
  });

  expect(width).not.toBeNull();
  // Vertex at the bottom: the fan is wide at the top and pinched at the bottom.
  expect(width!.top).toBeGreaterThan(width!.bottom * 1.5);
});

test('the orbit is not clamped at the poles', async ({ page }) => {
  // Two long drags, each forcing many full redraws of a 24-structure scene with
  // a stencil cap pass per structure. Under headless software GL that exceeds
  // the default budget when the suite runs several workers at once.
  test.slow();
  /*
   * The model has to turn all the way over: a subcostal view is read from
   * underneath, and comparing an apex-up display against an apex-down one means
   * getting the model into both. Pitch used to be clamped to +-1.5 radians
   * because the camera's `up` was pinned to (0, 1, 0), which has no basis
   * looking straight down and inverts past it.
   *
   * A clamp is invisible to any single-frame check, so this drags in two equal
   * stages and compares. Under the clamp the second stage would move the camera
   * barely at all — it was already against the stop — and the two frames would
   * be near-identical. It also asserts the far frame is not blank, which is
   * what a degenerate `lookAt` at the pole produces.
   */
  const canvas = page.locator('.anatomy canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();

  const snapshot = () => page.evaluate(() => {
    const element = document.querySelector<HTMLCanvasElement>('.anatomy canvas');
    if (!element) return null;
    const scratch = document.createElement('canvas');
    scratch.width = 48;
    scratch.height = 48;
    const context = scratch.getContext('2d');
    if (!context) return null;
    context.drawImage(element, 0, 0, 48, 48);
    return [...context.getImageData(0, 0, 48, 48).data];
  });

  // Radians per pixel is 0.008, so 250 px is about 2 radians. Starting from the
  // reset pose, ONE stage already carries pitch past where the old clamp stood,
  // which is what makes the second stage decisive: unclamped it keeps turning,
  // clamped it cannot move at all and the two frames are identical.
  const dragBy = async (pixels: number) => {
    const centre = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();
    for (let step = 1; step <= 10; step += 1) {
      await page.mouse.move(centre.x, centre.y + (pixels * step) / 10);
    }
    await page.mouse.up();
    // The viewer draws on demand via rAF; give it a frame to land.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  };

  /*
   * With the horizon LOCKED — the default since 2026-08-23 — the camera cannot
   * go over the pole, and refusing to is the whole purpose of the lock. This
   * test is about the unlocked trackball, which is what Explore always uses and
   * what Echo uses with `Level` off.
   */
  await setToggle(page, 'horizon-lock', false);
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-horizon-lock', 'off');

  await dragBy(250);
  const nearPole = await snapshot();
  await dragBy(250);
  const pastPole = await snapshot();

  expect(nearPole).not.toBeNull();
  expect(pastPole).not.toBeNull();

  const differing = nearPole!.filter((value, index) => Math.abs(value - pastPole![index]) > 8);
  expect(differing.length).toBeGreaterThan(nearPole!.length * 0.05);

  // Not a blank frame: a degenerate camera at the pole renders nothing.
  const lit = pastPole!.filter((_value, index) => index % 4 === 0 && pastPole![index] > 40);
  expect(lit.length).toBeGreaterThan(20);
});

test('"Match echo" turns the model to the echo plane, and moves nothing else', async ({ page }) => {
  /*
   * The button exists to make one relationship visible: the echo image is a
   * slice of this model, taken on this plane. So it has to turn the model to
   * face that plane — and it has to do that WITHOUT touching the wedge, the
   * selected view or any pack data. `contracts/README.md`: the free cutter and
   * the saved wedge may coincide visually and never merge.
   *
   * Both halves are asserted here, because "camera only" is exactly the kind of
   * claim that decays quietly.
   */
  await expect(page.getByTestId('echo-panel')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });

  const sample = (selector: string) => page.evaluate((query) => {
    const canvas = document.querySelector<HTMLCanvasElement>(query);
    if (!canvas) return null;
    const scratch = document.createElement('canvas');
    scratch.width = 48;
    scratch.height = 48;
    const context = scratch.getContext('2d');
    if (!context) return null;
    context.drawImage(canvas, 0, 0, 48, 48);
    return [...context.getImageData(0, 0, 48, 48).data];
  }, selector);

  const differing = (a: number[], b: number[]) =>
    a.filter((value, index) => Math.abs(value - b[index]) > 8).length;

  const anatomyBefore = await sample('.anatomy canvas');
  const echoBefore = await sample('[data-testid="echo-canvas"]');
  const scrubBefore = await fanValue(page);
  const cutBefore = await page.getByTestId('cut-readout').textContent();

  /*
   * The transition is animated, and that is NOT asserted here — it is asserted
   * in tests/unit/orbit.test.ts, over the easing curve and the glide step.
   *
   * Two attempts to assert it from the browser both measured the machine rather
   * than the code. Headless Chromium falls back to software GL and draws this
   * scene, with a stencil cap pass per structure, at a few frames per second:
   * counting distinct frames cannot separate a 700 ms animation from a cut, and
   * polling for the in-flight flag cannot see it either, because the flag is set
   * and cleared inside a single long frame with no gap for a poll to land in.
   *
   * What this test is for is the part a unit test cannot reach: that the button
   * moves the camera and moves NOTHING else.
   */
  await page.getByTestId('match-echo').click();
  await expect(page.getByTestId('anatomy-viewer'))
    .not.toHaveAttribute('data-camera-glide', 'true', { timeout: 10_000 });

  const anatomyAfter = await sample('.anatomy canvas');
  const echoAfter = await sample('[data-testid="echo-canvas"]');

  expect(anatomyBefore).not.toBeNull();
  // The camera really moved.
  expect(differing(anatomyBefore!, anatomyAfter!)).toBeGreaterThan(anatomyBefore!.length * 0.05);

  // CAMERA ONLY: the echo image, the sweep position and the cutter are untouched.
  expect(differing(echoBefore!, echoAfter!)).toBe(0);
  expect(await fanValue(page)).toBe(scrubBefore);
  expect(await page.getByTestId('cut-readout').textContent()).toBe(cutBefore);
});

/* --------------------------------------------------------------------------
   Direct manipulation: what a drag moves is what is under the pointer
   -------------------------------------------------------------------------- */

/**
 * The affordances publish their own screen positions on the viewer's host
 * element. That is a deliberate test seam: hit testing against guessed pixel
 * coordinates would be a parallel implementation. These are the same numbers
 * the real dispatch uses. The desktop suite is active; the retained phone
 * project exercises the coarse branch only when run manually.
 */
async function handlePositions(page: import('@playwright/test').Page) {
  const raw = await page.getByTestId('anatomy-viewer').getAttribute('data-cut-handles');
  return raw === null ? [] : (JSON.parse(raw) as { id: string; x: number; y: number }[]);
}

/**
 * The positions are published on the next drawn frame, and the viewer draws on
 * demand — so a read straight after a click can land before the frame that
 * would have answered it. Polled rather than slept on: under headless software
 * GL a redraw of this scene is hundreds of milliseconds and any fixed wait is
 * either flaky or wasteful.
 */
async function waitForHandles(page: import('@playwright/test').Page) {
  await expect
    .poll(async () => (await handlePositions(page)).length, { timeout: 15_000 })
    .toBe(4);
  return handlePositions(page);
}

async function panelOrigin(page: import('@playwright/test').Page) {
  const box = await page.locator('.anatomy canvas').boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function dragFrom(
  page: import('@playwright/test').Page, from: { x: number; y: number }, dx: number, dy: number,
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(from.x + (dx * step) / 6, from.y + (dy * step) / 6);
  }
  await page.mouse.up();
  // The viewer draws on demand via rAF; give it a frame to land.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
}

/**
 * A point in the panel that is not on a cut handle.
 *
 * Picked by measuring rather than assumed, because the cut rectangle is
 * deliberately larger than the model — a sheet of glass passed through the
 * heart — so its handles can sit anywhere along the panel's edges depending on
 * how the plane is turned. The probe control pad is excluded by construction:
 * the candidates below stay clear of the bottom-right corner it occupies.
 */
async function emptySpot(page: import('@playwright/test').Page) {
  const box = await panelOrigin(page);
  const avoid = await handlePositions(page);
  const candidates = [
    { x: box.width * 0.5, y: box.height * 0.5 },
    { x: box.width * 0.12, y: box.height * 0.12 },
    { x: box.width * 0.88, y: box.height * 0.12 },
    { x: box.width * 0.12, y: box.height * 0.88 },
    { x: box.width * 0.5, y: box.height * 0.12 },
    { x: box.width * 0.12, y: box.height * 0.5 },
  ];
  const clearance = (point: { x: number; y: number }) =>
    avoid.reduce((least, item) => Math.min(least, Math.hypot(item.x - point.x, item.y - point.y)),
      Infinity);
  const best = candidates.reduce((a, b) => (clearance(a) >= clearance(b) ? a : b));
  expect(clearance(best), 'somewhere in the panel is not an affordance').toBeGreaterThan(45);
  return { x: box.x + best.x, y: box.y + best.y };
}

function sampleCanvas(page: import('@playwright/test').Page, selector: string) {
  return page.evaluate((query) => {
    const element = document.querySelector<HTMLCanvasElement>(query);
    const scratch = document.createElement('canvas');
    scratch.width = 40;
    scratch.height = 40;
    const context = scratch.getContext('2d');
    if (!element || !context) return null;
    context.drawImage(element, 0, 0, 40, 40);
    return [...context.getImageData(0, 0, 40, 40).data];
  }, selector);
}

const changed = (a: number[], b: number[]) =>
  a.filter((value, index) => Math.abs(value - b[index]) > 8).length;

test('a drag moves what is under the pointer, and nothing else', async ({ page }) => {
  // Several drags, each forcing full redraws of a 24-structure scene with a
  // stencil cap pass per structure. Under headless software GL that is slow
  // enough to exceed the default budget when the suite runs at full width.
  test.slow();
  /*
   * The interaction model this replaced was explicit target selection: a
   * radiogroup naming heart / cut / echo, read by the drag. It is gone. What a
   * drag moves is now decided POSITIONALLY, by what is under the pointer, and
   * the negative claim — that a drag does not silently move anything else — is
   * the part worth testing.
   */
  await expect(page.getByTestId('drag-target')).toHaveCount(0);

  /*
   * ECHO FIRST, where the plane is not the learner's at all: the cut IS the
   * imaging plane, so there are no handles to grab and a drag on the anatomy
   * has exactly one thing it can mean.
   */
  expect(await handlePositions(page)).toHaveLength(0);
  const scrubBefore = await fanValue(page);
  const beforeOrbitInEcho = await sampleCanvas(page, '.anatomy canvas');
  await dragFrom(page, await emptySpot(page), 140, 70);
  expect(changed(beforeOrbitInEcho!, (await sampleCanvas(page, '.anatomy canvas'))!))
    .toBeGreaterThan(beforeOrbitInEcho!.length * 0.05);
  // The sweep is the probe's and the drag was the camera's.
  expect(await fanValue(page)).toBe(scrubBefore);

  // The free plane is EXPLORE's since 2026-08-23, so that is where the handles
  // and the two-object question live.
  await freeCutter(page);
  const handles = await waitForHandles(page);

  const box = await panelOrigin(page);
  const depthBefore = await page.getByTestId('cut-readout').textContent();

  // A handle: the plane turns while its depth `s` stays exactly where it was.
  const beforeCut = await sampleCanvas(page, '.anatomy canvas');
  await dragFrom(page, { x: box.x + handles[0].x, y: box.y + handles[0].y }, 120, 60);
  expect(await page.getByTestId('cut-readout').textContent()).toBe(depthBefore);
  expect(changed(beforeCut!, (await sampleCanvas(page, '.anatomy canvas'))!))
    .toBeGreaterThan(beforeCut!.length * 0.02);

  // Empty panel: the camera turns, and the plane it turns around does not.
  const empty = await emptySpot(page);
  const beforeCamera = await sampleCanvas(page, '.anatomy canvas');
  const depthBeforeOrbit = await page.getByTestId('cut-readout').textContent();
  await dragFrom(page, empty, 140, 70);
  expect(changed(beforeCamera!, (await sampleCanvas(page, '.anatomy canvas'))!))
    .toBeGreaterThan(beforeCamera!.length * 0.05);
  expect(await page.getByTestId('cut-readout').textContent()).toBe(depthBeforeOrbit);
});

test('the fan edge slider is the sweep, and writes nothing else', async ({ page }) => {
  test.slow();
  /*
   * The probe control pad is gone (`UI_DESIGN.2026-08-23` section 4): every
   * probe axis changes the echo image, so the controls belong to the echo panel
   * and not to a 101 x 88 px overlay on the anatomy. The fan axis is an edge
   * slider riding the image's own black margin, and INSIDE the authored band it
   * is the sweep — the pose stays exactly `poseAt(probe, sweep, t)`, which is
   * what lets the panel keep the view's name.
   *
   * The arithmetic is pinned in tests/unit/probeControl.test.ts. What this adds
   * is the end-to-end half, and the negative claim: moving the sweep writes `t`
   * and nothing else.
   */
  await expect(page.getByTestId('echo-panel')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });
  await expect(page.getByTestId('anatomy-viewer')).not.toHaveAttribute('data-tilt-arrow', /.*/);

  // The pad and its eleven buttons are gone, and so is the Free probe toggle
  // it existed alongside.
  for (const control of [
    'probe-pad', 'probe-free', 'probe-fan-up', 'probe-fan-down',
    'probe-aim-left', 'probe-aim-right', 'probe-roll-cw', 'probe-roll-ccw',
    'probe-closer', 'probe-further', 'probe-restore-slot', 'echo-scrub',
  ]) {
    await expect(page.getByTestId(control), control).toHaveCount(0);
  }

  const viewName = await page.getByTestId('echo-view-name').textContent();
  const depthBefore = await page.getByTestId('cut-readout').textContent();
  const start = await fanValue(page);

  // The track carries four numbers and only one of them is the value: the ends,
  // the authored band, the saved pose, and where the probe is now.
  const slider = page.getByTestId('probe-fan-slider');
  const min = Number(await slider.getAttribute('aria-valuemin'));
  const max = Number(await slider.getAttribute('aria-valuemax'));
  expect(min).toBeLessThan(start);
  expect(max).toBeGreaterThan(start);
  await expect(page.getByTestId('probe-fan-slider-band')).toBeVisible();
  await expect(page.getByTestId('probe-fan-slider-saved')).toBeVisible();

  await stepFan(page, 'up');
  const forward = await fanValue(page);
  expect(forward).toBeGreaterThan(start);

  // The opposite direction returns it exactly. A stepped control that does not
  // reverse walks the probe every time a learner overshoots and corrects.
  await stepFan(page, 'down');
  expect(await fanValue(page)).toBeCloseTo(start, 6);

  /*
   * Hard-clamped at both ends: no wrap, however far the hand goes. Driven to
   * each end by pointer and then pushed past it by key, which is the cheap way
   * to reach the boundary — four hundred key presses through a WebGL redraw
   * each is a minute and a half of nothing.
   */
  for (const [fraction, direction] of [[1, 'up'], [0, 'down']] as const) {
    await setFan(page, fraction);
    await stepFan(page, direction, 4);
    const value = await fanValue(page);
    expect(value).toBeGreaterThanOrEqual(min);
    expect(value).toBeLessThanOrEqual(max);
  }

  // Back inside the band, and the view's own claim comes back with the pose:
  // the name, the draft flag, and a cutter that never moved.
  await page.getByTestId('probe-recentre').click();
  await expect(page.getByTestId('echo-view-name')).toHaveText(viewName!);
  await expect(page.getByTestId('echo-claim')).toContainText('draft');
  expect(await page.getByTestId('cut-readout').textContent()).toBe(depthBefore);
});

test('the sweep keeps the view, and leaving the band withdraws it', async ({ page }) => {
  test.slow();
  /*
   * The band is the range the pack AUTHORED and the travel continues past it,
   * because a real hand is not stopped there. What must not happen is the panel
   * going on calling an out-of-band plane by the view's name.
   */
  await expect(page.getByTestId('echo-panel')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });
  const viewName = await page.getByTestId('echo-view-name').textContent();

  // Inside the band: still the view, on its own track.
  await setFan(page, 0.5);
  await expect(page.getByTestId('echo-view-name')).toHaveText(viewName!);
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-probe-lock', 'onTrack');

  // Past the end of it: the same motion, and the claim goes.
  await setFan(page, 1);
  await expect(page.getByTestId('echo-view-name')).toContainText('not a saved view');
  await expect(page.getByTestId('echo-claim')).toContainText('no longer the saved view');
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-probe-lock', 'free');

  // Recenter is never disabled, and it puts the view back exactly.
  await expect(page.getByTestId('probe-recentre')).toBeEnabled();
  await page.getByTestId('probe-recentre').click();
  await expect(page.getByTestId('echo-view-name')).toHaveText(viewName!);
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-probe-lock', 'onTrack');
});

test('the echo-synced cutter follows the sweep, and the view is identical after', async ({ page }) => {
  test.slow();
  /*
   * The one-shot "Align cut to echo view" bridge is gone; the cutter has a
   * named MODE instead. `contracts/README.md` still holds: data flows
   * probe -> cutter and never the reverse, so the whole point of this test is
   * the negative half — the view's name, its sweep value and its draft flag are
   * identical before and after every kind of cutter interaction there now is.
   */
  /*
   * And in Echo there is no cutter-mode control at all *(owner decision,
   * 2026-08-23)*: the cut IS the imaging plane and nothing offers to change
   * that. The NAME is still on screen — the readout says so below.
   */
  await expect(page.getByTestId('cutter-mode')).toHaveCount(0);
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-cutter-mode', 'echo');
  // Echo-synced: the plane is not the learner's, so there is nothing to grab.
  expect(await handlePositions(page)).toHaveLength(0);

  const viewName = await page.locator('.echo__header strong').textContent();
  const sweepBefore = await fanValue(page);

  // Following, not aligned once: scrubbing moves the cut plane with the sweep.
  const beforeScrub = await sampleCanvas(page, '.anatomy canvas');
  await setFan(page, 0.32);
  await page.waitForTimeout(500);
  expect(changed(beforeScrub!, (await sampleCanvas(page, '.anatomy canvas'))!))
    .toBeGreaterThan(beforeScrub!.length * 0.02);
  await page.getByTestId('probe-recentre').click();
  await page.waitForTimeout(500);

  /*
   * In this mode the cut IS the imaging plane, so there is no depth to choose:
   * the readout names the plane instead of a number, and the depth arrow that
   * would move it is not drawn, because the plane is not the learner's here.
   */
  await expect(page.getByTestId('cut-readout')).toContainText('echo plane');

  // The Cut checkbox stays live in both modes: turning the cut off to see the
  // whole heart WITH the fan on it is a thing worth being able to do.
  await expect(page.getByTestId('cut-enabled')).toBeEnabled();

  /*
   * LEAVING and COMING BACK. Explore adopts the current plane rather than
   * jumping to some other one, so the cut through the anatomy is continuous;
   * what appears is the rectangle and its handles, because there the plane is a
   * separate object the learner can take hold of.
   *
   * The return trip is the half that used to be broken. `setMode` forced the
   * cutter free on the way out to Explore and nothing put it back on the way
   * in, so Echo → Explore → Echo landed in Echo with a free plane — the exact
   * state the ruling says cannot exist. The mode is derived now, so it cannot.
   */
  await freeCutter(page);
  expect(await waitForHandles(page)).toHaveLength(4);
  await expect(page.getByTestId('cutter-mode')).toHaveText('Free plane');
  await expect(page.getByTestId('cut-readout')).not.toContainText('echo plane');

  await page.getByTestId('mode-echo').click();
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-viewer-mode', 'echo');
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-cutter-mode', 'echo');
  await expect(page.getByTestId('cutter-mode')).toHaveCount(0);
  await expect(page.getByTestId('cut-readout')).toContainText('echo plane');
  await expect.poll(async () => (await handlePositions(page)).length).toBe(0);

  // The echo panel is where it was, and did not blank on the trip.
  await expect(page.getByTestId('echo-panel')).toHaveAttribute('data-status', 'ready');
  await expect(page.getByTestId('echo-canvas')).toBeVisible();

  // And through all of it, the saved view is untouched.
  await expect(page.locator('.echo__header strong')).toHaveText(viewName!);
  expect(await fanValue(page)).toBeCloseTo(sweepBefore, 6);
  await expect(page.getByTestId('echo-claim')).toContainText('draft');
});

test('the affordances are present and hittable for the active pointer class', async ({ page }, testInfo) => {
  test.slow();
  /*
   * Normal CI and release runs select the desktop project. The coarse branch is
   * retained for the explicit manual phone harness and is not a current gate.
   */
  const expected = testInfo.project.name === 'phone-portrait' ? 'coarse' : 'fine';
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-pointer-class', expected);

  // The probe's tier buttons are buttons, so they are hittable by construction
  // — but they have to be BIG ENOUGH, and that is a rule the CSS carries rather
  // than the code. `UI_DESIGN.2026-08-23` section 1 fixes it at 28 px. Measured
  // in ECHO, which is the only mode that has a probe.
  const cell = await page.getByTestId('probe-roll-up').boundingBox();
  expect(cell).not.toBeNull();
  const minimum = testInfo.project.name === 'phone-portrait' ? 28 : 26;
  expect(Math.min(cell!.width, cell!.height)).toBeGreaterThanOrEqual(minimum);

  // The cut handles are Explore's, because the free plane is.
  await freeCutter(page);
  const handles = await waitForHandles(page);
  expect(handles).toHaveLength(4);

  // Hittable, not merely published: a drag that starts on one really turns the
  // plane, and really does not move its depth.
  const box = await panelOrigin(page);
  const depthBefore = await page.getByTestId('cut-readout').textContent();
  const before = await sampleCanvas(page, '.anatomy canvas');
  await dragFrom(page, { x: box.x + handles[0].x, y: box.y + handles[0].y }, 110, 55);
  expect(changed(before!, (await sampleCanvas(page, '.anatomy canvas'))!))
    .toBeGreaterThan(before!.length * 0.02);
  expect(await page.getByTestId('cut-readout').textContent()).toBe(depthBefore);
});

test('the wheel zooms without a modifier, in every mode', async ({ page }) => {
  test.slow();
  /*
   * "A wheel that sometimes does something else is a bug, not a mode." So this
   * checks it in both top-level modes rather than once in the default
   * configuration where a regression would hide — and those are now the two
   * cutter modes as well, since which plane the cut follows is which mode you
   * are in *(owner decision, 2026-08-23)*.
   */
  const wheelChangesTheView = async (label: string) => {
    // Measured per call: the anatomy panel is half the stage in Echo and the
    // whole of it in Explore, so a centre captured in one mode is not the
    // centre in the other.
    const box = await panelOrigin(page);
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const before = await sampleCanvas(page, '.anatomy canvas');
    const depth = await page.getByTestId('cut-readout').textContent();
    await page.mouse.move(centre.x, centre.y);
    // Several notches: one step is deliberately small, because a wheel that
    // crosses the whole useful range of distances in three notches cannot be
    // used to look at something slightly closer.
    for (let notch = 0; notch < 6; notch += 1) await page.mouse.wheel(0, -120);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    expect(changed(before!, (await sampleCanvas(page, '.anatomy canvas'))!), label)
      .toBeGreaterThan(before!.length * 0.02);
    // Zoom, not depth: the modifier-free wheel must never move the cutter.
    expect(await page.getByTestId('cut-readout').textContent(), label).toBe(depth);
  };

  await wheelChangesTheView('echo mode, cut on the imaging plane');
  await freeCutter(page);
  await wheelChangesTheView('explore mode, free plane');
});

test('every axis withdraws the view\'s claim, and Recenter restores it', async ({ page }) => {
  test.slow();
  /*
   * The probe is normally pinned to its view: every reachable pose is
   * `frameAt(probe, sweep, t)`, and that constraint is what lets the echo panel
   * put a view's name on an image. Moving it off that track is an explicit
   * owner decision (2026-08-19), and it is paid for by LABELLING rather than by
   * hiding.
   *
   * **The Free probe toggle is gone** (owner decision, 2026-08-23): movement
   * withdraws the claim, not a toggle's state. So there is no state in which
   * the probe is "unlocked but unmoved", and the assertions are simply that
   * every axis really does retract the claim and that the way back really does
   * restore it.
   */
  await expect(page.getByTestId('echo-panel')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });
  const viewName = await page.getByTestId('echo-view-name').textContent();
  const scrubBefore = await fanValue(page);

  // Each of these is a real motion off the saved track, and each one is enough
  // on its own. `Lift` is the only one that can be at a stop, so it is checked
  // for reachability rather than assumed.
  const echoBefore = await sampleCanvas(page, '[data-testid="echo-canvas"]');
  for (const control of ['probe-roll-up', 'probe-range-up']) {
    await page.getByTestId(control).click();
  }
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-probe-lock', 'free');
  await expect(page.getByTestId('echo-view-name')).toContainText('not a saved view');
  await expect(page.getByTestId('echo-claim')).toContainText('no longer the saved view');

  // The image really did move: a free plane that rendered the saved one would
  // be the worst of both.
  await page.waitForTimeout(600);
  expect(changed(echoBefore!, (await sampleCanvas(page, '[data-testid="echo-canvas"]'))!))
    .toBeGreaterThan(echoBefore!.length * 0.05);

  /*
   * Recenter: back onto the saved track. The pose is REPLACED rather than
   * merged, so the view comes back exactly — same name, same claim, same sweep
   * position — and it is never disabled, because the way back has to be
   * reachable from every state including the ones the other controls refuse.
   */
  await expect(page.getByTestId('probe-recentre')).toBeEnabled();
  await page.getByTestId('probe-recentre').click();
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-probe-lock', 'onTrack');
  await expect(page.getByTestId('echo-view-name')).toHaveText(viewName!);
  await expect(page.getByTestId('echo-claim')).toContainText('draft');
  expect(await fanValue(page)).toBeCloseTo(scrubBefore, 6);

  // Choosing a different probe head changes the SECTOR WIDTH, which is a field
  // of the pose, so it withdraws the claim too — and the head row says which
  // head is on screen, which the app could not say at all before.
  await page.getByTestId('probe-head-neo-45').click();
  await expect(page.getByTestId('probe-head-neo-45')).toHaveClass(/chip--on/);
  await expect(page.getByTestId('echo-view-name')).toContainText('not a saved view');
  await page.getByTestId('probe-recentre').click();
  await expect(page.getByTestId('echo-view-name')).toHaveText(viewName!);
});

/* --------------------------------------------------------------------------
   Explore: the app is a heart-model explorer as well as an echo trainer
   -------------------------------------------------------------------------- */

test('Explore drops the probe entirely, and keeps the notice', async ({ page }) => {
  // Switch modes rather than reloading: `beforeEach` has already loaded the
  // pack, and a second full load of a WebGL scene per test is what pushed this
  // file past the 30 s timeout under parallel workers.
  await enterExplore(page);

  // Everything that belongs to the probe is absent, not merely hidden.
  await expect(page.getByTestId('echo-panel')).toHaveCount(0);
  await expect(page.getByTestId('probe-free')).toHaveCount(0);
  await expect(page.getByTestId('probe-pad')).toHaveCount(0);
  await expect(page.getByTestId('probe-fan-slider')).toHaveCount(0);
  await expect(page.getByTestId('probe-aim-slider')).toHaveCount(0);

  /*
   * Beam, Level and Match echo have no meaning without a probe, so they keep
   * their place in the Display row and DIM rather than leaving. A control that
   * disappears is a control the learner has to re-find when it comes back, and
   * `UI_DESIGN.2026-08-23` section 1 forbids a conditional control sharing a
   * wrap line with an unconditional one.
   */
  await expect(page.getByTestId('beam-dim')).toBeDisabled();
  await expect(page.getByTestId('match-echo')).toBeDisabled();
  await expect(page.getByTestId('horizon-lock')).toBeDisabled();

  // There is no probe to sync to, so the cutter is forced free — and says so.
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-cutter-mode', 'free');
  await expect(page.getByTestId('cutter-mode')).toHaveAttribute('data-mode', 'free');

  // The non-diagnostic notice is NOT behind a mode. `contracts/app-shell.md`
  // rule 4: simulated labelling and the notice are always present.
  await expect(page.getByTestId('non-diagnostic-notice'))
    .toContainText('not for diagnostic use');

  // The cutter still works here — this is the mode for inspecting the model.
  await setToggle(page, 'cut-enabled', true);
  expect(await waitForHandles(page)).toHaveLength(4);
});

/**
 * The view band is REFUSED in Explore, and says why on every control.
 *
 * Explore is the heart on its own, with no probe, so there is no view for a
 * chip to open. Pressing one used to raise the imaging presentation over a mode
 * that draws no probe — a selector claiming a view that nothing on screen shows.
 *
 * Refused rather than removed, and stated rather than merely inert: the band
 * keeps its space and dims, the same shape `contracts/app-shell.md` rule 8 gives
 * Echo on an EXPLORE-ONLY pack and the same reason the Display row's Beam, Level
 * and Match echo dim instead of leaving.
 */
test('the view band is refused in Explore, with the reason on it', async ({ page }) => {
  const band = page.getByTestId('view-band');
  const chip = page.locator('[data-testid^="view-chip-"]').first();
  const familyTab = page.locator('[data-testid^="view-family-"]').first();

  // In Echo it is a live selector.
  await expect(band).toHaveAttribute('data-refused', 'no');
  await expect(chip).toBeEnabled();

  await enterExplore(page);

  await expect(band).toBeVisible();
  await expect(band).toHaveAttribute('data-refused', 'yes');
  await expect(chip).toBeDisabled();
  await expect(familyTab).toBeDisabled();
  // The reason, on the control rather than left to be inferred from a row that
  // has quietly stopped responding.
  await expect(chip).toHaveAttribute('title', /Explore has no probe/);
  // And the row's own label dims with it, the way the Body row's does.
  await expect(band.locator('.viewband__gut')).toHaveClass(/gut--off/);

  // Pressing one changes nothing at all.
  const before = await page.getByTestId('anatomy-viewer').getAttribute('data-probe');
  await chip.click({ force: true });
  await page.waitForTimeout(400);
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-probe', before ?? '');
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-viewer-mode', 'explore');

  // Back in Echo it is a selector again.
  await page.getByTestId('mode-echo').click();
  await expect(page.getByTestId('anatomy-viewer'))
    .toHaveAttribute('data-viewer-mode', 'echo', { timeout: 15_000 });
  await expect(band).toHaveAttribute('data-refused', 'no');
  await expect(chip).toBeEnabled();
});

test('Echo is the default on a cold link, and the mode round-trips through the URL', async ({ page }) => {
  /*
   * `contracts/app-shell.md`: a link encodes what is on screen. Explore is a
   * first-class mode, so an Explore link has to be shareable — and the default
   * with no param has to stay Echo, so the open-link-to-an-oriented-view path
   * is unchanged for someone arriving cold.
   */
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-viewer-mode', 'echo');
  await expect(page.getByTestId('echo-panel')).toHaveCount(1);
  expect(new URL(page.url()).searchParams.get('mode')).toBeNull();

  await page.getByTestId('mode-explore').click();
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-viewer-mode', 'explore');
  expect(new URL(page.url()).searchParams.get('mode')).toBe('explore');

  await page.getByTestId('mode-echo').click();
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-viewer-mode', 'echo');
  expect(new URL(page.url()).searchParams.get('mode')).toBeNull();
});

test('scrubbing the sweep changes the image', async ({ page }) => {
  await expect(page.getByTestId('echo-panel')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });

  const sample = () =>
    page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="echo-canvas"]');
      const scratch = document.createElement('canvas');
      scratch.width = 48;
      scratch.height = 48;
      const context = scratch.getContext('2d')!;
      context.drawImage(canvas!, 0, 0, 48, 48);
      return [...context.getImageData(0, 0, 48, 48).data].filter((_, i) => i % 4 === 0);
    });

  const before = await sample();
  await setFan(page, 1);
  await page.waitForTimeout(500);
  const after = await sample();

  // The sweep drives a real change in probe pose, so the image must move. If
  // these matched, poseAt() would be returning the same pose for every scrub
  // position and the scrubber would be decorative.
  const changed = before.reduce((count, value, i) => count + (value === after[i] ? 0 : 1), 0);
  expect(changed).toBeGreaterThan(before.length * 0.1);
});

test('the wedge and the echo move together on one scrub value', async ({ page }) => {
  // The one-to-one match is structural — both read the same ImagingFrame — but
  // it is worth an end-to-end assertion, because a regression that gave either
  // panel its own scrub state would still render two plausible pictures.
  const sample = (selector: string) =>
    page.evaluate((sel) => {
      const canvas = document.querySelector<HTMLCanvasElement>(sel);
      const scratch = document.createElement('canvas');
      scratch.width = 40;
      scratch.height = 40;
      const context = scratch.getContext('2d')!;
      context.drawImage(canvas!, 0, 0, 40, 40);
      return [...context.getImageData(0, 0, 40, 40).data].filter((_, i) => i % 4 === 0);
    }, selector);

  const changed = (before: number[], after: number[]) =>
    before.reduce((count, value, i) => count + (value === after[i] ? 0 : 1), 0) / before.length;

  await setFan(page, 0);
  await page.waitForTimeout(600);
  const anatomyStart = await sample('.anatomy canvas');
  const echoStart = await sample('[data-testid="echo-canvas"]');

  await setFan(page, 1);
  await page.waitForTimeout(600);
  const anatomyEnd = await sample('.anatomy canvas');
  const echoEnd = await sample('[data-testid="echo-canvas"]');

  // One scrubber moved BOTH: the wedge in the scene and the echo image.
  expect(changed(anatomyStart, anatomyEnd)).toBeGreaterThan(0.02);
  expect(changed(echoStart, echoEnd)).toBeGreaterThan(0.1);
});

/**
 * `contracts/viewer-core.md`: "Cut faces render **solid**, via stencil-buffer
 * caps. A hollow cut is a bug, not a style."
 *
 * The discriminator is exact colour. Cap quads are unlit `MeshBasicMaterial`
 * in the structure's palette colour, so an interior cap pixel lands on that
 * value exactly. Every anatomy surface is `MeshStandardMaterial` under two
 * lights and cannot produce it except by coincidence at a single shading angle.
 * If clipping opened the model but the stencil pass drew nothing — which is the
 * failure mode when the WebGL context is created without a stencil buffer —
 * the cut region shows the lit interior of the far wall and this count is zero.
 *
 * The beam highlight is switched off first: it multiplies the cap colour
 * everywhere the beam does not reach, which would defeat an exact-match test
 * for reasons that have nothing to do with whether the cap is solid.
 */
test('the cut renders solid caps, not a hollow shell', async ({ page }) => {
  // Forty wheel events, each forcing a full redraw with a stencil cap pass per
  // structure. Slow under headless software GL when the suite runs in parallel.
  test.slow();
  await expectToggle(page, 'cut-enabled', true);
  /*
   * Both overlays off first. The beam dim multiplies the cap colour everywhere
   * the beam does not reach, and the ghost lays the removed half back over the
   * cut at 7% — either would defeat an exact-match test for reasons that have
   * nothing to do with whether the cap is solid.
   */
  await setToggle(page, 'beam-dim', false);
  await setToggle(page, 'ghost-cutaway', false);
  /*
   * Then EXPLORE, because the depth this test moves is only the learner's on
   * the free plane and the free plane is Explore's since 2026-08-23. The beam
   * dim is unchecked first, while the control is still live: in Explore there
   * is no beam, so the checkbox is disabled and there is nothing left to turn
   * off.
   *
   * Awaited rather than assumed: switching modes ADOPTS the current plane, which
   * writes the depth value, and a write of our own that lands before React
   * flushes that would simply be overwritten.
   */
  await freeCutter(page);
  await expect(page.getByTestId('cut-readout')).not.toContainText('echo plane');

  const exactPaletteHits = async () =>
    page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('.anatomy canvas');
      if (!canvas) return 0;
      const scratch = document.createElement('canvas');
      scratch.width = canvas.width;
      scratch.height = canvas.height;
      const context = scratch.getContext('2d', { willReadFrequently: true });
      if (!context) return 0;
      context.drawImage(canvas, 0, 0);
      const { data } = context.getImageData(0, 0, scratch.width, scratch.height);
      // The four chamber-wall palette entries from PackViewer.
      const palette = [
        [0xd9, 0x4f, 0x4f], [0x4f, 0x8f, 0xd9],
        [0xe0, 0xa3, 0x3c], [0x5f, 0xb8, 0x7a],
      ];
      let hits = 0;
      for (let i = 0; i < data.length; i += 4) {
        for (const [r, g, b] of palette) {
          if (data[i] === r && data[i + 1] === g && data[i + 2] === b) {
            hits += 1;
            break;
          }
        }
      }
      return hits;
    });

  expect(await exactPaletteHits()).toBeGreaterThan(200);

  /*
   * And the caps follow the plane: pushed clear of the model, they vanish.
   *
   * Driven by the DEPTH ARROW rather than by a slider, because the slider is
   * gone — the arrow in the scene replaced it. Shift-wheel writes the same `s`
   * and is what this uses, since it reaches the value without having to find
   * the arrow's projected position first.
   */
  const box = await panelOrigin(page);
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(centre.x, centre.y);
  for (let notch = 0; notch < 40; notch += 1) {
    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Shift');
  }

  await expect(page.getByTestId('cut-readout')).not.toContainText('0.0 mm');
  /*
   * Polled, not sampled once. Forty wheel events each schedule a redraw of a
   * 24-structure scene with a stencil pass per structure, and under headless
   * software GL with the whole suite running in parallel the last of those
   * redraws can land well after the last event was dispatched. A single read
   * catches a half-moved plane and fails on a picture that is on its way to
   * being right.
   */
  await expect.poll(exactPaletteHits, { timeout: 15_000 }).toBe(0);
});

test('no unpublished pack is reachable in the production build', async ({ page }) => {
  // The visual suite runs against a real production build, so this is the only
  // check that exercises the shipped artefact. The requirement is that these
  // packs' FILES are absent, not merely that the shell declines to show them —
  // the repository is public and the deployed site is public, and those are two
  // separate promises.
  //
  // The list comes from `published.ts` rather than being spelled out here, so a
  // pack added to the shelf is covered by this test the moment it is added.
  for (const packId of Object.keys(UNPUBLISHED_PACKS)) {
    const response = await page.request.get(`packs/${packId}/pack.json`);
    expect(response.status(), `${packId} pack.json must not be served`).toBe(404);

    const directory = await page.request.get(`packs/${packId}/assets/model.gltf`);
    expect(directory.status(), `${packId} assets must not be served`).toBe(404);
  }

  // And a deep link to one fails visibly rather than rendering a blank screen.
  await page.goto('?freeze=1&pack=normal-alberta-neonatal');
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-pack-status', 'error', {
    timeout: 15_000,
  });
  await expect(page.getByTestId('pack-error')).toContainText('not published');
});

test('the picker offers exactly what the build ships', async ({ page }) => {
  /*
   * The picker is the one place a learner sees what models exist, so on the
   * deployed site it must not advertise a pack the build pruned — that would be
   * a chip that 404s — nor an engine fixture, which is published on purpose and
   * is two nested boxes. Development's active catalogue is unit-tested
   * separately, because this suite only ever sees the production artefact.
   */
  const offered = cataloguedPacks(true);
  const picker = page.getByTestId('pack-picker');
  await expect(picker).toBeVisible();

  if (offered.length < 2) {
    /*
     * One real pack ships today, so there is nothing to pick, and the control
     * degrades to a LABEL rather than to an empty droplist or to nothing at
     * all: a learner still has to be able to see which model they are looking
     * at. Asserted rather than skipped, and it flips to the branch below the
     * moment a second pack is published.
     */
    await expect(picker).toHaveAttribute('data-picker', 'single');
    await expect(page.getByTestId('pack-select')).toHaveCount(0);
    await expect(page.getByTestId('pack-only')).toHaveText(offered[0].displayName);
  } else {
    await expect(picker).toHaveAttribute('data-picker', 'list');
    const select = page.getByTestId('pack-select');
    await expect(select).toBeVisible();
    // COLLAPSED HEIGHT IS ONE ROW, whatever the catalogue holds. That is the
    // whole reason this stopped being a wall of chips.
    expect((await select.boundingBox())!.height).toBeLessThan(64);
    for (const entry of offered) {
      await expect(select.locator(`option[value="${entry.id}"]`)).toHaveCount(1);
    }
    expect(await select.locator('option').count()).toBe(offered.length);
  }

  /*
   * The licence state of whatever is showing is stated, always — in the
   * inspector's Pack tab since 2026-08-23, because the approved top bar has
   * room for the pack and its version and not for a second sentence about every
   * pack whose rights are fine. A pack with no licence state is the failure
   * `check:provenance` exists to prevent, shown to a learner.
   *
   * The ACTIONABLE half stays beside the control that chose it: a pack whose
   * rights are not confirmed, or that will not ship, is chipped in the top bar.
   * Nothing on the deployed site is either, so nothing may say it is.
   */
  await openInspector(page, 'pack');
  await expect(page.getByTestId('fact-licence-state')).toContainText('licence confirmed');
  await expect(picker.locator('.chip--warn')).toHaveCount(0);
  await expect(picker.locator('.chip--bad')).toHaveCount(0);

  /*
   * THE FIXTURE IS NEVER OFFERED. It is published on purpose — the visual suite
   * runs against the production artefact and needs one pack whose contents this
   * repository fixes — and it is two nested boxes, which is not something to
   * offer a learner beside a heart. Nor is anything the build pruned, which
   * would be an option that 404s.
   */
  for (const packId of [...Object.keys(UNPUBLISHED_PACKS), 'stub']) {
    await expect(page.getByTestId(`pack-option-${packId}`)).toHaveCount(0);
    await expect(page.locator(`[data-testid=pack-picker] option[value="${packId}"]`))
      .toHaveCount(0);
    await expect(page.getByTestId(`pack-only`).filter({ hasText: packId })).toHaveCount(0);
  }

  /*
   * Hidden from the picker is NOT removed from the build. The stub stays
   * published and reachable by `?pack=`, which is how this suite and anyone
   * debugging the loader get to it.
   */
  expect((await page.request.get('packs/stub/pack.json')).status()).toBe(200);
  await page.goto('?freeze=1&pack=stub');
  await expect(page.getByTestId('app-shell'))
    .toHaveAttribute('data-pack-status', 'ok', { timeout: 15_000 });
  await openInspector(page, 'pack');
  await expect(page.getByTestId('pack-facts')).toContainText('Synthetic stub pack');
  // And the picker still does not offer it, even while it is what is on screen.
  await expect(page.getByTestId('pack-option-stub')).toHaveCount(0);
});

test('no console errors on load', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('?freeze=1');
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-pack-status', 'ok', {
    timeout: 15_000,
  });

  expect(errors).toEqual([]);
});

/*
 * PER-STRUCTURE VISIBILITY, driven end to end.
 *
 * `data-drawn-structures` is the SCENE's own count of what is on the model,
 * published for exactly this: reading pixels back out of a WebGL canvas
 * measures the readback as much as it measures the scene, and "isolating a
 * structure takes the others off the model" is a claim about the scene.
 */
test('isolate shows one structure, and empty space brings the rest back', async ({ page }) => {
  // Switch modes rather than reloading: `beforeEach` has already loaded the
  // pack, and a second full load of a WebGL scene per test is what pushed this
  // file past the 30 s timeout under parallel workers.
  await enterExplore(page);

  const viewer = page.getByTestId('anatomy-viewer');
  const total = await structureCount(page);
  expect(total).toBeGreaterThan(1);
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));

  // From the list.
  await page.getByTestId('structure-isolate-lv-myocardium').click();
  await expect(viewer).toHaveAttribute('data-drawn-structures', '1');
  await expect(page.getByTestId('structure-isolated')).toContainText('Left ventricular myocardium');

  // Isolating the same thing again is the way back — one click, from anywhere.
  await page.getByTestId('structure-isolate-lv-myocardium').click();
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));
  await expect(page.getByTestId('structure-isolated')).toHaveCount(0);
});

test('a click on the model isolates, and a click on empty space shows all', async ({ page }) => {
  // Switch modes rather than reloading: `beforeEach` has already loaded the
  // pack, and a second full load of a WebGL scene per test is what pushed this
  // file past the 30 s timeout under parallel workers.
  await enterExplore(page);

  const viewer = page.getByTestId('anatomy-viewer');
  const total = await structureCount(page);
  const canvas = page.locator('.anatomy canvas');
  const box = (await canvas.boundingBox())!;

  /*
   * Find a point that is actually ON the model rather than assuming the middle
   * of the panel is: the camera frames the model's BOUNDS, and this substrate
   * has a gap between the great vessels exactly there.
   *
   * Probed by CLICKING rather than by hovering, because a coarse pointer has no
   * hover and the phone project is exactly where that matters. A click that
   * lands on empty space shows everything, which is the state this loop starts
   * from, so a miss costs nothing and the loop tries the next point.
   */
  let isolated = false;
  for (const [fx, fy] of [[0.5, 0.65], [0.65, 0.5], [0.5, 0.5], [0.35, 0.5], [0.5, 0.35]]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    if ((await viewer.getAttribute('data-drawn-structures')) === '1') {
      isolated = true;
      break;
    }
    await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));
  }
  expect(isolated, 'no point on the model isolated anything').toBe(true);

  // A corner is empty space, and empty space is the escape.
  await page.mouse.click(box.x + 8, box.y + 8);
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));
});

test('a drag orbits and does not isolate anything', async ({ page }) => {
  /*
   * Every draw now carries three translucent chest shells as well as the heart
   * and its stencil cap pass — the chest is on by default since 2026-08-23 —
   * and under headless software GL with several workers running that is enough
   * to cross the default budget on a test that drags. It passes in isolation
   * and it is not a timing assertion; the extra room is the honest fix.
   */
  test.slow();
  // Switch modes rather than reloading: `beforeEach` has already loaded the
  // pack, and a second full load of a WebGL scene per test is what pushed this
  // file past the 30 s timeout under parallel workers.
  await enterExplore(page);

  const viewer = page.getByTestId('anatomy-viewer');
  const total = await structureCount(page);
  const box = (await page.locator('.anatomy canvas').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 60, cy + 20, { steps: 6 });
  await page.mouse.up();

  // A drag is a drag. The click gesture is only what a drag was NOT.
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));
  await expect(page.getByTestId('structure-isolated')).toHaveCount(0);
});

test('hide takes one structure off, and show all is the escape', async ({ page }) => {
  // Switch modes rather than reloading: `beforeEach` has already loaded the
  // pack, and a second full load of a WebGL scene per test is what pushed this
  // file past the 30 s timeout under parallel workers.
  await enterExplore(page);

  const viewer = page.getByTestId('anatomy-viewer');
  const total = await structureCount(page);

  await page.getByTestId('structure-hide-lv-myocardium').click();
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total - 1));

  await page.getByTestId('structure-show-all').click();
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));
});

test('the structure filter narrows the list without touching the model', async ({ page }) => {
  // Switch modes rather than reloading: `beforeEach` has already loaded the
  // pack, and a second full load of a WebGL scene per test is what pushed this
  // file past the 30 s timeout under parallel workers.
  await enterExplore(page);

  const viewer = page.getByTestId('anatomy-viewer');
  const total = await structureCount(page);

  await page.getByTestId('structure-filter').fill('mitral');
  await expect(page.getByTestId('structure-count')).toContainText(`of ${total}`);
  const rows = await page.locator('.structures__row').count();
  expect(rows).toBeGreaterThan(0);
  expect(rows).toBeLessThan(total);
  // Filtering is a view of the list. Nothing left the model.
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));
});

/*
 * KEYBOARD REACHABLE. Hospital desktops are a first-class target, and a control
 * that needs a mouse is a control some of them do not have.
 */
test('the structure list is operable from the keyboard', async ({ page }) => {
  // Switch modes rather than reloading: `beforeEach` has already loaded the
  // pack, and a second full load of a WebGL scene per test is what pushed this
  // file past the 30 s timeout under parallel workers.
  await enterExplore(page);

  const viewer = page.getByTestId('anatomy-viewer');
  await page.getByTestId('structure-filter').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(viewer).not.toHaveAttribute(
    'data-drawn-structures',
    String(await viewer.getAttribute('data-structure-count')),
  );
});

/*
 * EXPLORE ONLY.
 *
 * Echo is a claim about one saved probe pose imaging a whole heart, and a
 * learner who had isolated one coronary branch would be looking at an echo of a
 * heart that is not the heart on screen. The restriction is structural rather
 * than a hidden button: in Echo the list does not exist and a click on the model
 * does nothing.
 */
test('Echo mode has no structure list and no click-to-isolate', async ({ page }) => {
  const viewer = page.getByTestId('anatomy-viewer');
  await expect(viewer).toHaveAttribute('data-viewer-mode', 'echo');
  /*
   * The tab is still THERE and says why it is empty, which the panel that
   * simply vanished never did. Going blank and explaining are different
   * claims, and the second is the one the restriction deserves.
   */
  await openInspector(page, 'structures');
  await expect(page.getByTestId('structure-panel')).toHaveCount(0);
  await expect(page.getByTestId('structures-echo-note'))
    .toContainText('imaging a whole heart');

  const total = await structureCount(page);
  const box = (await page.locator('.anatomy canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));
});

test('an isolate made in Explore does not follow the learner into Echo', async ({ page }) => {
  const viewer = page.getByTestId('anatomy-viewer');
  await enterExplore(page);
  const total = await structureCount(page);

  await page.getByTestId('structure-isolate-lv-myocardium').click();
  await expect(viewer).toHaveAttribute('data-drawn-structures', '1');

  await page.getByTestId('mode-echo').click();
  await expect(viewer).toHaveAttribute('data-drawn-structures', String(total));
  await expect(page.getByTestId('structure-panel')).toHaveCount(0);

  // And it is still there on the way back: the isolate was about the model.
  await page.getByTestId('mode-explore').click();
  await openInspector(page, 'structures');
  await expect(viewer).toHaveAttribute('data-drawn-structures', '1');
});

/*
 * ONE ANSWER ABOUT WHICH WAY IS UP, and it is two controls that agree.
 */
test('the horizon lock is offered in Echo only, and defaults on', async ({ page }) => {
  const viewer = page.getByTestId('anatomy-viewer');
  /*
   * ON by default since 2026-08-23. The app opens on a whole upright chest and
   * upright is the claim it is making: body `+Z` held vertical under orbit is
   * what makes it a chest rather than a shape.
   */
  await expectToggle(page, 'horizon-lock', true);
  await expect(viewer).toHaveAttribute('data-horizon-lock', 'on');

  await setToggle(page, 'horizon-lock', false);
  await expect(viewer).toHaveAttribute('data-horizon-lock', 'off');

  await setToggle(page, 'horizon-lock', true);
  await expect(viewer).toHaveAttribute('data-horizon-lock', 'on');

  /*
   * Explore does not offer it. Free inspection is the point there and the
   * turntable was removed because it could not reach every angle
   * (`docs/observations.md` entry 35), so the lock has no meaning in that mode.
   *
   * It DIMS rather than leaving, since 2026-08-23: `UI_DESIGN.2026-08-23`
   * section 1 forbids a conditional control sharing a wrap line with one that
   * is always there, and the fix is that a group which can be switched off
   * keeps its space. A control that disappears is one the learner has to
   * re-find when it comes back.
   */
  await page.getByTestId('mode-explore').click();
  await expect(page.getByTestId('horizon-lock')).toBeDisabled();
  await expectToggle(page, 'horizon-lock', false);
  await expect(viewer).toHaveAttribute('data-horizon-lock', 'off');
});

test('the apex toggle flips the echo panel and never the model', async ({ page }) => {
  const viewer = page.getByTestId('anatomy-viewer');
  const canvas = page.locator('.anatomy canvas');

  /* The model's own pixels, before and after. They must not move. */
  const anatomy = async () => canvas.evaluate((element) => {
    const source = element as HTMLCanvasElement;
    const scratch = document.createElement('canvas');
    scratch.width = 48;
    scratch.height = 48;
    const context = scratch.getContext('2d')!;
    context.drawImage(source, 0, 0, 48, 48);
    return [...context.getImageData(0, 0, 48, 48).data].join(',');
  });

  const echoFrames = async () => Number(
    await page.locator('[data-testid=echo-panel] canvas').getAttribute('data-echo-frame') ?? '0',
  );

  const before = await anatomy();
  const framesBefore = await echoFrames();
  const lockBefore = await viewer.getAttribute('data-horizon-lock');

  /*
   * A two-position SWITCH, not a Flip apex button. A button says what would
   * happen; a switch says where you are, which is the question a learner
   * looking at an unfamiliar sector actually has — so its state is
   * `aria-checked` and its drawn position is `data-position`.
   */
  const apex = page.getByTestId('apex-flip');
  await expect(apex).toHaveAttribute('aria-checked', 'false');
  await expect(apex).toHaveAttribute('data-position', 'down');
  await apex.click();
  await expect(apex).toHaveAttribute('aria-checked', 'true');
  await expect(apex).toHaveAttribute('data-position', 'up');

  // The echo redrew; the anatomy did not move at all, and neither did any of
  // the anatomy panel's own state.
  expect(await echoFrames()).toBeGreaterThan(framesBefore);
  expect(await anatomy()).toBe(before);
  await expect(viewer).toHaveAttribute('data-horizon-lock', lockBefore ?? '');

  // Pressing it again is the pack's authored orientation back, exactly.
  await apex.click();
  await expect(apex).toHaveAttribute('aria-checked', 'false');
});

/* -------------------------------------------------------------------------- */
/* the pair is measured, not eyeballed                                         */
/* -------------------------------------------------------------------------- */

/**
 * The two panels are one pair, and this is where that claim is checked.
 *
 * Last round the alignment was measured by hand and written down; a number in a
 * document is not a gate, and the first thing that moved it was a header chip
 * that cost 0.9 px. So the measurements are here now:
 *
 * 1. the two headers are the same height and the two canvases start at the same
 *    y and are the same size — a header that grows moves its image, which is
 *    exactly what the pair exists to prevent;
 * 2. every row under either canvas starts at the same inset from its own card,
 *    which before this round it did not: the anatomy's controls sat at 16 px,
 *    the echo's flip row at 0, its sweep label at 16 and the range input inside
 *    that label at 18;
 * 3. every button and toggle in those rows is the same height, so a row of
 *    mixed controls has one baseline instead of three.
 */
test('the two panels are one pair, to the pixel', async ({ page }, testInfo) => {
  const width = testInfo.project.use.viewport?.width ?? 0;
  test.skip(width < 800, 'the panels stack below 800 px, where there is no pair to align');

  const measured = await page.evaluate(() => {
    const box = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };

    /* Every row under a canvas, on both sides, with the card it belongs to. */
    const rowInsets: { name: string; inset: number }[] = [];
    const pairs: [string, string][] = [
      ['.anatomy-panel', '.anatomy-panel .shelf > *'],
      ['.echo', '.echo .shelf > *'],
    ];
    for (const [cardSelector, rowSelector] of pairs) {
      const card = document.querySelector(cardSelector)!.getBoundingClientRect();
      for (const row of document.querySelectorAll(rowSelector)) {
        /*
         * The inset of the row's CONTENT, not of the row box. Several of these
         * rows are full-bleed elements whose padding is the inset, and it is
         * the content edge a reader sees.
         */
        for (const child of row.children) {
          const rect = child.getBoundingClientRect();
          if (rect.width === 0) continue;
          rowInsets.push({
            name: `${cardSelector} ${child.className || child.tagName}`,
            inset: Math.round((rect.x - card.x) * 10) / 10,
          });
          break;
        }
      }
    }

    const controlHeights = [...document.querySelectorAll<HTMLElement>(
      '.shelf .chip, .shelf button, .shelf label',
    )].map((element) => ({
      name: element.dataset.testid ?? (element.className || element.tagName),
      height: Math.round(element.getBoundingClientRect().height * 10) / 10,
    }));

    return {
      anatomyHead: box('.anatomy__header'),
      echoHead: box('.echo__header'),
      anatomyCanvas: box('.anatomy canvas'),
      echoCanvas: box('[data-testid=echo-canvas]'),
      anatomyShelf: box('.anatomy-panel .shelf'),
      echoShelf: box('.echo .shelf'),
      rowInsets,
      controlHeights,
    };
  });

  // 1. The headers are the same height, so the canvases start at the same y.
  expect(measured.anatomyHead!.height).toBe(measured.echoHead!.height);
  expect(measured.anatomyCanvas!.y).toBeCloseTo(measured.echoCanvas!.y, 1);
  expect(measured.anatomyCanvas!.width).toBeCloseTo(measured.echoCanvas!.width, 1);
  expect(measured.anatomyCanvas!.height).toBeCloseTo(measured.echoCanvas!.height, 1);

  // 2. One inset for every row under either canvas.
  expect(measured.rowInsets.length).toBeGreaterThanOrEqual(5);
  const insets = new Set(measured.rowInsets.map((row) => row.inset));
  expect(
    insets.size,
    `rows sit at ${[...insets].join(', ')} px: ${JSON.stringify(measured.rowInsets)}`,
  ).toBe(1);

  // 3. One height for every control in those rows.
  expect(measured.controlHeights.length).toBeGreaterThanOrEqual(6);
  const heights = new Set(measured.controlHeights.map((control) => control.height));
  expect(
    heights.size,
    `controls are ${[...heights].join(', ')} px tall: ${JSON.stringify(measured.controlHeights)}`,
  ).toBe(1);
  expect([...heights][0]).toBe(28);

  /*
   * 4. The two shelves are the same height, which is what makes the images end
   *    level whatever either panel puts in its own.
   *
   * `UI_DESIGN.2026-08-23` section 1 fixes it at 120 px: three label-left rows
   * on the anatomy, four label-above tiers plus the probe-head row on the echo.
   */
  expect(measured.anatomyShelf!.height).toBe(120);
  expect(measured.echoShelf!.height).toBe(120);
  expect(measured.anatomyHead!.height).toBe(32);
});

/**
 * The top bar is three zones, and the middle one does not move.
 *
 * It was one flex run at a uniform gap, so the app name, the model, its
 * version, its publication state and its licence state all read as one clump on
 * the left while a truncated grey sentence sat alone on the right — and all
 * four pack-dependent things lived INSIDE the picker's bordered box, where they
 * overflowed it and slid Echo/Explore sideways by 129 px whenever the model
 * changed.
 *
 * Two claims, and both are requirements rather than preferences. A control must
 * not move because something beside it changed — the same rule the anatomy
 * shelf's fixed rows keep. And the non-diagnostic notice is rule 4 material: a
 * notice that ellipsises before it reaches "not for diagnostic use" has stopped
 * saying the thing it exists to say.
 */
test('the mode tabs sit at the bar\'s centre and no pack moves them', async ({ page }) => {
  const offered = cataloguedPacks(true);

  const measure = () => page.evaluate(() => {
    const bar = document.querySelector('[data-testid="top-bar"]')!.getBoundingClientRect();
    const modes = document.querySelector('[data-testid="viewer-mode"]')!.getBoundingClientRect();
    const notice = document.querySelector<HTMLElement>('[data-testid="non-diagnostic-notice"]')!;
    const zones = ['.topbar__id', '.topbar__right'].map((selector) => {
      const zone = document.querySelector(selector)!;
      return { selector, overflow: zone.scrollWidth - zone.clientWidth };
    });
    return {
      offCentre: Math.abs((modes.x + modes.width / 2) - (bar.x + bar.width / 2)),
      noticeClipped: notice.scrollWidth > notice.clientWidth,
      noticeText: (notice.textContent ?? '').trim(),
      zones,
    };
  });

  const first = await measure();
  // Half a pixel of rounding is a centred element; anything more is a layout
  // that happens to look centred on this pack.
  expect(first.offCentre).toBeLessThanOrEqual(0.5);
  expect(first.noticeClipped, `notice reads "${first.noticeText}"`).toBe(false);
  expect(first.noticeText).toContain('not for diagnostic use');
  for (const zone of first.zones) expect(zone.overflow, zone.selector).toBe(0);

  /*
   * Every pack the build offers, not a sample: the one that moves the tabs is
   * the one with the longest name or the most state chips, and which pack that
   * is changes as the shelf changes.
   *
   * The deployed build currently offers ONE, so on this suite the loop proves
   * nothing and the assertions above are the whole test — which is fine,
   * because what centres the tabs is a `1fr auto 1fr` grid rather than an
   * arrangement that happens to balance, and measuring the one pack proves the
   * grid is in force. Said out loud rather than skipped silently: a test that
   * reports "skipped" for a claim it half-checked is worse than one that says
   * which half it checked.
   */
  if (offered.length < 2) {
    await expect(page.getByTestId('pack-picker')).toBeVisible();
    return;
  }
  for (const entry of offered) {
    await page.getByTestId('pack-select').selectOption(entry.id);
    await expect(page.getByTestId('anatomy-viewer'))
      .toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    const measured = await measure();
    expect(measured.offCentre, `${entry.id} moved the mode tabs`).toBeLessThanOrEqual(0.5);
    expect(measured.noticeClipped, `${entry.id} clipped the notice`).toBe(false);
    for (const zone of measured.zones) {
      expect(zone.overflow, `${entry.id} overflowed ${zone.selector}`).toBe(0);
    }
  }
});

/* -------------------------------------------------------------------------- */
/* the hover hint                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Every control the learner can operate has a hint, and every hint is short.
 *
 * Two failures this makes impossible. A control with nothing to say gets no
 * card at all, which is the one place a hover hint is worse than useless — the
 * learner waited and got nothing. And a control whose `title` is a paragraph
 * would put the paragraph on screen, which is what the native tooltip already
 * did badly.
 *
 * The rule itself is unit-tested in `tests/unit/hintText.test.ts`; this applies
 * it to what is actually rendered, which is the half that drifts when a control
 * is added.
 */
test('every control has a hint, and every hint is short', async ({ page }) => {
  for (const url of ['?freeze=1', '?freeze=1&mode=explore']) {
    await page.goto(url);
    await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-status', 'ready', {
      timeout: 30_000,
    });

    const missing = await page.evaluate(() => {
      const MAX = 84;
      const concise = (authored: string | undefined, title: string) => {
        const short = (authored ?? '').trim();
        if (short) return short;
        const full = title.trim();
        if (full === '') return '';
        if (full.length <= MAX) return full;
        const stop = full.search(/[.!?](\s|$)/);
        const first = stop === -1 ? full : full.slice(0, stop + 1);
        return first.length <= MAX ? first : '';
      };

      /* The same walk the hint layer does: up from the pointer's target. */
      const source = (start: HTMLElement) => {
        let element: HTMLElement | null = start;
        while (element) {
          if (element.dataset.hintSkip !== undefined) return null;
          if (element.dataset.hint !== undefined || element.title.trim() !== '') return element;
          element = element.parentElement;
        }
        return null;
      };

      const bare: string[] = [];
      const selector = 'button, select, label, input:not([type=hidden]), [role=radio]';
      for (const element of document.querySelectorAll<HTMLElement>(selector)) {
        if (element.dataset.hintSkip !== undefined) continue;
        const found = source(element);
        const text = found ? concise(found.dataset.hint, found.title) : '';
        if (text === '') {
          bare.push(
            element.dataset.testid
            ?? element.getAttribute('aria-label')
            ?? (element.textContent ?? '').trim().slice(0, 40)
            ?? element.tagName,
          );
        }
      }
      return bare;
    });

    expect(missing, `controls with no usable hint at ${url}`).toEqual([]);
  }
});

test('a hint appears only after a pause, and never under the pointer', async ({ page }) => {
  const control = page.getByTestId('cut-reset');
  await control.hover();

  // Nothing yet: a card that appeared immediately would appear while the
  // pointer was on its way somewhere else.
  await page.waitForTimeout(400);
  await expect(page.getByTestId('hint-card')).toHaveCount(0);

  await expect(page.getByTestId('hint-card')).toHaveCount(1, { timeout: 4000 });
  await expect(page.getByTestId('hint-card')).toHaveText(/back to the neutral presentation/);

  // It must never be the thing under the pointer: a card that intercepted a
  // click would break the control at the moment the learner understood it.
  const events = await page.getByTestId('hint-card')
    .evaluate((element) => window.getComputedStyle(element).pointerEvents);
  expect(events).toBe('none');

  // And the control keeps its own description once the pointer leaves: the
  // layer BORROWS the title while it is hovered, and a control whose title was
  // never given back would lose its accessible description.
  await page.getByTestId('anatomy-title').hover();
  await expect(page.getByTestId('hint-card')).toHaveCount(0);
  await expect(control).toHaveAttribute('data-hint', /back to the neutral presentation/);
  await expect(control).not.toHaveAttribute('data-hint-stash', /./);

  // A control whose description lives in `title` gets it back verbatim.
  const titled = page.getByTestId('match-echo');
  const before = await titled.getAttribute('title');
  await titled.hover();
  await expect(page.getByTestId('hint-card')).toHaveCount(1, { timeout: 4000 });
  await page.getByTestId('anatomy-title').hover();
  await expect(titled).toHaveAttribute('title', before ?? '');
});

/**
 * Explore has no probe, and no build flag changes that.
 *
 * Reported from the app: the authoring build briefly drew the transducer and
 * its wedge in Explore, so that a pose placed on a pack with no `views[]` would
 * be visible somewhere. It is a mode that says "the heart on its own"; a
 * transducer floating beside it says two things at once.
 *
 * Asserted against the SCENE rather than against a screenshot: the viewer
 * publishes what it has drawn, and reading pixels out of a WebGL canvas
 * measures the readback as much as the scene.
 */
test('Explore draws no probe, on a pack that has views and on one that has none', async ({ page }) => {
  for (const pack of ['normal-rodero', 'stub']) {
    await page.goto(`?freeze=1&pack=${pack}&mode=explore`);
    const viewer = page.getByTestId('anatomy-viewer');
    await expect(viewer).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });

    await expect(viewer).toHaveAttribute('data-probe', 'absent');
    await expect(page.getByTestId('probe-fan-slider')).toHaveCount(0);
    await expect(page.getByTestId('probe-aim-slider')).toHaveCount(0);
  }

  // And it comes back in Echo, so the assertion above is about the mode rather
  // than about a probe that was never built.
  await page.goto('?freeze=1&pack=normal-rodero');
  const viewer = page.getByTestId('anatomy-viewer');
  await expect(viewer).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(viewer).toHaveAttribute('data-probe', 'present');
});

/**
 * The saved pose is where the slider's green tick is, and Recenter goes there.
 *
 * The pad's centre used to be the way back from a scrub, and it went to a flat
 * `t = 0.5` on the belief that a sweep runs from one extreme to the other
 * THROUGH the view it is named for. Two of `normal-rodero`'s four sweeps are
 * not symmetric, so the middle is not the view: B1's tilt runs -18 to 22
 * degrees and C2's translation starts at its authored level. `sweepHomeT` reads
 * the range instead of assuming it, and Recenter uses it.
 */
test('Recenter returns the probe to the pose the view saved', async ({ page }) => {
  const recentre = page.getByTestId('probe-recentre');

  // The saved pose is the sweep's ZERO by construction: `poseAtSweepValue`
  // offsets the authored pose by the value, so zero is the authored pose.
  const saved = Number(await page.getByTestId('probe-fan-slider').getAttribute('aria-valuenow'));
  expect(saved).toBeCloseTo(0, 6);
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-probe-lock', 'onTrack');

  await stepFan(page, 'up', 4);
  expect(await fanValue(page)).toBeGreaterThan(saved);

  // Never disabled: the way back has to be reachable from every state.
  await expect(recentre).toBeEnabled();
  await recentre.click();
  expect(await fanValue(page)).toBeCloseTo(saved, 6);

  // And it works from the other side too, so it is a reference rather than a
  // ceiling the sweep happens to start at.
  await stepFan(page, 'down', 4);
  expect(await fanValue(page)).toBeLessThan(saved);
  await recentre.click();
  expect(await fanValue(page)).toBeCloseTo(saved, 6);
});

test('app shell screenshot', async ({ page }, testInfo) => {
  const baseline = testInfo.snapshotPath('app-shell.png');
  const seeding = !['none', 'missing'].includes(testInfo.config.updateSnapshots);
  test.skip(
    !seeding && !existsSync(baseline),
    `no committed baseline for project "${testInfo.project.name}" yet — ` +
      'seed one with `npm run test:visual:update` on the target platform (wave 1)',
  );

  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-pack-status', 'ok', {
    timeout: 15_000,
  });
  await expect(page).toHaveScreenshot('app-shell.png', { fullPage: true });
});

/* -------------------------------------------------------------------------- */
/* the authoring gate, against the running production build                    */
/* -------------------------------------------------------------------------- */

/**
 * `contracts/authoring-mode.md` — "Gating": off by default, not reachable from
 * the learner UI, and nothing in the learner path becomes editable because
 * authoring mode exists.
 *
 * This is the third of three checks on the same rule, and it is the one that
 * runs the app. The unit suite asserts the flag and the guards; `npm run
 * check:authoring-absent` asserts the strings are not in the bundle; this
 * asserts that the built, served, rendered page has no authoring control on it
 * and has opened no database. The three fail for different reasons, which is
 * the point of having three.
 */
test('the learner build has no authoring surface, in either mode', async ({ page }) => {
  for (const url of ['?freeze=1', '?freeze=1&mode=explore', '?freeze=1&pack=stub']) {
    await page.goto(url);
    await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-status', 'ready', {
      timeout: 30_000,
    });

    await expect(page.getByTestId('authoring-controls')).toHaveCount(0);
    await expect(page.getByTestId('authoring-anchor')).toHaveCount(0);
    await expect(page.getByTestId('authoring-save-centre')).toHaveCount(0);
    await expect(page.getByTestId('authoring-prevent-auto-rotation')).toHaveCount(0);
    expect(await page.getByTestId('anatomy-viewer')
      .getAttribute('data-authoring-camera-orientation')).toBeNull();
    await expect(page.getByTestId('authoring-export')).toHaveCount(0);
    await expect(page.getByTestId('authoring-strip')).toHaveCount(0);
    await expect(page.getByTestId('authoring-badge')).toHaveCount(0);
    await expect(page.getByTestId('view-full-heart')).toHaveCount(0);
    await expect(page.getByText('Place from camera')).toHaveCount(0);
    /*
     * The view band a LEARNER sees is the pack's OWN views. The canon-driven
     * band shows nineteen slots of which seven cannot be built and six are
     * empty, and it lives under `src/authoring/` for exactly that reason — a
     * learner has no use for a work list, and `check:authoring-absent` asserts
     * the module is not in this bundle at all.
     */
    for (const empty of ['view-chip-d1-high-parasternal-ductal',
      'view-chip-e1-suprasternal-long-axis', 'view-chip-a1-subcostal-coronal-situs']) {
      await expect(page.getByTestId(empty), empty).toHaveCount(0);
    }
  }
});

test('the learner build opens no IndexedDB database at all', async ({ page }) => {
  await page.goto('?freeze=1');
  await expect(page.getByTestId('anatomy-viewer')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });
  // Exercise the controls a learner has, so this is not merely "nothing has
  // happened yet": move the probe on two axes, cut, and switch modes.
  await stepFan(page, 'up', 3);
  await page.getByTestId('probe-roll-up').click();
  await setToggle(page, 'cut-enabled', false);
  await page.getByTestId('mode-explore').click();

  const databases = await page.evaluate(async () => {
    if (typeof indexedDB?.databases !== 'function') return null;
    return (await indexedDB.databases()).map((entry) => entry.name ?? '');
  });

  // `databases()` is unavailable on some engines; there the assertion below on
  // the absence of our own name is the one that can still be made.
  if (databases === null) return;
  expect(databases).not.toContain('cardiology-authoring');
  expect(databases).toEqual([]);
});

/* -------------------------------------------------------------------------- */
/* body context: the registered reference chest                               */
/* -------------------------------------------------------------------------- */

/**
 * The chest is SCENERY, and these check the ways it must not become anatomy.
 *
 * The heart's framing, its structure list and its probe clearance are all
 * measured from heart geometry. A rib cage that leaked into any of them would
 * move the camera, put ribs in a cardiac structure list, or decide how close a
 * transducer may stand to tissue — so each is asserted rather than assumed.
 */
test('the reference chest is scene context and never anatomy', async ({ page }) => {
  /*
   * Nine layer toggles and a settings strip, each forcing a full redraw of a
   * scene that now carries three translucent chest shells as well as the heart
   * and its stencil cap pass. Slow under headless software GL when the suite
   * runs several workers at once.
   */
  test.slow();
  await page.goto('?freeze=1');
  const viewer = page.getByTestId('anatomy-viewer');
  await expect(viewer).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(viewer).toHaveAttribute('data-chest', 'loaded', { timeout: 30_000 });

  /*
   * THERE IS NO MASTER CHEST TOGGLE, and that is the design's decision rather
   * than an omission (`UI_DESIGN.2026-08-23` section 3). Skin, skeleton and
   * lungs ARE the chest: if all three are off there is no chest, so a parent
   * would be a fourth state with no independent meaning.
   *
   * All three start ON since 2026-08-23 — what the app IS on first load is a
   * whole upright chest with a heart in it, which is the thing a transducer is
   * placed against.
   */
  await expect(page.getByTestId('chest-show')).toHaveCount(0);
  for (const control of ['chest-skin', 'chest-skeleton', 'chest-lungs']) {
    await expectToggle(page, control, true);
  }
  await expect(page.getByTestId('chest-fit')).toBeEnabled();

  const before = {
    structures: await viewer.getAttribute('data-structure-count'),
    drawn: await viewer.getAttribute('data-drawn-structures'),
  };

  // A chest adds no structures: the list is the pack's, and the pack has no
  // ribs in it.
  await expect(viewer).toHaveAttribute('data-structure-count', before.structures ?? '');
  await expect(viewer).toHaveAttribute('data-drawn-structures', before.drawn ?? '');

  // Each group toggles without disturbing the heart.
  for (const control of ['chest-skin', 'chest-skeleton', 'chest-lungs']) {
    await setToggle(page, control, false);
    await expect(viewer).toHaveAttribute('data-drawn-structures', before.drawn ?? '');
    await setToggle(page, control, true);
  }

  // Fit dims when there is nothing left to fit — the three children it would
  // have had a parent for.
  for (const control of ['chest-skin', 'chest-skeleton', 'chest-lungs']) {
    await setToggle(page, control, false);
  }
  await expect(page.getByTestId('chest-fit')).toBeDisabled();
  for (const control of ['chest-skin', 'chest-skeleton', 'chest-lungs']) {
    await setToggle(page, control, true);
  }
  await expect(page.getByTestId('chest-fit')).toBeEnabled();

  /*
   * Transparency is a live control and it is PER LAYER now, in Model settings —
   * it is a property of the model rather than of what is on screen, and only
   * the skin ever had one.
   */
  await page.getByTestId('model-settings-toggle').click();
  const skinOpacity = page.getByTestId('body-opacity-skin');
  // The shipped defaults, and one press of the stepper is two points.
  await expect(skinOpacity).toContainText('5%');
  await expect(page.getByTestId('body-opacity-skeleton')).toContainText('10%');
  await expect(page.getByTestId('body-opacity-lungs')).toContainText('10%');
  await page.getByTestId('body-opacity-skin-up').click();
  await expect(skinOpacity).toContainText('7%');

  // And `Default` puts every one of them back.
  await expect(page.getByTestId('model-settings-default')).toBeEnabled();
  await page.getByTestId('model-settings-default').click();
  await expect(skinOpacity).toContainText('5%');
  await expect(page.getByTestId('model-settings-default')).toBeDisabled();
  await page.getByTestId('model-settings-toggle').click();

  // Turning every layer off leaves no trace on the heart.
  await expect(viewer).toHaveAttribute('data-drawn-structures', before.drawn ?? '');
});

test('an explicit Fit frames the chest, and Reset gives the heart back', async ({ page }) => {
  await page.goto('?freeze=1');
  const viewer = page.getByTestId('anatomy-viewer');
  await expect(viewer).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(viewer).toHaveAttribute('data-chest', 'loaded', { timeout: 30_000 });

  /*
   * A VIEW is framed on the heart, whatever the chest is doing. `Fit` is the
   * explicit action that says otherwise, and `Reset view` gives the heart back.
   *
   * The one exception is the NEUTRAL presentation, which frames the chest
   * because it is a picture of one; this test is on a view.
   */
  await page.getByTestId('view-chip-b1-apical-four-chamber').click();
  await page.waitForTimeout(1500);
  const framedOnHeart = await viewer.screenshot();
  await page.getByTestId('chest-fit').click();
  await page.waitForTimeout(1200);
  const framedOnChest = await viewer.screenshot();
  expect(Buffer.compare(framedOnHeart, framedOnChest)).not.toBe(0);

  await page.getByTestId('cut-reset').click();
  await page.waitForTimeout(1200);
  const afterReset = await viewer.screenshot();
  expect(Buffer.compare(afterReset, framedOnChest)).not.toBe(0);
});

/**
 * `Reset view` is the CAMERA's *(owner decision, 2026-08-23)*.
 *
 * It used to straighten the cut plane too, which made "put the camera back" and
 * "throw away the cut I turned" one press. Two intentions on one control, and
 * the cut half is the one nobody asked for: the reason to press it is that the
 * camera is somewhere unhelpful.
 *
 * Run in EXPLORE, because that is where the free plane lives — in Echo the cut
 * IS the imaging plane and there is no depth to move.
 */
test('Reset view moves the camera and leaves the cut exactly where it was', async ({ page }) => {
  test.slow();
  await enterExplore(page);
  await expectToggle(page, 'cut-enabled', true);

  const box = await panelOrigin(page);
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  // Push the plane off its default depth, so "unchanged" is a real claim rather
  // than a value that happened to already be the default.
  await page.mouse.move(centre.x, centre.y);
  for (let notch = 0; notch < 8; notch += 1) {
    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Shift');
  }
  await expect(page.getByTestId('cut-readout')).not.toContainText('0.0 ');
  const depth = await page.getByTestId('cut-readout').textContent();

  // And put the camera somewhere it would not rest.
  await dragFrom(page, await emptySpot(page), 150, 80);
  await page.waitForTimeout(300);
  const orbited = await sampleCanvas(page, '.anatomy canvas');

  await page.getByTestId('cut-reset').click();
  await page.waitForTimeout(1400);

  // The camera really moved …
  expect(changed(orbited!, (await sampleCanvas(page, '.anatomy canvas'))!))
    .toBeGreaterThan(orbited!.length * 0.02);
  // … and the plane is exactly where it was left, to the digit.
  expect(await page.getByTestId('cut-readout').textContent()).toBe(depth);
});

/**
 * `Reset view` lands UPRIGHT, and it lands in the same place from anywhere.
 *
 * It did not. With a view on screen the rest pose was
 * `orientationFromYawPitch(0.9, 0.35)` — a turntable pose, and a turntable is
 * built about world +Y, which was the up axis back when the scene was rendered
 * in model space. It is rendered in the BODY frame now, where superior is +Z, so
 * those two angles came out twelve degrees past level and rolled: screen-up
 * measured -0.21 against superior, a camera on its side and slightly
 * upside-down, every time `Reset view` was pressed in Echo.
 *
 * `data-camera-level` is screen-up dotted with superior, published in both
 * builds for exactly this. The only other orientation the viewer publishes is
 * the authoring one, which `check-authoring-absent` keeps out of the learner
 * bundle by name — so nothing could see this number, which is why nothing
 * caught it.
 */
test('Reset view lands the camera upright, from any mode and any angle', async ({ page }) => {
  test.slow();
  const viewer = page.getByTestId('anatomy-viewer');

  const tilt = async () => {
    // Two drags on different axes, so the camera is genuinely rolled rather
    // than merely turned: one horizontal drag alone leaves the horizon level.
    await dragFrom(page, await emptySpot(page), 150, 110);
    await dragFrom(page, await emptySpot(page), -120, 90);
    expect(Number(await viewer.getAttribute('data-camera-level')))
      .toBeLessThan(0.9);
  };

  const resetIsUpright = async (where: string) => {
    await page.getByTestId('cut-reset').click();
    await expect.poll(
      async () => Number(await viewer.getAttribute('data-camera-level')),
      { message: `Reset view left the camera off level in ${where}`, timeout: 8000 },
    ).toBeGreaterThan(0.99);
  };

  // ECHO, on a view. This is the case that was broken.
  await tilt();
  await resetIsUpright('Echo on a view');
  const fromEcho = await viewer.getAttribute('data-camera-level');

  // EXPLORE, which was already right — and must land in the SAME place, which
  // is the whole point of the rest pose having one definition.
  await enterExplore(page);
  await tilt();
  await resetIsUpright('Explore');
  expect(await viewer.getAttribute('data-camera-level')).toBe(fromEcho);
});

test('a chest that fails to load leaves the heart and the echo working', async ({ page }) => {
  // The context asset is the only thing that fails. Everything the learner came
  // for has to survive it, and the app has to say so rather than silently
  // showing a heart with no context and no explanation.
  await page.route('**/body-context/**/chest.gltf', (route) => route.abort());

  await page.goto('?freeze=1');
  const viewer = page.getByTestId('anatomy-viewer');
  await expect(viewer).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(viewer).toHaveAttribute('data-chest', 'failed', { timeout: 30_000 });

  /*
   * The honest statement, and no controls for a chest that is not there. The
   * Body ROW keeps its place and says why it is empty rather than collapsing:
   * a row that vanishes moves every row below it, which is the failure the
   * fixed-row rule exists to stop.
   */
  await expect(page.getByTestId('row-body')).toBeVisible();
  await expect(page.getByTestId('chest-unavailable'))
    .toContainText('could not be loaded');
  await expect(page.getByTestId('chest-skin')).toHaveCount(0);

  // The heart is untouched.
  await expect(viewer).toHaveAttribute('data-structure-count', '24');
  await expect(viewer).toHaveAttribute('data-drawn-structures', '24');

  // And the echo still renders.
  await expect(page.getByTestId('echo-canvas')).toBeVisible();
});
