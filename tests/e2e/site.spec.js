import { test, expect } from '@playwright/test';
import { findOverlaps, svgTextOutside, sidewaysScroll } from './layout.js';

const PAGES = [
  { path: '/index.html', ready: async (p) => expect(p.locator('#hero-status')).toContainText('%') },
  { path: '/diagnose.html', ready: async (p) => expect(p.locator('#result .verdict')).toBeVisible() },
  { path: '/cases.html', ready: async (p) => expect(p.locator('.case .tag')).toHaveCount(4, { timeout: 60_000 }) },
  { path: '/method.html', ready: async (p) => expect(p.locator('#ev-bars li')).toHaveCount(4) },
];

function watch(page) {
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' || url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    problems.push(`external request: ${url.href}`);
    return route.abort();
  });
  return problems;
}

for (const pg of PAGES) {
  test(`${pg.path} is clean: no overlaps, no sideways scroll, no errors, strict CSP`, async ({ page }) => {
    const problems = watch(page);
    await page.goto(pg.path);
    await pg.ready(page);
    await page.waitForTimeout(400);

    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toMatch(/unsafe-eval(?!')/);
    // No inline code or styles in what the server sends (scripts may still
    // set styles through the CSSOM, which CSP allows).
    const html = await (await page.request.get(pg.path)).text();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i);

    expect(await page.evaluate(sidewaysScroll)).toBeLessThanOrEqual(0);
    expect(await page.evaluate(findOverlaps)).toEqual([]);
    expect(await page.evaluate(svgTextOutside)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('clicking the wall adds a reading and diagnosing updates the verdict', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/diagnose.html');
  await expect(page.locator('#result .verdict')).toBeVisible();
  const rows = page.locator('#table tbody tr');
  const before = await rows.count();
  const box = await page.locator('.wall-face').boundingBox();
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.3);
  await expect(rows).toHaveCount(before + 1);
  await expect(page.locator('#result')).toContainText('Press Diagnose');
  await page.locator('#run').click();
  await expect(page.locator('#result .verdict')).toBeVisible();
  await expect(page.locator('#status')).toContainText('explanations');
  expect(await page.evaluate(findOverlaps)).toEqual([]);
  expect(problems).toEqual([]);
});

test('every worked case is diagnosed as the cause it was made with', async ({ page }) => {
  await page.goto('/cases.html');
  await expect(page.locator('.case .tag')).toHaveCount(4, { timeout: 60_000 });
  await expect(page.locator('.tag.ok')).toHaveCount(4);
});

test('hostile JSON is shown as text and never becomes markup', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/diagnose.html');
  await expect(page.locator('#result .verdict')).toBeVisible();
  await page.locator('details.io summary').click();
  const evil = JSON.stringify({ wall: { width: '<img src=x onerror=alert(1)>', height: 2, material: 0 }, readings: [{ x: '"><svg onload=alert(1)>', y: 1, value: 1 }] });
  await page.locator('#json').fill(evil);
  await page.locator('#import').click();
  await expect(page.locator('#errors')).toContainText('Wall width');
  expect(await page.locator('img[src="x"], svg[onload]').count()).toBe(0);
  await page.locator('#json').fill('{"wall": 1');
  await page.locator('#import').click();
  await expect(page.locator('#errors')).toContainText('not valid JSON');
  expect(problems).toEqual([]);
});

test('a share link reproduces the wall', async ({ page }) => {
  await page.goto('/cases.html');
  await expect(page.locator('.case .tag')).toHaveCount(4, { timeout: 60_000 });
  const href = await page.locator('.case a[href^="diagnose.html#s="]').nth(1).getAttribute('href');
  await page.goto(`/${href}`);
  await expect(page.locator('#result .verdict')).toContainText('rising damp');
  await page.goto('about:blank');
  await page.goto('/diagnose.html#s=bm90LWpzb24');
  await expect(page.locator('#errors')).toContainText('JSON');
});

test('the honesty check runs in the browser', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'slow; once is enough');
  await page.goto('/method.html');
  await page.locator('#calib-run').click();
  await expect(page.locator('#calib-status')).toContainText('90% region held the leak', { timeout: 80_000 });
  await expect(page.locator('#calib tbody tr')).toHaveCount(12);
});
