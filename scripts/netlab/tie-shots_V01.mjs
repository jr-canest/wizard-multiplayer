// The game-over screen with a tie at the top. Plays a 1-round game vs 3
// computers on the dev server (5181) and rewrites the FINAL scores the page
// receives so the top is shared, then shoots the title.
//   node scripts/netlab/tie-shots_V01.mjs <outdir> [you|others|three]
//   you    = you and one other share first (default)
//   others = two other players share first, you are third
//   three  = you and two others share first
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
const [OUT, MODE = 'you'] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-first-run'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.evaluateOnNewDocument((mode) => {
  const SCORES = { you: [210, 210, 180, 150], others: [180, 210, 210, 150], three: [210, 210, 210, 150] }[mode];
  const desc = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage');
  Object.defineProperty(WebSocket.prototype, 'onmessage', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(fn) {
      desc.set.call(this, fn && ((ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.t === 'state' && msg.room?.status === 'finished') {
            // Seat 0 is the signed-in player (the room's creator).
            msg.room.playerOrder.forEach((n, i) => { msg.room.cumulativeScores[n] = SCORES[i]; });
            return fn.call(this, new MessageEvent('message', { data: JSON.stringify(msg) }));
          }
        } catch { /* 'pong' and friends */ }
        return fn.call(this, ev);
      }));
    },
  });
}, MODE);
async function waitFor(fn, ms = 60000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(120); } throw new Error('timeout'); }
async function clickText(re) { await waitFor(() => page.evaluate((src) => { const b = [...document.querySelectorAll('button')].find((x) => new RegExp(src).test(x.textContent.trim()) && !x.disabled); if (b) { b.click(); return true; } return false; }, re.source)); }
const st = () => page.evaluate(() => { const r = window.__wizardRoom; return r && { status: r.status, turn: r.playerOrder[r.currentPlayerIndex] }; });
await page.goto('http://localhost:5181/?test', { waitUntil: 'networkidle2' });
await page.waitForSelector('input[placeholder="Jorge"]');
await page.type('input[placeholder="Jorge"]', 'netA');
await page.type('input[placeholder="• • • •"]', '4242');
await clickText(/^Continue$/);
await waitFor(() => page.evaluate(() => !document.querySelector('input[placeholder="Jorge"]')));
await clickText(/^Create room$/);
await page.waitForSelector('#rounds');
await page.evaluate(() => { const sel = document.querySelector('#rounds'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, '1'); sel.dispatchEvent(new Event('change', { bubbles: true })); });
await sleep(400);
await clickText(/^Start game$/);
await waitFor(async () => {
  const r = await st();
  if (r?.status === 'finished') return true;
  if (r?.status === 'bidding' && r.turn === 'netA') await page.evaluate(() => { const b = [...document.querySelectorAll('button.chip')].filter((x) => !x.disabled && /^\d+$/.test(x.textContent.trim()))[0]; b && b.click(); });
  if (r?.status === 'playing' && r.turn === 'netA') {
    const el = await page.$('.animate-legal-glow');
    if (el) { const bb = await el.boundingBox(); if (bb) await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); await sleep(500); }
  }
  return false;
}, 90000);
await sleep(4200);
await page.screenshot({ path: path.join(OUT, `tie-${MODE}-title.png`), clip: { x: 0, y: 0, width: 390, height: 330 } });
console.log(MODE, await page.evaluate(() => document.querySelector('.font-display, h1, h2')?.textContent));
await browser.close();
