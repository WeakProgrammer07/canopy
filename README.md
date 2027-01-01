# Canopy

A calm, local-first task manager, simple calendar, custom checklist organizer, and Pomodoro timer written in [Blood](https://github.com/anomalyco/blood) (`anomalyco/blood`), backed by **Obsidian-compatible Markdown** and synced to **GitHub** via your local `git` CLI.

Built with a native Blood HTTP server and a dependency-free HTML/CSS/JS frontend — no Node build step, no database, and no emojis.

## Features

- **Calendar & Weekly Schedule** — Events-only Month view and an hourly Weekly timeline (6 AM – 10 PM, with overlap layout, `All day` strip, dashed timed tasks, and live current-time line). Weekly defaults to a single-day view with a 7-day selector bar and indicator dots across desktop, iPad, and phone, with a **`Day | Week`** toggle to expand to all 7 columns. Includes recurring events, weekly-only class scope, 12 muted nature colours, and optional **built-in two-way Google Calendar API v3 sync** (supports both free Google Cloud Service Account JSON and OAuth2 refresh tokens).
- **Daily Notes & Handwriting (`Obsidian-Git` linked)** — Write and preview daily notes (`Daily/YYYY-MM-DD.md`) directly inside a separate linked Obsidian Git repository (or Canopy's vault), with `[[wikilink]]` resolution, clickable linked-note reader modal, vault-wide backlinks, one-click `Insert schedule`, live file-watch reload, and independent Obsidian Git `Sync` / `Pull`. Includes a multi-page **Handwrite** tab with Apple Pencil palm rejection, Vision OCR to Markdown (**`llama.cpp`**, **Ollama**, or **Gemini API**), **Save sketch** PNG export (`Daily/attachments/`), inline `![[sketch-...png]]` rendering in Preview, and safe orphan pruning (`POST /api/notes/attachments-prune`).
- **Tasks** (`tasks.md`) — Actionable to-dos with `All / Today / Upcoming / Completed` views, due dates and times, priorities (`low`, `medium`, `high`, `urgent`), `#tags`, recurrence (`daily`, `weekdays`, `weekly`, `biweekly`, `monthly`, `yearly`), subtasks, notes, and Timer links.
- **Custom Lists** (`lists/<slug>.md`) — Uncluttered checklists (groceries, packing, reading, ideas) kept completely separate from Tasks, Calendar, and Timer. Supports optional descriptions, item notes, inline editing, `Clear checked`, and direct delete confirmation.
- **Timer** (`pomodoro/sessions.md`) — Shared server-side focus, short break, and long break timer synced live across all open devices via SSE (using wall-clock timestamps so backgrounded mobile tabs never drift), with a circular progress ring, optional task linking, customizable durations, auto-start breaks, optional audio chime, and logged session history.
- **Live Instant Reload & Multi-Device Sync** — Uses Blood's native `watch` package and `http` Server-Sent Events (`/api/events/stream`) to push external Obsidian or `git pull` Markdown edits and UI mutations to every connected Mac, iPad, and phone immediately without manual refreshes.
- **Git Sync (Obsidian Git style)** — Stages, commits, pulls (`--rebase --autostash`), and pushes using your local `git` credentials. Supports either a dedicated vault repo or a single subfolder inside an existing Obsidian Git repository. Auto-sync defaults to `0` (manual).
- **Backend Reliability & Speed** — Crash-safe atomic file writes (temp file + rename, keeping mode `0600` on config, GCal ledger, and temp key/request files), an in-memory parsed vault snapshot + 15 s git-status cache invalidated by writes and the file watcher, and a dedicated background sync worker thread for Git auto-sync and Google Calendar API calls with mutex job guards so slow remotes never block HTTP requests.
- **Responsive Across Devices** — Collapsible sidebar on desktop, swipeable drawer on iPad and phone, bottom tab bar on phone, `16px` mobile inputs to avoid iOS Safari auto-zoom, and 6 calibrated nature themes (`Forest`, `Coastal`, `Desert`, `Alpine`, `Meadow`, `Dusk`) in Light / Dark / System modes with live preview cards.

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

### Handwriting OCR (`llama.cpp`)

Canopy supports **OpenAI-compatible** servers (`llama.cpp` `llama-server`, `mlx-vlm`, LM Studio), **Ollama**, and **Gemini API** in **Settings**. For a fast cross-OS local setup (`Qwen2.5-VL-3B-Instruct-Q4_K_M` + `mmproj-Q8_0`):

```sh
llama-server \
  -m Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf \
  --mmproj mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf \
  --host 127.0.0.1 --port 8081 -c 4096 -np 1 -fa on --temp 0.0
```

Then set **Provider** to `OpenAI-compatible`, **Endpoint** to `http://127.0.0.1:8081`, and **Model** to `Qwen2.5-VL-3B-Instruct-Q4_K_M`. (Add `-t 4` on a Raspberry Pi 5; [scripts/setup-pi.sh](scripts/setup-pi.sh) configures this automatically.)

### Health Check

`GET /api/health` returns a JSON status (`ok`, `degraded`, or `down` with HTTP `503`) covering uptime, vault counts, Git / Obsidian Git / Google Calendar sync state, in-memory cache stats, and any issues. Add `?probe=1` to also check that the handwriting vision server is reachable (one request, max 2 seconds).

```sh
curl -s http://127.0.0.1:8080/api/health | jq '.status, .issues'
```

## Built with Blood

Canopy is a real-world web app written in **[Blood](https://github.com/anomalyco/blood)** (`0.0.28`), taking advantage of its native performance, effect system, and compile-time safety:

### Why Blood

I picked Blood because I wanted to build a real, daily-use project in a newer systems language instead of defaulting to Python or Node — and a local-first personal server is an ideal fit:

- **One tiny binary for a Raspberry Pi 5** — No interpreter, no Node runtime, and ~5–20 MB idle RAM, leaving room on an 8 GB Pi for `llama-server` handwriting OCR.
- **Safety that catches real bugs before runtime** — Explicit `needs { ... }` / `fails { ... }` effect signatures, `shareable service` thread checks, and linear `AtomicFile` handles forced clean boundaries between the HTTP reactor, file watcher, and background Git/Google Calendar sync worker.
- **Built-in testing without live external services** — Modeling `GcalTransport`, `OcrTransport`, and `StateStore` as Blood services made it straightforward to swap in mocks and run full HTTP loopback tests.

### How Canopy Uses Blood

- **Small, fast native binary** — Compiles directly to a single ~2 MB executable with no runtime/interpreter, ~5–20 MB idle RAM, and sub-millisecond cached API responses (`~0.5–1 ms` for `/api/state` and cached `/api/notes/daily/{date}`), leaving headroom for `llama-server` on an 8 GB Raspberry Pi 5.
- **Capability-based effects & mockable services** — Core side effects are declared explicitly with `needs { ... }` / `fails { ... }` and modeled as services (`StateStore`, `WatchSignalStore`, `GcalTransport`, `OcrTransport`). Production wires live layers in `main.blood`; `app_tests.blood` swaps in mock layers (such as `MockOcrTransport`) and `http.Call.Loopback` to test routes end-to-end without touching live calendars or vision servers.
- **Compile-time concurrency safety** — The HTTP reactor, native file-watcher thread (`canopy-watch`), and background Git/Google Calendar sync worker (`canopy-sync`) share state through `shareable service` traits and `std.sync.Shared<std.sync.Mutex<...>>`. Blood rejects unsafe captures across thread boundaries at compile time (for example, resolving `TMPDIR` in `main` before spawning the worker so `GcalTransport.Live` drops `std.sys.Env`).
- **Linear handles for crash-safe writes** — Private config, Google Calendar ledger, and ephemeral key/request files use `std.sys.AtomicFile` (mode `0600`). Because `AtomicFile` is a linear type, the compiler requires every exit path to either `commit` or `abort` it — preventing leaked temp files or truncated writes.
- **Official Blood packages** — Uses `http` (router, typed `@derive(std.Json)` payloads, Server-Sent Events hub, reactor ticker, loopback tests) and `watch` (native file-system watching for instant Obsidian reloads).
- **Verified with built-in tooling** — Ships clean under `blood check`, `blood lint` (`0` findings), `blood lint --dead` (`0` dead definitions), and `blood test` (`18/18` passing).

### Built with Antigravity

Canopy was built iteratively with **[Google Antigravity](https://antigravity.google)** as a coding and verification partner — guiding the design and priorities while delegating implementation, checks, and live UI testing:

- **Design-first iteration** — Started from a clear spec (Obsidian-compatible Markdown, GitHub sync, calm nature theme, no emojis, usable on Mac/iPad/iPhone) and refined UX directly from screenshots and real-device feedback (such as switching Weekly to a selectable single-day default and improving iPad handwriting palm rejection).
- **Fast Blood feedback loop** — Used Blood's compiler, `blood lint`, `blood lint --dead`, and `blood test` on every change, catching concurrency, linearity, and permission issues (`0600` atomic writes, git job locks) early.
- **Live browser verification** — Tested responsive layouts, themes, and the Weekly `Day | Week` toggle across desktop (`1280×800`) and iPhone (`390×844`) viewports against the live Tailscale HTTPS server before pushing.
- **Incremental, reviewable commits** — Built and verified upgrades one at a time (atomic writes, snapshot/backlink caching, background sync worker, `/api/health`, attachment serving, `llama.cpp` OCR, and the Raspberry Pi 5 setup script), reviewing diffs after batches to catch edge cases.

## Architecture

```text
canopy/
├── package.blood       # Blood package manifest (depends on `http` and `watch`)
├── main.blood          # Entry point, CLI/env config, watcher & background sync worker threads
├── server.blood        # HTTP routes, snapshot/git cache, job guards, health & static serving
├── models.blood        # Shared JSON-serializable structs & API payloads
├── markdown.blood      # Obsidian-compatible Markdown & YAML frontmatter parser/serializer
├── storage.blood       # Atomic vault CRUD (tasks, lists, events, Pomodoro) & 0600 private writes
├── git_sync.blood      # Local git CLI wrapper (status, init, remote, pull, commit, push)
├── gcal_sync.blood     # Built-in two-way Google Calendar API v3 sync & ledger
├── daily_notes.blood   # Obsidian-Git daily notes, wikilinks, backlinks, attachments & prune
├── handwriting.blood   # Vision OCR (llama.cpp/OpenAI, Ollama, Gemini) & PNG sketch saving
├── app_tests.blood     # Unit & integration tests (sync, cache, worker, health, attachments, OCR)
├── scripts/
│   └── setup-pi.sh     # Turnkey Raspberry Pi 5 (8 GB) setup script
├── run.sh              # Build-and-run helper (macOS & Linux)
├── run.ps1             # Build-and-run helper (Windows)
└── web/
    ├── index.html      # App shell, views & native <dialog> modals
    ├── styles.css      # Responsive themes & layout (no build step)
    ├── app.js          # Client state, calendar, weekly Day/Week, tasks, lists, notes & timer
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
blood lint --dead
blood build -o ./canopy
```
