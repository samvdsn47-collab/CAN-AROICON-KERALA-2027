// Saving paid registrations that the delegate's browser never finished saving.
// The registration form is kept in the Sheet's PendingOrders tab when the Razorpay order is created.
// recoverOrder() asks Razorpay whether that order was paid and, if so, saves the registration itself.
// claimPayment() finds an earlier captured payment (made before forms were kept) by the payer's email or mobile.
import { initialParts, labelPayment, paymentFingerprint, razorpayRequest, registrationFee } from './razorpay.js';

export async function sheetPost(action, body = {}) {
  const response = await fetch(process.env.GOOGLE_SHEETS_WEBHOOK_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: process.env.REGISTRATION_SECRET, action, ...body }),
    redirect: 'follow', signal: AbortSignal.timeout(25000),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error('Registration database unavailable.'), { status: 502 });
  return data;
}

const mode = () => String(process.env.RAZORPAY_KEY_ID || '').trim().startsWith('rzp_live_') ? 'live' : 'test';
function paymentRecord(order, payment) {
  return { method: 'Razorpay', status: 'PAID', mode: mode(), orderId: order.id, paymentId: payment.id, amountPaise: payment.amount, currency: 'INR',
    capturedAt: payment.created_at ? new Date(payment.created_at * 1000).toISOString() : '',
    orderCreatedAt: order.created_at ? new Date(order.created_at * 1000).toISOString() : '', recovered: true };
}

// Saves a registration for a payment already verified with Razorpay. Safe to repeat: if the payment is
// already attached to a registration, that registration number is returned.
export async function storeRegistration(record, payment, waitUntil) {
  const owner = await sheetPost('findPayment', { paymentId: payment.paymentId });
  if (owner.ok && owner.regId) return { regId: owner.regId, duplicate: true };
  const b = record.basicData;
  const dup = await sheetPost('checkDuplicate', { regId: '', email: b.email, mobile: b.phone });
  if (dup.alreadyRegistered) throw Object.assign(new Error('This email and mobile number are already registered. Use Registrant Login.'), { status: 409, alreadyRegistered: true });
  const saved = { ...record, regId: '', tailoredData: { ...(record.tailoredData || {}), preferredRoommateId: '', preferredRoommateLabel: '' }, payment: { ...payment, txnId: payment.paymentId } };
  delete saved.tailoredData.paymentProofUrl; delete saved.tailoredData.paymentProofViewUrl; delete saved.tailoredData.paymentProofViewToken;
  const result = await sheetPost('', { record: saved });
  if (result.alreadyRegistered) throw Object.assign(new Error(result.error || 'Already registered.'), { status: 409, alreadyRegistered: true });
  if (!result.ok || !/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(String(result.regId || ''))) throw Object.assign(new Error(result.error || 'The registration could not be saved.'), { status: 502 });
  if (typeof waitUntil === 'function') waitUntil(labelPayment(payment.paymentId, result.regId));
  return { regId: result.regId, duplicate: !!result.duplicate };
}

// Checks one kept order with Razorpay. Returns { status: 'saved' | 'unpaid' | 'expired' | 'unknown', regId?, record? }.
export async function recoverOrder(orderId, waitUntil) {
  const pending = await sheetPost('getPending', { orderId });
  if (!pending.ok || !pending.found) return { status: 'unknown' };
  const record = pending.record;
  if (pending.status === 'saved' && pending.regId) return { status: 'saved', regId: pending.regId, record };
  const order = await razorpayRequest('/orders/' + encodeURIComponent(orderId));
  const expected = Math.round(Number(record.totalFee) * 100);
  const fingerprintOk = order.notes?.kind === 'registration' && order.notes?.fingerprint === paymentFingerprint('registration', initialParts(record));
  if (order.id !== orderId || order.currency !== 'INR' || order.amount !== expected || !fingerprintOk) return { status: 'unknown' };
  if (order.status !== 'paid') {
    if (Date.now() - Date.parse(pending.createdAt) > 3 * 3600 * 1000) { await sheetPost('markPending', { orderId, status: 'expired' }); return { status: 'expired' }; }
    return { status: 'unpaid' };
  }
  const list = await razorpayRequest('/orders/' + encodeURIComponent(orderId) + '/payments');
  const payment = (list.items || []).find(p => p.status === 'captured' && p.order_id === orderId && p.amount === expected && p.currency === 'INR');
  if (!payment) return { status: 'unpaid' };
  const stored = await storeRegistration(record, paymentRecord(order, payment), waitUntil);
  await sheetPost('markPending', { orderId, status: 'saved', regId: stored.regId });
  return { status: 'saved', regId: stored.regId, record, payment: paymentRecord(order, payment) };
}

// Safety net run in the background: re-checks kept orders that are older than a few minutes.
export async function sweepPending(waitUntil) {
  try {
    const list = await sheetPost('listPending', { olderThanMinutes: 5, limit: 8 });
    for (const o of list.orders || []) { try { await recoverOrder(o.orderId, waitUntil); } catch { /* try again next time */ } }
  } catch { /* never disturb the request that triggered the sweep */ }
}

const digits = v => String(v || '').replace(/\D/g, '').slice(-10);
// Finds a captured registration payment by this email or mobile that is not attached to any registration yet.
export async function claimPayment(record, waitUntil) {
  const fee = registrationFee(record), expected = fee * 100;
  if (fee !== Number(record.totalFee)) throw Object.assign(new Error('Registration amount changed. Review your fees.'), { status: 400 });
  const email = String(record.basicData.email || '').trim().toLowerCase(), phone = digits(record.basicData.phone);
  const from = Math.floor(Date.now() / 1000) - 45 * 86400;
  const candidates = [];
  for (let skip = 0; skip < 500; skip += 100) {
    const page = await razorpayRequest(`/payments?from=${from}&count=100&skip=${skip}`);
    for (const p of page.items || []) {
      if (p.status === 'captured' && p.currency === 'INR' && p.amount === expected && p.notes?.kind === 'registration' &&
          (String(p.email || '').trim().toLowerCase() === email || (phone && digits(p.contact) === phone))) candidates.push(p);
    }
    if ((page.items || []).length < 100) break;
  }
  candidates.sort((a, b) => a.created_at - b.created_at);
  for (const p of candidates) {
    const owner = await sheetPost('findPayment', { paymentId: p.id });
    if (owner.ok && owner.regId) continue;
    const order = await razorpayRequest('/orders/' + encodeURIComponent(p.order_id));
    const stored = await storeRegistration(record, paymentRecord(order, p), waitUntil);
    return { regId: stored.regId, payment: paymentRecord(order, p) };
  }
  throw Object.assign(new Error('We could not find an unregistered payment for this email or mobile number and amount. Please contact the organisers.'), { status: 404 });
}
