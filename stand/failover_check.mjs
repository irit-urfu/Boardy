import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const kubectl = process.env.KUBECTL || '../k8s-tools/bin/kubectl';
const base = process.env.BOARDY_BASE || 'http://127.0.0.1:18090';
const output = process.argv[2] || 'stand/evidence/mysql/failover.json';
const report = { reads: [], writes: [] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function kube(...args) {
  return (await exec(kubectl, ['-n', 'boardy', ...args], { maxBuffer: 10 * 1024 * 1024 })).stdout.trim();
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

async function register(index) {
  const run = Date.now();
  let response = await fetch(base + '/register');
  const html = await response.text();
  let cookies = response.headers.getSetCookie().map(x => x.split(';')[0]).join('; ');
  const csrf = html.match(/name="_token"\s+value="([^"]+)"/)?.[1];
  if (!csrf) throw new Error('CSRF not found');
  response = await fetch(base + '/register', {
    method: 'POST', redirect: 'manual',
    headers: { Cookie: cookies, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _token: csrf, name: `HA Failover ${index}`, email: `ha-${run}-${index}@example.test`, password: `Test-${run}-${crypto.randomUUID()}` }),
  });
  const jar = new Map(cookies.split('; ').filter(Boolean).map(x => {
    const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)];
  }));
  for (const header of response.headers.getSetCookie()) {
    const part = header.split(';')[0], i = part.indexOf('=');
    jar.set(part.slice(0, i), part.slice(i + 1));
  }
  cookies = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  response = await fetch(base + '/comments/token', { headers: { Cookie: cookies } });
  const data = await response.json();
  if (!data.access_token) throw new Error('JWT not received');
  return { token: data.access_token, cookies };
}

async function sessionStatus(cookies) {
  const response = await fetch(base + '/comments/token', { headers: { Cookie: cookies } });
  await response.text();
  return response.status;
}

async function measure(kind, options) {
  const at = Date.now();
  let status = 0;
  try {
    const response = await fetch(base + (kind === 'read' ? '/api/feed' : '/api/ads/1/comments'), options);
    status = response.status;
    await response.text();
  } catch {
    status = 0;
  }
  report[kind === 'read' ? 'reads' : 'writes'].push({ at, status, duration_ms: Date.now() - at });
}

async function primaryFrom(pod) {
  const sql = "SELECT MEMBER_HOST FROM performance_schema.replication_group_members WHERE MEMBER_ROLE='PRIMARY' AND MEMBER_STATE='ONLINE';";
  const text = await kube('exec', pod, '-c', 'mysql', '--', 'mysql', '-uroot', `-p${rootPassword}`, '-N', '-e', sql);
  return text.split(/\s+/).find(Boolean)?.split('.')[0];
}

const rootPassword = Buffer.from(await kube('get', 'secret', 'boardy-ha-auth', '-o', 'jsonpath={.data.rootPassword}'), 'base64').toString();
await clearRateLimits();
const users = [];
for (let i = 1; i <= 20; i++) {
  users.push(await register(i));
  if (i % 3 === 0) await clearRateLimits();
}
await clearRateLimits();
const started = Date.now();
const end = started + 45000;
report.started = started;
report.session_before = await sessionStatus(users[0].cookies);
if (report.session_before !== 200) throw new Error(`Исходная сессия недоступна: ${report.session_before}`);
report.old_primary = await primaryFrom('boardy-ha-0');

const feeder = async () => {
  while (Date.now() < end) {
    await measure('read');
    await sleep(100);
  }
};
let writeSequence = 0;
const writer = async () => {
  while (Date.now() < end) {
    const token = users[writeSequence % users.length].token;
    writeSequence++;
    await measure('write', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: `ha-failover-${Date.now()}` }),
    });
    await sleep(500);
  }
};

const drill = async () => {
  await sleep(5000);
  report.delete_started = Date.now();
  await kube('delete', 'pod', report.old_primary, '--wait=false');
  report.deleted = Date.now();
  for (let i = 0; i < 120; i++) {
    for (const pod of ['boardy-ha-0', 'boardy-ha-1', 'boardy-ha-2'].filter(x => x !== report.old_primary)) {
      try {
        const primary = await primaryFrom(pod);
        if (primary && primary !== report.old_primary) {
          report.new_primary = primary;
          report.new_primary_at = Date.now();
          return;
        }
      } catch {}
    }
    await sleep(500);
  }
  throw new Error('New primary was not elected');
};

await Promise.all([feeder(), writer(), drill()]);
report.session_after = await sessionStatus(users[0].cookies);
report.finished = Date.now();
const afterDeleteReads = report.reads.filter(x => x.at >= report.deleted);
const afterDeleteWrites = report.writes.filter(x => x.at >= report.deleted);
const allAfter = [...afterDeleteReads, ...afterDeleteWrites];
const errors = allAfter.filter(x => (x.status < 200 || x.status >= 300));
const firstWriteError = afterDeleteWrites.find(x => x.status !== 201);
const recoveredWrite = firstWriteError && afterDeleteWrites.find(x => x.at > firstWriteError.at && x.status === 201);
report.summary = {
  old_primary: report.old_primary,
  new_primary: report.new_primary,
  write_users: users.length,
  election_seconds: (report.new_primary_at - report.deleted) / 1000,
  requests_after_delete: allAfter.length,
  errors_after_delete: errors.length,
  error_percent_after_delete: allAfter.length ? errors.length * 100 / allAfter.length : null,
  read_errors_after_delete: afterDeleteReads.filter(x => x.status !== 200).length,
  write_errors_after_delete: afterDeleteWrites.filter(x => x.status !== 201).length,
  write_recovery_seconds: firstWriteError ? (recoveredWrite ? (recoveredWrite.at - firstWriteError.at) / 1000 : null) : 0,
  session_before: report.session_before,
  session_after: report.session_after,
  logouts_after_delete: report.session_after === 200 ? 0 : 1,
};
if (report.new_primary) {
  try {
    await kube('exec', report.new_primary, '-c', 'mysql', '--', 'mysql', '-uroot', `-p${rootPassword}`, '-e', "DELETE FROM boardy_api.comments WHERE body LIKE 'ha-failover-%';");
  } catch {}
}
await clearRateLimits();
fs.writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary, null, 2));
if (!report.summary.new_primary || report.summary.error_percent_after_delete > 1 || report.summary.write_recovery_seconds === null || report.summary.logouts_after_delete !== 0) process.exitCode = 1;
