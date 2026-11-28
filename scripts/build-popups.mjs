// Builds the website pop-up pages from the organisers' "web" export
// (the folder inside AROICON-2027-Web-Popups-*.zip).
//
//   node scripts/build-popups.mjs <path-to-unzipped-web-folder>
//
// Each export page is one self-contained block: <div class="pg"><template ...>...</template></div>.
// A pop-up keeps the export's <head> and closing script and only the listed pages
// (0-based block numbers). Output goes to popups/, pictures and fonts to popups/assets/.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSessions, toIcs } from './programme-sessions.mjs';

const SITE = 'https://can-aroicon-kerala-2027.pages.dev/';
const VENUE = 'KPM Tripenta Hotel, Mini Bypass Road, Eranhipalam, Kozhikode 673006';
// Pop-ups open on the website itself, so a "Register online" button inside them is not needed.
const REGISTER_BUTTON = /<div style="text-align:center;margin-top:3mm"><a class="reg" href="[^"]*">Register online[\s\S]*?<\/a><\/div>/;

const POPUPS = {
  'conference-brochure.html': { from: 'brochure.html', pages: [1, 2], expect: ['Welcome', 'Registration'] },
  'scientific-programme.html': { from: 'scientific-programme.html', pages: [1, 2, 3, 4], expect: ['Programme at a glance', 'Scientific programme', 'Scientific programme', 'Scientific programme'] },
  'organising-committee.html': { from: 'organising-committee.html', pages: [0, 1], expect: ['Organising committee', 'Committees'] },
  'places-of-interest.html': { from: 'brochure.html', pages: [9, 10, 11], expect: ['Around Kozhikode', 'Day trips', 'Taste of Kozhikode'] },
  'call-for-abstracts.html': { from: 'call-for-abstracts.html', pages: [1, 2], expect: ['Call for abstracts', 'Call for abstracts'] },
};

const source = process.argv[2];
if (!source || !existsSync(join(source, 'brochure.html'))) {
  console.error('Usage: node scripts/build-popups.mjs <unzipped web folder containing brochure.html>');
  process.exit(1);
}

// Phones: the export draws fixed A4 pages and shrinks them to fit (about 45% on a phone).
// Below 700px wide, pages are shown at full size and reflowed to the screen width instead.
const MOBILE = 700;
// Picture pages (the illustrated Day trips map) cannot reflow; they stay scaled (.pgfix) and can be pinch-zoomed.
const MOBILE_OUTER = `@media (max-width:${MOBILE}px){html{-webkit-text-size-adjust:100%}.wrap{padding:8px 0 20px;gap:10px}.pg:not(.pgfix){width:calc(100% - 12px)!important;height:auto!important;zoom:1!important;border-radius:10px}}`;
const MOBILE_PAGE = `@media (max-width:${MOBILE}px){
section{width:auto!important;height:auto!important;min-height:0!important;padding:18px 15px 16px!important;overflow:hidden}
section *{max-width:100%;box-sizing:border-box}
section [class]{position:relative!important;width:auto!important;height:auto!important;min-height:0!important;left:auto!important;right:auto!important;top:auto!important;bottom:auto!important;transform:none!important;grid-template-columns:1fr!important;grid-column:auto!important;grid-row:auto!important}
section img{height:auto!important;max-height:200px;width:100%!important;object-fit:cover}
section h1{font-size:26px!important;line-height:1.15!important}
section table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch}
section td{white-space:nowrap}
section table.fees{display:table!important;width:100%!important;table-layout:auto}
section .fees th{font-size:13px!important;height:auto!important;padding:5px 2px!important;line-height:1.1!important}
section .fees th small{font-size:8.5px!important;margin-top:2px!important}
section .fees td{height:auto!important;padding:7px 3px!important;font-size:12px!important}
section .fees td.c{white-space:normal;padding-left:5px!important}
section .fees td.v{width:auto!important;font-size:13px!important}
section footer{position:static!important;margin-top:14px!important;font-size:11px}
section .ph{width:96px!important;height:96px!important;margin:0 auto 8px!important}
section .ph img{width:100%!important;height:100%!important;max-height:none!important}
section .talk .n{width:18px!important;height:18px!important}
section .r{width:118px!important;flex:none}
section .tl{padding-left:0!important}
section .tl:before,section .it .dot,section .ar{display:none!important}
section .it .tm{text-align:left!important;margin:0 0 4px!important}
section .dayband{flex-wrap:wrap!important}
section .dayband i{margin-left:0!important;flex-basis:100%}
section .row,section .two,section .sigs{display:grid!important;grid-template-columns:1fr 1fr!important;gap:10px!important}
section .row .card{flex:initial!important}
section .hero h1{padding-left:0!important;text-align:left!important}
section .hero{margin:0 0 10px!important;height:auto!important;padding:calc(36.2% + 12px) 0 2px!important;background-size:100% auto!important;background-position:top center!important;background-color:#fffdf8!important;border-radius:6px;align-items:flex-start!important;text-align:left!important}
section .hero .sub1{margin-top:4px!important}
section .g3{gap:10px!important}
section .pl{flex-direction:row-reverse!important;align-items:stretch!important}
section .pl .ph2{width:104px!important;height:auto!important;min-height:92px!important;flex:none!important}
section .pl .tx{flex:1 1 auto!important;padding:10px 12px!important;justify-content:center}
section .pl h3{font-size:16px!important}
section .pl .km{font-size:11px!important}
section .pl p{font-size:13px!important}
section .pl .tag{font-size:10px!important;padding:2px 6px!important}
}`;

