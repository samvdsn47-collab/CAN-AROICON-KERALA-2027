// AROICON registry. Only the Vercel server should call doPost.
// Never put REGISTRATION_SECRET in index.html or share it in chat.
const HEADERS = [
  'Received at', 'Registration ID', 'Name', 'Email', 'Phone',
  'Category', 'Institution', 'Designation', 'State', 'District',
  'Registration tier', 'Accommodation', 'Accompanying age 10+',
  'Accompanying under 10 years', 'Reported amount INR', 'Payment verification',
  'Reported payment method', 'Reported transaction reference', 'Record JSON'
];

function setup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    if (!book) throw new Error('Open this script from your Google Sheet.');
    const sheet = book.getSheetByName('Registrations') || book.insertSheet('Registrations');
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(HEADERS);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    }
    checkHeaders(sheet);
    const props = PropertiesService.getScriptProperties();
    props.setProperty('SPREADSHEET_ID', book.getId());
    if (!props.getProperty('REGISTRATION_SECRET')) {
      props.setProperty('REGISTRATION_SECRET', Utilities.getUuid() + Utilities.getUuid());
    }
    console.log('Setup complete. Your Registrations tab is ready.');
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  if (e && e.parameter && e.parameter.view === 'version') return json({service:'AROICON',version:'2026-12-28-v18'});
  if (e && e.parameter && e.parameter.view === 'dashboard') {
    try {
      requireOrganizer_();
      return HtmlService.createHtmlOutput(DASHBOARD_HTML_).setTitle('AROICON • Organizer Dashboard')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
    } catch (_) { return HtmlService.createHtmlOutput('Organizer access only. Open this link signed in to an authorized organizer Google account.'); }
  }
  return json({ service: 'AROICON registration receiver', recordsPublic: false });
}

function doPost(e) {
  let lock;
  try {
    const raw = e && e.postData && e.postData.contents;
    // The pass email carries the ticket picture and PDF, so only that action may be larger.
    const maxLength = raw && raw.indexOf('"action":"emailTicket"') !== -1 ? 4000000 : 20000;
    if (!raw || raw.length > maxLength) return json({ ok: false, error: 'Invalid request' });
    const payload = JSON.parse(raw);
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty('REGISTRATION_SECRET');
    if (!secret || payload.secret !== secret) return json({ ok: false, error: 'Unauthorized' });

    if (payload.action === 'capabilities') return json({ok:true,version:4,sequenceIds:true,preferenceEdits:true,accompanyingNames:true,stayAdditions:true,detailEdits:true,razorpayPayments:true,emailTicket:true,cancellationRequests:true});
    if (payload.action === 'emailTicket') return json(emailTicket_(payload));
    if (payload.action === 'addStay' || payload.action === 'updateDetails') {
      lock = LockService.getScriptLock(); lock.waitLock(10000);
      return json(payload.action === 'addStay' ? addStay_(payload) : updateDetails_(payload));
    }
    if (payload.action === 'requestCancellation' || payload.action === 'withdrawCancellation') {
      lock = LockService.getScriptLock(); lock.waitLock(10000);
      return json(cancellationRequest_(payload));
    }
    if (payload.action === 'reserveId') {
      lock = LockService.getScriptLock(); lock.waitLock(10000);
      return json(reserveRegistrationId_(payload, props));
    }
    if (payload.action === 'checkReservation') {
      const id=props.getProperty('REGISTRATION_ID_'+String(payload.requestId||''));
      return json({ok:true,reserved:id===payload.regId});
    }
    if (payload.action === 'updatePreference') {
      lock = LockService.getScriptLock(); lock.waitLock(10000);
      return json(updatePreference_(payload));
    }
    if (payload.action === 'checkDuplicate') {
      const email=String(payload.email||'').trim().toLowerCase(), phone=loginPhone_(payload.mobile);
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{10}$/.test(phone)) return json({ok:false,error:'Enter a valid email and 10-digit mobile number.'});
      return json({ok:true,alreadyRegistered:records_().some(r=>String(r.basicData?.email||'').trim().toLowerCase()===email && loginPhone_(r.basicData?.phone)===phone && r.regId!==payload.regId)});
    }
    if (payload.action === 'login') {
      lock = LockService.getScriptLock(); lock.waitLock(10000);
      return json(loginDelegate_(payload.email, payload.mobile, payload.password));
    }
    if (payload.action === 'setPassword') return json(setPassword_(payload.regId, payload.password));
    if (payload.action === 'stashPending' || payload.action === 'markPending') {
      lock = LockService.getScriptLock(); lock.waitLock(10000);
      return json(payload.action === 'stashPending' ? stashPending_(payload.orderId, payload.record) : markPending_(payload.orderId, payload.status, payload.regId));
    }
    if (payload.action === 'getPending') return json(getPending_(payload.orderId));
    if (payload.action === 'listPending') return json(listPending_(payload.olderThanMinutes, payload.limit));
    if (payload.action === 'findPayment') return json({ok:true, regId: paymentOwner_(payload.paymentId)});
    if (payload.action === 'requestReset') return json(requestPasswordReset_(payload.email));
    if (payload.action === 'resetPassword') return json(resetPassword_(payload.email, payload.code, payload.password));
    if (payload.action === 'addAccompanying') {
      lock = LockService.getScriptLock(); lock.waitLock(10000);
      return json(addAccompanying_(payload));
    }
    if (payload.action === 'rooms' || payload.action === 'pair') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
      if (payload.action === 'pair') pair_(payload.regId, payload.partnerId, false);
      return json(roomData_(payload.regId));
    }
    const r = payload.record;
    const b = r && r.basicData;
    if (!r || !b || !(r.regId === '' ? /^[a-f0-9-]{36}$/.test(String(r.requestId || '')) : /^AROI27-[A-Za-z0-9_-]{3,80}$/.test(r.regId || '')) ||
        typeof b.fullName !== 'string' || !b.fullName.trim() ||
        typeof b.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) ||
        !Number.isFinite(r.totalFee) || r.totalFee < 0 ||
        !validRazorpayPayment_(r.payment,r.totalFee)) {
      return json({ ok: false, error: 'Invalid registration details' });
    }

    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    if (r.regId === '') {
      // Same paid registration sent again (e.g. a retry after a slow network): return the number it already got.
      const again = records_().find(x => x.requestId === r.requestId && x.payment && r.payment && x.payment.paymentId === r.payment.paymentId);
      if (again) return json({ ok: true, regId: again.regId, duplicate: true });
    }
    if (/^AROI27-\d+$/.test(r.regId) && props.getProperty('REGISTRATION_ID_'+String(r.requestId||''))!==r.regId)
      return json({ok:false,error:'Registration number reservation not found. Please retry.'});
    const sheet = SpreadsheetApp.openById(props.getProperty('SPREADSHEET_ID'))
      .getSheetByName('Registrations');
    checkHeaders(sheet);
    if (sheet.getLastRow() > 1) {
      const ids = sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).getValues();
      const existing = r.regId ? ids.findIndex(row => row[0] === r.regId) : -1;
      if (existing >= 0) {
        const previous = sheet.getRange(existing + 2, HEADERS.length).getValue();
        if (previous !== JSON.stringify(r)) return json({ ok: false, error: 'Registration ID conflict' });
        return json({ ok: true, regId: r.regId, duplicate: true });
      }
    }
    const emailKey=String(b.email||'').trim().toLowerCase(), phoneKey=loginPhone_(b.phone);
    if(records_().some(existing=>String(existing.basicData?.email||'').trim().toLowerCase()===emailKey && loginPhone_(existing.basicData?.phone)===phoneKey)) {
      return json({ok:false,alreadyRegistered:true,error:'This email and mobile number are already registered. Use Registrant Login to view your pass.'});
    }
    if(paymentUsed_(r.payment.paymentId))return json({ok:false,error:'This Razorpay payment is already attached to another registration.'});
    if (r.regId === '') r.regId = nextRegistrationId_(props);
    const p = r.payment || {};
    const row = [new Date(), r.regId, b.fullName, b.email, b.phone,
      r.category, b.college, b.collegeRole, b.state, b.district,
      r.tier, r.accommodation, r.accompAbove10, r.accompBelow10,
      r.totalFee, r.totalFee > 0 ? (p.mode==='live'?'RAZORPAY PAID':'RAZORPAY TEST') : 'NO PAYMENT REQUIRED', p.method, p.txnId, JSON.stringify(r)];
    sheet.appendRow(row.map(safeCell));
    SpreadsheetApp.flush();
    return json({ ok: true, regId: r.regId });
  } catch (error) {
    return json({ ok: false, error: /^Choose another|^Both delegates|^One of these|^The selected delegate|^Organizer-assigned|^Partner selection/.test(error.message || '') ? error.message : 'Could not save registration. Check script setup and retry.' });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

function checkHeaders(sheet) {
  if (!sheet || JSON.stringify(sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0]) !== JSON.stringify(HEADERS)) {
    throw new Error('Registrations column headings do not match. Do not overwrite existing data.');
  }
}

function safeCell(value) {
  if (value === undefined || value === null) return '';
  // Preserve phone numbers and stop submitted text from becoming formulas.
  if (typeof value === 'string' && /^[\s]*[=+@\-\d]/.test(value)) return "'" + value;
  return value;
}
function validRazorpayPayment_(payment,rupees) {
  if(rupees===0)return payment?.status==='NO_PAYMENT_REQUIRED';
  return payment?.method==='Razorpay'&&payment?.status==='PAID'&&
    /^order_[A-Za-z0-9]+$/.test(String(payment.orderId||''))&&
    /^pay_[A-Za-z0-9]+$/.test(String(payment.paymentId||''))&&
    payment.amountPaise===rupees*100&&payment.currency==='INR';
}
function paymentUsed_(paymentId) {
  if(!paymentId)return false;
  return records_().some(r=>r.payment?.paymentId===paymentId||(r.amendments||[]).some(a=>a.payment?.paymentId===paymentId));
}

function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}


// Helpers ending in underscore cannot be invoked through google.script.run.
function requireOrganizer_() {
  const active = Session.getActiveUser().getEmail().toLowerCase();
  const organizers = ['samvdsn47@gmail.com', 'drbinesh4@gmail.com', 'dhanyaprabhas@gmail.com', 'aroiconkerala27@gmail.com'];
  if (!active || !organizers.includes(active)) throw new Error('Organizer sign-in required.');
}
function loginPhone_(value) {
  let digits=String(value||'').replace(/\D/g,'');
  if(digits.length===12 && digits.startsWith('91')) digits=digits.slice(2);
  if(digits.length===11 && digits.startsWith('0')) digits=digits.slice(1);
  return digits;
}
function loginDelegate_(email,mobile,password) {
  email=String(email||'').trim().toLowerCase();const phone=loginPhone_(mobile), pass=String(password||mobile||''); // older site versions send only the mobile number
  const denied={ok:false,error:'Check your registered email and password (or mobile number).'};
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!pass||pass.length>128)return denied;
  const cache=CacheService.getScriptCache(), key='login:'+Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,email));
  const attempts=Number(cache.get(key)||0);
  if(attempts>=10)return {ok:false,error:'Too many login attempts. Please wait 10 minutes and retry.'};
  cache.put(key,String(attempts+1),600);
  const props=PropertiesService.getScriptProperties();
  const mine=records_().filter(r=>String(r.basicData?.email||'').trim().toLowerCase()===email).reverse();
  for(const r of mine){
    const saved=props.getProperty(pwdKey_(r.regId));
    const ok=saved ? pwdMatches_(pass,JSON.parse(saved)) : (/^\d{7,15}$/.test(phone)&&loginPhone_(r.basicData?.phone)===phone);
    if(ok){cache.remove(key);return roomData_(r.regId);}
  }
  return denied;
}

