# minifiles

A handful of files on custom URLs, served out of a private S3 bucket, with a
count of who fetched what and when. No home page: anything that is not a file
is a 404.

## Using it

    bin/put talk.pdf talks/2026.pdf    upload or replace; prints the URL
    bin/rm talks/2026.pdf              stop serving it
    bin/ls                             what is served
    bin/stats                          requests and visitors, per path
    bin/stats talks/2026.pdf           one path by day, and its recent requests

Each script's `--help` is its header comment.

## How it is put together

- **Files** are objects in `example-minifiles` (us-west-2), and the key is the
  URL path. The bucket is private; `bin/put` writes with this Mac's AWS CLI
  credentials, or the profile named in `~/.config/minifiles/upload.env`.
- **The server** is `server/server.mjs`, a systemd service `minifiles` on a
  Lightsail box, on loopback port 8790 behind a Caddy site block that
  handles TLS. It streams each file from S3 with a read-only key.
- **Requests** are rows in SQLite at `~/minifiles-data/hits.db` on the box, next
  to its `env`. Each row has the time, path, status, a salted hash of the IP,
  the Range header, the user agent and the referrer. `bin/stats` reads the
  table over ssh.

`minifiles.conf` holds the domain, the bucket and the box. The one credential,
the box's read-only S3 key, is in `~/.config/minifiles/server.env` and in the
box's `env` file.

## Setting it up

1. Set `DOMAIN` in `minifiles.conf`.
2. In the IAM console, create a user `minifiles-server` with
   `iam/server-policy.json` as its only policy, make an access key for it, and
   write the key to `~/.config/minifiles/server.env` (mode 600) as
   `AWS_ACCESS_KEY_ID=` and `AWS_SECRET_ACCESS_KEY=`.
3. At the registrar, add an A record for the domain pointing to `203.0.113.10`.
4. `bin/provision`. It creates the bucket, installs the service and adds the
   Caddy block, which it does only after DNS resolves. Running it again is safe.

After that, `bin/deploy` ships changes to `server/`.