// The Day trips page is one illustrated map; on phones it becomes a list of boxes like the other two pages.
const TRIP_PHOTOS = { 'Kakkayam': 'kakkayam', 'Lakkidi · Wayanad': 'wayanad', 'Kariyathumpara': 'kariyathumpara', 'Thamarassery Churam': 'churam', 'Kappad Beach': 'kappad', 'Thusharagiri Waterfalls': 'thusharagiri', 'Beypore': 'beypore', 'Kadalundi Bird Sanctuary': 'kadalundi' };
const TRIPS_CSS = `.mlist{display:none}
@media (max-width:${MOBILE}px){
.dt{width:auto!important;height:auto!important;background:#fffdf8!important;padding:18px 15px 16px!important}
.dt>a,.dt .lb{display:none!important}
.dt .th{position:relative!important;left:auto!important;top:auto!important;flex-wrap:wrap;gap:4px 10px!important}
.dt .th h1{font-size:26px!important}
.dt .th .bar{display:none}
.dt .th .s{font-size:11px!important;letter-spacing:.14em!important;flex-basis:100%}
.mlist{display:grid;gap:10px;margin-top:14px;font-family:Outfit,sans-serif}
.mcard{display:flex;align-items:stretch;background:#fbf6ea;border:1px solid #e5d8c1;border-radius:6px;overflow:hidden;text-decoration:none;color:#173036}
.mtx{flex:1;padding:10px 12px;display:flex;flex-direction:column;justify-content:center}
.mtx h3{color:#0c6670;font-weight:600;font-size:16px;line-height:1.2;margin:0}
.mtx .km{color:#8a5a12;font-weight:700;font-size:11px;letter-spacing:.08em;text-transform:uppercase;margin-top:3px}
.mtx p{font-size:13px;color:#33484c;margin:4px 0 0}
.mtx .tag{display:inline-block;align-self:flex-start;background:#0c6670;color:#fff;font-weight:600;font-size:10px;letter-spacing:.06em;text-transform:uppercase;padding:2px 6px;border-radius:4px;margin-top:6px}
.mcard img{width:104px;min-height:92px;object-fit:cover;flex:none;display:block}
.mnote{font-size:12px;color:#8a5a12;font-weight:600;margin-top:12px;text-align:center}
}`;
const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function tripList(section) {
  const links = [...section.matchAll(/<a [^>]*href="(https:\/\/www\.google\.com\/maps\/[^"]+)"[^>]*><\/a>/g)].map(m => m[1]);
  const labels = [...section.matchAll(/<div class="lb"[^>]*><b[^>]*>([^<]+)<\/b><span[^>]*>([\s\S]*?)<\/span><\/div>/g)];
  if (labels.length < 6 || links.length < labels.length) throw new Error('Day trips page: expected labels and links, found ' + labels.length + '/' + links.length);
  const cards = labels.map(([, name, detail], i) => {
    const photo = TRIP_PHOTOS[name];
    if (!photo) throw new Error('No phone photo for day trip "' + name + '" (add it to TRIP_PHOTOS and make-trip-thumbs.py)');
    const km = (detail.match(/<i>([^<]+)<\/i>/) || [, ''])[1];
    const best = (detail.match(/Best:\s*([^<]+)/) || [, ''])[1].trim();
    const plain = km || best ? '' : detail.replace(/<[^>]+>/g, '').trim();
    return `<a class="mcard" href="${links[i]}"><div class="mtx"><h3>${name}</h3>` +
      (km ? `<div class="km">${km}</div>` : '') + (plain ? `<p>${plain}</p>` : '') +
      (best ? `<div class="tag">Best: ${escHtml(best)}</div>` : '') +
      `</div><img src="trips/${photo}.jpg" alt="" loading="lazy"></a>`;
  });
  return `<div class="mlist">${cards.join('')}<div class="mnote">Tap any place to open it in Google Maps</div></div>`;
}
function addMobileCss(html) {
  const head = html.indexOf('</style></head>');
  if (head < 0) throw new Error('export head style not found');
  html = html.slice(0, head) + MOBILE_OUTER + html.slice(head);
  // Each page keeps its own styles inside its shadow root; add the phone rules to each reflowing page.
  const parts = html.split(OPEN);
  return parts[0] + parts.slice(1).map(part => {
    if (part.includes('<section class="dt"')) {
      const list = tripList(part);
      return OPEN + part
        .replace(/^( shadowrootmode="open"><style>[\s\S]*?)<\/style>/, (m, styles) => styles + TRIPS_CSS + '</style>')
        .replace(/<\/section>/, list + '</section>');
    }
    return OPEN + part.replace(/^( shadowrootmode="open"><style>[\s\S]*?)<\/style>/, (m, styles) => styles + MOBILE_PAGE + '</style>');
  }).join('');
}

