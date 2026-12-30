import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const kubectl = process.env.KUBECTL || '../k8s-tools/bin/kubectl';
const base = process.env.BOARDY_BASE || 'http://127.0.0.1:18090';
const output = process.argv[2] || 'stand/evidence/mysql/outbox-atomicity.json';
const run = Date.now();
const adTitle = `atomic-ad-${run}`;
const commentBody = `atomic-comment-${run}`;

async function sql(text) {
  return (await exec(kubectl, ['-n', 'boardy', 'exec', 'boardy-ha-0', '-c', 'mysql', '--',
    'mysql', '-h', 'boardy-ha', '-P', '6446', '-uroot', `-p${rootPassword}`, '-N', '-e', text], { maxBuffer: 1024 * 1024 })).stdout.trim();
}
async function dropTriggers() {
  await sql('DROP TRIGGER IF EXISTS boardy.fail_outbox_for_test; DROP TRIGGER IF EXISTS boardy_api.fail_outbox_for_test;').catch(() => {});
}
async function register() {
  let response = await fetch(base + '/register');
  const html = await response.text();
  let cookies = response.headers.getSetCookie().map(x => x.split(';')[0]).join('; ');
  const csrf = html.match(/name="_token"\s+value="([^"]+)"/)?.[1];
  if (!csrf) throw new Error('CSRF not found');
  response = await fetch(base + '/register', {
    method: 'POST', redirect: 'manual',
    headers: { Cookie: cookies, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _token: csrf, name: 'Atomicity', email: `atomic-${run}@example.test`, password: `Test-${run}-${crypto.randomUUID()}` }),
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
  const token = (await response.json()).access_token;
  return { cookies, token };
}
async function adCsrf(cookies) {
  const response = await fetch(base + '/ads/create', { headers: { Cookie: cookies } });
  const html = await response.text();
  return html.match(/name="_token"\s+value="([^"]+)"/)?.[1];
}
async function createAd(cookies, csrf, title) {
  const response = await fetch(base + '/ads', {
    method: 'POST', redirect: 'manual',
    headers: { Cookie: cookies, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _token: csrf, title, description: 'atomicity test', price: '100' }),
  });
  await response.text();
  return response.status;
}

const rootPassword = Buffer.from((await exec(kubectl, ['-n', 'boardy', 'get', 'secret', 'boardy-ha-auth', '-o', 'jsonpath={.data.rootPassword}'])).stdout.trim(), 'base64').toString();
const report = {};
await dropTriggers();
try {
  const user = await register();
  await sql("CREATE TRIGGER boardy.fail_outbox_for_test BEFORE INSERT ON boardy.outbox_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='forced outbox failure'");
  const csrf = await adCsrf(user.cookies);
  report.ad_failure_status = await createAd(user.cookies, csrf, adTitle);
  report.ad_rows_after_failure = Number(await sql(`SELECT COUNT(*) FROM boardy.ads WHERE title='${adTitle}'`));
  await sql('DROP TRIGGER boardy.fail_outbox_for_test');
  report.ad_success_status = await createAd(user.cookies, csrf, adTitle);
  report.ad_rows_after_success = Number(await sql(`SELECT COUNT(*) FROM boardy.ads WHERE title='${adTitle}'`));

  await sql("CREATE TRIGGER boardy_api.fail_outbox_for_test BEFORE INSERT ON boardy_api.outbox_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='forced outbox failure'");
  let response = await fetch(base + '/api/ads/1/comments', {
    method: 'POST', headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: commentBody }),
  });
  report.comment_failure_status = response.status;
  await response.text();
  report.comment_rows_after_failure = Number(await sql(`SELECT COUNT(*) FROM boardy_api.comments WHERE body='${commentBody}'`));
  await sql('DROP TRIGGER boardy_api.fail_outbox_for_test');
  response = await fetch(base + '/api/ads/1/comments', {
    method: 'POST', headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: commentBody }),
  });
  report.comment_success_status = response.status;
  const created = await response.json();
  report.comment_rows_after_success = Number(await sql(`SELECT COUNT(*) FROM boardy_api.comments WHERE body='${commentBody}'`));
  if (response.status === 201) {
    await fetch(`${base}/api/comments/${created.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${user.token}` } });
  }
  await sql(`DELETE FROM boardy.outbox_events WHERE JSON_UNQUOTE(JSON_EXTRACT(payload,'$.title'))='${adTitle}'; DELETE FROM boardy.ads WHERE title='${adTitle}';`);
} finally {
  await dropTriggers();
}
report.passed = report.ad_failure_status >= 400 && report.ad_rows_after_failure === 0 &&
  [200, 302, 303].includes(report.ad_success_status) && report.ad_rows_after_success === 1 &&
  report.comment_failure_status >= 400 && report.comment_rows_after_failure === 0 &&
  report.comment_success_status === 201 && report.comment_rows_after_success === 1;
fs.writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.passed) process.exitCode = 1;
