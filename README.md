# OpenStrength

A Swedish, mobile-first web app for logging strength workouts. Version 0.6.

- Username + 6-digit PIN login (PIN hashed with scrypt, accounts lock for 5 minutes after 5 wrong tries). No self-signup.
- ~870 exercises imported from [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain), with Swedish names and the original name kept.
- Log workouts (exercises, sets with reps and kg), see total volume per workout, browse history.
- Muscle statistics on a body drawing (sets, kg and days since last trained; 7 days, 30 days, all time) and a balance hint on the home screen.
- Rough calorie estimates (effort level × body weight × time). Body weight is saved on a profile page.
- Optional watch data through [Intervals.icu](https://intervals.icu): with a personal API key and athlete ID (saved per user on the profile page, stored in the database, read only), a finished workout can use the active calories of a matching weight training activity instead of the estimate, and the finish page can fill in your latest weight.
- A finished workout can be changed afterwards: start time (the finish time moves with it), sets, exercises, effort, trained minutes, or the whole workout removed. The profile page can fill in your weight from Intervals.icu.
- Exercise list and a page per exercise: muscles on the body drawing, equipment and what you did last time.
- Admin area at `/admin` (desktop-oriented): add users, reset PINs, edit/hide exercises, add custom exercises.
- Light and dark theme. UI language: Swedish.

Not yet included: charts over time.

Stack: TypeScript, Node 24 (runs `.ts` directly, built-in `node:sqlite`), SQLite, no runtime npm dependencies. `esbuild` bundles the browser client.

## Get the files

Everything needed on the server is in the [`deploy/`](deploy) folder. For a short copy-paste guide, see [`deploy/README.md`](deploy/README.md). One command downloads just that folder (it only extracts files, nothing is run):

```sh
mkdir -p ~/openstrength && curl -fsSL https://github.com/lyzio/OpenStrength/archive/refs/heads/main.tar.gz | tar -xz -C ~/openstrength --strip-components=2 OpenStrength-main/deploy
```

You get `openstrength-compose.yaml`, `.env.example` (a hidden file, shown by `ls -a`), `example.Caddyfile` and a short `README.md`. Then:

```sh
cd ~/openstrength
cp .env.example .env
nano .env        # set ADMIN_PASSWORD
```

`.env.example` already sets `SECURE_COOKIES=true`, which is right when the app is served over HTTPS as in the Caddy setup below; set it to `false` for plain http on localhost.

## Run with Podman

```sh
cd ~/openstrength
podman-compose -f openstrength-compose.yaml up -d
```

The app listens on `127.0.0.1:3000`. Data (SQLite file) lives in the named volume `openstrength-data`.
`openstrength-compose.yaml` pulls `ghcr.io/lyzio/openstrength:latest`; to build locally instead, uncomment the `build:` block in it (it needs a full checkout of this repo, not just the `deploy/` folder).

First start: open `/admin`, log in with `ADMIN_PASSWORD`, add a user under *Användare*, then log in on `/` with that user and PIN.

## Deploy behind Caddy (running on the host)

1. Start the app as above.
2. Merge `example.Caddyfile` into your Caddyfile: set your domain, and point `forward_auth` at your Authelia (default in the example: `127.0.0.1:9091`). Then `sudo systemctl reload caddy`.
3. In Authelia, add the domain to its access-control rules so it protects it.
4. Updates: `podman-compose -f openstrength-compose.yaml pull && podman-compose -f openstrength-compose.yaml up -d`.
5. Backup: copy `openstrength.sqlite` from the volume (`podman volume inspect openstrength-data` shows the path), preferably while the container is stopped or with `sqlite3 ... ".backup ..."`.

How the app behaves behind the proxy:

- Caddy ends HTTPS and talks plain http to the app on `127.0.0.1:3000`. Login cookies are `HttpOnly`, `SameSite=Strict` and, with `SECURE_COOKIES=true`, `Secure`.
- The app uses only relative URLs, so it needs no base-URL setting and does not read forwarded headers.
- PIN lockout is per username and the admin lockout is global, so neither depends on the client IP and both work the same behind the proxy.
- The admin area has two layers: Authelia (Caddy, outside the app) and `ADMIN_PASSWORD`.

## Image publishing

`.github/workflows/image.yml` runs typecheck, build and tests, then builds the image from `Containerfile` and pushes it to `ghcr.io/<owner>/openstrength` on pushes to `main` (tags `latest`, `sha-…`) and on `v*` tags. After the first publish, set the package visibility to public in GitHub (Packages settings) if the server should pull without logging in.

## Develop

Requires Node 24.

```sh
npm install
npm run build                # bundle the client into dist/client
ADMIN_PASSWORD=devpassword1 npm start     # http://localhost:3000, data in ./data-local
npm test                     # unit + API tests
npm run typecheck
```

Configuration (environment variables): `ADMIN_PASSWORD` (required), `PORT` (3000), `DATA_DIR` (`./data-local`, `/data` in the container), `SECURE_COOKIES` (`false`).

## Notes

- Swedish exercise names are a first, rough machine-style translation (word by word). Fix poor ones in the admin area.
- Exercise data © free-exercise-db contributors, released into the public domain (Unlicense).