function book_() { return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')); }
// Emails the golden pass to the registered address: the pass picture inside the email, the PDF attached.
function emailTicket_(p) {
  const rec = records_().find(r => r.regId === String(p.regId || ''));
  if (!rec) return {ok:false, error:'Registration not found.'};
  const to = String((rec.basicData && rec.basicData.email) || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return {ok:false, error:'No email address is saved with this registration.'};
  const cache = CacheService.getScriptCache(), key = 'mail:' + rec.regId, sent = Number(cache.get(key) || 0);
  if (sent >= 5) return {ok:false, error:'This pass has been emailed several times today. Please check your inbox and spam folder.'};
  if (MailApp.getRemainingDailyQuota() < 1) return {ok:false, error:'The daily email limit has been reached. Please try again tomorrow.'};
  const fileBase = 'AROICON-2027-pass-' + rec.regId;
  const picture = Utilities.newBlob(Utilities.base64Decode(String(p.image || '')), 'image/jpeg', fileBase + '.jpg');
  const pdf = Utilities.newBlob(Utilities.base64Decode(String(p.pdf || '')), 'application/pdf', fileBase + '.pdf');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const name = ((rec.basicData.salutation || '') + ' ' + (rec.basicData.fullName || '')).trim();
  const site = 'https://can-aroicon-kerala-2027.pages.dev/';
  const html =
    '<div style="font-family:Arial,Helvetica,sans-serif;color:#173036;max-width:560px;margin:0 auto;line-height:1.5">' +
    '<p style="font-size:15px">Dear ' + esc(name) + ',</p>' +
    '<p style="font-size:15px">Your registration for <b>CAN Kerala AROICON 2027</b> is confirmed. Your delegate pass is below. ' +
    'Please show it at the registration desk, on your phone or printed.</p>' +
    '<p style="text-align:center;margin:18px 0"><img src="cid:pass" alt="CAN Kerala AROICON 2027 delegate pass ' + esc(rec.regId) + '" style="width:100%;max-width:420px;height:auto;border-radius:14px"></p>' +
    '<p style="font-size:14px;margin:0">Registration no: <b>' + esc(rec.regId) + '</b><br>8–10 January 2027 · KPM Tripenta Hotel, Kozhikode</p>' +
    '<p style="font-size:14px">The same pass is attached as a PDF. You can also open it anytime at ' +
    '<a href="' + site + '" style="color:#0c6670">can-aroicon-kerala-2027.pages.dev</a> with your registered email and mobile number.</p>' +
    '<p style="font-size:14px">Warm regards,<br>Organising Committee · CAN Kerala AROICON 2027<br>keralaaroi@gmail.com</p></div>';
  MailApp.sendEmail({
    to: to,
    subject: 'Your CAN Kerala AROICON 2027 pass – ' + rec.regId,
    body: 'Dear ' + name + ',\n\nYour registration ' + rec.regId + ' for CAN Kerala AROICON 2027 is confirmed. Your pass is attached as a PDF.\n' +
      'You can also open it at ' + site + ' with your registered email and mobile number.\n\nOrganising Committee, CAN Kerala AROICON 2027',
    htmlBody: html,
    inlineImages: {pass: picture},
    attachments: [pdf],
    name: 'CAN Kerala AROICON 2027',
    replyTo: 'keralaaroi@gmail.com'
  });
  cache.put(key, String(sent + 1), 21600);
  return {ok:true, to: to.replace(/^(.)[^@]*(@.*)$/, '$1•••$2')};
}
function records_() {
  const sheet = book_().getSheetByName('Registrations'); checkHeaders(sheet);
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2,1,sheet.getLastRow()-1,19).getValues().map(row => {
    const r = JSON.parse(row[18]);
    r.receivedAt = new Date(row[0]).toISOString();
    return r;
  });
}
function pairs_() {
  const sheet = book_().getSheetByName('RoomPairs');
  if (!sheet || sheet.getLastRow()<2) return [];
  return sheet.getRange(2,1,sheet.getLastRow()-1,4).getValues().map(r=>({at:new Date(r[0]).toISOString(),a:r[1],b:r[2],source:r[3]}));
}
function partner_(id,pairs) { const p=pairs.find(p=>p.a===id || p.b===id); return p ? (p.a===id ? p.b : p.a) : ''; }
function reserveRegistrationId_(payload, props) {
  const requestId=String(payload.requestId||'');
  const email=String(payload.email||'').trim().toLowerCase();
  const phone=loginPhone_(payload.mobile);
  if(!/^[a-f0-9-]{36}$/.test(requestId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{10}$/.test(phone))
    return {ok:false,error:'Valid registration details are required.'};
  if(records_().some(r=>String(r.basicData?.email||'').trim().toLowerCase()===email && loginPhone_(r.basicData?.phone)===phone))
    return {ok:false,alreadyRegistered:true,error:'This email and mobile number are already registered. Use Registrant Login.'};
  const key='REGISTRATION_ID_'+requestId;
  const existing=props.getProperty(key);
  if(existing)return {ok:true,regId:existing};
  const regId=nextRegistrationId_(props);
  props.setProperty(key,regId);
  return {ok:true,regId};
}
// Next registration number: one more than every number saved in the Sheet or already handed out.
// Callers hold the script lock, so two registrations never get the same number.
function nextRegistrationId_(props) {
  const sheet=book_().getSheetByName('Registrations'); checkHeaders(sheet);
  const ids=sheet.getLastRow()>1?sheet.getRange(2,2,sheet.getLastRow()-1,1).getValues().flat():[];
  const maxSaved=ids.reduce((max,id)=>{
    const match=String(id).match(/^AROI27-(\d+)$/);
    return match?Math.max(max,Number(match[1])):max;
  },100);
  const number=Math.max(100,maxSaved,Number(props.getProperty('LAST_REGISTRATION_NUMBER'))||100)+1;
  props.setProperty('LAST_REGISTRATION_NUMBER',String(number));
  return 'AROI27-'+number;
}
function updatePreference_(payload) {
  const id=String(payload.regId||'');
  const name=String(payload.name||'').trim();
  const college=String(payload.college||'').trim();
  if(!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(id)||name.length>200||college.length>200||(name&&!college))
    return {ok:false,error:'Enter the partner name and college or hospital, or leave both blank.'};
  if(partner_(id,pairs_()))return {ok:false,error:'A room partner has already been confirmed. Contact the organisers to request a change.'};
  const sheet=book_().getSheetByName('Registrations');checkHeaders(sheet);
  if(sheet.getLastRow()<2)return {ok:false,error:'Registration not found.'};
  const ids=sheet.getRange(2,2,sheet.getLastRow()-1,1).getValues().flat();
  const index=ids.indexOf(id);
  if(index<0)return {ok:false,error:'Registration not found.'};
  const row=index+2;
  const record=JSON.parse(sheet.getRange(row,19).getValue());
  record.tailoredData=record.tailoredData||{};
  record.tailoredData.preferredPartnerName=name;
  record.tailoredData.preferredPartnerCollege=name?college:'';
  sheet.getRange(row,19).setValue(JSON.stringify(record));
  SpreadsheetApp.flush();
  return roomData_(id);
}
function registrationRow_(id) {
  const sheet=book_().getSheetByName('Registrations');checkHeaders(sheet);
  if(!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(String(id||''))||sheet.getLastRow()<2)return null;
  const ids=sheet.getRange(2,2,sheet.getLastRow()-1,1).getValues().flat();
  const index=ids.indexOf(id);
  return index<0?null:{sheet,row:index+2,record:JSON.parse(sheet.getRange(index+2,19).getValue())};
}
function addStay_(payload) {
  if(Date.now()>=Date.parse('2027-01-11T00:00:00+05:30'))return {ok:false,error:'Registration changes have closed.'};
  const found=registrationRow_(String(payload.regId||''));if(!found)return {ok:false,error:'Registration not found.'};
  const {sheet,row,record}=found, id=String(payload.amendmentId||''), target=String(payload.target||'');
  if(!/^[a-f0-9-]{36}$/.test(id))return {ok:false,error:'Invalid update request.'};
  const previous=(record.amendments||[]).find(a=>a.id===id);
  if(previous)return previous.type==='stay'?{ok:true,record,additionalFee:previous.fee,duplicate:true}:{ok:false,error:'Update request already used.'};
  if(record.accommodation!==payload.expectedAccommodation)return {ok:false,error:'Your stay changed. Log in again and retry.'};
  if(!(['none','sat_only'].includes(record.accommodation)&&['sat_only','fri_and_sat'].includes(target))||target===record.accommodation)
    return {ok:false,error:'Choose an additional stay date.'};
  if(partner_(record.regId,pairs_()))return {ok:false,error:'A room partner is already assigned. Contact the organisers to change stay dates.'};
  const fee=target==='fri_and_sat'?(record.category==='pg_resident'?1500:1750)+1750*(Number(record.accompAbove10)||0):0;
  const payment=payload.payment||{};
  if(!validRazorpayPayment_(payment,fee)||(fee>0&&paymentUsed_(payment.paymentId)))return {ok:false,error:'A unique captured Razorpay payment is required for the added stay.'};
  const before=record.accommodation;
  record.accommodation=target;
  record.totalFee=Number(record.totalFee)+fee;
  record.amendments=(record.amendments||[]).concat([{id,type:'stay',at:new Date().toISOString(),before,target,fee,payment}]);
  sheet.getRange(row,12).setValue(target);
  sheet.getRange(row,15).setValue(record.totalFee);
  if(fee>0)sheet.getRange(row,16).setValue(payment.mode==='live'?'RAZORPAY PAID':'RAZORPAY TEST');
  sheet.getRange(row,19).setValue(JSON.stringify(record));SpreadsheetApp.flush();
  return {ok:true,record,additionalFee:fee};
}
function updateDetails_(payload) {
  const found=registrationRow_(String(payload.regId||''));if(!found)return {ok:false,error:'Registration not found.'};
  const {sheet,row,record}=found, fields=payload.fields||{};
  const allowed=['fullName','college','collegeRole','state','district'];
  for(const key of allowed){if(typeof fields[key]!=='string'||fields[key].trim().length>(key==='fullName'?120:200))return {ok:false,error:'Check your registration details.'};}
  if(!fields.fullName.trim())return {ok:false,error:'Full name is required.'};
  const names=Array.isArray(fields.accompanyingNames)?fields.accompanyingNames.map(x=>String(x||'').trim()):[];
  const existingCount=(Number(record.accompAbove10)||0);
  if(names.length!==existingCount||names.some(x=>!x||x.length>200))return {ok:false,error:'Enter the name of each registered accompanying person.'};
  const originalCount=Math.max(0,existingCount-(record.amendments||[]).reduce((n,a)=>n+(Number(a.addAbove)||0),0));
  Object.assign(record.basicData,Object.fromEntries(allowed.map(key=>[key,fields[key].trim()])));
  record.tailoredData=record.tailoredData||{};
  for(let i=0;i<originalCount;i++)record.tailoredData[i?'accompanyingName'+(i+1):'accompanyingName']=names[i];
  let offset=originalCount;
  for(const amendment of record.amendments||[]){if(Number(amendment.addAbove)>0){amendment.names=names.slice(offset,offset+Number(amendment.addAbove));offset+=Number(amendment.addAbove);}}
  sheet.getRange(row,3).setValue(safeCell(record.basicData.fullName));
  sheet.getRange(row,7,1,4).setValues([[record.basicData.college,record.basicData.collegeRole,record.basicData.state,record.basicData.district].map(safeCell)]);
  sheet.getRange(row,19).setValue(JSON.stringify(record));SpreadsheetApp.flush();
  return {ok:true,record};
}
// A delegate asks to cancel (or takes the request back). Only the request is recorded: fees, stay, room and
// payment stay as they are, and nothing is refunded here. The organisers decide and pay any refund themselves.
function cancellationRequest_(payload) {
  const found=registrationRow_(String(payload.regId||''));if(!found)return {ok:false,error:'Registration not found.'};
  const {sheet,row,record}=found, current=record.cancellation, now=new Date();
  if(payload.action==='withdrawCancellation') {
    if(!current||current.status!=='REQUESTED')return {ok:true,record,duplicate:true};
    record.cancellation=Object.assign({},current,{status:'WITHDRAWN',withdrawnAt:now.toISOString()});
  } else {
    if(current&&current.status==='REQUESTED')return {ok:true,record,duplicate:true};
    if(now.getTime()>=Date.parse('2027-01-11T00:00:00+05:30'))return {ok:false,error:'Registration changes have closed.'};
    const reason=String(payload.reason||'').trim();
    if(!reason||reason.length>500)return {ok:false,error:'Enter a short reason (up to 500 characters).'};
    record.cancellation={status:'REQUESTED',requestedAt:now.toISOString(),reason,
      withinRefundDate:now.getTime()<Date.parse('2026-12-26T00:00:00+05:30')};
  }
  sheet.getRange(row,19).setValue(JSON.stringify(record));SpreadsheetApp.flush();
  return {ok:true,record};
}
function roomData_(id) {
  const records=records_(), pairs=pairs_(), own=records.find(r=>r.regId===id);
  if(!own) return {ok:false,error:'Registration not found.'};
  return {ok:true,record:own,closed:Date.now()>Date.parse('2026-12-31T23:59:59+05:30'),partnerId:partner_(id,pairs),canChangePartner:!!pairs.find(p=>(p.a===id||p.b===id)&&p.source!=='Organizer'),canAddAccompanying:['pg_resident','delegate'].includes(own.category)&&Date.now()<Date.parse('2027-01-11T00:00:00+05:30'),
    candidates:records.filter(r=>['sat_only','fri_and_sat'].indexOf(r.accommodation)>=0).map(r=>({regId:r.regId,
      basicData:{fullName:r.basicData.fullName,salutation:r.basicData.salutation,college:r.basicData.college},
      accommodation:r.accommodation,partnerId:partner_(r.regId,pairs)}))};
}
function pair_(a,b,organizer) {
  if(!organizer && Date.now()>Date.parse('2026-12-31T23:59:59+05:30')) throw new Error('Partner selection closed on 31 December 2026. Contact the organizers.');
  if(!a || !b || a===b) throw new Error('Choose another registered delegate.');
  const records=records_(), pairs=pairs_(), x=records.find(r=>r.regId===a), y=records.find(r=>r.regId===b);
  if(!x || !y || !['sat_only','fri_and_sat'].includes(x.accommodation) || x.accommodation!==y.accommodation) throw new Error('Both delegates must have the same accommodation dates.');
  const ax=partner_(a,pairs), by=partner_(b,pairs);
  if(ax===b && by===a) return; // Idempotent retry after an uncertain response.
  if(by) throw new Error('The selected delegate already has a partner. Refresh the list.');
  let sheet=book_().getSheetByName('RoomPairs');
  if(!sheet) { sheet=book_().insertSheet('RoomPairs'); sheet.appendRow(['Paired at','Delegate A','Delegate B','Assigned by']); sheet.setFrozenRows(1); }
  if(ax) {
    const oldIndex=pairs.findIndex(p=>p.a===a || p.b===a);
    if(oldIndex<0 || pairs[oldIndex].source==='Organizer') throw new Error('Organizer-assigned room partners can only be changed by an organizer.');
    sheet.getRange(oldIndex+2,1,1,4).setValues([[new Date(),a,b,'Delegate']]);
  } else {
    sheet.appendRow([new Date(),a,b,organizer?'Organizer':'Delegate']);
  }
  SpreadsheetApp.flush();
}
function addAccompanying_(payload) {
  if (Date.now() >= Date.parse('2027-01-11T00:00:00+05:30')) return {ok:false,error:'Registration changes have closed.'};
  const id=String(payload.regId||''), amendmentId=String(payload.amendmentId||'');
  const addAbove=Number(payload.addAbove), addBelow=Number(payload.addBelow);
  const names=Array.isArray(payload.names)?payload.names.map(x=>String(x||'').trim()):[];
  if(names.length && (names.length!==addAbove||names.some(x=>!x||x.length>200)))return {ok:false,error:'Enter the name of each accompanying person.'};
  if (!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(id) || !/^[a-f0-9-]{36}$/.test(amendmentId) ||
      !Number.isInteger(addAbove) || !Number.isInteger(addBelow) ||
      addAbove<0 || addBelow<0 || addAbove>10 || addBelow>10 || addAbove+addBelow===0) {
    return {ok:false,error:'Choose the number of accompanying people to add.'};
  }
  const sheet=book_().getSheetByName('Registrations'); checkHeaders(sheet);
  if(sheet.getLastRow()<2)return {ok:false,error:'Registration not found.'};
  const ids=sheet.getRange(2,2,sheet.getLastRow()-1,1).getValues();
  const index=ids.findIndex(row=>row[0]===id);
  if(index<0)return {ok:false,error:'Registration not found.'};
  const rowNumber=index+2, record=JSON.parse(sheet.getRange(rowNumber,19).getValue());
  const previous=(record.amendments||[]).find(a=>a.id===amendmentId);
  if(previous)return {ok:true,record,additionalFee:previous.fee,duplicate:true};
  if(!['pg_resident','delegate'].includes(record.category) || !['early','regular','spot'].includes(record.tier)) {
    return {ok:false,error:'Accompanying people can only be added to a delegate registration.'};
  }
  const oldAbove=Number(record.accompAbove10)||0, oldBelow=Number(record.accompBelow10)||0;
  if(oldAbove!==Number(payload.expectedAbove) || oldBelow!==Number(payload.expectedBelow)) {
    return {ok:false,error:'This registration changed. Log in again before adding accompanying people.'};
  }
  const fees={early:3500,regular:4500,spot:6500};
  const orderTime=Date.parse(payload.payment?.orderCreatedAt||'');
  if(!Number.isFinite(orderTime))return {ok:false,error:'Payment order date is missing.'};
  const currentTier=orderTime<Date.parse('2026-12-07T00:01:00+05:30')?'early':orderTime<Date.parse('2027-01-01T00:01:00+05:30')?'regular':'spot';
  const additionalFee=addAbove*(fees[currentTier]+(record.accommodation==='fri_and_sat'?1750:0));
  const payment=payload.payment||{};
  if(!validRazorpayPayment_(payment,additionalFee)||paymentUsed_(payment.paymentId))return {ok:false,error:'A unique captured Razorpay payment is required for accompanying people.'};
  record.accompAbove10=oldAbove+addAbove;
  record.accompBelow10=oldBelow+addBelow;
  record.hasAccompanying=true;
  record.totalFee=Number(record.totalFee)+additionalFee;
  record.amendments=(record.amendments||[]).concat([{id:amendmentId,at:new Date().toISOString(),addAbove,addBelow,names,tier:currentTier,fee:additionalFee,payment}]);
  sheet.getRange(rowNumber,13,1,3).setValues([[record.accompAbove10,record.accompBelow10,record.totalFee]]);
  if(additionalFee>0)sheet.getRange(rowNumber,16).setValue(payment.mode==='live'?'RAZORPAY PAID':'RAZORPAY TEST');
  sheet.getRange(rowNumber,19).setValue(JSON.stringify(record));
  SpreadsheetApp.flush();
  return {ok:true,record,additionalFee};
}
// ---- Delegate passwords: stored only as a salted, keyed hash in Script Properties ----
function pwdKey_(id){return 'PWD_'+id;}
function pwdHash_(password,salt){
  const secret=PropertiesService.getScriptProperties().getProperty('REGISTRATION_SECRET');
  let h=salt+'|'+password;
  for(let i=0;i<300;i++)h=Utilities.base64Encode(Utilities.computeHmacSha256Signature(h,secret));
  return h;
}
function pwdMatches_(password,saved){return !!(saved&&saved.salt&&saved.hash)&&pwdHash_(password,saved.salt)===saved.hash;}
function validPassword_(password){password=String(password||'');return password.length>=8&&password.length<=64&&/[A-Za-z]/.test(password)&&/\d/.test(password);}
function storePassword_(id,password){
  const salt=Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty(pwdKey_(id),JSON.stringify({salt,hash:pwdHash_(password,salt),setAt:new Date().toISOString()}));
}
function setPassword_(id,password){
  id=String(id||'');
  if(!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(id)||!records_().some(r=>r.regId===id))return {ok:false,error:'Registration not found.'};
  if(!validPassword_(password))return {ok:false,error:'Use 8 to 64 characters with at least one letter and one number.'};
  storePassword_(id,String(password));return {ok:true};
}
function resetCacheKey_(email){return 'pwreset:'+Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,email));}
// Emails a 6-digit code. Always answers the same way, so it never reveals who is registered.
function requestPasswordReset_(email){
  email=String(email||'').trim().toLowerCase();
  const done={ok:true};
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return done;
  const mine=records_().filter(r=>String(r.basicData?.email||'').trim().toLowerCase()===email);
  if(!mine.length)return done;
  const cache=CacheService.getScriptCache(), key=resetCacheKey_(email), countKey=key+':count', sent=Number(cache.get(countKey)||0);
  if(sent>=3)return {ok:false,error:'A code was already sent several times. Please check your inbox and spam folder, or wait an hour.'};
  if(MailApp.getRemainingDailyQuota()<1)return {ok:false,error:'Email is busy today. Please contact keralaaroi@gmail.com.'};
  const code=String(Math.floor(100000+Math.random()*900000));
  cache.put(key,JSON.stringify({hash:pwdHash_(code,email),tries:0}),900);
  cache.put(countKey,String(sent+1),3600);
  const name=((mine[0].basicData.salutation||'')+' '+(mine[0].basicData.fullName||'')).trim();
  MailApp.sendEmail({to:mine[0].basicData.email,subject:'Your CAN Kerala AROICON 2027 password reset code: '+code,
    body:'Dear '+name+',\n\nYour code to reset your CAN Kerala AROICON 2027 registration password is: '+code+'\n\nIt works for 15 minutes. If you did not ask for this, you can ignore this email.\n\nOrganising Committee, CAN Kerala AROICON 2027\nkeralaaroi@gmail.com',
    htmlBody:'<div style="font-family:Arial,Helvetica,sans-serif;color:#173036;max-width:520px;margin:0 auto;line-height:1.5">'+
      '<p>Dear '+name.replace(/[&<>"]/g,'')+',</p><p>Your code to reset your <b>CAN Kerala AROICON 2027</b> registration password is:</p>'+
      '<p style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:16px 0">'+code+'</p>'+
      '<p>It works for 15 minutes. If you did not ask for this, you can ignore this email.</p>'+
      '<p>Organising Committee · CAN Kerala AROICON 2027<br>keralaaroi@gmail.com</p></div>',
    name:'CAN Kerala AROICON 2027 (keralaaroi@gmail.com)',replyTo:'keralaaroi@gmail.com'});
  return done;
}
function resetPassword_(email,code,password){
  email=String(email||'').trim().toLowerCase();code=String(code||'').replace(/\D/g,'');
  const bad={ok:false,error:'That code is wrong or has expired. Request a new code.'};
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\d{6}$/.test(code))return bad;
  if(!validPassword_(password))return {ok:false,error:'Use 8 to 64 characters with at least one letter and one number.'};
  const cache=CacheService.getScriptCache(), key=resetCacheKey_(email), raw=cache.get(key);
  if(!raw)return bad;
  const entry=JSON.parse(raw);
  if(entry.tries>=5){cache.remove(key);return {ok:false,error:'Too many wrong codes. Request a new code.'};}
  if(pwdHash_(code,email)!==entry.hash){entry.tries++;cache.put(key,JSON.stringify(entry),900);return bad;}
  const mine=records_().filter(r=>String(r.basicData?.email||'').trim().toLowerCase()===email);
  if(!mine.length)return bad;
  mine.forEach(r=>storePassword_(r.regId,String(password)));
  cache.remove(key);
  return {ok:true};
}

// ---- Pending orders: the registration form is kept here from the moment the Razorpay window opens, so a
// paid registration can still be saved if the delegate's phone loses the page after paying. ----
const PENDING_HEADERS = ['Created at', 'Order ID', 'Request ID', 'Email', 'Phone', 'Amount INR', 'Status', 'Registration ID', 'Updated at', 'Record JSON'];
function pendingSheet_() {
  const book = book_();
  let sh = book.getSheetByName('PendingOrders');
  if (!sh) { sh = book.insertSheet('PendingOrders'); sh.appendRow(PENDING_HEADERS); sh.setFrozenRows(1); sh.getRange(1, 1, 1, PENDING_HEADERS.length).setFontWeight('bold'); }
  return sh;
}
function pendingRow_(sh, orderId) {
  if (sh.getLastRow() < 2) return 0;
  const ids = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues().flat();
  const i = ids.indexOf(orderId);
  return i < 0 ? 0 : i + 2;
}
function stashPending_(orderId, record) {
  orderId = String(orderId || '');
  if (!/^order_[A-Za-z0-9]+$/.test(orderId) || !record || typeof record !== 'object' || !record.basicData) return {ok:false, error:'Invalid pending order.'};
  const json = JSON.stringify(record);
  if (json.length > 40000) return {ok:false, error:'Registration form too large.'};
  const sh = pendingSheet_();
  if (pendingRow_(sh, orderId)) return {ok:true, duplicate:true};
  sh.appendRow([new Date(), orderId, String(record.requestId || ''), String(record.basicData.email || ''), String(record.basicData.phone || ''),
    Number(record.totalFee) || 0, 'pending', '', new Date(), json].map(safeCell));
  return {ok:true};
}
function getPending_(orderId) {
  const sh = pendingSheet_(), row = pendingRow_(sh, String(orderId || ''));
  if (!row) return {ok:true, found:false};
  const v = sh.getRange(row, 1, 1, PENDING_HEADERS.length).getValues()[0];
  return {ok:true, found:true, orderId:v[1], status:v[6], regId:v[7], createdAt:new Date(v[0]).toISOString(), record:JSON.parse(v[9])};
}
function markPending_(orderId, status, regId) {
  if (!['pending', 'saved', 'expired', 'failed'].includes(String(status))) return {ok:false, error:'Invalid status.'};
  const sh = pendingSheet_(), row = pendingRow_(sh, String(orderId || ''));
  if (!row) return {ok:false, error:'Pending order not found.'};
  sh.getRange(row, 7, 1, 3).setValues([[String(status), String(regId || ''), new Date()]]);
  return {ok:true};
}
function listPending_(olderThanMinutes, limit) {
  const sh = pendingSheet_();
  if (sh.getLastRow() < 2) return {ok:true, orders:[]};
  const cutoff = Date.now() - (Number(olderThanMinutes) || 0) * 60000, max = Math.min(Number(limit) || 10, 25);
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues();
  const orders = rows.filter(v => v[6] === 'pending' && new Date(v[0]).getTime() <= cutoff)
    .map(v => ({orderId:v[1], createdAt:new Date(v[0]).toISOString()})).reverse().slice(0, max);  // newest first
  return {ok:true, orders};
}
// The registration that already uses this Razorpay payment ('' if none).
function paymentOwner_(paymentId) {
  paymentId = String(paymentId || '');
  if (!paymentId) return '';
  const r = records_().find(x => x.payment?.paymentId === paymentId || (x.amendments || []).some(a => a.payment?.paymentId === paymentId));
  return r ? r.regId : '';
}

function getDashboardData() {
  requireOrganizer_();
  return {records:records_(),pairs:pairs_(),updatedAt:new Date().toISOString()};
}
function assignDashboardRoom(a,b) {
  requireOrganizer_();
  const lock=LockService.getScriptLock(); lock.waitLock(10000);
  try { pair_(a,b,true); return getDashboardData(); } finally { lock.releaseLock(); }
}

const DASHBOARD_HTML_ = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>AROICON • Organizer Dashboard</title>\n<style>\n:root{--ink:#183138;--muted:#6d7c7c;--line:#e0e6df;--green:#54766a;--gold:#c29c58;--blue:#7799b3;--rose:#b77d70;--bg:#f4f6f3}*{box-sizing:border-box}body{margin:0;background:var(--bg);font:14px/1.5 Inter,system-ui,sans-serif;color:var(--ink)}main{max-width:1480px;margin:auto;padding:30px}header{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:22px}.eyebrow{font-size:11px;letter-spacing:2px;font-weight:800;color:var(--green)}h1{font-size:29px;letter-spacing:-1px;margin:5px 0}h2{font-size:17px;margin:0 0 4px}h3{font-size:13px;margin:0}p{margin:4px 0;color:var(--muted)}button,select,input{font:inherit;border:1px solid var(--line);border-radius:9px;padding:10px 13px;background:white;color:var(--ink)}button{cursor:pointer;font-weight:650}button:hover{border-color:var(--green);background:#eef3ee}button:disabled{opacity:.5;cursor:wait}.primary{background:var(--ink);color:white;border-color:var(--ink)}.primary:hover{background:var(--green);color:white}.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.notice{display:flex;gap:10px;border:1px solid #e7d7b5;background:#fbf6eb;border-radius:10px;padding:11px 15px;margin-bottom:20px;color:#80652f;font-size:12px}.metrics{display:grid;grid-template-columns:repeat(5,1fr);gap:14px}.card{background:white;border:1px solid var(--line);border-radius:14px;padding:21px;box-shadow:0 3px 12px #23372c03}.metric{position:relative;overflow:hidden}.metric:before{content:'';position:absolute;left:0;top:22px;bottom:22px;width:3px;background:var(--green)}.metric strong{display:block;font-size:31px;letter-spacing:-1px;margin:7px 0 1px}.metric span{font-size:11px;color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:18px}.chart{display:flex;align-items:center;gap:22px;margin-top:22px;min-height:160px}.ring{width:146px;height:146px;border-radius:50%;background:#eef1ed;flex-shrink:0;display:grid;place-items:center}.ring>div{width:108px;height:108px;border-radius:50%;background:white;display:flex;flex-direction:column;align-items:center;justify-content:center}.ring strong{font-size:29px}.ring small{color:var(--muted);font-size:10px}.legend{flex:1;min-width:0}.legend button{border:0;background:transparent;padding:7px 0;width:100%;display:flex;align-items:center;text-align:left;font-size:12px;gap:8px;font-weight:500}.legend button:hover{text-decoration:underline}.dot{width:8px;height:8px;border-radius:50%;flex-shrink:0}.legend b{margin-left:auto;font-size:13px}.legend small{color:var(--muted)}.section-head{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:17px}.wide{margin-top:18px}.hotel{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:20px 0}.hotel button{text-align:left;padding:15px;background:#f7f9f6}.hotel strong{display:block;font-size:25px}.hotel span{font-size:12px;color:var(--muted)}.badge{display:inline-block;padding:3px 8px;border-radius:20px;background:#f4ecd9;color:#836533;font-size:10px;font-weight:700}.followup{border-left:3px solid var(--gold)}.toolbar{display:flex;gap:10px;flex-wrap:wrap;padding-bottom:15px}input[type=search]{flex:1;min-width:210px}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;text-align:left;white-space:nowrap}th{font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:var(--muted);background:#f7f9f6;padding:11px 12px;border-bottom:1px solid var(--line)}td{padding:13px 12px;border-bottom:1px solid #edf0eb;font-size:12px}td small{display:block;color:var(--muted);max-width:230px;overflow:hidden;text-overflow:ellipsis}td small.rid{color:var(--ink);font-weight:800;font-size:11px;letter-spacing:.4px;font-family:ui-monospace,Consolas,monospace}td small.tel{margin-top:3px}td small.tel a{color:var(--green);font-weight:700;font-size:12px;text-decoration:none}td small.tel a:hover{text-decoration:underline}.empty{padding:32px;color:var(--muted);text-align:center}.count{font-size:12px;color:var(--muted)}.bottom{display:grid;grid-template-columns:1.2fr 1fr;gap:18px;margin-top:18px}.bar{display:flex;align-items:center;gap:10px;margin:12px 0;font-size:12px}.bar span{width:85px;flex-shrink:0}.bar i{display:block;height:9px;background:var(--green);border-radius:3px;min-width:2px}.bar b{font-size:11px}a{color:var(--green)}dialog{border:1px solid var(--line);border-radius:16px;width:min(600px,92vw);padding:25px;color:var(--ink)}dialog::backdrop{background:#18313866}dialog label{display:block;margin:15px 0 6px}dialog select{width:100%}dl{display:grid;grid-template-columns:130px 1fr;gap:8px}dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere}.error{color:#8e3f31;background:#fff1ec;border:1px solid #e9c6bb;padding:12px;border-radius:8px;margin-bottom:15px}.hidden{display:none}footer{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);padding:22px 0}th[data-sort]{cursor:pointer}th[data-sort]:hover{color:var(--ink)}.filters select{max-width:260px}tr[data-inst]{cursor:pointer}tr[data-inst]:hover td{background:#f7f9f6}.other-tag{display:inline-block;font-size:10px;font-weight:700;color:#8a5a00;background:#fff3d6;border-radius:6px;padding:1px 6px;margin-left:4px}.tab-active{background:#e8eee6;border-color:var(--green)}@media(max-width:1100px){.grid{grid-template-columns:1fr}.chart{justify-content:space-around}.legend{max-width:350px}.metrics{grid-template-columns:repeat(3,1fr)}}@media(max-width:650px){main{padding:16px}header{align-items:flex-start;flex-direction:column}h1{font-size:26px}.metrics,.hotel{grid-template-columns:repeat(2,1fr)}.bottom{grid-template-columns:1fr}.section-head{align-items:flex-start;flex-direction:column}.card{padding:16px}.chart{gap:16px}.ring{width:130px;height:130px}.ring>div{width:94px;height:94px}.metric strong{font-size:26px}}\n .paid-status{display:inline-block;border-radius:20px;padding:4px 9px;background:#e5f5e8;color:#17623b;font-weight:800}.pending-status{display:inline-block;border-radius:20px;padding:4px 9px;background:#fff3e2;color:#855322;font-weight:700}\n\n .pref-ok{display:inline-block;margin-top:3px;padding:2px 7px;border-radius:12px;background:#e5f5e8;color:#17623b;font-size:10px;font-weight:700}.pref-warn{display:inline-block;margin-top:3px;padding:2px 7px;border-radius:12px;background:#fff3e2;color:#855322;font-size:10px;font-weight:700}.pref-miss{display:inline-block;margin-top:3px;padding:2px 7px;border-radius:12px;background:#f2f4f2;color:#6d7c7c;font-size:10px;font-weight:700}.pref-none{color:var(--muted);font-style:italic}.accomp-tag{display:inline-block;padding:3px 8px;border-radius:12px;background:#e8f0ec;color:#2c5244;font-size:11px;font-weight:700}.pref-cell{white-space:normal;min-width:210px;max-width:300px}\n</style></head><body><main>\n<header><div><div class=\"eyebrow\">CAN KERALA AROICON 2027 · ORGANIZER SPACE</div><h1>Conference at a glance</h1><p>Registrations, hospitality, payments & room-sharing coordination</p></div><div class=\"actions\"><button id=\"refresh\">↻ Refresh</button><button class=\"primary\" id=\"exportAll\">↓ Export registrations</button></div></header>\n<div id=\"error\" role=\"alert\" class=\"error hidden\"></div><p id=\"loading\" role=\"status\">Connecting to the private registration sheet…</p>\n<section class=\"metrics\" aria-label=\"Registration summary\">\n<div class=\"card metric\"><h3>Total registrations</h3><strong id=\"total\">—</strong><span id=\"totalSub\">Registered delegates</span></div>\n<div class=\"card metric\"><h3>Saturday included</h3><strong id=\"saturday\">—</strong><span>Delegates staying Saturday night</span></div>\n<div class=\"card metric\"><h3>Friday + Saturday</h3><strong id=\"friday\">—</strong><span>Friday added · ₹1,750 / person</span></div>\n<div class=\"card metric\"><h3>Friday partner pending</h3><strong id=\"pending\">—</strong><span>Delegates needing a follow-up</span></div>\n<div class=\"card metric\"><h3>Verified Razorpay fees</h3><strong id=\"fees\">—</strong><span>Captured live payments recorded against registrations</span></div></section>\n<section class=\"grid\"><div class=\"card\"><h2>Food preferences</h2><p>Lunch & banquet · registered delegates</p><div id=\"foodChart\" class=\"chart\"></div></div><div class=\"card\"><h2>Accommodation</h2><p>Click a category to open its delegate list</p><div id=\"stayChart\" class=\"chart\"></div></div><div class=\"card\"><h2>Registration categories</h2><p>All conference attendees (including accompanying guests)</p><div id=\"categoryChart\" class=\"chart\"></div></div></section>\n<section class=\"card wide followup\"><div class=\"section-head\"><div><h2>Friday + Saturday room coordination <span class=\"badge\">ACTION LIST</span></h2><p>Friday + Saturday delegates without a partner. Contact them or assign a compatible available partner.</p></div><button id=\"exportPending\">↓ Export follow-up list</button></div>\n<div class=\"hotel\"><button data-filter=\"stay:fri_and_sat\"><strong id=\"friPeople\">—</strong><span>Friday guests age 10+*</span></button><button data-filter=\"stay:sat_only\"><strong id=\"satOnly\">—</strong><span>Saturday-only delegates</span></button><button data-filter=\"paired\"><strong id=\"pairCount\">—</strong><span>Confirmed room pairs (incl. accompanying)</span></button><button data-filter=\"pending\"><strong id=\"pendingCount\">—</strong><span>Friday partners not selected</span></button></div>\n<p class=\"count\">*Includes accompanying guests age 10+. Delegates with 1 accompanying guest (age 10+) share a room with them and appear under Confirmed room pairs.</p>\n<h3 style=\"margin:18px 0 10px\">Awaiting a partner</h3><div class=\"scroll\"><table><thead><tr><th>Delegate / institution</th><th>Contact directly</th><th>Accompanying guests</th><th>Preferred partner & status</th><th>Partner assignment</th></tr></thead><tbody id=\"pendingRows\"></tbody></table></div><h3 style=\"margin:24px 0 10px\">Confirmed room pairs</h3><div class=\"scroll\"><table><thead><tr><th>First delegate</th><th>Second delegate</th><th>Assigned by</th></tr></thead><tbody id=\"fridayConfirmedRows\"></tbody></table></div></section>\n<section class=\"card wide followup\"><div class=\"section-head\"><div><h2>Saturday-only room coordination <span class=\"badge\">ACTION LIST</span></h2><p>Saturday-only delegates without a partner. Assign another available Saturday-only delegate.</p></div><button id=\"exportSaturdayPending\">↓ Export Saturday follow-up list</button></div><p class=\"count\" id=\"saturdayPendingCount\"></p><h3 style=\"margin:18px 0 10px\">Awaiting a partner</h3><div class=\"scroll\"><table><thead><tr><th>Delegate / institution</th><th>Contact directly</th><th>Accompanying guests</th><th>Preferred partner & status</th><th>Partner assignment</th></tr></thead><tbody id=\"saturdayPendingRows\"></tbody></table></div><h3 style=\"margin:24px 0 10px\">Confirmed room pairs</h3><div class=\"scroll\"><table><thead><tr><th>First delegate</th><th>Second delegate</th><th>Assigned by</th></tr></thead><tbody id=\"saturdayConfirmedRows\"></tbody></table></div></section>\n<section class=\"card wide\" id=\"lists\"><div class=\"section-head\"><div><h2 id=\"listTitle\">All registrations</h2><p>Open any list below, search by name or institution, then export the filtered result.</p></div><button id=\"exportFiltered\">↓ Export this list</button></div>\n<div class=\"toolbar\"><button data-filter=\"all\">All</button><button data-filter=\"stay:none\">No accommodation</button><button data-filter=\"stay:fri_and_sat\">Friday + Saturday</button><button data-filter=\"stay:sat_only\">Saturday only</button><button data-filter=\"food:Vegetarian\">Vegetarian</button><button data-filter=\"food:Non-Vegetarian\">Non-vegetarian</button><button data-filter=\"paired\">Room pairings</button></div>\n<div class=\"toolbar\"><input id=\"search\" type=\"search\" aria-label=\"Search registrations\" placeholder=\"Search name, institution, email or registration ID…\"><span class=\"count\" id=\"resultCount\"></span></div><div class=\"toolbar filters\"><select id=\"fInst\" aria-label=\"Filter by institution\"></select><select id=\"fCat\" aria-label=\"Filter by category\"></select><select id=\"fFood\" aria-label=\"Filter by food\"></select><select id=\"fStay\" aria-label=\"Filter by stay\"></select><select id=\"fState\" aria-label=\"Filter by state\"></select><select id=\"fSort\" aria-label=\"Sort by\"><option value=\"reg:desc\">Sort: newest registration first</option><option value=\"reg:asc\">Sort: oldest registration first</option><option value=\"name:asc\">Sort: name A–Z</option><option value=\"inst:asc\">Sort: institution A–Z</option><option value=\"instcount:asc\">Sort: institutions with fewest registrations first</option><option value=\"instcount:desc\">Sort: institutions with most registrations first</option><option value=\"other:desc\">Sort: other institutes first</option><option value=\"cat:asc\">Sort: category</option><option value=\"stay:asc\">Sort: stay</option><option value=\"fee:desc\">Sort: fee, highest first</option></select><button id=\"clearFilters\" type=\"button\">Clear filters</button></div>\n<div class=\"scroll\"><table><thead><tr><th data-sort=\"name\">Delegate ↕</th><th data-sort=\"inst\">Institution ↕</th><th data-sort=\"other\">Other institute (typed) ↕</th><th data-sort=\"cat\">Category ↕</th><th data-sort=\"food\">Food ↕</th><th data-sort=\"stay\">Accommodation ↕</th><th>Room partner</th><th data-sort=\"fee\">Reported fee ↕</th><th>Payment</th><th>Details</th></tr></thead><tbody id=\"rows\"></tbody></table></div></section>\n<section class=\"card wide\" id=\"cancelCard\"><div class=\"section-head\"><div><h2>Cancellation requests <span class=\"badge\" id=\"cancelCount\">0</span></h2><p>Sent by delegates from the website after login. No refund is made automatically, and these delegates are still counted in every total until you change their record.</p></div></div><div class=\"scroll\"><table><thead><tr><th>Delegate</th><th>Contact</th><th>Requested (India time)</th><th>Refund date (25 Dec)</th><th>Paid</th><th>50% of paid</th><th>Reason</th></tr></thead><tbody id=\"cancelRows\"></tbody></table></div></section><section class=\"card wide\" id=\"instCard\"><div class=\"section-head\"><div><h2>Registrations by institution</h2><p>Fewest first, so institutions with low numbers stand out (listed institutions with no registrations yet show 0). Click an institution to see its delegates. \"Other\" rows are names typed in by delegates whose institution was not in the list.</p></div><button id=\"instOrder\" type=\"button\">Show most first</button></div><div class=\"scroll\"><table><thead><tr><th>Institution</th><th>Type</th><th>Delegates</th></tr></thead><tbody id=\"instRows\"></tbody></table></div></section><section class=\"bottom\"><div class=\"card\"><h2>Registration activity</h2><p>Most recent 7 days · India time</p><div id=\"trend\"></div></div><div class=\"card\"><h2>Hospitality planning</h2><p>Accompanying people & follow-ups</p><dl id=\"hospitality\"></dl><p class=\"count\">Food charts cover delegates only. Individual meal choices for accompanying guests are not collected by the registration form.</p></div></section>\n<footer><span>CAN Kerala AROICON 2027 · Private organizer dashboard</span><span id=\"updated\">Awaiting data</span></footer>\n</main><dialog id=\"detail\"><div class=\"section-head\"><h2>Registration details</h2><button data-close=\"detail\">Close</button></div><dl id=\"detailFields\"></dl></dialog>\n<dialog id=\"assign\"><h2>Assign room-sharing partner</h2><p id=\"assignName\"></p><label for=\"partner\">Available delegates with matching stay dates</label><select id=\"partner\"></select><p>Assignment reserves both delegates together. Contact them to confirm suitability before saving.</p><p id=\"assignError\" role=\"alert\"></p><div class=\"actions\" style=\"margin-top:20px\"><button class=\"primary\" id=\"saveAssignment\">Confirm assignment</button><button data-close=\"assign\">Cancel</button></div></dialog>\n<dialog id=\"exportDialog\"><div class=\"section-head\"><h2>CSV export ready</h2><button data-close=\"exportDialog\">Close</button></div><p>Your selected list is ready. If the download does not start, use the link below or copy the CSV text.</p><p><a id=\"csvLink\" target=\"_blank\" rel=\"noopener\">Download CSV</a></p><textarea id=\"csvText\" readonly aria-label=\"CSV export text\" style=\"width:100%;min-height:180px;margin-top:15px;font:12px monospace\"></textarea></dialog>\n<script>\nconst $=id=>document.getElementById(id), esc=v=>String(v??'').replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\nconst colors=['#54766a','#c29c58','#7799b3','#b77d70','#a59bba'];\nconst stays={none:'No accommodation',sat_only:'Saturday only',fri_and_sat:'Friday + Saturday'};\nconst categories={pg_resident:'PG / Senior Resident',delegate:'Delegate / Faculty',accompanying:'Accompanying Guest',trade:'Trade Delegate'};\nconst money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(n||0);\nlet records=[],pairs=[],currentFilter='all',assignId='',loaded=false,inflight=false,lastDataSignature='';\nconst partnerId=id=>{const p=pairs.find(p=>p.a===id||p.b===id);return p?(p.a===id?p.b:p.a):''};\nconst partnerOf=r=>records.find(x=>x.regId===partnerId(r.regId));\nconst food=r=>r.tailoredData?.mealPref||'Not specified';\nconst accompNames=r=>[r.tailoredData?.accompanyingName,...Array.from({length:Math.max(0,(Number(r.accompAbove10)||0)-1)},(_,i)=>r.tailoredData?.['accompanyingName'+(i+2)]),...(r.amendments||[]).flatMap(a=>Array.isArray(a.names)?a.names:[])].filter(Boolean);\nconst num=n=>Number(n)||0;\nconst hasAccompPartner=r=>['sat_only','fri_and_sat'].includes(r.accommodation)&&num(r.accompAbove10)===1;\nconst isPaired=r=>!!partnerId(r.regId)||hasAccompPartner(r);\nconst accompPartnerText=r=>{const n=accompNames(r);return n.length?'Accompanying: '+n.join(', '):'Accompanying guest (1 age 10+)';};\nconst pending=()=>records.filter(r=>r.accommodation==='fri_and_sat'&&!isPaired(r));\nconst saturdayPending=()=>records.filter(r=>r.accommodation==='sat_only'&&!isPaired(r));\nconst normName=s=>String(s||'').toLowerCase().replace(/\\b(dr|prof|mr|mrs|ms|miss|shri|smt)\\.?\\b/g,' ').replace(/[^a-z0-9]+/g,' ').trim();\nconst nameTokens=s=>normName(s).split(' ').filter(t=>t.length>=2);\nfunction matchPreferred(r){\n const t=r.tailoredData||{},rid=String(t.preferredRoommateId||'').trim(),raw=String(t.preferredPartnerName||'').trim(),col=String(t.preferredPartnerCollege||'').trim();\n if(rid){const m=records.find(x=>x.regId===rid&&x.regId!==r.regId);if(m)return [{label:raw||t.preferredRoommateLabel||m.basicData.fullName,college:col||m.basicData.college||'',match:m}];}\n if(!raw)return [];\n const parts=raw.split(/\\s+(?:or|and)\\s+|[;/,]/i).map(s=>s.trim()).filter(Boolean);\n return parts.map(part=>{\n  const pn=normName(part),pt=nameTokens(part);let best=null,bestScore=0;\n  if(pn){for(const x of records){if(x.regId===r.regId)continue;const xn=normName(x.basicData?.fullName),xt=nameTokens(x.basicData?.fullName);if(!xn)continue;\n   let score=0;\n   if(pn===xn)score=100;\n   else if(pn.length>=4&&(xn.includes(pn)||pn.includes(xn)))score=85;\n   else if(pt.length&&xt.length){let mc=0;for(const w of pt){if(xt.some(u=>u===w||(w.length>=4&&u.length>=4&&(u.startsWith(w)||w.startsWith(u)))))mc++;}\n    if(mc===pt.length&&(pt.length>=2||pt[0].length>=5))score=pt.length>=2?75:60;\n    else if(mc>=2)score=70;\n    else if(mc===1&&pt.some(w=>w.length>=5&&xt.includes(w)))score=62;}\n   if(score>bestScore){bestScore=score;best=x;}}}\n  return {label:part,college:parts.length===1?col:'',match:bestScore>=60?best:null};\n });\n}\nfunction prefCellHtml(r){\n const list=matchPreferred(r);\n if(!list.length)return '<span class=\"pref-none\">No preference</span>';\n return list.map(item=>{\n  const m=item.match;let badge;\n  if(!m)badge='<span class=\"pref-miss\">Not registered yet</span>';\n  else if(m.accommodation===r.accommodation&&!isPaired(m))badge=`<span class=\"pref-ok\">✓ Registered · ${esc(m.regId)} · Same stay</span>`;\n  else if(m.accommodation===r.accommodation&&isPaired(m))badge=`<span class=\"pref-warn\">✓ Registered · ${esc(m.regId)} · Already paired</span>`;\n  else badge=`<span class=\"pref-warn\">✓ Registered · ${esc(m.regId)} · ${esc(stays[m.accommodation]||m.accommodation)}</span>`;\n  return `<div style=\"margin-bottom:4px\"><b>${esc(item.label)}</b>${item.college?`<small>${esc(item.college)}</small>`:''}${badge}</div>`;\n }).join('');\n}\nconst KNOWN_INST=new Set([\"Regional Cancer Centre (RCC), Thiruvananthapuram\", \"Malabar Cancer Centre (MCC), Thalassery, Kannur\", \"Cochin Cancer Research Centre (CCRC), Kalamassery, Ernakulam\", \"Government Medical College, Thiruvananthapuram\", \"Government T.D. Medical College, Alappuzha (Vandanam)\", \"Government Medical College, Kottayam\", \"Government Medical College, Thrissur\", \"Government Medical College, Kozhikode (Tertiary Cancer Care Centre)\", \"Government Medical College, Kannur (Pariyaram)\", \"Government Medical College, Manjeri (Malappuram)\", \"General Hospital, Thiruvananthapuram\", \"General Hospital, Ernakulam (Kochi)\", \"General Hospital, Pathanamthitta\", \"General Hospital, Kasaragod\", \"District Hospital, Nedumangad (Thiruvananthapuram)\", \"District Hospital, Kollam\", \"District Hospital, Palakkad\", \"District Hospital, Tirur (Malappuram)\", \"District Hospital, Kannur\", \"District Hospital, Mananthavady (Wayanad)\", \"Amala Institute of Medical Sciences, Thrissur\", \"Amrita Institute of Medical Sciences (Amrita Hospital), Kochi, Ernakulam\", \"Jubilee Mission Medical College & Research Institute, Thrissur\", \"Pushpagiri Institute of Medical Sciences, Thiruvalla, Pathanamthitta\", \"Travancore Medical College (Medicity), Kollam\", \"Malankara Orthodox Syrian Church (MOSC) Medical College, Kolenchery, Ernakulam\", \"Aster Medcity, Cheranalloor, Kochi, Ernakulam\", \"Aster MIMS, Kozhikode\", \"Aster MIMS Mother, Areekode, Malappuram\", \"Baby Memorial Hospital (BMH), Kozhikode\", \"Baby Memorial Hospital (BMH), Vadakara, Kozhikode\", \"Caritas Hospital & Institute of Health Sciences, Thellakom, Kottayam\", \"KIMSHEALTH Cancer Centre, Anayara, Thiruvananthapuram\", \"KIMS Alshifa Hospital, Perinthalmanna, Malappuram\", \"KM Cherian Institute of Medical Sciences (KMC Hospital), Chengannur, Alappuzha\", \"Lisie Hospital, Kaloor, Kochi, Ernakulam\", \"Meitra Hospital, Kozhikode\", \"MGM Muthoot Hospitals, Kozhencherry, Pathanamthitta\", \"Mother Hospital Pvt Ltd, Thrissur\", \"Msgr. Joseph Kandathil Memorial Cancer Research Centre, Cherthala, Alappuzha\", \"MVR Cancer Centre & Research Institute, Poolacode (Choolur), Kozhikode\", \"Rajagiri Hospital, Chunangamvely, Aluva, Ernakulam\", \"St. Gregorios Medical Mission Hospital, Parumala, Pathanamthitta\", \"VPS Lakeshore Hospital, Nettoor, Maradu, Kochi, Ernakulam\"]);\nconst inst=r=>String(r.basicData?.college||'').trim()||'Not specified';\nconst isOther=r=>{const c=String(r.basicData?.college||'').trim();return !!c&&c!=='Not Applicable'&&!KNOWN_INST.has(c)};\nconst otherInst=r=>isOther(r)?inst(r):'';\nconst regNo=r=>{const m=String(r.regId||'').match(/(\\d+)\\D*$/);return m?Number(m[1]):0};\nlet sortKey='reg',sortDir='desc',instAsc=true;\nconst instCounts=()=>{const m=new Map();records.forEach(r=>m.set(inst(r),(m.get(inst(r))||0)+1));return m};\nfunction fillSelect(id,label,values){const el=$(id),cur=el.value;el.innerHTML=`<option value=\"\">${esc(label)}</option>`+values.map(([v,t])=>`<option value=\"${esc(v)}\">${esc(t)}</option>`).join('');el.value=values.some(([v])=>v===cur)?cur:'';}\nfunction fillFilters(){const c=instCounts();\n fillSelect('fInst','All institutions',[['__other','Other institutes only (typed in) · '+records.filter(isOther).length],...[...c.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,n])=>[k,k+' · '+n])]);\n fillSelect('fCat','All categories',[...new Set(records.map(r=>r.category))].map(k=>[k,categories[k]||k||'Not specified']));\n fillSelect('fFood','All food',[...new Set(records.map(food))].map(k=>[k,k]));\n fillSelect('fStay','All stays',Object.entries(stays));\n fillSelect('fState','All states',[...new Set(records.map(r=>r.basicData?.state||'Not specified'))].sort().map(k=>[k,k]));\n const zero=[...KNOWN_INST].filter(k=>!c.has(k)).map(k=>[k,0]);const rows=[...c.entries(),...zero].sort((a,b)=>instAsc?a[1]-b[1]||a[0].localeCompare(b[0]):b[1]-a[1]||a[0].localeCompare(b[0]));\n $('instRows').innerHTML=rows.map(([k,n])=>{const o=records.some(r=>inst(r)===k&&isOther(r));return `<tr data-inst=\"${esc(k)}\"><td>${esc(k)}</td><td>${o?'<span class=\"other-tag\">Other</span>':'Listed'}</td><td><b>${n||'0 · none yet'}</b></td></tr>`}).join('')||'<tr><td colspan=\"3\" class=\"empty\">No registrations yet.</td></tr>';\n $('instOrder').textContent=instAsc?'Show most first':'Show fewest first';}\nfunction sortVal(r,k,c){return k==='reg'?regNo(r):k==='name'?String(r.basicData?.fullName||'').toLowerCase():k==='inst'?inst(r).toLowerCase():k==='instcount'?c.get(inst(r))||0:k==='other'?(isOther(r)?0:1):k==='cat'?(categories[r.category]||r.category||''):k==='food'?food(r):k==='stay'?(stays[r.accommodation]||''):k==='fee'?num(r.totalFee):''}\nfunction sortRows(rows){const c=instCounts(),d=sortDir==='asc'?1:-1;return rows.slice().sort((a,b)=>{const x=sortVal(a,sortKey,c),y=sortVal(b,sortKey,c);const cmp=typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y));return cmp*d||(sortKey==='instcount'||sortKey==='other'?inst(a).localeCompare(inst(b)):0)||regNo(a)-regNo(b)})}\nfunction chart(id,items,unit='DELEGATES'){const total=items.reduce((n,x)=>n+x.count,0);let at=0;\n const gradient=items.map((x,i)=>{const start=at;at+=total?x.count/total*100:0;return `${colors[i%colors.length]} ${start}% ${at}%`}).join(',');\n $(id).innerHTML=`<div class=\"ring\" role=\"img\" aria-label=\"${esc(items.map(x=>x.label+': '+x.count).join(', '))}\" style=\"background:${total?'conic-gradient('+gradient+')':'#edf0eb'}\"><div><strong>${total}</strong><small>${total?esc(unit):'NO DATA YET'}</small></div></div><div class=\"legend\">${items.map((x,i)=>`<button data-filter=\"${esc(x.filter)}\"><i class=\"dot\" style=\"background:${colors[i%colors.length]}\"></i><span>${esc(x.label)}<br><small>${total?Math.round(x.count/total*100):0}%</small></span><b>${x.count}</b></button>`).join('')}</div>`;\n}\nfunction contact(r){const b=r.basicData||{},phone=String(b.phone||'');return `${phone?`<a href=\"tel:${esc(phone.replace(/[^+\\d]/g,''))}\">${esc(phone)}</a>`:'No phone provided'}<br>${b.email?`<a href=\"mailto:${esc(b.email)}\">${esc(b.email)}</a>`:''}`;}\nfunction confirmedRows(stay){\n const delegatePairs=pairs.map(p=>({p,a:records.find(r=>r.regId===p.a),b:records.find(r=>r.regId===p.b)})).filter(x=>x.a?.accommodation===stay&&x.b?.accommodation===stay).map(({p,a,b})=>`<tr><td><b>${esc(a.basicData.fullName)}</b><small>${contact(a)}</small></td><td><b>${esc(b.basicData.fullName)}</b><small>${contact(b)}</small></td><td>${esc(p.source||'Organizer')}</td></tr>`);\n const accompPairs=records.filter(r=>r.accommodation===stay&&hasAccompPartner(r)).map(r=>{const names=accompNames(r);return `<tr><td><b>${esc(r.basicData.fullName)}</b><small>${contact(r)}</small></td><td><b>Accompanying guest</b><small>${esc(names.length?names.join(', '):'1 guest age 10+')}</small></td><td><span class=\"accomp-tag\">Accompanying guest</span></td></tr>`;});\n return [...delegatePairs,...accompPairs].join('')||'<tr><td colspan=\"3\" class=\"empty\">No confirmed room pairs for these nights yet.</td></tr>';\n}\nfunction verifiedAmount(r){return (r.payment?.status==='PAID'&&r.payment?.mode==='live'?num(r.payment.amountPaise)/100:0)+(r.amendments||[]).reduce((n,a)=>n+(a.payment?.status==='PAID'&&a.payment?.mode==='live'?num(a.payment.amountPaise)/100:0),0);}\nfunction paymentBadge(r){const paid=verifiedAmount(r);if(r.payment?.status==='PAID'&&r.payment?.mode==='live')return '<span class=\"paid-status\">✓ Payment received</span><small>Razorpay · '+money(paid)+'</small>';if(r.payment?.status==='PAID'&&r.payment?.mode==='test')return '<span class=\"pending-status\">Razorpay test payment</span>';if(r.payment?.status==='NO_PAYMENT_REQUIRED')return '<span class=\"paid-status\">✓ No payment required</span>';return '<span class=\"pending-status\">Payment not verified</span>'+(paid?'<small>Additional Razorpay payment: '+money(paid)+'</small>':'');}\nconst cancelled=()=>records.filter(r=>r.cancellation?.status==='REQUESTED').sort((a,b)=>String(b.cancellation.requestedAt).localeCompare(String(a.cancellation.requestedAt)));\nconst istTime=v=>v?new Date(v).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}):'';\nfunction render(data){records=data.records||[];pairs=data.pairs||[];loaded=true;\n $('cancelCount').textContent=cancelled().length;$('cancelRows').innerHTML=cancelled().map(r=>`<tr><td><b>${esc(r.basicData.fullName)}</b><small class=\"rid\">${esc(r.regId)}</small></td><td>${contact(r)}</td><td>${esc(istTime(r.cancellation.requestedAt))}</td><td>${r.cancellation.withinRefundDate?'In time':'After the date'}</td><td>${money(verifiedAmount(r))}</td><td>${r.cancellation.withinRefundDate?money(verifiedAmount(r)/2):'—'}</td><td style=\"white-space:normal;min-width:200px\">${esc(r.cancellation.reason)}</td></tr>`).join('')||'<tr><td colspan=\"7\" class=\"empty\">No cancellation requests.</td></tr>';\n const totalAccomp=records.reduce((n,r)=>n+num(r.accompAbove10)+num(r.accompBelow10),0);\n $('total').textContent=records.length;$('totalSub').textContent=totalAccomp?`${records.length} delegates · ${totalAccomp} accompanying (${records.length+totalAccomp} total)`:'Registered delegates';\n const sat=records.filter(r=>['sat_only','fri_and_sat'].includes(r.accommodation)),fri=records.filter(r=>r.accommodation==='fri_and_sat');\n $('saturday').textContent=sat.length;$('friday').textContent=fri.length;$('pending').textContent=pending().length;$('fees').textContent=money(records.reduce((n,r)=>n+verifiedAmount(r),0));\n $('friPeople').textContent=fri.reduce((n,r)=>n+1+num(r.accompAbove10),0);$('satOnly').textContent=records.filter(r=>r.accommodation==='sat_only').length;$('pairCount').textContent=pairs.length+records.filter(hasAccompPartner).length;$('pendingCount').textContent=pending().length;\n chart('foodChart',['Vegetarian','Non-Vegetarian','Not specified'].map(label=>({label,count:records.filter(r=>food(r)===label).length,filter:'food:'+label})));\n chart('stayChart',Object.entries(stays).map(([key,label])=>({label,count:records.filter(r=>r.accommodation===key).length,filter:'stay:'+key})));\n const catKeys=[...new Set([...Object.keys(categories),...records.map(r=>r.category)])];chart('categoryChart',catKeys.map(key=>({label:categories[key]||key||'Not specified',count:key==='accompanying'?records.filter(r=>r.category==='accompanying').length+totalAccomp:records.filter(r=>r.category===key).length,filter:'category:'+key})),'PEOPLE');\n $('pendingRows').innerHTML=pending().map(r=>`<tr><td><b>${esc(r.basicData.fullName)}</b><small>${esc(r.basicData.college||'Institution not specified')}</small></td><td>${contact(r)}</td><td>${num(r.accompAbove10)} age 10+ · ${num(r.accompBelow10)} under 10 years</td><td class=\"pref-cell\">${prefCellHtml(r)}</td><td><button data-assign=\"${esc(r.regId)}\">Assign partner</button></td></tr>`).join('')||'<tr><td colspan=\"5\" class=\"empty\">No Friday delegates awaiting partner selection.</td></tr>';\n $('saturdayPendingCount').textContent=saturdayPending().length+' Saturday-only delegates awaiting a partner';\n $('saturdayPendingRows').innerHTML=saturdayPending().map(r=>`<tr><td><b>${esc(r.basicData.fullName)}</b><small>${esc(r.basicData.college||'Institution not specified')}</small></td><td>${contact(r)}</td><td>${num(r.accompAbove10)} age 10+ · ${num(r.accompBelow10)} under 10 years</td><td class=\"pref-cell\">${prefCellHtml(r)}</td><td><button data-assign=\"${esc(r.regId)}\">Assign partner</button></td></tr>`).join('')||'<tr><td colspan=\"5\" class=\"empty\">No Saturday-only delegates awaiting partner selection.</td></tr>';\n $('fridayConfirmedRows').innerHTML=confirmedRows('fri_and_sat');$('saturdayConfirmedRows').innerHTML=confirmedRows('sat_only');\n $('hospitality').innerHTML=[['Accompanying age 10+',records.reduce((n,r)=>n+num(r.accompAbove10),0)],['Children under 10 years',records.reduce((n,r)=>n+num(r.accompBelow10),0)],['Saturday guests age 10+',sat.reduce((n,r)=>n+1+num(r.accompAbove10),0)],['Friday children under 10 years',fri.reduce((n,r)=>n+num(r.accompBelow10),0)],['Saturday-only unpaired',saturdayPending().length],['Travel assistance requested',records.filter(r=>r.tailoredData?.travelMode&&r.tailoredData.travelMode!=='None').length]].map(([k,v])=>`<dt>${k}</dt><dd><b>${v}</b></dd>`).join('');\n const days=[];for(let i=6;i>=0;i--){const date=new Date(Date.now()-i*86400000).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});days.push({date,count:records.filter(r=>new Date(r.receivedAt).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})===date).length});}const max=Math.max(1,...days.map(d=>d.count));$('trend').innerHTML=days.map(d=>`<div class=\"bar\"><span>${esc(d.date)}</span><i style=\"width:${d.count/max*65}%\"></i><b>${d.count}</b></div>`).join('');\n $('updated').textContent='Updated '+new Date(data.updatedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST · refreshes every 30 seconds';$('loading').classList.add('hidden');fillFilters();renderList();\n}\nfunction filtered(){const q=$('search').value.trim().toLowerCase();return records.filter(r=>{const [kind,...v]=currentFilter.split(':'),val=v.join(':');return (kind==='all'||kind==='unpaired'&&['sat_only','fri_and_sat'].includes(r.accommodation)&&!isPaired(r)||kind==='pending'&&pending().some(x=>x.regId===r.regId)||kind==='paired'&&isPaired(r)||kind==='stay'&&r.accommodation===val||kind==='food'&&food(r)===val||kind==='category'&&(val==='accompanying'?(r.category==='accompanying'||num(r.accompAbove10)+num(r.accompBelow10)>0):r.category===val))&&(!q||[r.regId,r.basicData.fullName,r.basicData.email,r.basicData.college,r.basicData.phone].join(' ').toLowerCase().includes(q))&&(!$('fInst').value||($('fInst').value==='__other'?isOther(r):inst(r)===$('fInst').value))&&(!$('fCat').value||r.category===$('fCat').value)&&(!$('fFood').value||food(r)===$('fFood').value)&&(!$('fStay').value||r.accommodation===$('fStay').value)&&(!$('fState').value||(r.basicData?.state||'Not specified')===$('fState').value);});}\nfunction renderList(){const rows=sortRows(filtered()),[kind,...v]=currentFilter.split(':'),val=v.join(':');\n $('listTitle').textContent=kind==='all'?'All registrations':kind==='pending'?'Friday partner follow-up':kind==='paired'?'Room pairings':kind==='unpaired'?'Assign room partner · unpaired hotel delegates':kind==='stay'?stays[val]:kind==='category'?categories[val]||val:val;\n $('resultCount').textContent=rows.length+' delegates';document.querySelectorAll('th[data-sort]').forEach(t=>{t.textContent=t.textContent.replace(/ [↕▲▼]$/,'')+(t.dataset.sort===sortKey?(sortDir==='asc'?' ▲':' ▼'):' ↕')});$('fSort').value=[...$('fSort').options].some(o=>o.value===sortKey+':'+sortDir)?sortKey+':'+sortDir:$('fSort').value;document.querySelectorAll('[data-filter]').forEach(b=>b.classList.toggle('tab-active',b.dataset.filter===currentFilter));\n $('rows').innerHTML=rows.map(r=>`<tr><td><b>${esc(r.basicData.fullName)}</b><small class=\"rid\">${esc(r.regId||'')}</small>${r.cancellation?.status==='REQUESTED'?'<span class=\"other-tag\" style=\"margin-left:0\">Cancellation requested</span>':''}${r.basicData.phone?`<small class=\"tel\"><a href=\"tel:${esc(String(r.basicData.phone).replace(/[^+\\d]/g,''))}\">📞 ${esc(r.basicData.phone)}</a></small>`:''}</td><td style=\"white-space:normal;min-width:180px;max-width:280px\">${isOther(r)?'':esc(inst(r))}</td><td style=\"white-space:normal;min-width:150px;max-width:260px\">${isOther(r)?esc(inst(r))+'<span class=\"other-tag\">Other</span>':''}</td><td>${esc(categories[r.category]||r.category)}</td><td>${esc(food(r))}</td><td>${esc(stays[r.accommodation]||'Not specified')}</td><td>${esc(partnerOf(r)?.basicData.fullName || (hasAccompPartner(r)?accompPartnerText(r):(r.accommodation==='none'?'Not applicable':'Not selected')))}</td><td>${money(r.totalFee)}</td><td>${paymentBadge(r)}</td><td><button data-detail=\"${esc(r.regId)}\">View</button></td></tr>`).join('')||'<tr><td colspan=\"10\" class=\"empty\">No registrations match this list.</td></tr>';\n}\nfunction fail(error){$('error').textContent=error?.message||'Could not load the registration sheet. Please refresh.';$('error').classList.remove('hidden');$('loading').classList.add('hidden');inflight=false;$('refresh').disabled=false;}\nfunction refresh(background=false){\n if(inflight||document.querySelector('dialog[open]'))return;\n inflight=true;if(!background){$('refresh').disabled=true;$('error').classList.add('hidden');}\n google.script.run.withSuccessHandler(data=>{\n  inflight=false;$('refresh').disabled=false;\n  if(background&&document.querySelector('dialog[open]'))return;\n  const signature=JSON.stringify([data.records||[],data.pairs||[]]);\n  if(!loaded||signature!==lastDataSignature){\n   const x=window.scrollX,y=window.scrollY;render(data);lastDataSignature=signature;\n   if(background)window.scrollTo(x,y);\n  }else{$('updated').textContent='Updated '+new Date(data.updatedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST · refreshes every 30 seconds';}\n  $('error').classList.add('hidden');\n }).withFailureHandler(error=>{if(!background){fail(error);return;}inflight=false;$('refresh').disabled=false;$('updated').textContent='Background update unavailable · retrying in 30 seconds';}).getDashboardData();\n}\n// Everything saved for a delegate, one column each; used by every export button.\nconst TIERS={early:'Early bird',regular:'Regular',spot:'Spot'};\nconst sheetTime=v=>{const d=new Date(v||'');return isNaN(d)?'':d.toLocaleString('sv-SE',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})};\nconst addedAccomp=a=>num(a.addAbove)||num(a.addBelow);\nconst changeText=a=>sheetTime(a.at)+': '+(a.type==='stay'?'Stay changed from '+(stays[a.before]||a.before||'not specified')+' to '+(stays[a.target]||a.target):addedAccomp(a)?'Added '+[num(a.addAbove)?num(a.addAbove)+' age 10+':'',num(a.addBelow)?num(a.addBelow)+' under 10':''].filter(Boolean).join(' and ')+((a.names||[]).length?' ('+a.names.join(', ')+')':''):'Changed')+(num(a.fee)?', Rs '+num(a.fee)+(a.payment?.status==='PAID'?' paid':''):', free');\nconst changes=r=>(r.amendments||[]).map(changeText).join('; ');\nconst firstStay=r=>{const c=(r.amendments||[]).find(a=>a.type==='stay');return c?c.before:r.accommodation};\nconst cancelOf=r=>r.cancellation?.status==='REQUESTED'?r.cancellation:null;\nconst EXPORT_COLUMNS=[\n ['Received at (India time)',r=>sheetTime(r.receivedAt)],['Registration ID',r=>r.regId],\n ['Title',(r,b)=>b.salutation],['Name',(r,b)=>b.fullName],['Age',(r,b)=>b.age],['Sex',(r,b)=>b.sex],['Email',(r,b)=>b.email],['Phone',(r,b)=>b.phone],\n ['Category',r=>categories[r.category]||r.category],['Designation',(r,b)=>b.collegeRole],['Sector',(r,b)=>b.sector],['Institution',(r,b)=>b.college],['Other institute (typed)',r=>otherInst(r)],['State',(r,b)=>b.state],['District',(r,b)=>b.district],['AROI member no.',(r,b)=>b.aroiMemberNo],\n ['Registration window',r=>TIERS[r.tier]||r.tier],['Food',r=>food(r)],\n ['Accommodation (now)',r=>stays[r.accommodation]||r.accommodation],['Accommodation when registered',r=>stays[firstStay(r)]||firstStay(r)],\n ['Preferred room partner',(r,b,t)=>t.preferredPartnerName],['Preferred partner institution',(r,b,t)=>t.preferredPartnerCollege],['Confirmed room partner',r=>partnerOf(r)?.basicData.fullName||(hasAccompPartner(r)?accompPartnerText(r):'')],\n ['Accompanying age 10+',r=>num(r.accompAbove10)],['Accompanying under 10 years',r=>num(r.accompBelow10)],['Accompanying names',r=>accompNames(r).join('; ')],['Accompanying relation',(r,b,t)=>t.accompanyingRelation||t.relationship],\n ['Abstract submitted',r=>r.abstract==='yes'?'Yes':'No'],['Abstract title',(r,b,t)=>t.absTitle],['Abstract format',(r,b,t)=>t.absFormat],['Abstract co-authors',(r,b,t)=>t.absCoAuthors],\n ['Total fee INR',r=>num(r.totalFee)],['Amount paid INR (including later additions)',r=>verifiedAmount(r)],['Payment status',(r,b,t,p)=>p.status||'NOT SPECIFIED'],['Payment method',(r,b,t,p)=>p.method],['Razorpay payment ID',(r,b,t,p)=>p.paymentId],['Razorpay order ID',(r,b,t,p)=>p.orderId],['Paid at (India time)',(r,b,t,p)=>sheetTime(p.capturedAt)],\n ['Later changes (stay or people added)',r=>changes(r)],['Later additions INR',r=>(r.amendments||[]).reduce((n,a)=>n+num(a.fee),0)],['Later Razorpay payment IDs',r=>(r.amendments||[]).map(a=>a.payment?.paymentId).filter(Boolean).join('; ')],['Later Razorpay order IDs',r=>(r.amendments||[]).map(a=>a.payment?.orderId).filter(Boolean).join('; ')],\n ['Cancellation requested at',r=>cancelOf(r)?istTime(cancelOf(r).requestedAt):''],['Cancellation reason',r=>cancelOf(r)?.reason]\n];\nfunction csv(rows,name){if(!loaded)return;const headers=EXPORT_COLUMNS.map(c=>c[0]);const cell=v=>'\"'+String(v??'').replace(/^[\\s]*[=+@-]/,\"'$&\").replace(/\"/g,'\"\"')+'\"';const out=[headers,...rows.map(r=>EXPORT_COLUMNS.map(c=>c[1](r,r.basicData||{},r.tailoredData||{},r.payment||{})))].map(row=>row.map(cell).join(',')).join('\\r\\n');const url=URL.createObjectURL(new Blob(['\\ufeff'+out],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');const link=$('csvLink');if(link.href.startsWith('blob:'))URL.revokeObjectURL(link.href);link.href=url;link.download=name+'.csv';$('csvText').value=out;$('exportDialog').showModal();link.click();}\ndocument.addEventListener('click',e=>{const filter=e.target.closest('[data-filter]');if(filter){currentFilter=filter.dataset.filter;$('search').value='';renderList();$('lists').scrollIntoView({behavior:'smooth'});}const close=e.target.closest('[data-close]');if(close)$(close.dataset.close).close();const d=e.target.closest('[data-detail]');if(d){const r=records.find(r=>r.regId===d.dataset.detail),b=r.basicData,t=r.tailoredData||{};$('detailFields').innerHTML=[['Name',[b.salutation,b.fullName].filter(Boolean).join(' ')],['Registration ID',r.regId],['Age / Sex',[b.age,b.sex].filter(Boolean).join(' / ')],['Email',b.email],['Phone',b.phone],['Institution',b.college],['Designation',b.collegeRole],['Sector',b.sector],['AROI member no.',b.aroiMemberNo],['State / District',[b.state,b.district].filter(Boolean).join(' / ')],['Accommodation',stays[r.accommodation]],['Food',food(r)],['Preferred partner', [t.preferredPartnerName,t.preferredPartnerCollege].filter(Boolean).join(' — ')||'None'],['Confirmed partner',partnerOf(r)?.basicData.fullName||(hasAccompPartner(r)?accompPartnerText(r):'Not assigned')],['Accompanying names',accompNames(r).join(', ')||'None recorded'],['Accompanying relation',t.accompanyingRelation||t.relationship],['Abstract',r.abstract==='yes'?['Yes',t.absFormat,t.absTitle,t.absCoAuthors?'Co-authors: '+t.absCoAuthors:''].filter(Boolean).join(' · '):'No'],['Later changes',changes(r)||'None'],['Travel',t.travelMode||'None'],['Travel notes',t.travelNotes||'—'],['Reported fee',money(r.totalFee)],['Verified paid',money(verifiedAmount(r))],['Payment',r.payment?.status==='PAID'?(r.payment?.mode==='live'?'✓ Razorpay payment received':'Razorpay test payment'):r.payment?.status||'Not verified'],['Razorpay payment ID',r.payment?.paymentId||'—']].map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v||'—')}</dd>`).join('');$('detail').showModal();}const a=e.target.closest('[data-assign]');if(a){assignId=a.dataset.assign;const r=records.find(r=>r.regId===assignId),prefIds=new Set(matchPreferred(r).filter(p=>p.match&&p.match.accommodation===r.accommodation&&!isPaired(p.match)).map(p=>p.match.regId)),available=records.filter(x=>x.regId!==assignId&&x.accommodation===r.accommodation&&!isPaired(x)).sort((x,y)=>(prefIds.has(y.regId)?1:0)-(prefIds.has(x.regId)?1:0));$('assignName').textContent='For '+r.basicData.fullName;$('partner').innerHTML='<option value=\"\">Select a partner…</option>'+available.map(x=>`<option value=\"${esc(x.regId)}\">${prefIds.has(x.regId)?'★ Preferred: ':''}${esc(x.basicData.fullName)} (${esc(x.regId)}) — ${esc(x.basicData.college||'')}</option>`).join('');if(prefIds.size===1)$('partner').value=[...prefIds][0];$('assignError').textContent=available.length?'':'No matching unpaired delegates are available yet.';$('saveAssignment').disabled=!available.length;$('assign').showModal();}});\n$('saveAssignment').onclick=()=>{const b=$('partner').value;if(!b){$('assignError').textContent='Choose a partner first.';return;}$('saveAssignment').disabled=true;google.script.run.withSuccessHandler(data=>{$('assign').close();$('saveAssignment').disabled=false;render(data)}).withFailureHandler(e=>{$('assignError').textContent=e.message;$('saveAssignment').disabled=false}).assignDashboardRoom(assignId,b);};\n$('search').oninput=renderList;['fInst','fCat','fFood','fStay','fState'].forEach(id=>$(id).onchange=renderList);$('fSort').onchange=()=>{[sortKey,sortDir]=$('fSort').value.split(':');renderList();};$('clearFilters').onclick=()=>{['fInst','fCat','fFood','fStay','fState'].forEach(id=>$(id).value='');$('search').value='';currentFilter='all';sortKey='reg';sortDir='desc';renderList();};$('instOrder').onclick=()=>{instAsc=!instAsc;fillFilters();};document.addEventListener('click',e=>{const t=e.target.closest('th[data-sort]');if(t){const k=t.dataset.sort;sortDir=sortKey===k&&sortDir==='asc'?'desc':'asc';sortKey=k;renderList();}const ir=e.target.closest('tr[data-inst]');if(ir){currentFilter='all';$('search').value='';$('fInst').value=ir.dataset.inst;renderList();$('lists').scrollIntoView({behavior:'smooth'});}});$('refresh').onclick=()=>refresh();$('exportAll').onclick=()=>csv(records,'aroicon-registrations');$('exportFiltered').onclick=()=>csv(filtered(),'aroicon-filtered-list');$('exportPending').onclick=()=>csv(pending(),'aroicon-friday-saturday-partner-followup');$('exportSaturdayPending').onclick=()=>csv(saturdayPending(),'aroicon-saturday-only-partner-followup');\nrefresh();setInterval(()=>refresh(true),30000);\n</script></body></html>\n";
