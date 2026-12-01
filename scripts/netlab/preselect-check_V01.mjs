// Pre-selected cards: plays a short game vs 3 computers on the dev server
// (5181) at phone size. While waiting it taps a random card in the hand to
// pre-select it and never taps on its own turn unless nothing is set, then
// reports how many cards went down by themselves, how many picks were
// dropped for not following suit, and how many it had to play by hand.
//   node scripts/netlab/preselect-check_V01.mjs <outdir> [rounds=5]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2];
const ROUNDS = process.argv[3] || '5';
const W = 390, H = 844;
fs.mkdirSync(OUT, { recursive: true });
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] });
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
async function waitFor(fn, ms = 40000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(120); } throw new Error('timeout'); }
async function clickText(re) { await waitFor(() => page.evaluate((src) => { const b = [...document.querySelectorAll('button')].find((x) => new RegExp(src).test(x.textContent.trim()) && !x.disabled); if (b) { b.click(); return true; } return false; }, re.source)); }

await page.goto('http://localhost:5181/?test', { waitUntil: 'networkidle2' });
await page.waitForSelector('input[placeholder="Jorge"]');
await page.type('input[placeholder="Jorge"]', 'netA');
await page.type('input[placeholder="• • • •"]', '4242');
await clickText(/^Continue$/);
await waitFor(() => page.evaluate(() => !document.querySelector('input[placeholder="Jorge"]')));
await clickText(/^Create room$/);
await waitFor(() => page.evaluate(() => /\/room\//.test(location.pathname) && [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Start game')));
await page.evaluate((n) => { const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => /Auto/.test(o.text))); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(sel, n); sel.dispatchEvent(new Event('change', { bubbles: true })); }, ROUNDS);
await sleep(800);
await clickText(/^Start game$/);

const state = () => page.evaluate(() => {
  const r = window.__wizardRoom;
  if (!r) return null;
  const cards = [...document.querySelectorAll('[data-hand-card]')].filter((e) => getComputedStyle(e).visibility !== 'hidden');
  return {
    status: r.status, round: r.currentRound, turn: r.playerOrder[r.currentPlayerIndex],
    th: r.trickHistory.length, tip: r.trickInProgress.length,
    hand: cards.length,
    queued: document.querySelector('[data-queued]')?.getAttribute('data-hand-card') ?? null,
    armed: document.querySelector('[data-armed]')?.getAttribute('data-hand-card') ?? null,
    glow: !!document.querySelector('.animate-legal-glow'),
    note: /follow suit/.test(document.body.textContent),
    strip: document.querySelector('[data-action-strip]')?.textContent.trim() ?? '',
  };
});
// A point on the card that is really its own (the fan overlaps).
const cardPoint = (pick) => page.evaluate((pick) => {
  let els = [...document.querySelectorAll('[data-hand-card]')].filter((e) => getComputedStyle(e).visibility !== 'hidden');
  if (pick === 'glow') els = els.filter((e) => e.classList.contains('animate-legal-glow'));
  else if (pick !== 'any') els = els.filter((e) => e.getAttribute('data-hand-card') === pick);
  if (!els.length) return null;
  const el = els[Math.floor(Math.random() * els.length)];
  const b = el.getBoundingClientRect();
  for (const fy of [0.2, 0.5, 0.8]) for (const fx of [0.15, 0.3, 0.5, 0.7, 0.85]) {
    const x = b.left + b.width * fx, y = b.top + b.height * fy;
    if (document.elementFromPoint(x, y)?.closest('[data-hand-card]') === el) return { x, y, id: el.getAttribute('data-hand-card') };
  }
  return null;
}, pick);

