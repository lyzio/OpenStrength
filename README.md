# OpenStrength

A mobile-first web app for logging strength workouts, in Swedish and English. Version 0.15. Fonts: Spectral and IBM Plex Sans (SIL Open Font License, see `src/client/fonts/OFL.txt`).

- Username + 6-digit PIN login (PIN hashed with scrypt, accounts lock for 5 minutes after 5 wrong tries). No self-signup.
- ~870 exercises imported from [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain), with Swedish names and the original name kept.
- Log workouts (exercises, sets with reps and kg), see total volume per workout, browse history.
- Muscle statistics on a body drawing (sets, kg and days since last trained; 7 days, 30 days, all time) and a balance hint on the home screen.
- Rough calorie estimates (effort level × body weight × time). Body weight is saved on a profile page.
- Optional watch data through [Intervals.icu](https://intervals.icu): with a personal API key and athlete ID (saved per user on the profile page, stored in the database, read only), a finished workout can use the active calories of a matching weight training activity instead of the estimate, and the finish page can fill in your latest weight.
- Heart rate from the same watch activity (average, max and time in each used zone) is shown on the finished workout. The finish page can suggest an effort level from the time spent in zone 2 or above; it is only a suggestion and is never applied by itself.
- A warm-up per workout (type, length, start time, can be skipped) with its own watch activity, effort and calories; the time setting for matching watch activities is on the profile page (1 to 60 minutes, default 10).
- A finished workout can be changed afterwards: start time (the finish time moves with it), sets, exercises, effort, trained minutes, or the whole workout removed. The profile page can fill in your weight from Intervals.icu.
- Favorite exercises (a star) and the most used exercises of the last 90 days at the top of the exercise picker.
- While logging a set: what you did last time, an estimated max (NASM formula, best set of 10 reps or fewer in the last 90 days), and a recommended weight at a target percent of that max (default 75 %, changeable per exercise). It is an estimate, never a tested one-rep max.
- Reps in reserve: after each set the app can ask how many reps were left (it can be skipped or switched off on the profile page). The answers suggest an effort level on the finish page, next to the heart rate suggestion; you still choose.
- Planned workouts: set one up in advance (optional date, warm-up, exercises, sets with kg or percent of the estimated max) and start it later.
- Training goals per exercise (suggested percent, reps and rest time) and a rest timer that starts after every set (after the reps-left question, when that is on).
- A warm-up stopwatch, a guided max strength test (one rep or 3 to 10 reps), and Swedish exercise names and instructions (`data/translations-sv.json`).
- Training minutes for other programs (0.14): each user can make a personal key on the profile page and let other programs read the minutes trained per day (strength, warm-up and total) from `/api/v1/minutes`. Read only, finished workouts only, days in Swedish time, at most 31 days per call. An optional call limit per key is set with `API_LIMIT_PER_HOUR`.
- The back gesture on the phone goes one step back in the app instead of closing it (0.14).
- Exercise list and a page per exercise: muscles on the body drawing, equipment and what you did last time.
- Admin area at `/admin` (desktop-oriented): add users, reset PINs, edit/hide exercises, add custom exercises.
- Light and dark theme. UI language: English or Swedish (0.15), chosen on the profile page and saved on the account; new and existing accounts start in English. The admin page is Swedish for now.

Not yet included: charts over time.

Stack: TypeScript, Node 24 (runs `.ts` directly, built-in `node:sqlite`), SQLite, no runtime npm dependencies. `esbuild` bundles the browser client.

## Guides

The setup guide, the user guide and the admin guide are on the project site, in Swedish and English (a language link is at the top of every page):

**https://lyzio.github.io/OpenStrength/**

- **Installation**: run it on your own server with Podman, with Caddy either directly on the host or in a container, and optionally Authelia in front of the admin area.
- **User guide** and **admin guide**.

A short English copy-paste setup is in [`deploy/README.md`](deploy/README.md). Everything needed on the server is in the [`deploy/`](deploy) folder: `openstrength-compose.yaml` (pulls `ghcr.io/lyzio/openstrength:latest`), `.env.example` and `example.Caddyfile`. The site is built from the [`site/`](site) folder by `.github/workflows/pages.yml`.

## Image publishing

`.github/workflows/image.yml` runs typecheck, build and tests, then builds the image from `Containerfile` and pushes it to `ghcr.io/<owner>/openstrength` on pushes to `main` (tags `latest`, `sha-…`) and on `v*` tags. After the first publish, set the package visibility to public in GitHub (Packages settings) if the server should pull without logging in.

## Site publishing

`.github/workflows/pages.yml` publishes the folder `site/` to GitHub Pages on pushes to `main` that change it. One-time setting in the repository: Settings, Pages, Source: GitHub Actions. The pages are plain HTML, there is no build step.

## Develop

Requires Node 24.

```sh
npm install
npm run build                # bundle the client into dist/client
ADMIN_PASSWORD=devpassword1 npm start     # http://localhost:3000, data in ./data-local
npm test                     # unit + API tests
npm run typecheck
```

Configuration (environment variables): `ADMIN_PASSWORD` (required), `PORT` (3000), `DATA_DIR` (`./data-local`, `/data` in the container), `SECURE_COOKIES` (`false`), `SOURCE_URL` (where the source code of the running version is offered; defaults to this repository, see Licence), `API_LIMIT_PER_HOUR` (most calls per hour for one training-minutes key; `0` = no limit, which is the default).

## Notes

- Swedish exercise names are a first, rough machine-style translation (word by word). Fix poor ones in the admin area.
- Exercise data © free-exercise-db contributors, released into the public domain (Unlicense).

## Licence

Copyright (C) 2026 OpenStrength contributors.

OpenStrength is free software under the GNU Affero General Public License, version 3 or (at your option) any later version (AGPL-3.0-or-later). See [`LICENSE`](LICENSE). In short: you may use, change and share it, and if you run a changed version for other people over a network, those people must be able to get the source code of that version. The app shows a "Källkod" link on the profile page for this; set `SOURCE_URL` to where your changed source is offered. This is a summary, not legal advice: the licence text decides.
