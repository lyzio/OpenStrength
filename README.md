# OpenStrength

A Swedish, mobile-first web app for logging strength workouts. Version 0.1.

- Username + 6-digit PIN login (PIN hashed with scrypt, accounts lock for 5 minutes after 5 wrong tries). No self-signup.
- ~870 exercises imported from [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain), with Swedish names and the original name kept.
- Log workouts (exercises, sets with reps and kg), see total volume per workout, browse history.
- Admin area at `/admin` (desktop-oriented): add users, reset PINs, edit/hide exercises, add custom exercises.
- Light and dark theme. UI language: Swedish.

Not in 0.1: muscle zone statistics, calorie estimates, charts over time.

Stack: TypeScript, Node 24 (runs `.ts` directly, built-in `node:sqlite`), SQLite, no runtime npm dependencies. `esbuild` bundles the browser client.

## Run with Podman (recommended)

```sh
cp .env.example .env
$EDITOR .env                 # set ADMIN_PASSWORD
podman-compose -f openstrength-compose.yaml up -d
```

The app listens on `127.0.0.1:3000`. Data (SQLite file) lives in the named volume `openstrength-data`.
`openstrength-compose.yaml` pulls `ghcr.io/lyzio/openstrength:latest`; to build locally instead, uncomment the `build:` block in `openstrength-compose.yaml`.

First start: open `/admin`, log in with `ADMIN_PASSWORD`, add a user under *Användare*, then log in on `/` with that user and PIN.

## Deploy on Kronos behind Caddy

1. Copy `openstrength-compose.yaml` and your `.env` (with `SECURE_COOKIES=true`) to the server and run `podman-compose -f openstrength-compose.yaml up -d`.
2. Caddy example:

   ```caddy
   training.example.com {
       # Authelia protects the admin area (path-based rule in your Authelia setup)
       @admin path /admin* /api/admin/*
       forward_auth @admin authelia:9091 {
           uri /api/authz/forward-auth
           copy_headers Remote-User Remote-Groups Remote-Email Remote-Name
       }
       reverse_proxy 127.0.0.1:3000
   }
   ```

   The admin area has two layers: Authelia (outside the app) and the `ADMIN_PASSWORD` from `.env`.
   Adjust the Authelia forward-auth snippet to match your existing setup.
3. Updates: `podman-compose -f openstrength-compose.yaml pull && podman-compose -f openstrength-compose.yaml up -d`.
4. Backup: copy `openstrength.sqlite` from the volume (`podman volume inspect openstrength-data` shows the path), preferably while the container is stopped or with `sqlite3 ... ".backup ..."`.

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
