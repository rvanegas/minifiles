// minifiles: serves a handful of files out of a private S3 bucket, each at
// the path it is stored under, and records every request in SQLite.
//
// Caddy terminates TLS in front of this and is the only thing that can reach
// it; it binds loopback. There is no index and no listing: anything that is
// not an object in the bucket, including `/`, is a plain 404.
//
// Robots are kept out three ways: /robots.txt disallows everything, every
// file goes out with X-Robots-Tag: noindex for any crawler that fetches it
// anyway, and a user agent that says it is a robot is refused outright.
import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pipeline } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';

const { BUCKET, AWS_REGION, DB_PATH, VISITOR_SALT, PORT = '8790' } = process.env;
for (const [name, value] of Object.entries({ BUCKET, AWS_REGION, DB_PATH, VISITOR_SALT })) {
  if (!value) {
    console.error(`${name} is not set`);
    process.exit(1);
  }
}

const s3 = new S3Client({ region: AWS_REGION });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS hits (
    id      INTEGER PRIMARY KEY,
    at      TEXT NOT NULL,   -- ISO 8601, UTC
    path    TEXT NOT NULL,
    status  INTEGER NOT NULL,
    visitor TEXT NOT NULL,   -- keyed hash of the client IP, never the IP
    range   TEXT,            -- the Range header, when there was one
    ua      TEXT,
    referer TEXT
  );
  CREATE INDEX IF NOT EXISTS hits_path_at ON hits (path, at);
`);
const record = db.prepare(
  'INSERT INTO hits (at, path, status, visitor, range, ua, referer) VALUES (?, ?, ?, ?, ?, ?, ?)',
);

// The same rule bin/put enforces, so nothing uploadable is unservable and
// nothing odd in a URL reaches S3 as a key.
const PATH = /^[A-Za-z0-9][A-Za-z0-9._~-]*(\/[A-Za-z0-9._~-]+)*$/;

function keyFor(url) {
  const key = new URL(url, 'http://localhost').pathname.slice(1);
  if (!PATH.test(key) || key.split('/').some((s) => s === '.' || s === '..')) return null;
  return key;
}

// Caddy replaces any X-Forwarded-For a client sends with the address it saw,
// so the first entry is the real one. Hashed with a salt that lives only on
// the box: enough to count distinct visitors, not enough to recover an IP.
function visitor(req) {
  const ip = (req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
  return crypto.createHmac('sha256', VISITOR_SALT).update(ip).digest('hex').slice(0, 16);
}

// Self-declared robots: search engines, AI crawlers, archivers, and the
// link-preview fetchers of chat apps (Slackbot, Twitterbot, Discordbot,
// facebookexternalhit). One that lies about its user agent gets through.
const ROBOT = /bot\b|crawl|spider|slurp|archiver|facebookexternalhit/i;

function plain(res, status, body = '') {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(body);
}

// Stamped by bin/deploy, which checks that this is what answers afterwards.
let commit = 'unknown';
try {
  commit = JSON.parse(readFileSync(new URL('deployed.json', import.meta.url))).commit;
} catch {}

const server = http.createServer(async (req, res) => {
  // The one path that is not a file; bin/put refuses to upload to it.
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, commit }));
  }
  // Also not a file; bin/put refuses this one too.
  if (req.url === '/robots.txt') return plain(res, 200, 'User-agent: *\nDisallow: /\n');
  // Refused before S3 and not recorded, so robots never show up in bin/stats.
  if (ROBOT.test(req.headers['user-agent'] ?? '')) return plain(res, 403);

  const key = keyFor(req.url);
  if (!key) return plain(res, 404, 'Not found\n');
  if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405);

  let object;
  try {
    object = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key, Range: req.headers.range }));
  } catch (err) {
    // The server's key has GetObject and not ListBucket, so S3 answers a
    // missing key with AccessDenied rather than NoSuchKey. Both mean "not one
    // of ours". Any other 403 — a bad or revoked key — is ours to fix, and is
    // logged rather than passed off as a missing file.
    if (err.name === 'NoSuchKey' || err.name === 'AccessDenied') return plain(res, 404, 'Not found\n');
    if (err.$metadata?.httpStatusCode === 416) return plain(res, 416);
    console.error(`${key}: ${err.name}: ${err.message}`);
    return plain(res, 502);
  }

  const status = object.ContentRange ? 206 : 200;
  const headers = {
    'Content-Type': object.ContentType ?? 'application/octet-stream',
    'Content-Length': object.ContentLength,
    'Content-Range': object.ContentRange,
    'Content-Disposition': object.ContentDisposition,
    'Last-Modified': object.LastModified?.toUTCString(),
    ETag: object.ETag,
    'Accept-Ranges': 'bytes',
    // Every fetch should come back here to be counted.
    'Cache-Control': 'no-cache',
    'X-Robots-Tag': 'noindex, nofollow',
  };
  for (const name of Object.keys(headers)) if (headers[name] == null) delete headers[name];
  res.writeHead(status, headers);

  if (req.method === 'HEAD') {
    object.Body.destroy();
    return res.end();
  }

  record.run(
    new Date().toISOString(),
    key,
    status,
    visitor(req),
    req.headers.range ?? null,
    req.headers['user-agent'] ?? null,
    req.headers.referer ?? null,
  );
  // pipeline, not pipe: when a client hangs up partway, which media players
  // do all the time, the S3 body must be destroyed too. Left open, it holds
  // one of the SDK's 50 sockets for good, and once all 50 are held every
  // request that needs S3 waits forever. A client already gone before S3
  // answered gets the same, and pipeline would throw for it.
  if (res.destroyed) return object.Body.destroy();
  pipeline(object.Body, res, (err) => {
    if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(`${key}: body: ${err.message}`);
  });
});

server.listen(Number(PORT), '127.0.0.1', () => {
  console.log(`minifiles on 127.0.0.1:${PORT}, bucket ${BUCKET}`);
});
