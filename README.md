# Canopy

A calm, local-first task manager, simple calendar, custom checklist organizer, and Pomodoro timer written in [Blood](https://github.com/anomalyco/blood) (`anomalyco/blood`), backed by **Obsidian-compatible Markdown** and synced to **GitHub** via your local `git` CLI.

Built with a native Blood HTTP server and a dependency-free HTML/CSS/JS frontend — no Node build step, no database, and no emojis.

## Features

- **Calendar & Weekly Schedule** — Events-only Month and Weekly views with a Selected Day schedule pane, recurring events, weekly-only class scope, 12 muted nature colours, and optional **built-in two-way Google Calendar API v3 sync** (supports both free Google Cloud Service Account JSON and OAuth2 refresh tokens).
- **Daily Notes (`Obsidian-Git` linked)** — Write and preview daily notes (`Daily/YYYY-MM-DD.md`) directly inside a separate linked Obsidian Git repository (or Canopy's vault), with `[[wikilink]]` resolution, clickable linked-note reader modal, vault-wide backlinks, one-click `Insert schedule`, live file-watch reload, and independent Obsidian Git `Sync` / `Pull`.
- **Tasks** (`tasks.md`) — Actionable to-dos with `All / Today / Upcoming / Completed` views, due dates and times, priorities (`low`, `medium`, `high`, `urgent`), `#tags`, recurrence (`daily`, `weekdays`, `weekly`, `biweekly`, `monthly`, `yearly`), subtasks, notes, and Timer links.
- **Custom Lists** (`lists/<slug>.md`) — Uncluttered checklists (groceries, packing, reading, ideas) kept completely separate from Tasks, Calendar, and Timer. Supports optional descriptions, item notes, inline editing, `Clear checked`, and direct delete confirmation.
- **Timer** (`pomodoro/sessions.md`) — Shared server-side focus, short break, and long break timer synced live across all open devices via SSE (using wall-clock timestamps so backgrounded mobile tabs never drift), with a circular progress ring, optional task linking, customizable durations, auto-start breaks, optional audio chime, and logged session history.
- **Live Instant Reload & Multi-Device Sync** — Uses Blood's native `watch` package and `http` Server-Sent Events (`/api/events/stream`) to push external Obsidian or `git pull` Markdown edits and UI mutations to every connected Mac, iPad, and phone immediately without manual refreshes.
- **Git Sync (Obsidian Git style)** — Stages, commits, pulls (`--rebase --autostash`), and pushes using your local `git` credentials. Supports either a dedicated vault repo or a single subfolder inside an existing Obsidian Git repository. Auto-sync defaults to `0` (manual).
- **Responsive Across Devices** — Collapsible sidebar on desktop, swipeable drawer on iPad and phone, bottom tab bar on phone, `16px` mobile inputs to avoid iOS Safari auto-zoom, and 6 nature themes (`Forest`, `Coastal`, `Desert`, `Alpine`, `Meadow`, `Dusk`) in Light / Dark / System modes.

## Vault Layout

Your data lives in a separate Git repository (for example `canopy/vault/`, ignored by this repo's `.gitignore`):

```text
vault/
├── tasks.md              # Actionable tasks using Dataview inline fields
├── lists/
│   └── <slug>.md         # Simple custom checklists
├── events/
│   └── <id>.md           # Calendar events with YAML frontmatter
└── pomodoro/
    └── sessions.md       # Timer preferences and focus session log
```

Tasks are written in clean, emoji-free Obsidian Markdown:

```markdown
- [ ] Weekly planning [priority:: high] [due:: 2027-01-04] [repeat:: weekly] #planning
  - [ ] Review calendar
  > Notes are stored as indented blockquotes.
```

## Quick Start

### Prerequisites

- **Blood** toolchain (`0.0.28+`)
  - macOS / Linux: `curl -fsSL https://blood-lang.org/install.sh | sh`
  - Windows (experimental in Blood `0.x`): download the Windows archive or run `install.ps1` from [anomalyco/blood releases](https://github.com/anomalyco/blood/releases)
- **Clang 16+** (Xcode Command Line Tools on macOS; `clang` + `lld` on Linux; Clang 16+, `lld-link`, MSVC Build Tools & Windows SDK on Windows)
- **`git`** configured with your GitHub SSH key or credential helper

### Run Locally

**macOS & Linux:**

```sh
./run.sh
```

**Windows (PowerShell):**

```powershell
powershell -ExecutionPolicy Bypass -File .\run.ps1
```

The launcher script builds `./canopy` (or `.\canopy.exe` on Windows) automatically if missing — pass `--rebuild` (`-Rebuild` on Windows) to force a rebuild — and starts the server at **http://127.0.0.1:8080**.

On first launch, open **Settings** in the sidebar to set your vault repository path, optional subfolder, GitHub `origin` remote URL, and auto-sync interval.

### CLI Flags & Environment Variables

| Flag | Env Var | Default | Description |
| --- | --- | --- | --- |
| `--port <N>` | `CANOPY_PORT` | `8080` | HTTP listen port |
| `--repo <PATH>` | `CANOPY_REPO` | `./vault` | Local Git vault directory |
| `--subfolder <DIR>` | `CANOPY_SUBFOLDER` | `""` | Subfolder inside an existing Git/Obsidian repo |
| `--lan` | `CANOPY_LAN` | `false` | Bind `0.0.0.0` instead of `127.0.0.1` |
| — | `CANOPY_WEB_DIR` | `./web` | Path to static web assets |
| — | `CANOPY_CONFIG` | `./.canopy-config.json` | Runtime config file path |

Example:

```sh
./run.sh --port 8080 --repo ~/Obsidian/MyVault --subfolder Canopy
```

### Access from Phone & iPad via Tailscale

Keep Canopy bound to localhost and proxy it securely over your tailnet with HTTPS:

```sh
tailscale serve --bg http://127.0.0.1:8080
```

Then open `https://<your-machine>.<tailnet>.ts.net/` on your iPhone or iPad and optionally use **Share → Add to Home Screen**.

### Run in the Background

- **macOS (LaunchAgent):**

  ```sh
  launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.canopy.server.plist
  launchctl kickstart -k "gui/$(id -u)/com.canopy.server"
  ```

- **Linux (`systemd --user`):**

  Create `~/.config/systemd/user/canopy.service`:

  ```ini
  [Unit]
  Description=Canopy Task & Calendar Server
  After=network-online.target

  [Service]
  WorkingDirectory=%h/canopy
  ExecStart=%h/canopy/canopy --port 8080
  Restart=on-failure

  [Install]
  WantedBy=default.target
  ```

  Then run `systemctl --user enable --now canopy`.

- **Raspberry Pi 5 (8 GB, turnkey 24/7 hosting):**

  Run [scripts/setup-pi.sh](scripts/setup-pi.sh) on the Pi to install dependencies, Blood, Canopy, Git vault sync, handwriting OCR (`llama.cpp` `Qwen2.5-VL-3B-Instruct-Q4_K_M` by default — pass `--ocr ollama` or `--ocr none` to switch), 24/7 `systemd --user` services with lingering, and Tailscale HTTPS:

  ```sh
  ./scripts/setup-pi.sh --vault-repo git@github.com:<you>/canopy-vault.git
  ```

  Optional flags: `--obsidian-repo <url>`, `--ocr llamacpp|ollama|none`, `--port 8080`, `--ocr-port 8081`, `--skip-tailscale`, `--skip-build`.

- **Windows (Task Scheduler):**

  Create a task triggered **At log on** running `powershell.exe` with arguments `-WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\path\to\canopy\run.ps1"`.

### Health Check

`GET /api/health` returns a JSON status (`ok`, `degraded`, or `down` with HTTP `503`) covering uptime, vault counts, Git / Obsidian Git / Google Calendar sync state, in-memory cache stats, and any issues. Add `?probe=1` to also check that the handwriting vision server is reachable (one request, max 2 seconds).

```sh
curl -s http://127.0.0.1:8080/api/health | jq '.status, .issues'
```

## Architecture

```text
canopy/
├── package.blood       # Blood package manifest (depends on `http`)
├── main.blood          # Entry point, CLI/env config, signal handling & auto-sync tick
├── server.blood        # HTTP routes, static file serving & shared state
├── models.blood        # Shared JSON-serializable structs & API payloads
├── markdown.blood      # Obsidian-compatible Markdown & YAML frontmatter parser/serializer
├── storage.blood       # Vault CRUD (tasks, custom lists, events, Pomodoro logs)
├── git_sync.blood      # Local git CLI wrapper (status, init, remote, pull, commit, push)
├── app_tests.blood     # Unit & integration tests (incl. bare-remote git sync & HTTP loopback)
├── run.sh              # Build-and-run helper script
└── web/
    ├── index.html      # App shell, views & native <dialog> modals
    ├── styles.css      # Responsive light/dark styling (no build step)
    ├── app.js          # Client state, calendar, tasks, lists, timer & API calls
    └── favicon.svg     # Canopy leaf icon
```

## Development & Tests

```sh
export PATH="$HOME/.blood/bin:$PATH"
# On macOS if CommandLineTools defaults to MacOSX27.0.sdk:
export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk

blood check
blood test --show-output
blood lint
blood build -o ./canopy
```
