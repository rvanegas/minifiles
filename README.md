# minifiles

A handful of files on custom URLs at a domain of your own, served out
of a private S3 bucket, with a count of who fetched what and when. No home
page: anything that is not a file is a 404.

Notes for a particular deployment go in `LOCAL.md`, which git ignores.

## Using it

    bin/put talk.pdf talks/2026.pdf    upload or replace; prints the URL
    bin/get talks/2026.pdf             download it, without counting as a request
    bin/rm talks/2026.pdf              stop serving it
    bin/rm talks/2026.pdf --stats      ...and clear its request history, even once the file is gone
    bin/ls                             what is served
    bin/sync                           make files/ match the bucket
    bin/stats                          requests and visitors, per path
    bin/stats talks/2026.pdf           one path by day, and its recent requests

Each script's `--help` is its header comment.

## How it is put together

- **Files** are objects in the configured bucket, and the key is the
  URL path. The bucket is private. `bin/put`, `get`, `rm` and `ls` act as IAM
  `minifiles-upload`, whose key is in `~/.config/minifiles/upload.env`.
- **`files/`** holds a local copy of each file at its path. `bin/put` and
  `bin/rm` keep it current; `bin/sync` catches up with the bucket, fetching
  what is missing and deleting what is no longer served. It is not in git.
- **The server** is `server/server.mjs`, a systemd service `minifiles` on
  a box reached over ssh, on loopback
  port 8790 behind a Caddy site block that handles TLS. It streams each file
  from S3 as IAM `minifiles-server`, read-only, whose key is in
  `~/.config/minifiles/server.env` and in the box's `~/minifiles-data/env`.
- **Requests** are rows in SQLite at `~/minifiles-data/hits.db` on the box.
  Each row has the time, path, status, a salted hash of the IP, the Range
  header, the user agent and the referrer. `bin/stats` reads the table over
  ssh.
- **`/healthz`** answers `{"ok": true, "commit": …}`, stamped by `bin/deploy`,
  which checks it on the box and at the public hostname.
- **Robots** are kept out: `/robots.txt` disallows everything, files carry
  `X-Robots-Tag: noindex`, and a user agent that names itself a robot gets a
  403 that is not recorded. That includes chat apps' link-preview fetchers, so
  links pasted into Slack, iMessage and the like get no preview.
- `/healthz` and `/robots.txt` are the two paths that cannot be files.

`~/.config/minifiles/config.toml` holds the domain, the bucket and the box;
`config.toml.example` shows its shape, and `MINIFILES_<KEY>` in the
environment overrides any key. `minifiles-server` may only `s3:GetObject` on
the bucket's objects; `minifiles-upload` may get, put, delete and list on the
bucket.

## Setting it up

1. Copy `config.toml.example` to `~/.config/minifiles/config.toml` and fill
   it in.
2. Create IAM users `minifiles-server` and `minifiles-upload`, each with its
   policy above as its only permission, and write their keys to
   `~/.config/minifiles/server.env` and `upload.env` (mode 600) as
   `AWS_ACCESS_KEY_ID=` and `AWS_SECRET_ACCESS_KEY=`.
3. Point an A record for the domain at the box.
4. `bin/provision`. It creates the bucket, installs the service and adds the
   Caddy block, which it does only after DNS resolves. Running it again is
   safe.

After that, `bin/deploy` ships changes to `server/`.
