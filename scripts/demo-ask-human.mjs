#!/usr/bin/env node
// Hackathon demo: a "weekly revenue" analyst agent that finds an anomaly, asks you on
// your phone what to do (MCP ask_human), and carries on with your answer.
//
//   BIUBIU_URL=https://push.example.com BIUBIU_TOKEN=bb_… node scripts/demo-ask-human.mjs
//
// Reads ~/.config/biubiubiu/env too (see doc/agents.md). Optional: BIUBIU_DEVICE_KEY asks
// one device only. The token needs the `send` scope.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const envFile = join(homedir(), '.config', 'biubiubiu', 'env');
if (existsSync(envFile)) {
  // Shell syntax: a quoted value, or an unquoted one up to whitespace; a trailing `# …` is a comment.
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(?:"([^"]*)"|'([^']*)'|([^\s#]*))/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2] ?? match[3] ?? match[4] ?? '';
  }
}
const BASE = (process.env.BIUBIU_URL || '').replace(/\/$/, '');
const TOKEN = process.env.BIUBIU_TOKEN || '';
const DEVICE_KEY = process.env.BIUBIU_DEVICE_KEY || '';
if (!BASE || !TOKEN) {
  console.error('Set BIUBIU_URL and BIUBIU_TOKEN (or ~/.config/biubiubiu/env) first.');
  process.exit(1);
}

const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function step(label, ms = 700) {
  process.stdout.write(`${dim('›')} ${label}`);
  await sleep(ms);
  process.stdout.write(` ${green('✓')}\n`);
}

/** Calls a biubiubiu MCP tool over Streamable HTTP (stateless JSON responses). */
async function tool(name, args) {
  const target = DEVICE_KEY ? { device_keys: [DEVICE_KEY] } : {};
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: name === 'get_answer' ? args : { ...target, ...args } },
    }),
  });
  if (!res.ok) throw new Error(`MCP ${name}: HTTP ${res.status} ${await res.text()}`);
  const body = await res.json();
  const result = JSON.parse(body.result?.content?.[0]?.text ?? '{}');
  if (body.result?.isError || body.error) throw new Error(`MCP ${name}: ${JSON.stringify(result.error ?? body.error)}`);
  return result;
}

// ------------------------------------------------------------------ the "analysis"

const DAYS = ['Oct 6', 'Oct 7', 'Oct 8', 'Oct 9', 'Oct 10', 'Oct 11', 'Oct 12'];
const REGIONS = { NA: [412, 398, 421, 433, 447, 389, 402], EU: [301, 296, 310, 305, 318, 292, 232], APAC: [188, 192, 185, 199, 204, 181, 190] };
const ANOMALY = { region: 'EU', day: 6 };
const fmt = (k) => `$${k.toLocaleString('en-US')}k`;
const total = (skip) =>
  Object.entries(REGIONS).reduce(
    (sum, [region, days]) => sum + days.reduce((s, v, i) => s + (skip && region === skip.region && i === skip.day ? 0 : v), 0),
    0
  );

function printTable() {
  console.log(`\n  ${'Region'.padEnd(7)}${DAYS.map((d) => d.padStart(8)).join('')}`);
  for (const [region, days] of Object.entries(REGIONS)) {
    const cells = days.map((v, i) => {
      const cell = String(v).padStart(8);
      return region === ANOMALY.region && i === ANOMALY.day ? red(cell) : cell;
    });
    console.log(`  ${region.padEnd(7)}${cells.join('')}`);
  }
  console.log();
}

const progressId = `demo-weekly-${Date.now()}`;
async function progress(body) {
  await tool('send_notification', { title: 'Weekly revenue report', body, id: progressId, group: 'reports', level: 'passive' });
}

// ------------------------------------------------------------------ run

console.log(bold('\n📊 Weekly revenue agent'));
console.log(dim(`   server ${BASE}\n`));

await step('Connecting to the warehouse');
await progress('Started: loading last week’s orders…');
await step('Loading 1,284,113 orders (Oct 6 – Oct 12)', 1100);
await step('Aggregating revenue by region and day', 900);
printTable();

const euAvg = Math.round(REGIONS.EU.slice(0, 6).reduce((a, b) => a + b, 0) / 6);
const drop = Math.round((1 - REGIONS.EU[ANOMALY.day] / euAvg) * 100);
await step(`Running anomaly checks: ${red(`EU on Oct 12 is ${drop}% below its 6-day average`)}`, 900);
await step('Root-cause scan: 1,912 refunds share one batch id (likely duplicated)', 900);
await progress(`Paused: EU revenue anomaly on Oct 12 (−${drop}%). Waiting for your call.`);

console.log(`\n${bold('🙋 Asking the human')} ${dim('(check your phone)')}`);
const question =
  `EU revenue on **Oct 12** is **${fmt(REGIONS.EU[ANOMALY.day])}**, ${drop}% below its 6-day average (${fmt(euAvg)}).\n\n` +
  `1,912 refunds share one batch id, so it looks like a **duplicated refund batch**.\n\n` +
  `Weekly total: **${fmt(total())}** as is, **${fmt(total(ANOMALY))}** without Oct 12 EU.\n\n` +
  `How should the weekly report treat it?`;
let answer = await tool('ask_human', {
  title: `EU revenue −${drop}% on Oct 12`,
  question,
  markdown: true,
  choices: ['Exclude day', 'Keep as is', 'Investigate'],
  wait_seconds: 60,
});
while (!answer.answered) {
  console.log(dim('   …no answer yet, still waiting'));
  answer = await tool('get_answer', { question_id: answer.question_id, wait_seconds: 60 });
}
console.log(`   ${green('→')} ${bold(answer.answer)} ${dim(`from ${answer.answered_by}`)}\n`);

let summary;
if (answer.answer === 'Exclude day') {
  await step('Excluding EU Oct 12 and flagging it in the footnotes');
  await step('Publishing the weekly dashboard');
  summary = `Published. Weekly revenue ${fmt(total(ANOMALY))} (EU Oct 12 excluded as a duplicated refund batch).`;
} else if (answer.answer === 'Keep as is') {
  await step('Keeping all days; adding an anomaly note');
  await step('Publishing the weekly dashboard');
  summary = `Published. Weekly revenue ${fmt(total())}, with a note on the EU Oct 12 dip.`;
} else {
  await step('Holding the report');
  await step('Opening a data-quality ticket for the refund batch, assigned to Finance Ops');
  summary = 'Report on hold. Data-quality ticket opened for the EU refund batch on Oct 12.';
}

await tool('send_notification', { title: 'Weekly revenue report', body: summary, id: progressId, group: 'reports' });
console.log(`\n${bold('✅ Done.')} ${summary}\n`);
