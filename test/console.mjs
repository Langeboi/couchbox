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
  await phone.route('http://phone.test/**', route => {
    if(route.request().method()==='GET') return route.fulfill({
      contentType:'text/html', body: readFileSync('src-tauri/src/phone.html')
    });
    requests.push(route.request().headers());
    return route.fulfill({ json:{ titles:[{title:'A <b>title</b>',system:'wiiu',id:'g1'},{title:'Second',system:'ps2',id:'g2'}],downloads:[['Example','Queued']] } });
  });
  await phone.goto('http://phone.test/#sample');
  await phone.waitForSelector('#titles li');
  assert.equal(phone.url(),'http://phone.test/');
  assert.equal(await phone.locator('#titles b').count(),0);
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),390);
  await phone.fill('#query','Second');
  assert.equal(await phone.locator('#titles li').count(),1);
  await phone.click('[data-key="text"]');
  await phone.click('[data-key="guide"]');
  await phone.click('#titles button');
  await phone.waitForLoadState('networkidle');
  assert.equal(requests[0].authorization,'Bearer sample');
  assert.equal(requests[1]['x-search'],'Second');
  assert.equal(requests[2]['x-button'],'guide');
  assert.equal(requests[3]['x-game'],'g2');
  assert.deepEqual(errors, []);
  console.log('Passed console settings, game controls, Guide, phone library and remote requests');
} finally {
  await browser.close();
}
