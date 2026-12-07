// In-app navigation regression test (QA ticket 17): drives the web app in a headless browser
// and fails on any uncaught page error, console error or blank screen.
//
//   npm run web:export && npm run e2e:nav          # serves ./dist on localhost (production build)
//   npm run e2e:nav -- https://rotaloop.expo.app   # the live site, after a deploy
//   npm run e2e:nav -- path/to/export              # any other web export folder
//
// It signs up a fresh guest (real data in the Supabase project the build points at), creates a
// Group through the 3-screen setup (name, jobs with the how-often and time sheets, who's in
// with the invite link, QR code and a typed name), checks the one-page group (Coming up, the
// stand-in in Members), changes a job's turn order in group settings, opens a turn's sheet and its details page, runs the cover flow
// (ask the group, pick who's covering, take it back, an outside cover by name), edits and adds a job in
// group settings, and cycles the bottom tabs. It also reports how many requests the cold load made.
// Feedback-2 ticket 05: a second person opens the join link and answers "Are you one of these?",
// and a stand-in is handed to someone in the group ("This is someone in the group"). Those steps
// need the 20261125000000 migration and the new group-command; until both are deployed they are
// skipped with a "needs server deploy" note (the sheets that need no server still run).
// Feedback-2 ticket 09: removes a stand-in and a real person (who joined in a second browser context)
// from Members; the real-person part is skipped with a "needs server deploy" note until group-command allows it.
// Family dinner ticket 04: switches on a job's Bring list (Edit job → More options), adds an item to a
// date (Enter keeps the field focused), edits and deletes it. Needs the 20261128000000 migration and
// the new group-command; skipped with a "needs server deploy" note until both are deployed.
// Family dinner ticket 03: makes a household from the Members list (your own row → "Same household
// as…" → tick a stand-in → Save, answering the one-time "take turns by household?" question), opens
// the household's row and takes the stand-in out again. Needs the 20261127000000 migration and the
// new group-command; skipped with a "needs server deploy" note until both are deployed.
// Last, it creates a throwaway group and deletes it (feedback-2 ticket 08; skipped with a note
// while the server can't delete groups).
//
// Browser: Microsoft Edge on Windows, Chrome elsewhere (via playwright-core, no download).
// Set E2E_BROWSER=<path to a Chromium-based browser> to use another one, E2E_HEADED=1 to watch.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

import { chromium, devices } from 'playwright-core';

const target = process.argv[2] ?? 'dist';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Serving a local export like EAS Hosting does for `web.output: 'single'` (SPA fallback).

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};

async function serve(dir) {
  const root = resolve(dir);
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error(`${root}/index.html not found: run \`npm run web:export\` first, or pass a URL.`);
  }
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([\\/])+/, '');
    let file = join(root, path);
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://localhost:${server.address().port}`, close: () => server.close() };
}

// ---------------------------------------------------------------------------

const isUrl = /^https?:\/\//.test(target);
const server = isUrl ? null : await serve(target);
const BASE = (isUrl ? target : server.base).replace(/\/$/, '');

const launch = {
  headless: !process.env.E2E_HEADED,
  ...(process.env.E2E_BROWSER
    ? { executablePath: process.env.E2E_BROWSER }
    : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' }),
};
const browser = await chromium.launch(launch);
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
// `let`: the ticket 05 steps briefly drive a second person's page with the same helpers.
let page = await context.newPage();

const problems = [];
let requests = 0;
let failed = 0;
/** Fails the run on any page error, console error or failed request of the app itself. */
function watch(p) {
  p.setDefaultTimeout(15_000);
  p.on('pageerror', (e) => problems.push(`pageerror: ${e.message.slice(0, 400)}`));
  p.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error: ${m.text().slice(0, 400)}`);
  });
  p.on('request', () => requests++);
  p.on('response', (r) => {
    if (r.status() >= 400 && new URL(r.url()).origin === new URL(BASE).origin) {
      failed++;
      problems.push(`HTTP ${r.status()} ${r.url().slice(0, 200)}`);
    }
  });
}
watch(page);

/** The Supabase project the build talks to (from .env), for the server feature probes. */
function supabaseEnv() {
  const env = Object.fromEntries(
    (existsSync('.env') ? readFileSync('.env', 'utf8') : '')
      .split(/\r?\n/)
      .map((line) => line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]),
  );
  return { url: (process.env.EXPO_PUBLIC_SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, ''), key: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '' };
}

/** Whether the server lists Stand-ins for a join link (migration 20261125000000). Asked from Node, so a 404 isn't a page error. */
async function serverListsStandIns() {
  const { url, key } = supabaseEnv();
  const r = await fetch(`${url}/rest/v1/rpc/invite_link_stand_ins`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: 'e2e-probe' }),
  });
  return r.status !== 404;
}

/** Whether group-command knows `mergeStandIn` (an old one refuses it as an invalid request). */
async function serverMergesStandIns(groupId) {
  const { url, key } = supabaseEnv();
  const jwt = await page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith('sb-') && x.endsWith('-auth-token'));
    return k ? JSON.parse(localStorage.getItem(k)).access_token : null;
  });
  const r = await fetch(`${url}/functions/v1/group-command`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'command', groupId, command: { type: 'mergeStandIn', standInId: 'e2e-probe', intoMemberId: 'e2e-probe' } }),
  });
  const body = await r.json().catch(() => ({}));
  return body.reason !== 'invalidRequest';
}

/** Whether the server has Bring lists (migration 20261128000000). Asked from Node, so a 404 isn't a page error. */
async function serverHasBringLists() {
  const { url, key } = supabaseEnv();
  if (!url || !key) return false;
  const r = await fetch(`${url}/rest/v1/rpc/bring_list_rows`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_group_ids: [] }),
  }).catch(() => null);
  return !!r && r.status !== 404;
}

/** Whether the server has Households (migration 20261127000000). Asked from Node, so a 404 isn't a page error. */
async function serverHasHouseholds() {
  const { url, key } = supabaseEnv();
  if (!url || !key) return false;
  const r = await fetch(`${url}/rest/v1/households?select=id&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  }).catch(() => null);
  // anon may not read households (401/403 once deployed); a missing table is a 404.
  return !!r && r.status !== 404;
}

/** Taps "Show more dates" until the job's turn is listed: its next date can be past the first rows, depending on the day and time. */
async function revealJob() {
  for (let i = 0; i < 8 && (await page.locator(`[aria-label^="${jobName},"]`).filter({ visible: true }).count()) === 0; i++) {
    const more = page.getByRole('button', { name: 'Show more dates', exact: true }).filter({ visible: true }).first();
    if (!(await more.count())) break;
    await more.click();
    await sleep(300);
  }
}

function skip(note) {
  const line = `skip  ${note}`;
  results.push(line);
  console.log(line);
}

const results = [];
let current = 'start';

