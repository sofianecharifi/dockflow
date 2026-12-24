# DockFlow: technical reference

## Architecture

```
Browser / Tauri / Capacitor
        │  REST (/api)            WebSocket (socket.io)
        ▼                               ▼
┌──────────────── backend (Node.js, Express 5) ────────────────┐
│ routes → controllers → services     stats push (2 s + events)│
│ HttpError → one error handler            live log streams    │
└───────────────┬──────────────────────────────┬───────────────┘
                ▼                              ▼
        SQLite (better-sqlite3)     Docker Engine API (node:http)
```

The frontend is static HTML/JS served by the backend from `frontend/`.

## Authentication

- `POST /api/auth/login` returns a short-lived **access token** (JWT, 15 min) in the body
  and sets a **refresh token** (random, 7 days) in the `dockflow_refresh_token` httpOnly cookie.
- REST calls send `Authorization: Bearer <access token>`. On a `401` the client calls
  `POST /api/auth/refresh`, which rotates the refresh token (single use) and returns a new
  access token.
- WebSocket clients pass the access token in the handshake (`auth.token`).
- Only a SHA-256 hash of each refresh token is stored. The JWT signing secret is generated
  on first start and stored in the `server_config` table.
- `/login` and `/setup` are limited to 10 requests per 15 minutes per IP.

## REST API

Errors always have the shape `{ "message": "..." }` (messages are in French).

| Method | Path                                | Access | Notes                                     |
| ------ | ----------------------------------- | ------ | ----------------------------------------- |
| GET    | `/api/auth/setup/status`            | public | `{ setupRequired }`                       |
| POST   | `/api/auth/setup`                   | public | `{ email, password, code }`, only once    |
| POST   | `/api/auth/login`                   | public | `{ email, password }` → `{ token }`       |
| POST   | `/api/auth/refresh`                 | cookie | → `{ token }`                             |
| POST   | `/api/auth/logout`                  | cookie |                                           |
| GET    | `/api/auth/me`                      | user   | own profile                               |
| PUT    | `/api/auth/profile`                 | user   | `{ username, email }`                     |
| PUT    | `/api/auth/password`                | user   | `{ currentPassword, newPassword }`, signs out other sessions |
| DELETE | `/api/auth/me`                      | user   | `{ password }`, the last admin cannot be deleted |
| GET    | `/api/users`                        | admin  |                                           |
| POST   | `/api/users`                        | admin  | `{ email, username, password, role }`     |
| PUT    | `/api/users/:id`                    | admin  | same body, empty `password` keeps it      |
| DELETE | `/api/users/:id`                    | admin  | not yourself                              |
| GET    | `/api/containers`                   | user   |                                           |
| GET    | `/api/containers/:id/logs/download` | user   | plain-text attachment                     |
| POST   | `/api/containers/:id/start`         | admin  | `409` if already running                  |
| POST   | `/api/containers/:id/stop`          | admin  | `409` if already stopped                  |
| POST   | `/api/containers/:id/restart`       | admin  |                                           |
| POST   | `/api/containers/:id/pull`          | admin  | pull image and recreate, see below        |
| DELETE | `/api/containers/:id`               | admin  | `409` if running                          |

`:id` must be a Docker id or name (`[a-zA-Z0-9][a-zA-Z0-9_.-]*`). Anything else is
rejected with `400`, because Docker client libraries put it in the URL path unescaped.

### Pull & recreate

1. Pull `Config.Image` (refused for untagged images, `--rm` containers and DockFlow's own container).
2. Stop the container and rename it `<name>-old-<timestamp>`.
3. Create the new container with the same config, host config, volumes (anonymous ones
   included) and networks, then start it and check it for 5 seconds.
4. Remove the old container. If step 3 fails, or the new container crashes within those
   5 seconds, it is removed and the old one is renamed back and restarted.

## WebSocket events

| Direction | Event              | Payload                                                         |
| --------- | ------------------ | --------------------------------------------------------------- |
| server →  | `system-stats`     | `{ hostname, cpu, cpuModel, ram, usedRam, totalRam }` (%, bytes) |
| server →  | `containers-stats` | containers with `sizeRw`, `sizeRootFs`, `ramUsage`, `ramLimit`  |
| → server  | `request-logs`     | container id: follow its logs (last 100 lines first)            |
| → server  | `stop-logs`        | stop following                                                  |
| server →  | `container-logs`   | `{ type: 'stdout' \| 'stderr', text }`                          |

Stats are pushed every 2 s while at least one client is connected, and at once when a client
connects or Docker reports a container change (`/events`). The dashboard disconnects while its
tab is hidden, so an unwatched DockFlow makes no Docker calls.

Listing containers is the expensive Docker call (about 70 ms of dockerd and containerd CPU on
Docker 29, against under 1 ms per stats call), so the list is cached: Docker events invalidate
it, and it is refreshed at least every 10 s for the status text. Disk sizes are refreshed every
60 s.

The backend talks to the Docker Engine API directly with `node:http` (`src/lib/docker.js`)
rather than through an SDK.

## Database

- `users`: `id`, `email` (unique), `username`, `password` (bcrypt), `role` (`admin` | `user`),
  `created_at`, `updated_at`
- `refresh_tokens`: `id`, `user_id` (cascade delete), `token_hash`, `expires_at`, `created_at`
- `server_config`: `key`, `value` (holds `jwt_secret`)

## Backend layout

See [CONTRIBUTING.md](CONTRIBUTING.md).
