# Canopy

A minimal, local-first task manager, simple calendar, custom checklist organizer, and Pomodoro timer written in the **Blood** programming language (`anomalyco/blood`), backed by **Obsidian-compatible Markdown** and synced to **GitHub** via local `git` CLI.

## Vault Layout

- `tasks.md` — Actionable tasks (due dates, priorities, tags, recurring schedules, subtasks, Timer links)
- `lists/<slug>.md` — Simple, uncluttered custom checklists (groceries, packing, books, movies, ideas)
- `events/<id>.md` — Simple calendar events
- `pomodoro/sessions.md` — Timer preferences and focus session log

## Quick Start

```sh
./run.sh
```

Open **http://127.0.0.1:8080** locally, or expose securely to your phone & iPad via Tailscale HTTPS:

```sh
tailscale serve --bg http://127.0.0.1:8080
```

## Development & Tests

```sh
export PATH="$HOME/.blood/bin:$PATH"
export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk

blood check
blood test --show-output
blood lint
blood build -o ./canopy
```
