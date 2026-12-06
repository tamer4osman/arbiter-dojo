import { chromium } from '@playwright/test';

const base = 'http://localhost:3000';
const outDir = '/tmp/render';
import { mkdirSync } from 'fs';
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

// 1. title / credits screen
await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('text=PRESS START', { timeout: 45000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${outDir}/1-title-credits.png` });
console.log('title screen ok');

// 2. character select
await page.keyboard.press('Space');
await page.waitForSelector('text=SELECT YOUR FIGHTER', { timeout: 15000 });
await page.waitForTimeout(900);
await page.screenshot({ path: `${outDir}/2-character-select.png`, fullPage: false });
console.log('character select ok');

// 3. fight screen (let it run a bit)
await page.getByRole('button', { name: 'FIGHT', exact: true }).click();
await page.waitForSelector('canvas', { timeout: 15000 });
await page.waitForTimeout(3500);
await page.screenshot({ path: `${outDir}/3-fight.png` });
console.log('fight screen ok');

// fps quick sample
const fps = await page.evaluate(() => new Promise((res) => {
  let frames = 0;
  const start = performance.now();
  const tick = () => {
    frames++;
    if (performance.now() - start < 2000) requestAnimationFrame(tick);
    else res(Math.round(frames / ((performance.now() - start) / 1000)));
  };
  requestAnimationFrame(tick);
}));
console.log('rAF fps during fight ~', fps);

await browser.close();
console.log('VISUAL CHECK COMPLETE');
