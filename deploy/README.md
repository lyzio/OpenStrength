# OpenStrength setup

You need Podman, podman-compose, Caddy and Authelia on the server. Run the steps in order.

## 1. Download

```sh
mkdir -p ~/openstrength && curl -fsSL https://github.com/lyzio/OpenStrength/archive/refs/heads/main.tar.gz | tar -xz -C ~/openstrength --strip-components=2 OpenStrength-main/deploy
cd ~/openstrength
```

## 2. Set the admin password

```sh
cp -n .env.example .env
nano .env
```

Change `ADMIN_PASSWORD` (at least 8 characters). Save with Ctrl+O, Enter, then Ctrl+X.

## 3. Add to Caddy

```sh
nano example.Caddyfile
```

Change the two values marked `CHANGE`: your domain and your Authelia address.
Then copy the whole block to the end of your Caddyfile (often `/etc/caddy/Caddyfile`):

```sh
cat example.Caddyfile | sudo tee -a /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

Run the first line only once, otherwise the block is added twice. Reload only if the check passes.
In Authelia, add your domain to the access-control rules.

## 4. Start

```sh
podman-compose -f openstrength-compose.yaml up -d
```

Open `https://<your domain>/admin`, log in with the admin password and add a user.
Then log in on `https://<your domain>/` with that user and PIN.

## Update

```sh
cd ~/openstrength
podman-compose -f openstrength-compose.yaml pull && podman-compose -f openstrength-compose.yaml up -d
```

Your data and your `.env` are kept. The browser may show the old look for up to an hour.

More (in Swedish): the [setup guide](https://lyzio.github.io/OpenStrength/installation.html), including Caddy running in a container, the user guide and the admin guide, all on [the project site](https://lyzio.github.io/OpenStrength/). The [main README](https://github.com/lyzio/OpenStrength#readme) has the overview.
