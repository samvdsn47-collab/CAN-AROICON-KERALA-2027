import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { onRequest } from '../functions/api/[name].js';

const SITE = 'https://aroicon.pages.dev';
const call = (name, { method = 'POST', body, headers = {}, env = {}, search = '' } = {}) => onRequest({
  params: { name },
  env,
  request: new Request(SITE + '/api/' + name + search, {
    method,
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }),
});
const listen = (handler) => new Promise((resolve) => {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1', () => resolve({ server, origin: 'http://127.0.0.1:' + server.address().port }));
});

test('unknown endpoint is 404', async () => {
  assert.equal((await call('nope')).status, 404);
});

test('wrong method keeps handler status and JSON body', async () => {
  const r = await call('verify-payment', { method: 'GET' });
  assert.equal(r.status, 405);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), { error: 'POST required' });
});

test('env bindings reach process.env and signatures are checked', async () => {
  const env = { RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'unit-secret' };
  const bad = await call('verify-payment', { env, body: { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: 'f'.repeat(64) } });
  assert.equal(bad.status, 400);
  const sig = createHmac('sha256', 'unit-secret').update('order_1|pay_1').digest('hex');
  const good = await call('verify-payment', { env, body: { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: sig } });
  assert.equal(good.status, 200);
  assert.deepEqual(await good.json(), { ok: true, signatureValid: true });
});

test('JSON body, same-origin check and Sheet call work', async () => {
  let received;
  const { server, origin } = await listen((req, res) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => { received = JSON.parse(data); res.setHeader('content-type', 'application/json'); res.end('{"ok":true,"alreadyRegistered":true}'); });
  });
  try {
    const env = { REGISTRATION_SECRET: 's', GOOGLE_SHEETS_WEBHOOK_URL: origin };
    const body = { email: 'a@b.co', mobile: '9876543210' };
    const r = await call('check-registration', { env, body, headers: { origin: SITE } });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, alreadyRegistered: true });
    assert.equal(received.action, 'checkDuplicate');
    const cross = await call('check-registration', { env, body, headers: { origin: 'https://evil.example' } });
    assert.equal(cross.status, 403);
  } finally { server.close(); }
});

test('document requests are forwarded to Vercel with range and redirects intact', async () => {
  const seen = [];
  const { server, origin } = await listen((req, res) => {
    seen.push({ url: req.url, range: req.headers.range });
    if (req.url.includes('view=1')) { res.writeHead(206, { 'content-type': 'application/pdf', 'content-range': 'bytes 0-3/10' }); return res.end('%PDF'); }
    res.writeHead(302, { location: 'https://blob.example/file.pdf' }); res.end();
  });
  try {
    const env = { VERCEL_ORIGIN: origin };
    const view = await call('document', { method: 'GET', env, search: '?kind=brochure&view=1', headers: { range: 'bytes=0-3' } });
    assert.equal(view.status, 206);
    assert.equal(await view.text(), '%PDF');
    assert.equal(seen[0].range, 'bytes=0-3');
    const full = await call('document', { method: 'GET', env, search: '?kind=brochure' });
    assert.equal(full.status, 302);
    assert.equal(full.headers.get('location'), 'https://blob.example/file.pdf');
    assert.equal((await call('document', { method: 'GET', search: '?kind=brochure' })).status, 503);
  } finally { server.close(); }
});
