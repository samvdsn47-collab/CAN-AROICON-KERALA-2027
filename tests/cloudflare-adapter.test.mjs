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

test('keys pasted with spaces or line breaks still work', async () => {
  const env = { RAZORPAY_KEY_ID: ' rzp_test_x\n', RAZORPAY_KEY_SECRET: 'unit-secret \r\n' };
  const sig = createHmac('sha256', 'unit-secret').update('order_2|pay_2').digest('hex');
  const r = await call('verify-payment', { env, body: { razorpay_order_id: 'order_2', razorpay_payment_id: 'pay_2', razorpay_signature: sig } });
  assert.equal(r.status, 200);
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

test('documents redirect to PDFs published on the Cloudflare site', async () => {
  const { existsSync } = await import('node:fs');
  for (const kind of ['brochure', 'programme', 'committee', 'abstracts']) {
    const r = await call('document', { method: 'GET', search: '?kind=' + kind });
    assert.equal(r.status, 302);
    const location = r.headers.get('location');
    assert.match(location, /^\/documents\/conference\/.+\.pdf$/);
    assert.ok(existsSync('.' + location), location + ' is missing');
  }
  assert.equal((await call('document', { method: 'GET', search: '?kind=nope' })).status, 404);
});

test('old payment screenshots are forwarded to Vercel', async () => {
  const seen = [];
  const { server, origin } = await listen((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { 'content-type': 'image/png' }); res.end('png');
  });
  try {
    const r = await call('payment-proof', { method: 'GET', env: { VERCEL_ORIGIN: origin }, search: '?regId=AROI27-101&ext=png' });
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'png');
    assert.equal(seen[0], '/api/payment-proof?regId=AROI27-101&ext=png');
    assert.equal((await call('payment-proof', { method: 'GET', search: '?regId=AROI27-101' })).status, 503);
  } finally { server.close(); }
});
