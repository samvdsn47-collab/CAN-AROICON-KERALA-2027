// Cloudflare Pages adapter: runs the existing Vercel-style handlers in api/ unchanged.
// /api/document redirects to the PDFs published under /documents/conference/.
// /api/payment-proof (old bank-transfer screenshots in Vercel Blob) is forwarded to
// the Vercel deployment named by VERCEL_ORIGIN.
import addAccompanying from '../../api/add-accompanying.js';
import checkRegistration from '../../api/check-registration.js';
import claimPayment from '../../api/claim-payment.js';
import createOrder from '../../api/create-order.js';
import emailTicket from '../../api/email-ticket.js';
import password from '../../api/password.js';
import razorpayWebhook from '../../api/razorpay-webhook.js';
import recoverOrder from '../../api/recover-order.js';
import registrationFeatures from '../../api/registration-features.js';
import reserveRegistrationId from '../../api/reserve-registration-id.js';
import rooms from '../../api/rooms.js';
import saveRegistration from '../../api/save-registration.js';
import updateRegistration from '../../api/update-registration.js';
import updateRoomPreference from '../../api/update-room-preference.js';
import verifyPayment from '../../api/verify-payment.js';

const ROUTES = {
  'add-accompanying': addAccompanying,
  'check-registration': checkRegistration,
  'claim-payment': claimPayment,
  'create-order': createOrder,
  'email-ticket': emailTicket,
  'password': password,
  'razorpay-webhook': razorpayWebhook,
  'recover-order': recoverOrder,
  'registration-features': registrationFeatures,
  'reserve-registration-id': reserveRegistrationId,
  'rooms': rooms,
  'save-registration': saveRegistration,
  'update-registration': updateRegistration,
  'update-room-preference': updateRoomPreference,
  'verify-payment': verifyPayment,
};
const FORWARDED = new Set(['payment-proof']);
const DOCUMENTS = {
  brochure: 'Kerala-AROICON-27-Online.pdf',
  programme: 'Kerala-AROICON-27-Scientific-Programme.pdf',
  committee: 'CAN-Kerala-AROICON-2027-Organising-Committee.pdf',
  abstracts: 'Kerala-AROICON-27-Call-for-Abstracts.pdf',
};

export async function onRequest({ request, env, params, waitUntil }) {
  const name = String(params.name || '');
  if (name === 'document') return documentRedirect(request);
  if (FORWARDED.has(name)) return forward(request, env, name);
  const handler = ROUTES[name];
  if (!handler) return new Response(null, { status: 404 });

  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') process.env[key] = value;
  }
  const req = await toNodeRequest(request);
  // Lets a handler finish small background work after the reply has gone (e.g. labelling a Razorpay payment).
  if (typeof waitUntil === 'function') req.waitUntil = promise => waitUntil(Promise.resolve(promise).catch(() => {}));
  const { res, state } = nodeResponse();
  try {
    await handler(req, res);
  } catch {
    return Response.json({ error: 'Server error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
  return toResponse(state);
}

function documentRedirect(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const file = DOCUMENTS[url.searchParams.get('kind') || ''];
  if (!file) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { location: '/documents/conference/' + file, 'cache-control': 'public, max-age=300' },
  });
}

async function forward(request, env, name) {
  const origin = env.VERCEL_ORIGIN;
  if (!origin || request.method !== 'GET') return new Response(null, { status: origin ? 405 : 503 });
  const target = new URL('/api/' + name + new URL(request.url).search, origin);
  const headers = new Headers();
  const range = request.headers.get('range');
  if (range) headers.set('range', range);
  const upstream = await fetch(target, { headers, redirect: 'manual' });
  return new Response(upstream.body, { status: upstream.status, headers: new Headers(upstream.headers) });
}

async function toNodeRequest(request) {
  const url = new URL(request.url);
  const headers = {};
  for (const [key, value] of request.headers) headers[key] = value;
  if (!headers.host) headers.host = url.host;
  let body, rawBody;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const text = await request.text();
    body = text;
    rawBody = text;
    if (text && String(headers['content-type'] || '').includes('application/json')) {
      try { body = JSON.parse(text); } catch { body = text; }
    }
  }
  return { method: request.method, url: url.pathname + url.search, headers, query: Object.fromEntries(url.searchParams), body, rawBody };
}

function nodeResponse() {
  const state = { status: 200, headers: new Headers(), body: null, chunks: [] };
  const encoder = new TextEncoder();
  const res = {
    get statusCode() { return state.status; },
    set statusCode(code) { state.status = code; },
    status(code) { state.status = code; return res; },
    setHeader(key, value) { state.headers.set(key, String(value)); return res; },
    getHeader(key) { return state.headers.get(key); },
    json(value) {
      if (!state.headers.has('content-type')) state.headers.set('content-type', 'application/json; charset=utf-8');
      state.body = JSON.stringify(value);
      return res;
    },
    send(value) {
      if (value !== null && typeof value === 'object' && !(value instanceof Uint8Array)) return res.json(value);
      state.body = value ?? null;
      return res;
    },
    write(chunk) { state.chunks.push(typeof chunk === 'string' ? encoder.encode(chunk) : chunk); return true; },
    end(chunk) { if (chunk) res.write(chunk); return res; },
    redirect(a, b) {
      const [code, location] = typeof a === 'number' ? [a, b] : [302, a];
      state.status = code;
      state.headers.set('location', location);
      return res;
    },
  };
  return { res, state };
}

function toResponse(state) {
  let body = state.body;
  if (body === null && state.chunks.length) {
    const total = state.chunks.reduce((sum, c) => sum + c.byteLength, 0);
    body = new Uint8Array(total);
    let offset = 0;
    for (const c of state.chunks) { body.set(c, offset); offset += c.byteLength; }
  }
  if ([101, 204, 205, 304].includes(state.status)) body = null;
  return new Response(body, { status: state.status, headers: state.headers });
}
