// Deletes a path's request history and prints how many rows went. Run on the
// box by bin/rm --stats.
//
//   node forget.mjs PATH
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.env.DB_PATH);
// The server holds the same file open and may be mid-write.
db.exec('PRAGMA busy_timeout = 5000');
const { changes } = db.prepare('DELETE FROM hits WHERE path = ?').run(process.argv[2]);
console.log(changes);
