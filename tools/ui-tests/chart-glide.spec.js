// The charts scroll smoothly: a new sample starts one step to the right of the edge and glides in over one sample
// interval, so the chart moves continuously instead of jumping a whole step once a second. The charts show the data one
// sample late for it. E-ink and reduced motion draw as before, at once and without the delay.
const { test, expect } = require('@playwright/test');

async function openPanel(page) {
  await page.goto('/panel/');
  await expect(page.locator('#dots i')).not.toHaveCount(0);
}

test('a new sample starts one step out and reaches the edge after one sample interval', async ({ page }) => {
  await openPanel(page);
  const shifts = await page.evaluate(async () => {
    const m = await import('/panel/main.js');
    const t = performance.now() + 1e9; // beyond any sample the demo itself sends
    m.noteSample(t - 1000);
    m.noteSample(t);
    return [0, 250, 500, 1000, 5000].map((dt) => m.chartShift(t + dt));
  });
  expect(shifts[0]).toBeCloseTo(1, 5);
  expect(shifts[1]).toBeCloseTo(0.75, 5);
  expect(shifts[2]).toBeCloseTo(0.5, 5);
  expect(shifts[3]).toBe(0);
  expect(shifts[4]).toBe(0);
});

test('the glide follows the measured time between samples', async ({ page }) => {
  await openPanel(page);
  const half = await page.evaluate(async () => {
    const m = await import('/panel/main.js');
    let t = performance.now() + 1e9;
    for (let i = 0; i < 40; i++) m.noteSample(t += 2000); // an agent that samples every two seconds
    return m.chartShift(t + 1000);
  });
  expect(half).toBeCloseTo(0.5, 1);
});

test('only a new pc sample starts a glide; the same sample sent again does not', async ({ page }) => {
  await openPanel(page);
  const result = await page.evaluate(async () => {
    const m = await import('/panel/main.js');
    let ts = 9000000000000;
    const state = (pc) => ({ ts: ts++, host: 'test', evSeq: 0, pc: { ramUsedGb: 1, ramTotalGb: 2, ...pc } });
    m.applyState(state({ cpu: 10, seq: 900001 }));
    m.noteSample(performance.now() - 600); // as if that sample had arrived 0.6 s ago
    m.applyState(state({ cpu: 10, seq: 900001 })); // a media or volume change resends the same sample
    const sameSample = m.chartShift();
    m.applyState(state({ cpu: 20, seq: 900002 }));
    const newSample = m.chartShift();
    return { sameSample, newSample };
  });
  expect(result.sameSample).toBeGreaterThan(0.2);
  expect(result.sameSample).toBeLessThan(0.6);
  expect(result.newSample).toBeGreaterThan(0.95);
});

test('reduced motion draws at once, without the delay', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPanel(page);
  const shift = await page.evaluate(async () => {
    const m = await import('/panel/main.js');
    m.noteSample(performance.now());
    return m.chartShift();
  });
  expect(shift).toBe(0);
});

test('e-ink draws at once, without the delay', async ({ page }) => {
  await openPanel(page);
  const shift = await page.evaluate(async () => {
    const m = await import('/panel/main.js');
    m.cfg.display = { ...m.cfg.display, eInk: true };
    m.applyDisplay();
    m.noteSample(performance.now());
    return m.chartShift();
  });
  expect(shift).toBe(0);
});

test('a chart keeps redrawing only while a sample glides in, and only while it is on screen', async ({ page }) => {
  await openPanel(page);
  const result = await page.evaluate(async () => {
    const m = await import('/panel/main.js');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position: fixed; left: 0; top: 0; width: 200px; height: 60px';
    document.body.append(canvas);
    const series = [{ data: [1, 2, 3, 4], color: '#22d3ee', max: 5 }];
    m.noteSample(performance.now() - 5000); // the last sample is long settled
    m.chart(canvas, series);
    const settled = m.chartIsGliding(canvas);
    m.noteSample(performance.now());
    m.chart(canvas, series);
    const gliding = m.chartIsGliding(canvas);
    const hidden = document.createElement('canvas'); // not laid out: on a page that is not shown
    m.chart(hidden, series);
    const offscreen = m.chartIsGliding(hidden);
    canvas.remove();
    return { settled, gliding, offscreen };
  });
  expect(result).toEqual({ settled: false, gliding: true, offscreen: false });
});

test('while a sample glides in, the newest point sits right of the edge and the previous one at it', async ({ page }) => {
  await openPanel(page);
  // A flat line at the bottom with one spike as the newest sample: at the start of the glide the spike is still off the
  // right edge, so the top-right corner is empty; once the glide is over, the spike's line reaches the top there.
  const result = await page.evaluate(async () => {
    const m = await import('/panel/main.js');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = `position: fixed; left: 0; top: 0; width: ${(m.HIST - 1) * 10 / devicePixelRatio}px; height: 60px`;
    document.body.append(canvas);
    const data = [...Array(m.HIST - 1).fill(0), 10];
    const series = [{ data, color: '#ff0000', max: 10 }];
    // one step is 10 canvas pixels; look for the line in the upper part of the last 3 columns
    const topRightRed = () => {
      const g = canvas.getContext('2d');
      const { data: px } = g.getImageData(canvas.width - 3, 0, 3, Math.round(canvas.height * 0.4));
      for (let i = 0; i < px.length; i += 4) if (px[i] > 128 && px[i + 3] > 128) return true;
      return false;
    };
    m.noteSample(performance.now());
    m.chart(canvas, series);
    const atStart = topRightRed();
    m.noteSample(performance.now() - 5000);
    m.chart(canvas, series);
    const atEnd = topRightRed();
    canvas.remove();
    return { atStart, atEnd };
  });
  expect(result).toEqual({ atStart: false, atEnd: true });
});

test('a gliding chart is drawn again once its newest point has moved a quarter pixel, not on every display frame', async ({ page }) => {
  await openPanel(page);
  const delays = await page.evaluate(async () => {
    const m = await import('/panel/main.js');
    const t = performance.now() + 1e9;
    m.noteSample(t - 1000);
    m.noteSample(t); // one sample a second
    return { narrow: m.glideRedrawMs(6), wide: m.glideRedrawMs(25) }; // a step of 6 and of 25 device pixels
  });
  // 6 px a second: a quarter pixel every ~42 ms; 25 px a second: every 10 ms
  expect(delays.narrow).toBeCloseTo(1000 / 24, 0);
  expect(delays.wide).toBeCloseTo(10, 0);
});
