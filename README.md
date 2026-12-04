# DockFlow

A small web dashboard to manage the Docker containers of one host: see their state and
memory use, start / stop / restart / remove them, pull a new image and recreate them,
and read their logs live.

It runs as a single container next to the Docker socket. The same UI is available in a
browser, as a desktop app (Tauri) and as an Android app (Capacitor). The Android APK is on the [Releases](../../releases) page.

## Quick start

```bash
docker compose up -d
```

Open `http://<host>:3000`. On first launch you create the administrator account.

The SQLite database (users, sessions, signing secret) lives in `./backend/db`.

## Configuration

All settings are optional environment variables.

| Variable        | Default                  | Purpose                                                        |
| --------------- | ------------------------ | -------------------------------------------------------------- |
| `PORT`          | `3000`                   | HTTP port                                                      |
| `DB_PATH`       | `backend/db/database.db` | SQLite file (`:memory:` for tests)                             |
| `COOKIE_SECURE` | `false`                  | Set to `true` when DockFlow is served over HTTPS               |
| `TRUST_PROXY`   | `false`                  | `true`, a hop count or proxy IPs when behind a reverse proxy   |
| `CORS_ORIGINS`  | (none)                   | Extra allowed origins, comma-separated (desktop/mobile origins are built in) |
| `DOCKER_SOCKET_PATH` | `/var/run/docker.sock` | Docker API socket (rootless Docker, Podman)               |

## Roles

- **admin**: everything, including container actions and user management.
- **user**: read-only: container list, stats and logs.

## Security

Access to the Docker socket is equivalent to root on the host. Only expose DockFlow on a
trusted network or behind HTTPS, and keep the number of admin accounts small.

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
