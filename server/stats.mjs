// Reads the hits table. Run on the box by bin/stats, which passes the Mac's
// time zone as TZ so that days and times come out in local time.
//
//   node stats.mjs           every path: requests, visitors, first and last
//   node stats.mjs PATH      that path by day, then its last 25 requests
//
// A browser playing audio or video fetches one file in many ranged pieces.
// Only a piece starting at byte 0 counts as a request, so one play is one.
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.env.DB_PATH, { readOnly: true });
const COUNTED = `(range IS NULL OR range LIKE 'bytes=0-%')`;

const local = (iso) => new Date(iso).toLocaleString('sv-SE').slice(0, 16);
const day = (iso) => new Date(iso).toLocaleDateString('sv-SE');

function table(rows, columns) {
  const widths = columns.map(([title, get]) =>
    Math.max(title.length, ...rows.map((r) => String(get(r)).length)),
  );
  const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join('  ').trimEnd();
  console.log(line(columns.map(([title]) => title)));
  for (const r of rows) console.log(line(columns.map(([, get]) => get(r))));
}

const path = process.argv[2];

if (!path) {
  const rows = db
    .prepare(
      `SELECT path, COUNT(*) AS requests, COUNT(DISTINCT visitor) AS visitors,
              MIN(at) AS first, MAX(at) AS last
         FROM hits WHERE ${COUNTED} GROUP BY path ORDER BY last DESC`,
    )
    .all();
  if (!rows.length) {
    console.log('No requests yet.');
    process.exit(0);
  }
  table(rows, [
    ['path', (r) => r.path],
    ['requests', (r) => r.requests],
    ['visitors', (r) => r.visitors],
    ['first', (r) => local(r.first)],
    ['last', (r) => local(r.last)],
  ]);
  process.exit(0);
}

const hits = db
  .prepare(`SELECT at, visitor, ua, referer FROM hits WHERE path = ? AND ${COUNTED} ORDER BY at`)
  .all(path);
if (!hits.length) {
  console.log(`No requests for ${path}.`);
  process.exit(0);
}

// Grouped here rather than in SQL so that "day" is the local day.
const days = new Map();
for (const h of hits) {
  const d = day(h.at);
  const entry = days.get(d) ?? { day: d, requests: 0, visitors: new Set() };
  entry.requests++;
  entry.visitors.add(h.visitor);
  days.set(d, entry);
}
const everyone = new Set(hits.map((h) => h.visitor));
const n = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
console.log(`${path}: ${n(hits.length, "request")} from ${n(everyone.size, "visitor")}\n`);
table([...days.values()], [
  ['day', (r) => r.day],
  ['requests', (r) => r.requests],
  ['visitors', (r) => r.visitors.size],
]);
console.log('');
table(hits.slice(-25).reverse(), [
  ['when', (r) => local(r.at)],
  ['visitor', (r) => r.visitor.slice(0, 8)],
  ['referer', (r) => r.referer ?? ''],
  ['user agent', (r) => (r.ua ?? '').slice(0, 60)],
]);
