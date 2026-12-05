# DockFlow: user guide

## First launch

Open DockFlow and create the administrator account (email and a password of at least
8 characters). This screen only appears while no account exists.

## Dashboard

- **Host**: CPU and RAM usage of the machine, refreshed every 2 seconds. Container changes
  (started, stopped, created, removed) show up immediately, even when made from the command line.
- **Containers**: every container on the host with its state, image and memory use.
  Use the filters to show only running or stopped containers.

## Container actions (admins)

- **Start / Stop / Restart**
- **Pull l'image & Recréer**: pulls the newest version of the container's image and recreates the container
  with the same settings. If anything fails, the previous container is put back.
- **Delete**: removes a stopped container. Running containers must be stopped first.

## Logs

Open a container to follow its logs live (standard output and errors), or download them as
a text file.

- **Search**: matches are highlighted; Enter and Shift+Enter (or the arrows) move between them,
  Escape clears the search.
- **Level**: show all lines, errors only or warnings only. Error lines are tinted red, warnings
  amber; a line on standard error without a level counts as an error.
- **Following**: scrolling up pauses it; the "new lines" button returns to the end and resumes.
- **Display**: line wrapping and text size are remembered on each device.

## Account and users

- **Account**: change your name, email or password. Changing the password signs out your
  other devices.
- **Users** (admins): create accounts with the `admin` or `user` role. Users can see
  everything but cannot change containers or accounts.

## Apps

The same interface runs in a browser, as a desktop app and as a mobile app. In the apps,
enter the address of your DockFlow server on the first screen.