const OPEN = '<div class="pg"><template';
function splitPages(html, file) {
  const first = html.indexOf(OPEN);
  const starts = [];
  for (let i = first; i !== -1; i = html.indexOf(OPEN, i + 1)) starts.push(i);
  const lastEnd = html.lastIndexOf('</template></div>') + '</template></div>'.length;
  if (first < 0 || lastEnd < first) throw new Error(file + ': page blocks not found');
  const blocks = starts.map((s, n) => html.slice(s, n + 1 < starts.length ? starts[n + 1] : lastEnd).trimEnd());
  return { head: html.slice(0, first), blocks, tail: html.slice(lastEnd) };
}
const text = (block) => block.replace(/<style>[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

let programmeHtml = '';
for (const [out, { from, pages, expect }] of Object.entries(POPUPS)) {
  const { head, blocks, tail } = splitPages(readFileSync(join(source, from), 'utf8'), from);
  const chosen = pages.map((n, k) => {
    const block = blocks[n];
    if (!block) throw new Error(`${from} has no page block ${n}`);
    if (!text(block).startsWith(expect[k])) throw new Error(`${from} block ${n} should start with "${expect[k]}", found "${text(block).slice(0, 40)}"`);
    return block;
  });
  // Page numbers ("Page 10") mean nothing in a pop-up.
  let html = (head + chosen.join('\n') + tail).replace(/<span>Page \d+<\/span>/g, '');
  if (out === 'conference-brochure.html') {
    if (!REGISTER_BUTTON.test(html)) throw new Error('Register online button not found in the brochure pop-up');
    html = html.replace(REGISTER_BUTTON, '');
  }
  // Sessions for the calendar file are read before the phone styles are added.
  if (out === 'scientific-programme.html') programmeHtml = html;
  writeFileSync(join('popups', out), addMobileCss(html));
  console.log(`popups/${out}: ${from} pages ${pages.join(', ')}`);
}

const sessions = readSessions(programmeHtml);
if (sessions.length < 10) throw new Error('Only ' + sessions.length + ' programme sessions found');
writeFileSync(join('documents', 'AROICON-2027-Programme.ics'), toIcs(sessions, { location: VENUE, url: SITE }));
console.log(`documents/AROICON-2027-Programme.ics: ${sessions.length} sessions`);

rmSync(join('popups', 'assets'), { recursive: true, force: true });
cpSync(join(source, 'assets'), join('popups', 'assets'), { recursive: true });
console.log('popups/assets: copied from', join(source, 'assets'));
