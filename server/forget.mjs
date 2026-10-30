// Deletes a path's request history and prints how many requests went,
// counted as bin/stats counts them: every row is deleted, but a ranged fetch
// that does not start at byte 0 was never a request of its own.
//
//   node forget.mjs PATH
import { DatabaseSync } from 'node:sqlite';
import { COUNTED } from './counted.mjs';

const db = new DatabaseSync(process.env.DB_PATH);
// The server holds the same file open and may be mid-write.
db.exec('PRAGMA busy_timeout = 5000');
const path = process.argv[2];
db.exec('BEGIN IMMEDIATE');
const { n } = db.prepare(`SELECT COUNT(*) AS n FROM hits WHERE path = ? AND ${COUNTED}`).get(path);
db.prepare('DELETE FROM hits WHERE path = ?').run(path);
db.exec('COMMIT');
console.log(n);
