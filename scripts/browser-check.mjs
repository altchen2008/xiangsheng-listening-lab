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
    await page.getByRole('heading', { name: '公开演示' }).waitFor();
    assert.equal(await page.locator('#public-demo li').count(), 7);
    assert.match(await page.locator('#public-demo li a').first().getAttribute('href'), /BV1K3Gz6pEoo\/\?t=206$/);
    assert.equal(await page.locator('#input-panel').isVisible(), false);
    assert.equal(await page.getByRole('link', { name: '连接已启动的工作台' }).getAttribute('href'),
      'http://127.0.0.1:8765/studio.html');
    const job = '4'.repeat(32);
    await page.route('**/api/status', route => route.fulfill({ json: { studio: true, laughterTranscript: true } }));
    await page.route('**/api/jobs', route => route.fulfill({ status: 202, json: { job } }));
    await page.route('**/api/jobs/' + job, route => route.fulfill({ json: {
      state: 'done', stage: '完成', progress: 100,
      result: {
        title: '时间对齐测试', audio: './audio/challenge.wav',
        segments: [{ start: 0, end: 12, text: '前文。第一段台词。后文。' }],
        laughter: [{ start: 3.12, end: 4.85, text: '第一段台词。' }, { start: 7.23, end: 8.91, text: '' }],
      },
    } }));
    await page.reload();
    await page.getByLabel('B 站公开视频地址').fill('https://www.bilibili.com/video/BV1K3Gz6pEoo/');
    await page.getByRole('button', { name: '开始转写' }).click();
    await page.getByRole('heading', { name: '笑声与台词对照' }).waitFor();
    const laughter = await page.locator('#laughter li').allTextContents();
    assert.deepEqual(laughter, [
      '00:03.12 – 00:04.85第一段台词。',
      '00:07.23 – 00:08.91这段没有识别出台词',
    ]);
    await page.getByRole('button', { name: '播放 00:03.12 – 00:04.85' }).click();
    await page.waitForFunction(() => {
      const sound = document.querySelector('#studio-audio');
      return !sound.paused && sound.currentTime >= 3.12 && sound.currentTime < 4.85;
    });
    await page.close();
    console.log('Passed real browser flow at width ' + viewport.width);
  }
} finally {
  await browser.close();
}