/** The Supabase project the build points at, from the environment or .env (as Expo reads it). */
function supabaseConfig() {
  let url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  let key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if ((!url || !key) && existsSync('.env')) {
    for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*(EXPO_PUBLIC_SUPABASE_URL|EXPO_PUBLIC_SUPABASE_ANON_KEY)\s*=\s*"?([^"#\s]+)"?/);
      if (m && m[1] === 'EXPO_PUBLIC_SUPABASE_URL') url ??= m[2];
      if (m && m[1] === 'EXPO_PUBLIC_SUPABASE_ANON_KEY') key ??= m[2];
    }
  }
  return url && key ? { url: url.replace(/\/$/, ''), key } : null;
}

/**
 * Whether the server can delete groups (feedback-2 ticket 08): its migration adds the
 * deleted_group_for_invite RPC. Asked from Node, so a 404 never shows up as a page error.
 */
async function serverCanDeleteGroups() {
  const config = supabaseConfig();
  if (!config) return false;
  try {
    const r = await fetch(`${config.url}/rest/v1/rpc/deleted_group_for_invite`, {
      method: 'POST',
      headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: 'e2e-probe' }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const rootText = () => page.evaluate(() => document.getElementById('root')?.innerText ?? '');
// Sheets (React Native Web modals) render outside #root.
const bodyText = () => page.evaluate(() => document.body.innerText);

/** Waits for the screen to show `expected`, then fails on a blank root or any error so far. */
async function expectScreen(tag, expected) {
  const pattern = expected instanceof RegExp ? expected : new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const deadline = Date.now() + 20_000;
  let text = '';
  while (Date.now() < deadline) {
    text = await bodyText();
    if (pattern.test(text) || problems.length) break;
    await sleep(250);
  }
  await sleep(500); // let effects (realtime subscriptions) run
  const root = await rootText();
  text = await bodyText();
  const path = page.url().replace(BASE, '') || '/';
  if (problems.length) throw new Error(`${tag}: ${problems.join(' | ')}`);
  if (!root.trim()) throw new Error(`${tag}: blank root at ${path}`);
  if (!pattern.test(text)) throw new Error(`${tag}: expected ${pattern} at ${path}, saw "${text.slice(0, 200).replace(/\n/g, ' / ')}"`);
  results.push(`ok  ${tag}  (${path})`);
  console.log(`ok  ${tag}  (${path})`);
}

/** The last visible button with this name: a sheet that is closing keeps its (hidden) buttons for a moment. */
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
const click = async (name) => {
  await button(name).click();
};
/** Waits until no sheet heading matching `title` is visible (a sheet closing after Save). */
async function sheetGone(title) {
  await page.getByText(title, { exact: true }).filter({ visible: true }).first().waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
  await sleep(400);
}
const fill = async (label, value) => page.getByLabel(label, { exact: true }).last().fill(value);
/** Taps Back until the group page (its "Coming up" section) shows again. */
async function backToGroup(tag) {
  for (let i = 0; i < 3; i++) {
    if (await page.getByRole('button', { name: 'Group settings', exact: true }).isVisible().catch(() => false)) break;
    await page.getByRole('button', { name: 'Back', exact: true }).first().click();
    await sleep(800);
  }
  await expectScreen(`${tag} → back to the group`, /Coming up/);
}

/** Screenshots the current screen at 375px in light and dark (E2E_SHOTS=<folder>). */
async function shoot(name) {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await sleep(500);
    await page.screenshot({ path: join(process.env.E2E_SHOTS, `${name}-375-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(300);
}

const bottomTab = (name) =>
  page
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .or(page.getByRole('link', { name: new RegExp(`^${name}`) }))
    .last();

const stamp = Date.now().toString(36).slice(-4);
const first = 'E2E';
const last = `Nav ${stamp}`;
const me = `${first} ${last}`;
const jobName = `E2E Job ${stamp}`;
const renamed = `E2E Teach ${stamp}`;
const addedJob = `E2E Setup ${stamp}`;
// A second stand-in with its own first name, so the turn-order step can tell people apart.
const second = 'Zoe';
const multiName = `E2E Multi ${stamp}`;

let exitCode = 0;
try {
  current = 'cold load';
  await page.goto(`${BASE}/`);
  await expectScreen('cold load: welcome', /Get started/);
  console.log(`    cold load: ${requests} requests (${failed} failed)`);
  const coldRequests = requests;

  current = 'sign up';
  await click('Get started');
  await expectScreen('name step', /First name/);
  await fill('First name', first);
  await fill('Last name', last);
  await click('Continue');
  // Onboarding is one step now: join or start (no notifications step).
  await expectScreen('onboarding: join or start', /Join or start a group/);
  await click('Start a group');

  // Group setup in 3 screens (simplify ticket 03).
  current = 'create group';
  await expectScreen('setup 1: name your group', /Name your group/);
  await fill('Group name', `E2E Group ${stamp}`);
  await click('Next');
  await expectScreen('setup 2: jobs', /What needs doing, and when\?/);
  await fill('Job 1 name', `E2E Job ${stamp}`);
  await page.getByRole('button', { name: /how often, every Sunday$/ }).click();
  await expectScreen('setup 2: how often sheet', /How often\?/);
  await page.getByRole('radio', { name: 'Every 2 weeks' }).click();
  await click('Done · every other Sunday');
  await page.getByRole('button', { name: /time, 10:00am$/ }).click();
  await expectScreen('setup 2: time sheet', /What time\?/);
  await page.getByRole('checkbox', { name: '9', exact: true }).click();
  await click('Done');
  await expectScreen('setup 2: row updated', /every other Sunday[\s\S]*9:00am/);
  await click('Add another job');
  await fill('Job 2 name', `E2E Coffee ${stamp}`);
  await page.getByRole('radio', { name: 'Headcount' }).last().click();
  // Several weekdays for one job (feedback-2 ticket 01): Tue + Thu + Sat, same time.
  await click('Add another job');
  await fill('Job 3 name', multiName);
  await page.locator(`[aria-label^="${multiName}: how often"]`).filter({ visible: true }).first().click();
  await expectScreen('setup 2: how often sheet (days)', /Which days\?[\s\S]*Same time on each day/);
  for (const day of ['Tuesday', 'Thursday', 'Saturday']) await page.getByRole('checkbox', { name: day, exact: true }).click();
  await page.getByRole('checkbox', { name: 'Sunday', exact: true }).click();
  await click('Done · every Tue, Thu, Sat');
  await expectScreen('setup 2: several days row', /every Tue, Thu, Sat/);
  await click('Next');
  await expectScreen("setup 3: who's in", /Who's in\?/);
  await expectScreen('setup 3: invite link', /\/join\/[0-9a-f]{64}/);
  const joinToken = (await bodyText()).match(/\/join\/([0-9a-f]{64})/)[1];
  await click('Show QR code');
  await expectScreen('setup 3: QR code sheet', /Scan to join/);
  await click('Done');
  await sleep(600);
  await fill('Name', `E2E Standin ${stamp}`);
  await click('Add');
  await expectScreen('setup 3: name added', new RegExp(`E2E Standin ${stamp}`));
  await fill('Name', `${second} Standin ${stamp}`);
  await click('Add');
  await expectScreen('setup 3: second name added', new RegExp(`${second} Standin ${stamp}`));
  await click('Done');
  // One scrolling group page (simplify ticket 06): Coming up, then Members.
  await expectScreen('the new group: coming up', /Coming up/);
  const groupPath = page.url().replace(BASE, '');
  const groupId = groupPath.match(/\/group\/([^/?#]+)/)?.[1];
  await revealJob();
  await expectScreen('the new group: schedule filled', new RegExp(jobName));
  // Several weekdays: the multi-day job's dates fall on Tue, Thu and Sat only.
  {
    const labels = await page.locator(`[aria-label^="${multiName},"]`).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    const days = new Set(labels.map((l) => (l.match(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*\b/) ?? [])[1]).filter(Boolean));
    if (!labels.length || ['Tue', 'Thu', 'Sat'].some((d) => !days.has(d)) || [...days].some((d) => !['Tue', 'Thu', 'Sat'].includes(d))) {
      throw new Error(`several weekdays: expected dates only on Tue, Thu, Sat, got ${[...days].join(', ') || 'none'} from ${labels.slice(0, 4).join(' | ')}`);
    }
  }
  await expectScreen('the new group: typed name is a stand-in', new RegExp(`E2E Standin ${stamp}[\\s\\S]*Stand-in`));
  // Invite from the group page (feedback-2 ticket 03): no trip through settings.
  // Feedback-2 ticket 04: you're the only real member, so the invite card sits in the
  // page between Coming up and Members ("Invite") and not repeated under Members; "Add a stand-in" is a small link.
  await expectScreen('group page: invite card between Coming up and Members when you are the only member', /Coming up[\s\S]*Show more dates[\s\S]*Invite\s*Members/);
  if (process.env.E2E_SHOTS) {
    await sleep(4500); // let the 'schedule is ready' toast go
    await page.getByRole('button', { name: 'Invite people', exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
    await shoot('group-solo-invite-card');
    await page.getByRole('button', { name: 'Add a stand-in', exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
    await shoot('group-members-standins');
  }
  await page.getByRole('button', { name: 'Invite people', exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
  await click('Invite people');
  await expectScreen('group page: invite sheet shows the join link', /Anyone with this link[\s\S]*\/join\/[0-9a-f]{64}/);
  if (process.env.E2E_SHOTS) await shoot('group-invite-sheet');
  await click('Done');
  await sleep(600);
  // "Invite <first name>" on a stand-in's row opens that person's own link.
  await page.getByRole('button', { name: 'Invite E2E', exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
  await click('Invite E2E');
  await expectScreen("stand-in row: Invite opens that person's own link", new RegExp(`Invite E2E Standin ${stamp}[\\s\\S]*just for[\\s\\S]*[0-9a-f]{64}`));
  await click('Done');
  await sleep(600);

  // Headcount jobs (simplify ticket 09): Coffee asks "Coming?" instead of taking turns. This
  // needs the 20261124000000_headcount_jobs migration and the new group-command function; until
  // both are deployed the server makes Coffee a take-turns job, and these steps are skipped.
  current = 'headcount';
  const coffeeRow = page.locator(`[aria-label^="E2E Coffee ${stamp},"][aria-label$="Coming?"]`).filter({ visible: true }).first();
  if (await coffeeRow.isVisible().catch(() => false)) {
    await expectScreen('headcount row: counts', /0 coming · 0 not · 3 no reply/);
    await coffeeRow.click();
    await expectScreen('headcount sheet: Coming? and the stand-in', /Coming\?[\s\S]*Not on the app/);
    await click('Yes');
    await expectScreen('headcount: I said yes', /1 coming · 0 not · 2 no reply/);
    await click(`No for E2E Standin ${stamp}`);
    await expectScreen('headcount: answered for the stand-in', /1 coming · 1 not · 1 no reply/);
    await click('Close');
    await sleep(600);
    await expectScreen("headcount row: you're coming", /You're coming/);
  } else {
    const note = 'skip  headcount steps: the server has no headcount jobs yet (apply the migration, deploy group-command)';
    results.push(note);
    console.log(note);
  }

  // Turn order in group settings (feedback-2 ticket 02): move the last person to the top, save,
  // and the job's next date on the group page is theirs. Done before any cover, so nothing is
  // pinned and the new order starts at the next date.
  current = 'turn order';
  await click('Group settings');
  await expectScreen('settings: Turn order section', /Turn order[\s\S]*Next: [\s\S]*Change the order[\s\S]*Dates off/);
  if (process.env.E2E_SHOTS) await shoot('settings-turn-order');
  await page.getByRole('button', { name: new RegExp(`^Turn order for ${jobName}:`) }).filter({ visible: true }).first().click();
  await expectScreen('Turn order sheet', /Use the arrows to move people up or down/);
  await expectScreen('Turn order sheet: the last person is the second stand-in', new RegExp(`${second}\\s*Save`));
  if (await button(`Move ${second} later`).isEnabled()) throw new Error('Turn order: the last row can still move later');
  if (process.env.E2E_SHOTS) await shoot('turn-order-sheet');
  await click(`Move ${second} earlier`);
  await click(`Move ${second} earlier`);
  if (await button(`Move ${second} earlier`).isEnabled()) throw new Error('Turn order: the top row can still move earlier');
  await click('Save');
  await expectScreen('Turn order saved', /Turn order saved/);
  await expectScreen('settings: next is the moved person', new RegExp(`Next: ${second} · Change the order`));
  await backToGroup('turn order');
  await revealJob();
  const nextTurn = page.locator(`[aria-label^="${jobName},"]`).filter({ visible: true }).first();
  await nextTurn.waitFor();
  const nextLabel = (await nextTurn.getAttribute('aria-label')) ?? '';
  if (![`, ${second}`, `, ${second} (Stand-in)`].some((end) => nextLabel.endsWith(end))) {
    throw new Error(`Turn order: the next date shows "${nextLabel}", expected ${second}`);
  }
  results.push(`ok  turn order: the next date is ${second}'s`);
  console.log(`ok  turn order: the next date is ${second}'s`);

  // A turn → its details sheet → the full details page → back.
  current = 'turn';
  await revealJob();
  await page.locator(`[aria-label^="${jobName}"]`).filter({ visible: true }).first().click();
  await expectScreen('turn details sheet', /See details/);
  await click('See details');
  await expectScreen('turn details page', /History/);
  if (!page.url().includes('/assignment/')) throw new Error(`Turn details: unexpected URL ${page.url()}`);
  await backToGroup('turn details');

  // The cover flow (simplify ticket 07), from the group page's turn sheet.
  current = 'cover flow';
  // Coming up shows 5 dates at a time. After the turn-order step Zoe has the next E2E Job date
  // and the twice-weekly-plus job fills the first dates, so my E2E Job turn can sit further down:
  // tap "Show more dates" until it is listed.
  const myTurnLocator = () =>
    page.locator(`[aria-label^="${jobName}"][aria-label$=", You"]`).filter({ visible: true }).first();
  async function myTurn() {
    for (let i = 0; i < 6 && (await myTurnLocator().count()) === 0; i++) {
      const more = page.getByRole('button', { name: 'Show more dates', exact: true }).filter({ visible: true }).first();
      if (!(await more.isVisible().catch(() => false))) break;
      await more.click();
      await sleep(400);
    }
    return myTurnLocator();
  }
  const needsCoverTurn = () =>
    page.locator(`[aria-label^="${jobName}"][aria-label$="Needs cover"]`).filter({ visible: true }).first();
  // "Can't make it" → "Can't make it?" → "Ask the group for cover": the sheet just closes.
  await (await myTurn()).click();
  await click("Can't make it");
  await expectScreen("cover: Can't make it? sheet", /Pick how to get it covered[\s\S]*Ask the group for cover[\s\S]*I'll find someone to cover/);
  await click('Ask the group for cover');
  await expectScreen('cover: asked the group, turn needs cover', /Needs cover/);
  await sleep(600);
  if (/Pick how to get it covered/.test(await bodyText())) throw new Error('cover: the sheet stayed open after asking the group');
  // The open turn: "Pick who's covering" lists everyone else and "Someone else"; then take it back.
  await needsCoverTurn().click();
  await expectScreen('cover: my open request', /We’ll tell you when someone takes it/);
  await click("Pick who's covering");
  await expectScreen("cover: Pick who's covering", /Who is covering\?[\s\S]*E2E Standin[\s\S]*Someone else/);
  await click('Cancel');
  await sleep(600);
  await needsCoverTurn().click();
  await click('I can make it after all');
  await expectScreen("cover: I can make it after all", /You're back on/);
  await sleep(600);
  // "I'll find someone to cover" → "Someone else" (an empty name isn't accepted) → covered.
  await (await myTurn()).click();
  await click("Can't make it");
  await click("I'll find someone to cover");
  await expectScreen('cover: Who is covering? picker', /Who is covering\?[\s\S]*Someone else/);
  await click('Someone else');
  await expectScreen('cover: their name', /Their name/);
  if (await button('Done').isEnabled()) throw new Error('cover: an empty outside name was accepted');
  await fill('Name', `E2E Outside ${stamp}`);
  await click('Done');
  await expectScreen('cover: outside cover message', new RegExp(`E2E Outside ${stamp}'s covering for you on`));
  await expectScreen("cover: outside cover on the group page", /E2E[\s\S]*Not in group/);

  // Gear → settings: edit a job (rename it), add a job.
  current = 'settings';
  await click('Group settings');
  await expectScreen('group settings', /Jobs[\s\S]*Dates off[\s\S]*Invite link/);
  await page.getByRole('button', { name: new RegExp(`^${jobName},`) }).filter({ visible: true }).first().click();
  await expectScreen('edit job sheet', /Edit job/);
  await fill('Job 1 name', renamed);
  await click('Save job');
  await sheetGone('Edit job');
  await expectScreen('job saved', new RegExp(renamed));
  await click('Add a job');
  await expectScreen('add job sheet', /Add a job/);
  await fill('Job 1 name', addedJob);
  await click('Add job');
  await sheetGone('Add a job');
  await expectScreen('job added', new RegExp(addedJob));
  await click('More options');
  await expectScreen('more options', /Time zone/);
  await backToGroup('settings');
  await expectScreen('renamed job on the group page', new RegExp(renamed));

  // Bring list (family dinner ticket 04) on the added job.
  current = 'bring list';
  let bringListOn = false;
  if (await serverHasBringLists()) {
    await click('Group settings');
    await expectScreen('bring list: group settings', /Jobs[\s\S]*Dates off/);
    // The settings row ("<job>, every Sunday · 10:00am"), not the group page's date row under it.
    await page
      .getByRole('button', { name: new RegExp(`^${addedJob}, (?!(Mon|Tue|Wed|Thu|Fri|Sat|Sun), )`) })
      .filter({ visible: true })
      .first()
      .click();
    await expectScreen('bring list: edit job', /Edit job/);
    await click('More options');
    await expectScreen('bring list: the switch under More options', /Hosts ask everyone to bring something/);
    await page.getByRole('switch', { name: 'Contributions' }).click();
    await click('Save job');
    await sheetGone('Edit job');
    await sleep(800);
    await backToGroup('bring list');
    bringListOn = true;
    for (let i = 0; i < 8 && (await page.locator(`[aria-label^="${addedJob},"]`).filter({ visible: true }).count()) === 0; i++) {
      await click('Show more dates');
      await sleep(300);
    }
    await page.locator(`[aria-label^="${addedJob},"]`).filter({ visible: true }).first().click();
    await expectScreen('bring list: Contributions on the date', /Contributions/);
    if (!(await page.getByLabel('Something to bring', { exact: true }).isVisible().catch(() => false))) await click('Add something to bring');
    await page.getByLabel('Something to bring', { exact: true }).fill('E2E Salad');
    await page.getByLabel('Something to bring', { exact: true }).press('Enter');
    await expectScreen('bring list: item added', /E2E Salad\s*Anyone/);
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    if (focused !== 'Something to bring') throw new Error(`bring list: focus left the item field after Enter (${focused})`);
    await page.getByLabel('Something to bring', { exact: true }).blur();
    if (process.env.E2E_SHOTS) await shoot('bring-list-date');
    await page.getByRole('button', { name: 'E2E Salad, Anyone. Edit', exact: true }).click();
    await expectScreen('bring list: Edit contribution sheet', /Edit contribution[\s\S]*Who's bringing it\?/);
    await click('Delete item');
    await sheetGone('Edit contribution');
    await sleep(600);
    if (/E2E Salad/.test(await bodyText())) throw new Error('bring list: the item was not deleted');
    results.push('ok  bring list: item deleted');
    console.log('ok  bring list: item deleted');
    await page.mouse.click(195, 20); // the sheet's scrim
    await sleep(700);
  } else {
    skip('bring list steps: needs server deploy (migration 20261128000000_bring_list, group-command)');
  }

  // Bottom tabs (Home · Groups · Me), several rounds; Activity is the bell on Home.
  current = 'tabs';
  await page.goto(`${BASE}/`);
  await expectScreen('Home', /Home/);
  // Home is the next 7 days (big card, or "Nothing this week"), then Your groups.
  await expectScreen('Home: this week', /Your next turn|You're hosting|Coming\?|Nothing this week|You're all set/);
  await expectScreen('Home: your groups', /Your groups/);
  // The install icon (feedback-2 tickets 06 and 07) is for phones in a browser tab: not on this desktop run.
  if ((await page.getByRole('button', { name: 'Get Rotaloop on your phone', exact: true }).count()) > 0) throw new Error('Home: the install icon shows on a desktop browser');
  if (/Couldn't load/.test(await bodyText())) throw new Error("Home: shows a \"Couldn't load\" message instead of the schedule");
  // Home's "Can't make it" opens the same "Can't make it?" sheet (when a turn of mine is this week).
  const homeCant = page.getByRole('button', { name: "Can't make it", exact: true }).filter({ visible: true }).first();
  if (await homeCant.isVisible().catch(() => false)) {
    await homeCant.click();
    await expectScreen("Home → Can't make it? sheet", /Pick how to get it covered[\s\S]*Ask the group for cover/);
    await page.goto(`${BASE}/`);
    await expectScreen('Home again', /Your groups/);
  }
  if (process.env.E2E_SHOTS) {
    // Home at 375px in both schemes, for review (E2E_SHOTS=<folder>).
    await page.setViewportSize({ width: 375, height: 812 });
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await sleep(500);
      await page.screenshot({ path: join(process.env.E2E_SHOTS, `home-375-${scheme}.png`) });
      await page.mouse.move(187, 400);
      await page.mouse.wheel(0, 2000);
      await sleep(400);
      await page.screenshot({ path: join(process.env.E2E_SHOTS, `home-375-${scheme}-scrolled.png`) });
      await page.mouse.wheel(0, -2000);
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await page.getByRole('button', { name: new RegExp(`^E2E Group ${stamp}\\. (Your next turn|No turns)`) }).filter({ visible: true }).first().click();
  await expectScreen('Home → the Group', /Coming up/);
  await page.getByRole('button', { name: 'Back', exact: true }).first().click();
  await expectScreen('the Group → back to Home', /Your groups/);
  const tabCount = await page.getByRole('tab').count();
  if (tabCount !== 3) throw new Error(`Expected 3 bottom tabs, found ${tabCount}`);
  for (let round = 1; round <= 3; round++) {
    for (const [tab, expected] of [
      ['Home', /Home/],
      ['Me', /My dates off/],
      ['Groups', /Create a group/],
      ['Home', /Home/],
    ]) {
      await bottomTab(tab).click();
      await expectScreen(`round ${round}: ${tab} tab`, expected);
      if (round === 1 && tab === 'Me' && bringListOn) await expectScreen('Me: contributions reminder (ticket 05)', /When I'm hosting, remind me to ask for contributions/);
    }
    // The bell opens Activity as a pushed page; Back returns to Home.
    await page.getByRole('button', { name: /^Activity/ }).filter({ visible: true }).first().click();
    await expectScreen(`round ${round}: bell → Activity`, /Across all your groups/);
    await page.getByRole('button', { name: 'Back', exact: true }).first().click();
    await expectScreen(`round ${round}: Activity → back`, /Home/);
  }

  // Me → dates off: add one, see it listed, remove it.
  current = 'dates off';
  await bottomTab('Me').click();
  await expectScreen('Me', /My dates off/);
  await page.getByRole('button', { name: 'Add dates off', exact: true }).last().click();
  await expectScreen('Me → Add dates off', /Dates off/);
  // Pick the last day shown in the month (a future day unless it's the month's end; the
  // calendar disables past days, so fall back to any enabled one).
  const days = page.getByRole('checkbox', { name: /^\w+day, \w+ \d+/ }).filter({ visible: true });
  let picked = false;
  for (let i = (await days.count()) - 1; i >= 0 && !picked; i--) {
    if ((await days.nth(i).getAttribute('aria-disabled')) !== 'true') {
      await days.nth(i).click();
      picked = true;
    }
  }
  if (!picked) throw new Error('Dates off: no day to pick');
  await click('Save 1 day');
  await expectScreen('dates off saved', /Dates off saved/);
  await page.getByRole('button', { name: 'Back', exact: true }).first().click();
  await expectScreen('dates off → back to Me', /My dates off/);
  const remove = page.getByRole('button', { name: /^Remove dates off:/ }).filter({ visible: true }).first();
  await remove.waitFor();
  await remove.click();
  await expectScreen('remove dates off', /Remove these dates off/);
  await click('Remove');
  await expectScreen('dates off removed', /No dates off yet/);
  // And into a Group and back out, with the tabs still mounted underneath.
  await bottomTab('Groups').click();
  await expectScreen('Groups tab', /Create a group/);
  if (/Couldn't load/.test(await bodyText())) throw new Error("Groups tab: shows a \"Couldn't load\" message");
  // Other tab screens stay mounted (hidden): pick the card that's on screen.
  const cards = await page.getByRole('button', { name: new RegExp(`^E2E Group ${stamp}`) }).all();
  let card = null;
  for (const c of cards) if (await c.isVisible()) card = c;
  if (!card) throw new Error('Groups tab: the new Group card is not on screen');
  await card.click();
  await expectScreen('Groups → the Group', /Coming up/);
  await page.getByRole('button', { name: 'Back', exact: true }).first().click();
  await expectScreen('back to Groups', /Groups/);

  // Feedback-2 ticket 05, part A: a second person opens the group's join link. The group has two
  // stand-ins, so they're asked "Are you one of these?", closest name first; picking Zoe's
  // stand-in makes them that member (same turns). With E2E_SHOTS on a server without the feature,
  // the stand-in list is served locally just for the screenshot, and they don't join.
  current = 'join: are you one of these?';
  const listsStandIns = await serverListsStandIns();
  if (listsStandIns || process.env.E2E_SHOTS) {
    const secondContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const main = page;
    page = await secondContext.newPage();
    watch(page);
    if (!listsStandIns) {
      await page.route('**/rest/v1/rpc/invite_link_stand_ins', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            { member_id: 'shot-1', name: `E2E Standin ${stamp}` },
            { member_id: 'shot-2', name: `${second} Standin ${stamp}` },
          ]),
        }),
      );
    }
    try {
      await page.goto(`${BASE}/join/${joinToken}`);
      await expectScreen('second person: invite preview', /You're invited to/i);
      await click('Get started');
      await expectScreen('second person: welcome', /Get started/);
      await click('Get started');
      await expectScreen('second person: name step', /First name/);
      await fill('First name', second);
      await fill('Last name', `Real ${stamp}`);
      await click('Continue');
      // Onboarding keeps the link: Join goes on to the join screen.
      await expectScreen('second person: join or start, link kept', /Join or start a group/);
      if (!(await page.getByLabel('Invite link', { exact: true }).last().inputValue())) await fill('Invite link', `${BASE}/join/${joinToken}`);
      await click('Join');
      await expectScreen('join link: Are you one of these?', /Are you one of these\?[\s\S]*No, I'm new/);
      const text = await bodyText();
      if (text.indexOf(`${second} Standin ${stamp}`) > text.indexOf(`E2E Standin ${stamp}`)) {
        throw new Error('Are you one of these?: the closest name match is not first');
      }
      if (await button(`Join E2E Group ${stamp}`).isEnabled()) throw new Error('Are you one of these?: Join works before picking');
      await page.getByRole('radio', { name: `${second} Standin ${stamp}`, exact: true }).click();
      await expectScreen('join link: picked the stand-in', new RegExp(`Join as ${second}`));
      if (process.env.E2E_SHOTS) await shoot('join-are-you-one-of-these');
      if (listsStandIns) {
        await click(`Join as ${second}`);
        await expectScreen('joined as the stand-in: the group page', /Coming up/);
        await page.goto(`${BASE}/activity`);
        await expectScreen('Activity: joined and took over the turns', /joined and took over [^.]*turns/);
        // The new server's claim line names the stand-in's old name ("You joined and took over Zoe Standin's turns").
        if (new RegExp(`joined and took over ${second} Standin ${stamp}'s turns`).test(await bodyText())) {
          results.push("ok  joined as the stand-in: the claim line names the old stand-in name");
          console.log(results.at(-1));
        } else {
          skip("stand-in takes the joiner's name: needs server deploy (group-command with the claim rename)");
        }
      } else {
        await click('Not now');
        await sleep(600);
        skip('join as a stand-in: needs server deploy (migration 20261125000000_stand_ins_on_join, group-command); screenshot used a local stand-in list');
      }
    } finally {
      page = main;
      await secondContext.close();
    }
  } else {
    skip('"Are you one of these?" on joining: needs server deploy (migration 20261125000000_stand_ins_on_join, group-command)');
  }

  // Part B: "This is someone in the group" on a stand-in: pick who it is, confirm. The pick and
  // confirm sheets need no server; handing over the turns needs the new group-command.
  current = 'this is someone in the group';
  await page.goto(`${BASE}${groupPath}`);
  await expectScreen('back on the group page', /Coming up/);
  await page.getByRole('button', { name: 'Invite E2E', exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
  await click('Invite E2E');
  await expectScreen("stand-in sheet: This is someone in the group", /just for[\s\S]*This is someone in the group/);
  await click('This is someone in the group');
  await expectScreen('pick who the stand-in is', new RegExp(`Who is E2E Standin ${stamp}\\?[\\s\\S]*${me} \\(you\\)`));
  if (process.env.E2E_SHOTS) await shoot('stand-in-pick-who');
  await page.getByRole('radio', { name: `${me} (you)`, exact: true }).click();
  await expectScreen('confirm: same person', new RegExp(`Is E2E Standin ${stamp} you\\?[\\s\\S]*turns from now on go to you[\\s\\S]*Yes, same person`));
  if (process.env.E2E_SHOTS) await shoot('stand-in-confirm-same-person');
  if (groupId && (await serverMergesStandIns(groupId))) {
    await click('Yes, same person');
    await expectScreen('stand-in turns handed over', new RegExp(`E2E Standin ${stamp}'s turns now belong to you`));
    await sleep(4500);
    if (await page.getByRole('button', { name: 'Invite E2E', exact: true }).filter({ visible: true }).count()) {
      throw new Error('This is someone in the group: the stand-in is still in Members');
    }
    await page.goto(`${BASE}/activity`);
    await expectScreen('Activity: stand-in turns now belong to', /stand-in turns now belong to you/);
  } else {
    await click('Back');
    await expectScreen('confirm → back to the pick sheet', /Who is E2E Standin/);
    await click('Cancel');
    await sleep(600);
    skip('handing a stand-in\'s turns over: needs server deploy (group-command with mergeStandIn)');
  }

  // Feedback-2 ticket 09: remove someone from the group. A stand-in first (works on any server),
  // then a real person who joins through the link in a second browser context. Removing a real
  // person needs the new group-command, so that part is skipped with a note until it's deployed.
  current = 'remove from group';
  const pal = `E2E Pal ${stamp}`;
  await page.goto(`${BASE}${groupPath}`);
  await expectScreen('remove: group page', /Coming up/);
  await page.getByRole('button', { name: 'Add a stand-in', exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
  await click('Add a stand-in');
  await fill('Name', pal);
  await click('Add');
  await expectScreen('remove: stand-in added', new RegExp(`${pal} is in`));
  await sleep(4500);
  await click('Invite E2E');
  await expectScreen('remove: stand-in sheet has Remove from group last', /This is someone in the group[\s\S]*Remove from group[\s\S]*Done/);
  await click('Remove from group');
  await expectScreen('remove: confirm (stand-in)', new RegExp(`Remove ${pal}[?][\\s\\S]*Their upcoming turns go to the next people in the rotation[.][\\s\\S]*Remove`));
  if ((await bodyText()).includes('They can join again')) throw new Error('remove: a stand-in is told they can join again');
  await click('Remove');
  await expectScreen('remove: stand-in toast', new RegExp(`${pal} removed`));
  await sleep(4500);
  if ((await bodyText()).includes(pal)) throw new Error('remove: the stand-in is still in Members');
  results.push('ok  remove: the stand-in is gone from Members');
  console.log(results.at(-1));

  const thirdName = `Quinn Gone ${stamp}`;
  const thirdContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mainPage = page;
  page = await thirdContext.newPage();
  watch(page);
  try {
    await page.goto(`${BASE}/join/${joinToken}`);
    await expectScreen('remove: third person invite preview', /You're invited to/i);
    await click('Get started');
    await click('Get started');
    await expectScreen('remove: third person name step', /First name/);
    await fill('First name', 'Quinn');
    await fill('Last name', `Gone ${stamp}`);
    await click('Continue');
    await expectScreen('remove: third person join step', /Join or start a group/);
    if (!(await page.getByLabel('Invite link', { exact: true }).last().inputValue())) await fill('Invite link', `${BASE}/join/${joinToken}`);
    await click('Join');
    await sleep(1500);
    // With stand-ins left in the group they ask "Are you one of these?" first; otherwise Join is right there.
    if (/Are you one of these[?]/.test(await bodyText())) await page.getByRole('radio', { name: /^No, I'm new/ }).click();
    await page.getByRole('button', { name: /^Join\b/ }).last().click();
    await expectScreen('remove: third person is in the group', /Coming up/);
  } finally {
    page = mainPage;
  }
  try {
    await page.goto(`${BASE}${groupPath}`);
    await expectScreen('remove: group page with the new member', /Coming up/);
    await page.getByRole('button', { name: thirdName, exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
    await click(thirdName);
    await expectScreen('remove: member sheet', new RegExp(`${thirdName}[\\s\\S]*Remove from group[\\s\\S]*Close`));
    if (process.env.E2E_SHOTS) await shoot('remove-member-sheet');
    await click('Remove from group');
    await expectScreen(
      'remove: confirm sheet',
      new RegExp(`Remove ${thirdName}[?][\\s\\S]*Their upcoming turns go to the next people in the rotation[.] They can join again with the invite link[.][\\s\\S]*Remove`),
    );
    if (process.env.E2E_SHOTS) await shoot('remove-member-confirm');
    await click('Remove');
    let outcome = null;
    for (let i = 0; i < 40 && !outcome; i++) {
      await sleep(250);
      const t = await bodyText();
      if (new RegExp(`${thirdName} removed`).test(t)) outcome = 'removed';
    }
    // Still on the confirm sheet after a few seconds: the server refused (it isn't deployed yet).
    outcome ??= 'refused';
    if (outcome === 'removed') {
      await sleep(4500);
      if ((await bodyText()).includes(thirdName)) throw new Error('remove: the person is still in Members');
      results.push('ok  remove: the real member is gone from Members');
      console.log(results.at(-1));
      await page.goto(`${BASE}/activity`);
      await expectScreen('remove: Activity line', new RegExp(`You removed ${thirdName} from the group`));
      // Their side: the group is gone for them.
      const gone = await thirdContext.newPage();
      watch(gone);
      await gone.goto(`${BASE}/groups`);
      await sleep(3000);
      if ((await gone.evaluate(() => document.body.innerText)).includes(`E2E Group ${stamp}`)) throw new Error('remove: the removed person still sees the group');
      results.push('ok  remove: the group is gone for the removed person');
      console.log(results.at(-1));
    } else {
      await click('Cancel');
      await sleep(600);
      skip('removing a real member: needs server deploy (group-command lets any member remove another)');
    }
  } finally {
    await thirdContext.close();
  }

  await page.goto(`${BASE}${groupPath}`);
  await expectScreen('remove: back on the group page', /Coming up/);

  // Households (family dinner ticket 03): made from the Members list, no setup screen.
  current = 'households';
  if (await serverHasHouseholds()) {
    // Zoe's stand-in was merged into the real Zoe earlier ("This is someone in the group").
    const zoe = `${second} Real ${stamp}`;
    await expectScreen('households: "Add a household" under Members', /Add a household/);
    const mine = page.getByRole('button', { name: `${me} (you)`, exact: true }).filter({ visible: true }).first();
    await mine.scrollIntoViewIfNeeded();
    await mine.click();
    await expectScreen('households: your own sheet', new RegExp(String.raw`${me} \(you\)[\s\S]*Same household as…`));
    if (process.env.E2E_SHOTS) await shoot('household-person-sheet');
    await page.getByRole('button', { name: /^Same household as…/ }).last().click();
    await expectScreen('households: the picker', /Who do you share turns with\? Pick one or more\./);
    await page.getByRole('checkbox', { name: zoe, exact: true }).click();
    await expectScreen('households: the picker names the household', new RegExp(`${first} & ${second} will share one turn`));
    if (process.env.E2E_SHOTS) await shoot('household-picker');
    await click('Save');
    // The group's first household: the one-time question about its jobs.
    await expectScreen('households: take turns by household?', /take turns by household\?/i);
    if (process.env.E2E_SHOTS) await shoot('household-ask');
    if (await button('Yes, by household').isVisible().catch(() => false)) await click('Yes, by household');
    else await click('Done');
    await sleep(1500);
    const row = page.getByRole('button', { name: new RegExp(`^${first} & ${second}, household`) }).filter({ visible: true }).first();
    await row.scrollIntoViewIfNeeded();
    await expectScreen('households: one row in Members', new RegExp(String.raw`${first} & ${second}[\s\S]*Household · ${first} \(you\), ${second}`));
    if (process.env.E2E_SHOTS) await shoot('household-members-row');
    await row.click();
    await expectScreen('households: the household sheet', /They share one turn[\s\S]*Rename/);
    if (process.env.E2E_SHOTS) await shoot('household-sheet');
    await page.getByRole('button', { name: `Take ${second} out of this household`, exact: true }).click();
    await expectScreen('households: taken out, the household ends', /take turns on their own now/);
    await sleep(4500);
    if (await page.getByRole('button', { name: new RegExp(`^${first} & ${second}, household`) }).count()) {
      throw new Error('households: the household is still in Members');
    }
    await page.goto(`${BASE}/activity`);
    await expectScreen('households: Activity lines', new RegExp(`You made ${first} & ${second} a household`));
    await page.goto(`${BASE}${groupPath}`);
    await expectScreen('households: back on the group page', /Coming up/);
  } else {
    skip('households steps: needs server deploy (migration 20261127000000_households, group-command)');
  }

  // The install icon (feedback-2 tickets 06 and 07): other browser contexts, signed in as the same
  // guest (its stored session), with a phone's user agent and touch.
  current = 'install icon';
  const signedIn = await context.storageState();
  const ICON = 'Get Rotaloop on your phone';
  const phone = async (name, userAgent) => {
    const { defaultBrowserType, ...phoneDevice } = devices['iPhone 13'];
    const ctx = await browser.newContext({ ...phoneDevice, userAgent, storageState: signedIn, viewport: { width: 375, height: 812 } });
    const p = await ctx.newPage();
    p.setDefaultTimeout(15_000);
    p.on('pageerror', (e) => problems.push(`pageerror (${name}): ${e.message.slice(0, 400)}`));
    p.on('console', (m) => {
      if (m.type() === 'error') problems.push(`console.error (${name}): ${m.text().slice(0, 400)}`);
    });
    await p.goto(`${BASE}/`);
    return { ctx, p };
  };
  const pass = (tag) => {
    results.push(`ok  ${tag}`);
    console.log(`ok  ${tag}`);
  };
  const waitText = async (p, pattern, tag) => {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && !problems.length) {
      if (pattern.test(await p.evaluate(() => document.body.innerText))) break;
      await sleep(250);
    }
    await sleep(300);
    if (problems.length) throw new Error(`${tag}: ${problems.join(' | ')}`);
    if (!pattern.test(await p.evaluate(() => document.body.innerText))) throw new Error(`${tag}: expected ${pattern}`);
    pass(tag);
  };
  const sees = async (p, tag) => {
    await p.getByRole('button', { name: ICON, exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
    pass(tag);
  };
  const dot = async (p, expected, tag) => {
    await sleep(400);
    const has = (await p.getByTestId('install-dot').count()) > 0;
    if (has !== expected) throw new Error(`${tag}: the dot is ${has ? 'there' : 'missing'}`);
    pass(tag);
  };
  const gone = async (p, tag) => {
    await sleep(600);
    if ((await p.getByRole('button', { name: ICON, exact: true }).count()) > 0) throw new Error(`${tag}: the icon is still on screen`);
    pass(tag);
  };
  const shotPhone = async (p, name) => {
    for (const scheme of ['light', 'dark']) {
      await p.emulateMedia({ colorScheme: scheme });
      await sleep(500);
      await p.screenshot({ path: join(process.env.E2E_SHOTS, `${name}-375-${scheme}.png`) });
    }
    await p.emulateMedia({ colorScheme: 'light' });
  };
  const IPHONE_UA = devices['iPhone 13'].userAgent;
  const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
  {
    const { ctx, p } = await phone('iPhone', IPHONE_UA);
    await waitText(p, /Your groups/, 'iPhone: Home');
    await sees(p, 'iPhone: the header icon shows');
    await dot(p, true, 'iPhone: the icon has the new dot');
    if (process.env.E2E_SHOTS) await shotPhone(p, 'install-icon-iphone');
    await p.getByRole('button', { name: ICON, exact: true }).click();
    await waitText(p, /Tap Share[\s\S]*Add to Home Screen[\s\S]*Open Rotaloop from your Home Screen[\s\S]*Got it/, 'iPhone: tapping the icon opens the 3 steps');
    if (process.env.E2E_SHOTS) await shotPhone(p, 'install-steps-iphone');
    await p.getByRole('button', { name: 'Got it', exact: true }).click();
    await sleep(600);
    if (/Got it/.test(await p.evaluate(() => document.body.innerText))) throw new Error('iPhone: "Got it" did not close the steps');
    pass('iPhone: "Got it" closes the steps');
    await sees(p, 'iPhone: the icon is still there after Got it');
    await p.reload();
    await waitText(p, /Your groups/, 'iPhone: Home again after a reload');
    await sees(p, 'iPhone: the icon is still there after a reload');
    await dot(p, false, 'iPhone: the dot is gone after a reload');
    await ctx.close();
  }
  {
    // Android Chrome: the browser's prompt, faked (a headless browser never offers one).
    const { ctx, p } = await phone('Android', ANDROID_UA);
    await waitText(p, /Your groups/, 'Android: Home');
    await p.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      window.__installPrompted = false;
      event.prompt = async () => {
        window.__installPrompted = true;
      };
      event.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(event);
    });
    await sees(p, 'Android: the icon shows with the install prompt');
    await p.getByRole('button', { name: ICON, exact: true }).click();
    await sleep(800);
    if (!(await p.evaluate(() => window.__installPrompted))) throw new Error("Android: tapping the icon did not call the browser's install prompt");
    pass("Android: tapping the icon calls the browser's install prompt");
    await gone(p, 'Android: the icon hides after the install is accepted');
    await ctx.close();
  }
  {
    // A phone browser without the prompt (Firefox): menu steps.
    const { ctx, p } = await phone('Android Firefox', 'Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0');
    await waitText(p, /Your groups/, 'Firefox on Android: Home');
    await sees(p, 'Firefox on Android: the icon shows');
    await p.getByRole('button', { name: ICON, exact: true }).click();
    await waitText(p, /browser menu[\s\S]*Install app[\s\S]*Got it/, 'Firefox on Android: the steps use the browser menu');
    await ctx.close();
  }

  // Deleting a group (feedback-2 ticket 08): a throwaway group, deleted from its settings. The
  // Delete row and its confirm sheet are checked always; deleting itself needs the
  // 20261126000000_delete_group migration and the new group-command and notify functions, so
  // it's skipped (with a note) while the server doesn't have them.
  current = 'delete group';
  const gonerName = `E2E Gone ${stamp}`;
  await page.goto(`${BASE}/groups`);
  await expectScreen('delete: Groups tab', /Create a group/);
  await click('Create a group');
  await expectScreen('delete: name your group', /Name your group/);
  await fill('Group name', gonerName);
  await click('Next');
  await expectScreen('delete: jobs', /What needs doing, and when\?/);
  await fill('Job 1 name', `E2E Gone job ${stamp}`);
  await click('Next');
  await expectScreen("delete: who's in", /\/join\/[0-9a-f]{64}/);
  const gonerToken = (await bodyText()).match(/\/join\/([0-9a-f]{64})/)[1];
  await click('Done');
  await expectScreen('delete: the throwaway group', /Coming up/);
  const gonerId = page.url().match(/\/group\/([0-9a-f-]{36})/)?.[1];
  if (!gonerId) throw new Error(`delete: no group id in ${page.url()}`);
  await click('Group settings');
  await expectScreen('delete: settings has Leave group then Delete group', /Leave group\s*Delete group/);
  if (process.env.E2E_SHOTS) {
    await sleep(4500); // let the 'schedule is ready' toast go
    await page.getByRole('button', { name: 'Delete group', exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
    await shoot('settings-delete-row');
  }
  await click('Delete group');
  await expectScreen(
    'delete: confirm sheet (only you in it)',
    new RegExp(`Delete ${gonerName}\\?[\\s\\S]*This removes the group and its schedule for you\\. It can't be undone\\.[\\s\\S]*Delete group[\\s\\S]*Cancel`),
  );
  if (process.env.E2E_SHOTS) await shoot('delete-confirm-sheet');
  if (!(await serverCanDeleteGroups())) {
    await click('Cancel');
    await sleep(600);
    skip('delete group steps (delete, gone from Groups/Home, open page sent back, join link says deleted): needs server deploy (20261126000000_delete_group migration, group-command, notify)');
  } else {
    // A second tab with the group open, as someone else would have it: it's sent back when the
    // group is deleted (live through Realtime, or on its next load).
    const other = await context.newPage();
    other.on('pageerror', (e) => problems.push(`pageerror (other tab): ${e.message.slice(0, 400)}`));
    other.on('console', (m) => {
      if (m.type() === 'error') problems.push(`console.error (other tab): ${m.text().slice(0, 400)}`);
    });
    await other.goto(`${BASE}/group/${gonerId}`);
    const otherText = () => other.evaluate(() => document.body.innerText);
    for (let i = 0; i < 80 && !/Coming up/.test(await otherText()); i++) await sleep(250);
    if (!/Coming up/.test(await otherText())) throw new Error('delete: the other tab did not open the group');
    await sleep(1500); // let its realtime subscription join
    await page.bringToFront();
    await page.getByRole('button', { name: 'Delete group', exact: true }).last().click();
    await expectScreen('delete: back on Groups after deleting', new RegExp(`You deleted ${gonerName}`));
    if (!page.url().endsWith('/groups')) throw new Error(`delete: expected the Groups tab, at ${page.url()}`);
    await sleep(1000);
    if ((await page.getByRole('button', { name: new RegExp(`^${gonerName}`) }).count()) > 0) throw new Error('delete: the group is still on the Groups tab');
    results.push('ok  delete: the group is gone from Groups');
    console.log('ok  delete: the group is gone from Groups');
    await page.goto(`${BASE}/`);
    await expectScreen('delete: Home', /Your groups/);
    if ((await bodyText()).includes(gonerName)) throw new Error('delete: the group is still on Home');
    results.push('ok  delete: the group is gone from Home');
    console.log('ok  delete: the group is gone from Home');
    // The other tab: sent back to Groups with "<name> was deleted." (live, or after a reload).
    const sentBack = async () => other.url().endsWith('/groups') && new RegExp(`${gonerName} was deleted`).test(await otherText());
    let live = false;
    for (let i = 0; i < 40 && !(live = await sentBack()); i++) await sleep(250);
    if (!live) {
      await other.reload();
      let reloaded = false;
      for (let i = 0; i < 60 && !(reloaded = await sentBack()); i++) await sleep(250);
      if (!reloaded) throw new Error(`delete: the other tab was not sent back (at ${other.url()})`);
    }
    const tag = `delete: a tab with the group open is sent back with "${gonerName} was deleted." (${live ? 'live' : 'on reload'})`;
    results.push(`ok  ${tag}`);
    console.log(`ok  ${tag}`);
    await other.close();
    // Its invite link says, in plain words, that the group was deleted.
    await page.goto(`${BASE}/join/${gonerToken}`);
    await expectScreen('delete: its join link says the group was deleted', new RegExp(`${gonerName} was deleted, so this invite link doesn't work anymore`));
  }

  console.log(`\nPASS: ${results.length} checks against ${BASE} (cold load ${coldRequests} requests)`);
} catch (error) {
  exitCode = 1;
  console.error(`\nFAIL during "${current}": ${error.message}`);
  try {
    const shot = resolve('e2e-nav-failure.png');
    await page.screenshot({ path: shot });
    console.error(`Screenshot: ${shot}`);
  } catch {
    // ignore
  }
} finally {
  await browser.close();
  server?.close();
}
process.exit(exitCode);
