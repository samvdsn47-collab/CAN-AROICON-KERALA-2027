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

for (const [out, { from, pages, expect }] of Object.entries(POPUPS)) {
  const { head, blocks, tail } = splitPages(readFileSync(join(source, from), 'utf8'), from);
  const chosen = pages.map((n, k) => {
    const block = blocks[n];
    if (!block) throw new Error(`${from} has no page block ${n}`);
    if (!text(block).startsWith(expect[k])) throw new Error(`${from} block ${n} should start with "${expect[k]}", found "${text(block).slice(0, 40)}"`);
    return block;
  });
  let html = head + chosen.join('\n') + tail;
  if (out === 'conference-brochure.html') {
    if (!REGISTER_BUTTON.test(html)) throw new Error('Register online button not found in the brochure pop-up');
    html = html.replace(REGISTER_BUTTON, '');
  }
  writeFileSync(join('popups', out), html);
  console.log(`popups/${out}: ${from} pages ${pages.join(', ')}`);
}

const sessions = readSessions(readFileSync(join('popups', 'scientific-programme.html'), 'utf8'));
if (sessions.length < 10) throw new Error('Only ' + sessions.length + ' programme sessions found');
writeFileSync(join('documents', 'AROICON-2027-Programme.ics'), toIcs(sessions, { location: VENUE, url: SITE }));
console.log(`documents/AROICON-2027-Programme.ics: ${sessions.length} sessions`);

rmSync(join('popups', 'assets'), { recursive: true, force: true });
cpSync(join(source, 'assets'), join('popups', 'assets'), { recursive: true });
console.log('popups/assets: copied from', join(source, 'assets'));
