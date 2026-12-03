// Run against an HTTP preview. Playwright is installed by GitHub Actions.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:8000/';
const browser = await chromium.launch();
try {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport });
    const faults = [];
    page.on('pageerror', error => faults.push(error.message));
    await page.goto(url);
    const clips = page.locator('#segments button');
    await clips.first().waitFor();
    assert.equal(await clips.count(), 8);
    assert.equal(await page.locator('#review').isVisible(), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await clips.first().click();
    assert.equal(await page.locator('#marks-count').innerText(), '1');
    await page.locator('#play').click();
    await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.1);
    await page.locator('#primary').click();
    const laughReplay = page.getByRole('button', { name: /听检测到的笑声/ });
    assert.equal(await laughReplay.count(), 4);
    const equivalentRow = page.locator('.review-row').nth(2);
    assert.match(await equivalentRow.innerText(), /早上6点，他问您醒了吗？/);
    assert.equal(await equivalentRow.locator('.diff-button').count(), 0);
    await page.locator('.diff-button').first().click();
    await page.waitForFunction(() => document.querySelector('audio').currentTime > 3);
    await page.waitForFunction(() => document.querySelector('audio').paused, undefined, { timeout: 15000 });
    await page.locator('#primary').click();
    assert.equal(await page.locator('.score-card').count(), 2);
    assert.equal(await page.locator('[data-group=clean] .score-value').innerText(), '0.0%');
    assert.equal(await page.locator('[data-group=laughter] .score-value').innerText(), '8.8%');
    assert.match(await page.locator('#results').innerText(), /YAMNet 短窗检测\s+100\.0%\s+答对 8\/8 段 · 命中 4 · 漏报 0 · 误报 0/);
    await page.locator('#restart').click();
    assert.equal(await page.locator('#marks-count').innerText(), '0');
    assert.equal(await page.locator('#review').isVisible(), false);
    assert.deepEqual(faults, []);
    await page.getByRole('link', { name: '视频转写' }).click();
    await page.getByRole('heading', { name: '打开本地转写工作台' }).waitFor();
    assert.equal(await page.getByRole('link', { name: '连接已启动的工作台' }).getAttribute('href'),
      'http://127.0.0.1:8765/studio.html');
    await page.close();
    console.log('Passed real browser flow at width ' + viewport.width);
  }
} finally {
  await browser.close();
}
