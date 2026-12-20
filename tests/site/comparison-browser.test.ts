import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, expect } from '@playwright/test';
import { renderSite } from '../../src/site/render.js';
import { siteInput, bindRun, limitedRun } from './fixtures.js';
import type { PublicSiteInput } from '../../src/site/types.js';

async function fixture(t: TestContext, input: PublicSiteInput, width = 1440) {
  const files = renderSite(input).files;
  const server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://127.0.0.1').pathname.slice(1) || 'index.html';
    response.setHeader('Content-Type', path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'text/javascript' : path.endsWith('.html') ? 'text/html' : 'application/json');
    if (!files.has(path)) response.statusCode = 404;
    response.end(files.get(path) ?? 'missing');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); });
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { page, url };
}
test('desktop cards and selected comparisons show two and then three trials side by side', { timeout: 60_000 }, async t => {
  const input = siteInput(), third = structuredClone(input.runs[0]!.submission);
  third.run_id = '01010101-1010-4010-8010-101010101010'; input.runs.push(bindRun(third, input.runs[0]!.task));
  const { page, url } = await fixture(t, input); await page.goto(url);
  const choices = page.locator('[data-compare-select]'), compare = page.getByRole('button', { name: 'Compare selected trials' });
  const cards = page.locator('[data-trial]');
  const [first, second] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()]);
  assert.equal(first!.y, second!.y); assert.ok(second!.x > first!.x);
  await expect(compare).toBeDisabled(); await choices.nth(0).check(); await expect(compare).toBeDisabled();
  await choices.nth(1).check(); await compare.click(); await expect(page.locator('#comparison-cards .trial-card')).toHaveCount(2);
  const positions = await page.locator('#comparison-cards .trial-card').evaluateAll(elements => elements.map(e => ({ x: e.getBoundingClientRect().x, y: e.getBoundingClientRect().y })));
  assert.equal(positions[0]!.y, positions[1]!.y); assert.ok(positions[1]!.x > positions[0]!.x);
  await choices.nth(2).check(); await expect(page.locator('#comparison-cards .trial-card')).toHaveCount(3);
  await page.locator('#comparison').screenshot({ path: join(tmpdir(), 'ack-comparison-desktop.png') });
  await page.getByRole('button', { name: 'Clear selection' }).click(); await expect(page.locator('#comparison')).toBeHidden();
  await expect(compare).toBeDisabled(); await expect(choices.nth(0)).not.toBeChecked();
});
test('mobile comparison scrolls within its own region without overflowing the page', { timeout: 60_000 }, async t => {
  const { page, url } = await fixture(t, siteInput(), 390); await page.goto(url);
  for (const choice of await page.locator('[data-compare-select]').all()) await choice.check();
  await page.getByRole('button', { name: 'Compare selected trials' }).click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('#comparison-cards').evaluate(e => e.scrollWidth > e.clientWidth), true);
  await page.locator('#comparison-cards').focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('#comparison-cards .trial-card')).toHaveCount(2);
  await page.locator('#comparison').screenshot({ path: join(tmpdir(), 'ack-comparison-mobile.png') });
});
test('filtering preserves explicit selection and contributor navigation reaches only accepted records', { timeout: 60_000 }, async t => {
  const input = siteInput(); input.runs[1]!.submission.configuration.observed.model.value = 'second-model';
  input.runs[1] = bindRun(input.runs[1]!.submission, input.runs[1]!.task);
  const { page, url } = await fixture(t, input); await page.goto(url);
  for (const choice of await page.locator('[data-compare-select]').all()) await choice.check();
  await page.getByLabel('Observed model', { exact: true }).selectOption('second-model');
  await expect(page.locator('[data-trial]:visible')).toHaveCount(1);
  await page.getByRole('button', { name: 'Compare selected trials' }).click();
  await expect(page.locator('#comparison-cards .trial-card')).toHaveCount(2);
  await page.locator('#comparison-cards .credit a').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(input.runs[0]!.submission.contributor);
  await expect(page.locator('[data-trial]')).toHaveCount(2);
  await page.screenshot({ path: join(tmpdir(), 'ack-contributor.png'), fullPage: true });
  await page.locator('[data-trial] h3 a').first().click();
  await expect(page.getByRole('heading', { name: 'Task verification findings' })).toBeVisible();
});
test('comparison and profile pages preserve limited labels and cannot execute metadata or fetch avatars', { timeout: 60_000 }, async t => {
  const input = siteInput(), limited = limitedRun(); input.runs[0] = limited;
  input.runs[1]!.task = structuredClone(input.runs[1]!.task);
  input.runs[1]!.task.title = '<img src="https://tracker.invalid/x" onerror="window.pwned=true">';
  input.runs[1] = bindRun(input.runs[1]!.submission, input.runs[1]!.task);
  const { page, url } = await fixture(t, input), requests: string[] = [], errors: string[] = [];
  page.on('request', r => requests.push(r.url())); page.on('pageerror', e => errors.push(e.message));
  await page.goto(url); for (const choice of await page.locator('[data-compare-select]').all()) await choice.check();
  await page.getByRole('button', { name: 'Compare selected trials' }).click();
  await expect(page.locator('#comparison').getByText('Accepted · limited evidence', { exact: true })).toBeVisible();
  await expect(page.locator('#comparison').getByText('Unavailable', { exact: true }).first()).toBeVisible();
  await page.locator('#comparison-cards .credit a').first().click();
  await expect(page.getByText('Accepted · limited evidence', { exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => Object.hasOwn(window, 'pwned')), false);
  assert.ok(requests.every(request => request.startsWith(url))); assert.deepEqual(errors, []);
});
