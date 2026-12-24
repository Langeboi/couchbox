import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const p = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  p.setDefaultTimeout(4500);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('http://127.0.0.1:5173');
  await p.waitForSelector('.profiles');
  await p.keyboard.press('Enter');
  await p.click('.icon-btn[title="Settings"]');
  await p.locator('.setting', { hasText: 'Console center' }).click();
  await p.waitForSelector('.center-panel');
  const key = (k) => p.keyboard.press(k);
  await p.locator('.center-list .menu-item', { hasText: 'RAM reserve' }).hover();
  await key('Enter');
  await p.waitForFunction(() => document.querySelector('.center-list').innerText.includes('4096 MiB'));
  await key('Escape');
  await key('Escape');
  await key('F8');
  await p.waitForSelector('.center-panel');
  await key('Escape');
  await key('o');
  await p.getByText('Game controls', { exact: true }).click();
  await p.waitForSelector('.center-panel');
  await key('Enter');
  await p.waitForFunction(() => document.querySelector('.center-list').innerText.includes('Original'));
  await key('Escape');
  await key('Escape');
  await key('Home');
  await p.waitForSelector('.guide');
  await p.locator('[aria-label="Console center"]').click();
  await p.waitForSelector('.center-panel');
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  phone.setDefaultTimeout(4500);
  phone.on('pageerror', (e) => errors.push(e.message));
  const requests = [];
  let snapshot = {
    games: [
      { title: 'A <b>title</b>', platform: 'Wii U', state: 'suspended' },
      { title: 'Second', platform: 'PlayStation 2', active: true, playedMs: 120000 },
      { title: 'Long'.repeat(30), platform: 'Steam' },
    ],
    reading: { cpu: 20, gpu: 80, frames: { fps: 60 } },
    downloads: [{ name: 'Example', phase: 'Downloading', done: 50, total: 100 }],
  };
  await phone.route('http://phone.test/**', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        contentType: 'text/html',
        body: readFileSync('src-tauri/src/phone.html'),
      });
    requests.push(route.request());
    return route.fulfill({ json: snapshot });
  });
  await phone.goto('http://phone.test/#sample');
  await phone.waitForSelector('.game');
  assert.equal(phone.url(), 'http://phone.test/');
  assert.equal(await phone.locator('#library b,button,input,form,a').count(), 0);
  assert.equal(await phone.locator('#game').textContent(), 'Second');
  assert.match(await phone.locator('#transfers').innerText(), /50%/);
  assert.match(await phone.locator('#library').innerText(), /Suspended/);
  assert.match(await phone.locator('#subtitle').innerText(), /60 FPS/);
  for (const width of [320, 390, 768, 1280]) {
    await phone.setViewportSize({ width, height: 844 });
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), width);
  }
  snapshot = { games: [], downloads: [], reading: null };
  await phone.waitForSelector('#transfers .empty');
  assert.equal(await phone.locator('#library .game').count(), 0);
  assert.equal(await phone.locator('#metrics strong').first().textContent(), '—');
  assert.ok(requests.length >= 2);
  for (const req of requests) {
    assert.equal(req.url(), 'http://phone.test/status');
    assert.equal(req.headers().authorization, 'Bearer sample');
    assert.equal(req.headers()['x-button'], undefined);
  }
  assert.deepEqual(errors, []);
  console.log('Passed console settings, game controls, Guide and read-only dashboard checks');
} finally {
  await browser.close();
}
