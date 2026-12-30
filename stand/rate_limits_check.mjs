import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const kubectl = process.env.KUBECTL || '../k8s-tools/bin/kubectl';
const base = process.env.BOARDY_BASE || 'http://127.0.0.1:18090';
const output = process.argv[2] || 'stand/evidence/testing/rate-limits.json';
const run = Date.now();
const checks = [];
const commentCleanup = [];

async function kube(...args) {
  return (await exec(kubectl, ['-n', 'boardy', ...args], { maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
}

async function clearRateLimits() {
  for (const db of [0, 1]) {
    const text = await kube('exec', 'deploy/redis', '--', 'redis-cli', '-n', String(db), '--scan', '--pattern', '*rate_limit:*');
    const keys = text.split(/\s+/).filter(Boolean);
    for (let i = 0; i < keys.length; i += 50) {
      await kube('exec', 'deploy/redis', '--', 'redis-cli', '-n', String(db), 'UNLINK', ...keys.slice(i, i + 50));
    }
  }
}

class WebSession {
  constructor() {
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
  }

  absorb(response) {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const index = pair.indexOf('=');
      if (index > 0) this.cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
  }

  async get(pathName) {
    const response = await fetch(base + pathName, { headers: { Cookie: this.cookieHeader() } });
    this.absorb(response);
    const text = await response.text();
    return { status: response.status, text };
  }

  async form(page, target, fields) {
    const pageResponse = await this.get(page);
    const csrf = pageResponse.text.match(/name="_token"\s+value="([^"]+)"/)?.[1];
    if (!csrf) throw new Error(`CSRF not found at ${page}: HTTP ${pageResponse.status}`);
    const response = await fetch(base + target, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: this.cookieHeader(), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _token: csrf, ...fields }),
    });
    this.absorb(response);
    const text = await response.text();
    return { status: response.status, retryAfter: response.headers.get('retry-after'), text };
  }
}

async function registerUser(label) {
  const session = new WebSession();
  const email = `rate-${run}-${label}@example.test`;
  const result = await session.form('/register', '/register', { name: `Rate ${label}`, email, password: `Rate-${run}-${crypto.randomUUID()}` });
  if (![200, 302, 303].includes(result.status)) throw new Error(`Register ${label}: ${result.status} ${result.text.slice(0, 300)}`);
  const tokenResponse = await session.get('/comments/token');
  const token = JSON.parse(tokenResponse.text).access_token;
  if (!token) throw new Error(`JWT not received for ${label}`);
  return { session, token };
}

async function api(token, method, pathName, body) {
  const response = await fetch(base + pathName, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, retryAfter: response.headers.get('retry-after'), data };
}

function record(name, ok, details) {
  checks.push({ name, ok, ...details });
  console.log(`${ok ? 'OK' : 'FAIL'} ${name}: ${JSON.stringify(details)}`);
}

async function testLogin() {
  await clearRateLimits();
  const statuses = [];
  let retryAfter = null;
  for (let i = 1; i <= 6; i++) {
    const session = new WebSession();
    const result = await session.form('/login', '/login', { email: `missing-${run}@example.test`, password: 'wrong-password' });
    statuses.push(result.status);
    retryAfter = result.retryAfter || retryAfter;
  }
  record('login_5_then_429', statuses.slice(0, 5).every(x => [200, 302, 303].includes(x)) && statuses[5] === 429, { statuses, retryAfter });
}

async function testRegistration() {
  await clearRateLimits();
  const statuses = [];
  let retryAfter = null;
  for (let i = 1; i <= 4; i++) {
    const session = new WebSession();
    const result = await session.form('/register', '/register', {
      name: `Rate registration ${i}`,
      email: `rate-${run}-registration-${i}@example.test`,
      password: `Rate-${run}-${crypto.randomUUID()}`,
    });
    statuses.push(result.status);
    retryAfter = result.retryAfter || retryAfter;
  }
  record('registration_3_then_429', statuses.slice(0, 3).every(x => [200, 302, 303].includes(x)) && statuses[3] === 429, { statuses, retryAfter });
}

async function testAds() {
  await clearRateLimits();
  const user = await registerUser('ads');
  const statuses = [];
  let retryAfter = null;
  for (let i = 1; i <= 11; i++) {
    const result = await user.session.form('/ads/create', '/ads', {
      title: `rate-${run}-ad-${i}`,
      description: 'Rate limit integration check',
      price: '100',
    });
    statuses.push(result.status);
    retryAfter = result.retryAfter || retryAfter;
  }
  record('ads_10_then_429', statuses.slice(0, 10).every(x => [200, 302, 303].includes(x)) && statuses[10] === 429, { statuses, retryAfter });
}

async function testComments() {
  await clearRateLimits();
  const first = await registerUser('comments-a');
  const second = await registerUser('comments-b');
  const statuses = [];
  let retryAfter = null;
  for (let i = 1; i <= 6; i++) {
    const result = await api(first.token, 'POST', '/api/ads/1/comments', { body: `rate-${run}-comment-a-${i}` });
    statuses.push(result.status);
    retryAfter = result.retryAfter || retryAfter;
    if (result.status === 201) commentCleanup.push({ token: first.token, id: result.data.id });
  }
  const other = await api(second.token, 'POST', '/api/ads/1/comments', { body: `rate-${run}-comment-b-1` });
  if (other.status === 201) commentCleanup.push({ token: second.token, id: other.data.id });
  record('comments_shared_user_limit_and_isolation', statuses.slice(0, 5).every(x => x === 201) && statuses[5] === 429 && other.status === 201, {
    firstUserStatuses: statuses,
    secondUserStatus: other.status,
    retryAfter,
  });
}

async function cleanup() {
  await clearRateLimits();
  for (const item of commentCleanup) {
    await api(item.token, 'DELETE', `/api/comments/${item.id}`).catch(() => {});
  }
  await clearRateLimits();
}

try {
  await testLogin();
  await testRegistration();
  await testAds();
  await testComments();
} catch (error) {
  record('uncaught', false, { error: String(error) });
} finally {
  await cleanup();
}

const report = { run, base, passed: checks.length > 0 && checks.every(x => x.ok), checks };
fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.passed) process.exitCode = 1;
