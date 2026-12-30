import fs from 'node:fs';
import path from 'node:path';

const base = process.env.BOARDY_BASE || 'http://127.0.0.1:18090';
const durationSeconds = Number(process.argv[2] || 120);
const output = process.argv[3] || 'stand/evidence/testing/load-5rps.json';
const warmupMs = 10000;
const intervalMs = 200;
const botRps = Number(process.env.BOT_RPS || 0);
const results = [];
let active = 0;
let maxActive = 0;
let generatorErrors = 0;

async function request(role, route, scheduledAt, measurement) {
  const started = performance.now();
  active++;
  maxActive = Math.max(maxActive, active);
  try {
    const response = await fetch(base + route, { signal: AbortSignal.timeout(10000) });
    await response.arrayBuffer();
    results.push({ role, route, scheduledAt, measurement, status: response.status, ms: performance.now() - started });
  } catch (error) {
    results.push({ role, route, scheduledAt, measurement, status: 0, ms: performance.now() - started, error: String(error) });
  } finally {
    active--;
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const percentile = (values, p) => values.length ? values[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)] : null;

function summarize(samples) {
  const times = samples.map(x => x.ms).sort((a, b) => a - b);
  const errors = samples.filter(x => x.status !== 200).length;
  return {
    requests: samples.length,
    errors,
    errorRatePercent: samples.length ? errors * 100 / samples.length : null,
    p50: percentile(times, .5),
    p95: percentile(times, .95),
    p99: percentile(times, .99),
    max: percentile(times, 1),
    statuses: samples.reduce((acc, x) => { acc[x.status] = (acc[x.status] || 0) + 1; return acc; }, {}),
  };
}

const startedAt = Date.now();
const scheduleStart = performance.now();
const measurementStart = scheduleStart + warmupMs;
const end = measurementStart + durationSeconds * 1000;
const pending = [];
let sequence = 0;
let botSequence = 0;
async function scheduleNormal() {
  while (true) {
    const scheduledAt = scheduleStart + sequence * intervalMs;
    if (scheduledAt >= end) break;
    await sleep(Math.max(0, scheduledAt - performance.now()));
    const route = sequence % 2 === 0 ? '/' : '/api/feed';
    pending.push(request('normal', route, scheduledAt, scheduledAt >= measurementStart));
    sequence++;
  }
}

async function scheduleBot() {
  const botInterval = 1000 / botRps;
  while (true) {
    const scheduledAt = scheduleStart + botSequence * botInterval;
    if (scheduledAt >= end) break;
    await sleep(Math.max(0, scheduledAt - performance.now()));
    pending.push(request('bot', '/', scheduledAt, scheduledAt >= measurementStart));
    botSequence++;
  }
}

try {
  const schedulers = [scheduleNormal()];
  if (botRps > 0) schedulers.push(scheduleBot());
  await Promise.all(schedulers);
  await Promise.all(pending);
} catch (error) {
  generatorErrors++;
  console.error('Generator error:', error);
}

const measured = results.filter(x => x.measurement && x.role === 'normal');
const botMeasured = results.filter(x => x.measurement && x.role === 'bot');
const byPath = Object.fromEntries(['/', '/api/feed'].map(route => [route, summarize(measured.filter(x => x.route === route))]));
const overall = summarize(measured);
const expectedRequests = Math.floor(durationSeconds * 1000 / intervalMs);
const targetPassed = overall.errorRatePercent === 0 && Object.values(byPath).every(x => x.p95 !== null && x.p95 <= 500);
const limitPassed = overall.errorRatePercent <= 1 && Object.values(byPath).every(x => x.p95 !== null && x.p95 <= 1000);
const report = {
  startedAt: new Date(startedAt).toISOString(),
  profile: { mode: 'open_schedule', requestsPerSecond: 5, botRequestsPerSecond: botRps, intervalMs, warmupSeconds: warmupMs / 1000, durationSeconds, routes: ['/', '/api/feed'] },
  scheduledRequests: sequence,
  scheduledBotRequests: botSequence,
  expectedRequests,
  completedRequests: results.length,
  measuredRequests: measured.length,
  measuredBotRequests: botMeasured.length,
  generatorErrors,
  maxActive,
  overall,
  byPath,
  bot: summarize(botMeasured),
  targetPassed,
  limitPassed,
  failedSamples: measured.filter(x => x.status !== 200).slice(0, 20),
  samples: results,
};
fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2));
const printable = { ...report };
delete printable.samples;
console.log(JSON.stringify(printable, null, 2));
if (generatorErrors || measured.length !== expectedRequests || !limitPassed) process.exitCode = 1;