const log = [];
const say = (...a) => { const line = a.join(' '); log.push(line); console.log(line); };
let oneTapSets = 0, armedSeen = 0, shotArmed = false;
let picks = 0, drops = 0, manual = 0, played = 0, dealt = 0;
let lastHand = null, lastRound = 0, noteSeen = false, shotQueued = false, shotNote = false, myTurnSince = 0;
const t0 = Date.now();
while (Date.now() - t0 < 8 * 60_000) {
  const s = await state();
  if (!s) { await sleep(150); continue; }
  if (s.status === 'finished') break;
  if (s.status === 'scoring') { try { await clickText(/^(Next round|Finish game)/); } catch {} await sleep(1200); continue; }
  if (s.status === 'bidding' && s.turn === 'netA') {
    await sleep(700);
    await page.evaluate(() => { const bs = [...document.querySelectorAll('button.chip')].filter((x) => !x.disabled && /^\d+$/.test(x.textContent.trim())); bs[Math.floor(bs.length / 2)]?.click(); });
    await sleep(500); continue;
  }
  if (s.status !== 'playing') { await sleep(100); continue; }
  if (s.round !== lastRound) { lastRound = s.round; lastHand = s.hand; dealt += s.hand; }
  if (lastHand !== null && s.hand < lastHand) { played += lastHand - s.hand; }
  lastHand = s.hand;
  if (s.note && !noteSeen) { drops++; say(`r${s.round} pick dropped: has to follow suit`); if (!shotNote) { shotNote = true; await page.screenshot({ path: path.join(OUT, 'note.png') }); } }
  noteSeen = s.note;
  if (s.glow) {
    // My turn. A set card should go by itself; only step in when none is.
    if (!myTurnSince) myTurnSince = Date.now();
    if (!s.queued && Date.now() - myTurnSince > 900) {
      const c = await cardPoint('glow');
      if (c) { await page.mouse.click(c.x, c.y); manual++; say(`r${s.round} played by hand ${c.id}`); await sleep(400); myTurnSince = 0; }
    }
  } else {
    myTurnSince = 0;
    if (!s.queued && s.hand > 0) {
      const c = await cardPoint('any');
      if (c) {
        // First tap only arms the card; the second one sets it.
        await page.mouse.click(c.x, c.y);
        await sleep(200);
        const mid = await state();
        if (mid?.queued) { oneTapSets++; say(`r${s.round} ONE TAP SET ${mid.queued}: should not happen`); }
        if (mid?.armed === c.id) {
          armedSeen++;
          if (!shotArmed && mid.hand >= 3 && !mid.glow) {
            const buf = await page.screenshot({ clip: { x: 0, y: 380, width: W, height: 464 } });
            // Keep it only if the tag was still up (the turn may have come).
            if ((await state())?.armed === c.id) { shotArmed = true; fs.writeFileSync(path.join(OUT, 'armed.png'), buf); }
          }
          // A second tap on the card must not set it either: only Yes does.
          const c2 = await cardPoint(c.id);
          if (c2) await page.mouse.click(c2.x, c2.y);
          await sleep(120);
          if ((await state())?.queued) { oneTapSets++; say(`r${s.round} TWO TAPS SET a card: should not happen`); }
          await page.evaluate(() => [...document.querySelectorAll('[data-preselect-ask] button')].find((b) => b.textContent.trim() === 'Yes')?.click());
        }
        await sleep(150);
        const after = await state();
        if (after?.queued) {
          picks++; say(`r${s.round} set ${after.queued} (turn: ${s.turn}) strip="${after.strip}"`);
          if (!shotQueued && after.hand >= 3) { shotQueued = true; await sleep(450); await page.screenshot({ path: path.join(OUT, 'queued.png') }); }
          if (after.hand >= 6) { await sleep(450); await page.screenshot({ path: path.join(OUT, `queued-${after.hand}.png`), clip: { x: 0, y: 440, width: W, height: 404 } }); }
        }
      }
    }
  }
  await sleep(80);
}
say(`ended: ${(await state())?.status} round ${(await state())?.round} after ${Math.round((Date.now() - t0) / 1000)} s`);
say(`taps that asked ${armedSeen}, taps on a card that set it without Yes ${oneTapSets} (must be 0)`);
say(`cards dealt ${dealt}, picks set ${picks}, dropped for suit ${drops}, played by hand ${manual}, went down by themselves ${dealt - manual}`);
fs.writeFileSync(path.join(OUT, 'log.txt'), log.join('\n'));
await browser.close();
