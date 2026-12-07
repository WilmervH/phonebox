const { test, expect } = require('@playwright/test');

test.use({ timezoneId: 'UTC' });

// The clock's colon used to blink with an infinite CSS animation. A running animation makes the browser produce a frame on
// every display refresh (120 a second on a 120 Hz phone) even though the colon changes only once a second, which kept the
// panel at several times the CPU it needs. The clock dims the colon itself on odd seconds, from its own tick, and the
// change fades over the second with an opacity transition, which the compositor runs without the page's main thread.
async function mountClock(page, iso) {
  await page.clock.install({ time: new Date(iso) });
  await page.goto('/panel/');
  await page.clock.setFixedTime(new Date(iso));
  await page.evaluate(async () => {
    await import('/panel/main.js');
    const { W } = await import('/panel/registry.js');
    const box = document.createElement('section');
    box.id = 'clock-fixture';
    box.style.cssText = 'position: fixed; left: 0; top: 0; width: 400px; height: 200px';
    document.body.append(box);
    const widget = W.clock.create(box, { o: { status: false, date: false, weather: false }, page: { id: 'fixture' }, w: { id: 'clock' } });
    window.tickClock = () => widget.update('tick');
    window.tickClock();
  });
  return page.locator('#clock-fixture .clock .colon');
}

test('the clock colon has no running animation', async ({ page }) => {
  const colon = await mountClock(page, '2026-01-01T12:15:00Z');
  await expect(colon).toBeVisible();
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.matches?.('.clock .colon')).length);
  expect(running, 'EXPECTED: no CSS animation on the colon | ACTUAL: ' + running).toBe(0);
  expect(await colon.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});

test('the colon is dimmed on odd seconds and bright on even ones', async ({ page }) => {
  const colon = await mountClock(page, '2026-01-01T12:15:00Z'); // second 0
  // the settled opacity: the fade towards it is finished at once
  const opacity = () => colon.evaluate((el) => { el.getAnimations().forEach((a) => a.finish()); return Number(getComputedStyle(el).opacity); });
  const at = async (iso) => { await page.clock.setFixedTime(new Date(iso)); await page.evaluate(() => window.tickClock()); };
  expect(await opacity()).toBeCloseTo(0.55, 2);
  await at('2026-01-01T12:15:01Z');
  expect(await opacity()).toBeCloseTo(0.2, 2);
  await at('2026-01-01T12:15:02Z');
  expect(await opacity()).toBeCloseTo(0.55, 2);
  await at('2026-01-01T12:15:59Z');
  expect(await opacity()).toBeCloseTo(0.2, 2);
});

test('the colon fades between bright and dim over the second instead of switching', async ({ page }) => {
  const colon = await mountClock(page, '2026-01-01T12:15:00Z');
  await page.clock.setFixedTime(new Date('2026-01-01T12:15:01Z'));
  await page.evaluate(() => window.tickClock());
  const fade = await colon.evaluate((el) => el.getAnimations().map((a) => ({
    property: a.transitionProperty, duration: a.effect.getTiming().duration, iterations: a.effect.getTiming().iterations,
  })));
  expect(fade).toHaveLength(1);
  expect(fade[0].property).toBe('opacity');
  expect(fade[0].duration).toBeGreaterThanOrEqual(500);
  expect(fade[0].duration).toBeLessThanOrEqual(1000);
  expect(fade[0].iterations).toBe(1);
  expect(await colon.evaluate((el) => getComputedStyle(el).willChange)).toBe('opacity');
});

test('on e-ink the colon switches without a fade', async ({ page }) => {
  const colon = await mountClock(page, '2026-01-01T12:15:00Z');
  await page.evaluate(() => document.body.classList.add('e-ink'));
  await page.clock.setFixedTime(new Date('2026-01-01T12:15:01Z'));
  await page.evaluate(() => window.tickClock());
  expect(await colon.evaluate((el) => el.getAnimations().length)).toBe(0);
});
