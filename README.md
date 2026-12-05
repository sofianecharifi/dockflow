# DockFlow

A small web dashboard to manage the Docker containers of one host:

- see their state and memory use, grouped by Docker Compose project;
- start / stop / restart / remove them, and pull a new image and recreate them, with a badge
  when the registry publishes a newer image;
- read their logs live, search them, or show only errors or warnings;
- open a shell in a running container (admins);
- follow host CPU, memory and disk over the last 2 minutes or 24 hours;
- see what Docker stores on disk and clean up unused images, volumes and build cache;
- read a journal of who did what;
- compare the CPU, memory and disk of containers over the last hour, day or week.

It runs as a single container next to the Docker socket. The same UI is available in a
browser, as a desktop app (Tauri) and as an Android app (Capacitor). The Android APK is on the [Releases](../../releases) page.

## Quick start

```bash
docker compose up -d
```

Open `http://<host>:3000`. On first launch you create the administrator account, with the setup
code DockFlow prints in its logs until that account exists:

```bash
docker compose logs dockflow | grep "Setup code"
```

The SQLite database (users, sessions, signing secret, a month of journal, 24 hours of host metrics) lives
in `./backend/db`.

Update checks ask the registry for the current digest of each image every 6 hours, with the
Docker daemon's own credentials. They never pull: pulling stays a deliberate action.

### Image tags

Every push to `main` publishes `ghcr.io/sofianecharifi/dockflow` twice, once the build finishes
(about 30 s to 2 min after the merge; see the "Build and Publish Docker Image" workflow):

- `latest`: the newest build, for Watchtower or `docker compose pull`;
- `sha-<commit>` (e.g. `sha-8c09c7b`): that exact build, to pin a version or roll back.

The account page shows the commit and build date of the running image.

## Configuration

All settings are optional environment variables.

| Variable        | Default                  | Purpose                                                        |
| --------------- | ------------------------ | -------------------------------------------------------------- |
| `PORT`          | `3000`                   | HTTP port                                                      |
| `DB_PATH`       | `backend/db/database.db` | SQLite file (`:memory:` for tests)                             |
| `COOKIE_SECURE` | `false`                  | Force the `Secure` cookie flag (automatic for HTTPS requests)  |
| `TRUST_PROXY`   | `false`                  | `true`, a hop count or proxy IPs when behind a reverse proxy   |
| `CORS_ORIGINS`  | (none)                   | Extra allowed origins, comma-separated (desktop/mobile origins are built in) |
| `DOCKER_SOCKET_PATH` | `/var/run/docker.sock` | Docker API socket (rootless Docker, Podman)               |
| `TERMINAL_ENABLED` | `true`                | `false` removes the in-browser shell entirely                  |

## HTTPS

Over plain HTTP the password, the session and every terminal keystroke cross the network in
clear, and DockFlow shows a warning banner. Put it behind a reverse proxy that handles HTTPS,
for example [Caddy](https://caddyserver.com), which fetches the certificate by itself:

```
# Caddyfile
dockflow.example.com {
    reverse_proxy dockflow_app:3000
}
```

Then set `TRUST_PROXY: "true"` so DockFlow sees that requests arrived over HTTPS: the session
cookie gets the `Secure` flag and browsers are told to always use HTTPS (HSTS). Stop
publishing port 3000 to the outside once the proxy is in place.

## Roles

- **admin**: everything, including container actions, shells, cleanups and user management.
- **user**: read-only: container list, stats, logs, storage and the journal.

## Security

Access to the Docker socket is equivalent to root on the host. Only expose DockFlow on a
trusted network or behind HTTPS, and keep the number of admin accounts small.

- Rights are read from the database on every request: a deleted or demoted user loses access
  at once, and their open connections (logs, terminals) are cut.
- A new password signs the account out of every other session. The account page lists the
  signed-in devices, and signs out one or all of the others at once.
- Five wrong passwords lock an account for 15 minutes, whatever the IP (on top of 10 attempts
  per IP every 15 minutes). Sign-ins, failures and locks are written to the journal, which keeps
  30 days.
- The setup code stops a stranger who reaches a fresh install first from claiming it.
- Pages carry a strict Content-Security-Policy (only DockFlow's own scripts run, no framing),
  `X-Content-Type-Options`, `Referrer-Policy` and `X-Frame-Options`.
- Opening a terminal asks for the password again (valid 10 minutes); a terminal closes after
  15 minutes without a keystroke, and every shell opened is written to the journal. Set
  `TERMINAL_ENABLED=false` to remove the feature.

## Development

```bash
npm install                 # repo root: Biome + pre-commit hook
npm run lint                # format and lint check, backend and frontend

cd backend
npm install
npm run dev                 # http://localhost:3000, reloads on change
npm test                    # unit + integration (Docker tests skip without a daemon)
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the code conventions and
[TECHNICAL_DOCUMENTATION.md](TECHNICAL_DOCUMENTATION.md) for the API.
