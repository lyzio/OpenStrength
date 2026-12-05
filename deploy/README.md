# OpenStrength deploy files

1. `cp .env.example .env` and set `ADMIN_PASSWORD` in `.env`.
2. Start: `podman-compose -f openstrength-compose.yaml up -d` (app on `127.0.0.1:3000`).
3. Caddy on the host: merge `example.Caddyfile` into your Caddyfile (set your domain and the Authelia address), then `sudo systemctl reload caddy`.
4. Open `https://<your domain>/admin`, log in, and add a user. Then log in on `/` with that user's PIN.
5. Update: `podman-compose -f openstrength-compose.yaml pull && podman-compose -f openstrength-compose.yaml up -d`.

Full details are in the main [README](../README.md).
