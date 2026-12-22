import { chromium } from 'playwright';

const baseURL = process.env.JINXIN_URL ?? 'http://127.0.0.1:4180/';
const browser = await chromium.launch(process.env.CI ? {} : { channel: 'chrome' });
const samples = [];
try {
  for (let i = 0; i < 5; i++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    const images = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(r => /\/img\//.test(r.name))
      .map(r => ({ path: new URL(r.name).pathname, bytes: r.transferSize })));
    samples.push({ bytes: images.reduce((sum, image) => sum + image.bytes, 0), images });
    await context.close();
  }
  console.log(JSON.stringify({ samples, medianBytes: samples.map(s => s.bytes).sort((a,b)=>a-b)[2] }, null, 2));
} finally {
  await browser.close();
}
