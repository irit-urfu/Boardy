import fs from 'node:fs';

const base = process.env.BOARDY_BASE || 'http://127.0.0.1:18090';
const output = process.argv[2] || 'stand/evidence/mysql/outbox-nfr.json';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function register() {
  const run = Date.now();
  let response = await fetch(base + '/register');
  const html = await response.text();
  let cookies = response.headers.getSetCookie().map(x => x.split(';')[0]).join('; ');
  const csrf = html.match(/name="_token"\s+value="([^"]+)"/)?.[1];
  if (!csrf) throw new Error('CSRF not found');
  response = await fetch(base + '/register', {
    method: 'POST', redirect: 'manual',
    headers: { Cookie: cookies, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _token: csrf, name: 'Outbox NFR', email: `outbox-nfr-${run}@example.test`, password: `Test-${run}-${crypto.randomUUID()}` }),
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
  return data.access_token;
}

function client() {
  const messages = [];
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/api/ws');
  ws.onmessage = event => messages.push({ ...JSON.parse(event.data), received_at: Date.now() });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS open timeout')), 10000);
    ws.onopen = () => { clearTimeout(timer); resolve({ ws, messages }); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('WS error')); };
  });
}

async function api(path, token, method, body) {
  const response = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  return { status: response.status, data };
}

async function waitBoth(clients, type, id, started) {
  const deadline = started + 6000;
  while (Date.now() < deadline) {
    const found = clients.map(c => c.messages.find(m => m.type === type && m.received_at >= started &&
      (m.comment?.id === id || m.comment_id === id)));
    if (found.every(Boolean)) return Math.max(...found.map(m => m.received_at)) - started;
    await sleep(20);
  }
  throw new Error(`Timeout ${type} id=${id}`);
}

const token = await register();
const clients = [await client(), await client()];
const measurements = [];
const run = Date.now();
for (let i = 0; i < 5; i++) {
  let started = Date.now();
  let result = await api('/api/ads/1/comments', token, 'POST', { body: `outbox-nfr-${run}-${i}` });
  if (result.status !== 201) throw new Error(`CREATE ${JSON.stringify(result)}`);
  const id = result.data.id;
  measurements.push({ type: 'CREATE', latency_ms: await waitBoth(clients, 'new_comment', id, started) });

  started = Date.now();
  result = await api(`/api/comments/${id}`, token, 'PUT', { body: `outbox-nfr-updated-${run}-${i}` });
  if (result.status !== 200) throw new Error(`UPDATE ${JSON.stringify(result)}`);
  measurements.push({ type: 'UPDATE', latency_ms: await waitBoth(clients, 'update_comment', id, started) });

  started = Date.now();
  result = await api(`/api/comments/${id}`, token, 'DELETE');
  if (result.status !== 200) throw new Error(`DELETE ${JSON.stringify(result)}`);
  measurements.push({ type: 'DELETE', latency_ms: await waitBoth(clients, 'delete_comment', id, started) });
}
for (const c of clients) c.ws.close();
const sorted = measurements.map(x => x.latency_ms).sort((a, b) => a - b);
const report = {
  events_expected: 15,
  events_received_by_both: measurements.length,
  lost: 15 - measurements.length,
  max_latency_ms: Math.max(...sorted),
  p95_latency_ms: sorted[Math.ceil(sorted.length * .95) - 1],
  target_2000ms: measurements.every(x => x.latency_ms <= 2000),
  limit_5000ms: measurements.every(x => x.latency_ms <= 5000),
  measurements,
};
fs.writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (report.lost || !report.limit_5000ms) process.exitCode = 1;
