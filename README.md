# Internxt Sync for Synology NAS

Native NAS app that syncs a folder on a Synology NAS with Internxt Drive. The web UI (`app/`) handles login, folder selection and sync mode, and drives the sync engine from the sibling [`@internxt/sync-core`](../sync-core) package. The Synology packaging has not been updated for the new app yet (see "Status" below).

## Architecture

The repo is split in two layers so most of the code can be reused for a future QNAP version:

- **`app/`**: the reusable app (Node.js + TypeScript). An Express server serves the React UI (source in `app/web/`, built into `app/dist/public/`) and a small JSON API, and runs `@internxt/sync-core` in the same process. It has no dependency on Synology or QNAP APIs, so it can be reused as-is for QNAP. See "The app" below.
- **`packaging/synology/`** — Synology-specific packaging metadata (`INFO`, lifecycle scripts, `conf/`, `dsm-ui/` App Config + menu icons, package icons). This is what turns `app/` into an installable `.spk`. A `packaging/qnap/` layer can be added later following the same pattern (QDK/`qpkg.cfg` instead of `INFO`), without touching `app/`.

### Why this split

Synology (`.spk`, built with `spksrc`/`PkgCreate.py`) and QNAP (`.qpkg`, built with QDK/`qbuild`) use different, vendor-specific packaging formats and admin-panel UI frameworks (DSM vs QTS) that are **not** shareable. What *is* shareable is the app itself: a Node.js/TypeScript server with its own web UI (`app/`), reached through the vendor's panel instead of depending on either vendor's native UI widgets. Only the packaging layer (metadata, lifecycle scripts and the small proxy that sits behind the panel's login) differs per vendor.

### How the DSM UI integration works (verified against a real DSM 7.2)

`INFO` sets `dsmuidir="ui"`. DSM creates a symlink `/usr/syno/synoman/webman/3rdparty/InternxtSync -> /var/packages/InternxtSync/target/ui` at install time, and serves that directory directly over its own web server — confirmed by installing the package on a real (virtualized) DSM 7.2 and fetching `http://<nas>:5000/webman/3rdparty/InternxtSync/index.html`, which returned our welcome page at the time. That directory now holds the App Config, the menu icons and the `index.cgi` proxy instead (see "DSM integration").

Things that were wrong on the first few attempts and are now fixed (see "Testing against a real DSM" below for how this was found):

- `conf/privilege` isn't free-form JSON. The only confirmed working shape is `{"defaults": {"run-as": "package"}}` — any other key (we originally guessed `defaultrunasusr`) makes the install fail with error 319 ("invalid package privilege content").
- `install_dep_packages="Node.js_v20"` made install fail with error 268 ("dependent packages are not ready") the first time, not because the name was wrong, but because Node.js wasn't installed on the test DSM yet at that point. We wrongly assumed the name was bad and dropped the dependency instead of just installing Node first. Once `Node.js_v20` was actually installed and we re-added the same `install_dep_packages` value, it worked. Lesson: this error means "the dependency isn't satisfied right now", not "this dependency name is invalid", so don't drop a declared dependency on that error alone. (Later moved to `Node.js_v22`, see below.)
- `WIZARD_UIFILES/install_uifile` is optional, and our guessed schema made install fail with error 276 ("failed to load install wizard"). Removed rather than guessing further; add it back with the real schema if a custom install step is ever needed.
- The outer `.spk` being a **plain, uncompressed tar** (no official source confirmed this, only community consensus) is now empirically confirmed: `synopkg install` accepted it as built.

### Making Package Center's "Open" button work (confirmed against the real DSM developer guide)

`dsmuidir` alone only gets you a static page reachable by URL — Package Center's app icon and its "Open" button come from a separate mechanism, confirmed from `help.synology.com/developer-guide/integrate_dsm/{desktopapp,config}.html`:

- `INFO` needs `dsmappname="com.internxt.sync"` — the id of the app entry that opens when "Open" is clicked.
- `ui/config` (inside `dsmuidir`) declares that app under a top-level `.url` key:
  ```json
  { ".url": { "com.internxt.sync": {
    "type": "url", "title": "Internxt Sync", "desc": "...",
    "icon": "images/app_{0}.png",
    "url": "3rdparty/InternxtSync/index.html",
    "allUsers": true
  } } }
  ```
  `url` can be a relative path under DSM's `webman/` root — we point it at our own already-confirmed-working static page instead of an absolute `http://host:port` address, so "Open" works without needing the Express server (or Node) running at all.
- `icon` needs actual files at `images/app_16.png`, `app_24.png`, `app_32.png`, `app_48.png`, `app_64.png`, `app_72.png`, `app_256.png` (the `{0}` placeholder). These live in `packaging/synology/dsm-ui/images/` (currently placeholders, same as the package icons) and get merged into `ui/` at build time.

### Process management

Neither DSM nor QTS automatically supervises arbitrary processes. Their package frameworks provide the on/off toggle and boot-time start, but delegate to the package's own `start-stop-status` script (Synology) / service program (QNAP) to track whether the process is alive. Synology's `spksrc` toolkit ships a common `start-stop-status` template with pidfile handling already implemented, which would be the better long-term choice — but since this iteration doesn't set up the full `spksrc` toolchain, `packaging/synology/scripts/start-stop-status` is currently a small hand-written script with its own pidfile logic. No pm2, no custom fork/detached/lockfile dance like in the `cli` repo — that complexity exists there only because it runs without any OS-level service manager behind it.

Two real bugs were found here by actually running `synopkg start`, not just installing:

1. First version of this script tried to exec `node` unconditionally and made `synopkg start` fail (error 272, which Package Center shows as "needs repair") whenever Node wasn't present. Fixed: it now looks for a Node binary (`command -v node`, falling back to a couple of known install paths) and, if none is found, logs and exits 0 instead of failing.
2. Once Node *was* present (`Node.js_v20`, re-added to `install_dep_packages` — see above, that name was correct all along, it just needs the dependency actually installed) and the script found it, `synopkg start` *still* failed with the same error. Root cause: the pidfile lived at `/var/run/InternxtSync.pid`, but the package runs as its own restricted user (`conf/privilege` → `run-as: package`) which has no write access to `/var/run` (root-owned). Node actually started fine; the script only failed afterwards trying to `echo $! > /var/run/...`, and `synopkg` treated that as a start failure. Fixed by moving the pidfile to `/var/packages/InternxtSync/var/InternxtSync.pid` — the package's own writable data directory (symlinked by DSM to `/volume1/@appdata/InternxtSync`).

After both fixes, `synopkg start InternxtSync` returns `"status":"running","success":true`, `synopkg status` reports `running`, and `curl http://localhost:8080/` (the Express server, not just the static `dsmuidir` page) returns 200 — confirmed end-to-end on the real virtualized DSM. Neither panel auto-restarts a crashed process though — that's a reliability decision for whenever the real sync daemon exists.

**Update: the `Node.js_v20`/`Node.js_v22` vendor dependency above has since been replaced.** The package now bundles its own Node.js runtime (see "Bundled Node runtime" below), so `start-stop-status` no longer searches for a system-installed `node` at all — it calls the bundled binary directly at a fixed path. The history above is kept because the debugging lessons (how `synopkg` reports script failures, the `/var/run` permission trap) still apply.

### Bundled Node runtime

The `.spk` no longer depends on Synology's `Node.js_v22` package. Instead, `packaging/synology/build/build-spk.js` downloads the official Node.js release directly from nodejs.org at build time, verifies its SHA-256 checksum against a value pinned in the script, extracts just the `bin/node` binary (no npm/npx needed, since production `node_modules` ships pre-built in the payload), and bundles it at `app/bin/node` inside the package. `scripts/start-stop-status` runs that binary directly — no `Node.js_v22` package to find or depend on.

Why: installing `Node.js_v22` separately from Package Center was a real extra step for the user, which doesn't match the "install and it just works" bar set by native apps like MEGA/IDrive. Bundling means `install_dep_packages` is gone entirely — the package is fully self-contained.

Trade-offs, stated plainly:
- **Architecture-specific now.** `INFO`'s `arch` changed from `noarch` to `x86_64`, since the bundled binary only runs on that architecture. ARM-based Synology models aren't supported until a second pinned tarball/checksum is added for `linux-arm64` and the build produces an arch-specific `.spk` per target (or a multi-arch one, if Synology's tooling supports that for hand-built packages — not verified yet).
- **Bigger package.** The `.spk` grew from ~650KB to ~46MB (gzip-compressed; the raw bundled binary is ~127MB, Node's official build, not stripped). Accepted cost for not depending on a separately-installed package.
- **Download is cached, not committed.** The Node tarball is fetched into `packaging/synology/build/.node-cache/` (gitignored) and reused across builds as long as its checksum matches; it is never committed to git, since the binary (~45-58MB depending on compression) would sit right at/over GitHub's 100MB-per-file limit once extracted, and vendoring a binary blob in git history is the wrong move anyway versus re-fetching a checksum-pinned release at build time.

## The app

- **Login** is email, password and 2FA code, ported from the CLI's `login-legacy` flow and done by `@internxt/sync-core`. It can't reuse drive-web's SSO like the CLI's default login does, because drive-web only redirects the credentials to `http://127.0.0.1` (`TRUSTED_LOCALHOST_HOSTNAMES` in drive-web), and when the UI is opened from another device that address isn't the NAS. It goes through the CLI login endpoint, so Drive applies the same plan check as for the CLI and rclone.
- **The whole Internxt Drive** syncs with the one NAS folder you pick. The folder picker only browses the NAS volumes (`/volumeN`, or your home directory when running elsewhere).
- **Sync modes:** bidirectional, upload-only (the NAS is the source and nothing is ever deleted from it) and download-only (Drive is the source and nothing is ever deleted from it).
- **State** lives in the data dir (`INTERNXT_DATA_DIR`, default `app/.data/`): encrypted credentials, the sync index and `settings.json`. If sync was running when the app stopped, it resumes on the next start, so it survives NAS reboots.
- **UI:** React 19 + Vite 8 + TypeScript, styled with Tailwind 3 and `@internxt/css-config`, using `@internxt/ui` components, like drive-web. Tailwind stays on v3 because `@internxt/ui` relies on v3 classes (`ring-opacity-*`, `shadow-sm`, `outline-none`) that change or are gone in v4. The login page mirrors drive-web's without sign up. `app/.npmrc` points `@internxt` at the public npm registry, as drive-web does.
- **Translations:** i18next + react-i18next, with one JSON per language in `app/web/src/i18n/locales/` (the same languages as drive-web: English, Spanish, German, French, Italian, Brazilian Portuguese, Russian and Simplified and Traditional Chinese). `en.json` is the base locale: `t()` keys are typed from it, so an unknown key fails `tsc`, and `npm run check:i18n` (part of `npm run build`) fails if another locale misses a key, has an extra one, leaves a text empty or uses different `{{placeholders}}`. On Synology the language follows the DSM user's display language (read from DSM's session data), elsewhere it follows the browser, falling back to English, and `?lng=es` forces one. There is no language picker on purpose, as with DSM's own apps. To add a language, add its JSON and register it in `app/web/src/i18n/index.ts`.
- **Access:** the server only listens on `127.0.0.1`. On Synology, DSM's own web server authenticates the admin and proxies to it (see "DSM integration" below). State-changing API calls must be `application/json`, which a cross-site form can't send.

## Running locally (no packaging)

`@internxt/sync-core` must be checked out next to this repo and built (`npm install && npm run build` in `../sync-core`).

```sh
cd app
cp .env.example .env   # same keys and values as the CLI's .env
npm install
npm run build
npm start
```

Open `http://127.0.0.1:8080`.

To work on the UI with hot reload, run `npm run dev` (the API on port 8080) and `npm run dev:web` (Vite, which proxies `/api` to it) side by side, and open the URL Vite prints.

## DSM integration (verified on DSM 7.2.2)

- **Proxy:** `packaging/synology/dsm-ui/index.cgi` is a CGI that DSM runs for `/webman/3rdparty/InternxtSync/index.cgi/<path>`, using the bundled Node as its interpreter. It forwards to the app on `127.0.0.1:38765`. Package Center's "Open" button points at it, and only admins see the app icon (`allUsers: false`).
- **Who gets in:** the page itself is static and served to anyone. `/api/` requests go through DSM's `authenticate.cgi` and must come from a member of `administrators`.
- **SynoToken:** on DSM 7, `authenticate.cgi` rejects a request that carries only the session cookie. It also needs the session's SynoToken. The page gets it from `/webman/login.cgi` (same origin, session cookie) and sends it as `X-SYNO-TOKEN` on every API call, which also acts as CSRF protection.
- **Error statuses:** DSM's nginx replaces the body of 403, 404, 500, 502 and 503 responses with its own error page, so the proxy sends those as 422 and the JSON error code survives. 400, 401, 402, 409, 415 and 422 pass through untouched.
- **Request bodies:** DSM doesn't close the CGI's stdin after the request body, so the proxy reads exactly `CONTENT_LENGTH` bytes.
- **Shared folder:** `conf/resource` declares a `data-share`, so installing creates an `InternxtSync` shared folder with read/write for the package user and admins. Any other folder needs the `InternxtSync` system internal user added to its permissions. The app checks this when a folder is chosen and explains it in the UI.
- **App data:** the app's data (encrypted credentials, their key, sync index, settings) lives in `/var/packages/InternxtSync/var`, which DSM keeps on uninstall. `scripts/preuninst` removes it on a real uninstall, so uninstalling also logs out. The `InternxtSync` share with the user's files is kept.
- **Build inputs:** the build bundles a real copy of `@internxt/sync-core` (installed with `--install-links`, since the `file:` path doesn't resolve from the payload) and `app/.env` (mode `0600`, owned by the package user after install). It fails if `app/.env` is missing.

## Building the installable `.spk`

```sh
cd packaging/synology/build
npm install
npm run build:spk
```

This builds `app/` (tsc for the server, Vite for the UI), assembles the install payload (production-only `node_modules`, isolated from `app/`'s dev install), packs `package.tgz`, and wraps everything into `packaging/synology/dist/InternxtSync-<version>.spk`. The script is plain Node (using `tar-stream` to set Unix file modes explicitly — e.g. `scripts/start-stop-status` needs `0755`, which Windows' filesystem can't express), so it runs the same way on Windows, macOS or Linux.

This has been verified both structurally (valid outer tar, valid gzip `package.tgz`, correct file modes, `INFO` parses) **and** by actually installing it on a real virtualized DSM 7.2 (see below) — `synopkg install` succeeds and the welcome UI is reachable through DSM's own web server.

## Testing against a real DSM (Docker)

This repo was validated against [`vdsm/virtual-dsm`](https://hub.docker.com/r/vdsm/virtual-dsm), which boots an actual DSM 7.2 inside a QEMU VM under Docker. Requires **KVM**, which Docker Desktop doesn't expose by default on Windows.

### One-time host setup (Windows + Docker Desktop/WSL2)

KVM wasn't available in Docker Desktop's WSL2 VM out of the box here. Fix:

1. Create `%USERPROFILE%\.wslconfig`:
   ```ini
   [wsl2]
   nestedVirtualization=true
   ```
2. `wsl --shutdown`, then restart Docker Desktop.
3. The `kvm` module may still need a manual nudge the first time: `wsl -d docker-desktop -- sh -c "modprobe kvm; modprobe kvm_intel"`, then confirm with `wsl -d docker-desktop -- ls -la /dev/kvm`.
4. Sanity check from a container: `docker run --rm --device=/dev/kvm alpine ls -la /dev/kvm` (on Windows, run this via PowerShell, not Git Bash — Git Bash mangles `/dev/kvm` into a Windows path).

### Boot the virtual DSM

```powershell
docker run -d --name internxt-dsm-test `
  -e "RAM_SIZE=2G" -e "CPU_CORES=2" -e "DISK_SIZE=16G" `
  -p 5000:5000 -p 2222:22 `
  --device=/dev/kvm --device=/dev/net/tun --cap-add NET_ADMIN `
  -v "<repo>\.dsm-test-data:/storage" `
  --stop-timeout 120 `
  docker.io/vdsm/virtual-dsm
```

- Port 5000 is the DSM web UI; port 2222→22 is SSH (not in the Docker Hub example — add it if you want to script installs instead of using Package Center by hand).
- First boot downloads and installs DSM itself (a few minutes) — watch `docker logs -f internxt-dsm-test`.
- Open `http://localhost:5000`, complete the setup wizard (any admin user/password — it's a disposable test VM), then enable SSH in Control Panel → Terminal & SNMP.
- The install state lives in the bind-mounted volume, so stopping/recreating the container (e.g. to add a port mapping) doesn't lose it.

### Install the `.spk` via SSH

The sshd here has no `sftp` subsystem, so upload by piping bytes into `cat` over a plain exec channel instead of using sftp. `synopkg` isn't on the default `PATH` — use the full path `/usr/syno/bin/synopkg`. Useful commands once SSH'd in:

```sh
synopkg="/usr/syno/bin/synopkg"
$synopkg install /tmp/InternxtSync-<version>.spk   # needs sudo
$synopkg status InternxtSync
$synopkg start InternxtSync                         # will fail today, see "Process management"
cat /var/log/synopkg.log                             # install/start history
ls -la /usr/syno/synoman/webman/3rdparty/            # confirms the InternxtSync symlink
```

Then confirm the UI itself: `curl http://localhost:5000/webman/3rdparty/InternxtSync/index.cgi/` should return the app's page, and `.../index.cgi/api/state` should return `dsm-session-required` without a DSM session.

### Tearing down

`docker rm -f internxt-dsm-test` and delete the bind-mounted storage directory. Revert `.wslconfig` if you don't want nested virtualization enabled permanently (it has no real downside, just leaving it documented here for anyone who wants a clean host afterward).

## Roadmap

1. **Sync engine** — being built as its own pure Node.js package, [`@internxt/sync-core`](../sync-core) (sibling repo), not inside `app/`. The reasoning: this engine needs to be reusable by `drive-desktop` (Windows), `drive-desktop-linux` and `cli` too, not just this NAS app, so it lives outside any single platform's repo. `app/` consumes it as a plain `file:` dependency once it's ready. It reuses patterns from `cli`'s `auth.service.ts`/`sdk-manager.service.ts` (auth), `network/upload`/`download.service.ts` (encrypted transfer), and `local-filesystem.service.ts` (local I/O) — none of which exist as a bidirectional sync engine today, only as building blocks.
2. ~~Decide on Node distribution long-term~~ — done: the package bundles its own Node.js runtime at build time instead of depending on a vendor package. See "Bundled Node runtime" above.
3. **Real brand assets** — replace the placeholder icons with the official Internxt logo in the required sizes (256x256, 120x120, 72x72, 32x32, plus the `dsm-ui/images/app_*.png` menu icon set).
4. **QNAP packaging** — add `packaging/qnap/` (QDK, `qpkg.cfg`) reusing `app/` without changes.
5. **ARM support** — add a pinned `linux-arm64` Node tarball/checksum and a second build target, if/when an ARM-based Synology model needs to be supported.
