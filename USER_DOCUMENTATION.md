# DockFlow: user guide

## First launch

Open DockFlow and create the administrator account (email and a password of at least
8 characters). This screen only appears while no account exists.

## Dashboard

- **Host**: CPU and RAM usage of the machine, refreshed every 2 seconds. Container changes
  (started, stopped, created, removed) show up immediately, even when made from the command line.
- **Containers**: every container on the host with its state, image and memory use.
  - **Filters**: all, running, stopped, update available or unhealthy, combined with the search.
  - **Sort**: running first, by name or by memory, within each Compose project.
  - **Favourites**: the star pins a container in a "Favoris" group at the top (kept on this device).
  - **Compact view** (desktop): smaller rows.
- **Tab title**: `(2 ⚠)` and a red dot on the tab icon while containers are failing.
- **Offline**: when the server cannot be reached, a banner says so and the last data stays
  on screen, greyed out, until the connection comes back.
- **Keyboard** (desktop): `j`/`k` move between containers, `Enter` opens one, `l` its logs,
  `r` restarts it, `x` selects it, `/` searches, `?` lists the shortcuts.
- **Phone**: pull down at the top of a page to refresh it; swipe a container to the left
  for quick actions (admins).

## Container actions (admins)

- **Start / Stop / Restart**
- **Pull l'image & Recréer**: pulls the newest version of the container's image and recreates the container
  with the same settings and volumes. If anything fails, or the new container crashes within
  5 seconds, the previous container is put back.
- **Delete**: removes a stopped container. Running containers must be stopped first.
- **Several at once**: tick containers (on a phone, tap "Sélectionner" first) and start, stop
  or restart them together from the bar at the bottom.
- **Whole Compose project**: the "⋯" button on a project header offers "Démarrer tout",
  "Redémarrer tout", "Arrêter tout" and "Mettre à jour" (pulls and recreates, one by one, the
  containers that have an update). Containers start in `depends_on` order and stop in reverse;
  DockFlow's own container is never stopped. A toast sums up what worked and what failed.

## Resources

CPU, memory and disk of each container over the last hour, 24 hours or 7 days, on three
charts that share a time axis. Pick up to 8 containers to compare. Drag across a chart to
zoom (double-click or "Réinitialiser le zoom" to go back), and export the data as CSV or the
charts as a PNG image (not in the mobile app).

## Volume backups (admins)

On the Stockage page, "Sauvegarder" on a volume writes a `<volume>-YYYYMMDD-HHmmss.tar.gz`
archive into a folder **on the Docker server** (default `/var/backups/dockflow`, then the last
folder used). DockFlow runs a short-lived `busybox` container for this, so the folder is a path
on the host, not inside DockFlow's container; Docker creates it if missing. System folders
(`/etc`, `/usr`, `/proc`…) are refused. A volume that a running container writes to may give an
inconsistent archive: stop those containers first for a reliable copy.

The dialog has a folder browser: click through the server's folders or the path above the list,
type a path with the pencil, or add "Nouveau dossier" (created at backup time). Each folder also
lists the `.tar.gz` archives already in it, newest first. Browsing mounts the host's root
read-only in a `busybox` container; symbolic links are not shown and system folders cannot be
opened.

To restore an archive into a volume (existing files are overwritten):

```sh
docker run --rm -v vol:/data -v /path:/backup alpine tar xzf /backup/file -C /data
```

## Logs

Open a container to follow its logs live (standard output and errors), or download them as
a text file.

- **Search**: matches are highlighted; Enter and Shift+Enter (or the arrows) move between them,
  Escape clears the search.
- **Level**: show all lines, errors only or warnings only. Error lines are tinted red, warnings
  amber; a line on standard error without a level counts as an error.
- **Following**: scrolling up pauses it; the "new lines" button returns to the end and resumes.
- **Display**: line wrapping and text size are remembered on each device.

## Discord alerts

The **Alertes** page sends a message to a Discord channel when something goes wrong. In Discord,
open the channel settings › Intégrations › Webhooks › Nouveau webhook, copy its URL, paste it
on the page, turn on "Envoyer les alertes" and save. "Envoyer un message de test" checks the URL.

Events, each with its own switch:

- **Arrêt inattendu**: a container exits with an error code or is killed for lack of memory.
  A stop asked for (DockFlow, `docker stop`, `docker compose down`) does not alert.
- **Boucle de redémarrage**: a container stops 3 times within 5 minutes.
- **Contrôle de santé en échec**: a container's healthcheck turns unhealthy.
- **Processeur ou mémoire élevés**: the host or a container stays above the CPU or memory
  threshold (in %, a container's memory as a share of the host's) for the chosen number of
  minutes. One alert when it starts, not one a minute.
- **Mise à jour d'image**: a newer image is published for a container (checked every 6 hours).

The same alert for the same container is sent at most once every 10 minutes. Only admins can
change these settings; other accounts see them read-only, without the webhook URL. Changes
appear in the journal.

## Account and users

- **Account**: change your name, email or password. Changing the password signs out your
  other devices.
- **Session**: a device stays signed in for 7 days after its last use, new tabs included. On a
  shared computer, sign out from the account menu.
- **Display**: theme (system, light or dark) and, in dark, a pure black background.
- **Users** (admins): create accounts with the `admin` or `user` role. Users can see
  everything but cannot change containers or accounts.

## Apps

The same interface runs in a browser, as a desktop app and as a mobile app. In the apps,
enter the address of your DockFlow server on the first screen.
