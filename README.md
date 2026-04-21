# OML Event Log

Writable lifecycle event log + dashboard for LLM agents. Survives context losses, failed runs, and session restarts.

If your agent does something that matters, it writes an event here. Later — after a context reset, a failed run, a new session — that event is still there, queryable, with status and failure reason intact.

## Why

LLM workflows forget. The context window truncates, the session restarts, the run fails mid-step. Without durable state, the agent has no way to know what it already did, what's still pending, or why something blew up.

This repo is the durable state.

## What you get

- Writable HTTP API for two-phase event logging (`requested` → `done` / `blocked`)
- SQLite storage, append-only, queryable
- Browser dashboard at `http://localhost:3847` with filters, pending banner, and full lifecycle view per event
- Openclaw skill package so your agent picks up the logging rules on-demand

## Install (60 seconds)

```bash
git clone https://github.com/daemonthreadbot/oml-event-log.git
cd oml-event-log
npm install
npm run init-db
npm run install-skill   # optional — wires into ~/.openclaw/skills/
npm start
```

Open: `http://localhost:3847`

That's it. Zero config. The DB lands in `~/.openclaw/workspace/ARTIFACTS/events.db` if that dir exists, otherwise `./data/events.db`. Override with env vars (see below).

## How your agent uses it

Two-phase logging. Your agent POSTs a `requested` event before doing work, then PATCHes it to `done` or `blocked` after. If it crashes or the context drops in between, the `requested` row is still sitting in the DB for recovery.

Full rules live in [`RULES.md`](./RULES.md) (copy-paste into any system prompt) and [`skill/SKILL.md`](./skill/SKILL.md) (the openclaw-skill-format version).

## Dashboard

- **Events tab** — list + search + filter by domain/tag/status. Multi-status events are grouped and display their lifecycle (`requested → done`).
- **Pending banner** — counts events stuck in `requested` with no terminal row. These are your recovery candidates after a context reset.
- **State tab** — renders an optional `STATE.md` from your workspace.
- **Artifacts tab** — file browser for your workspace's `ARTIFACTS/` dir (markdown renders inline).

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3847` | HTTP port |
| `WORKSPACE_PATH` | `~/.openclaw/workspace` if it exists, else `./data` | Workspace root |
| `EVENTS_DB_PATH` | `$WORKSPACE_PATH/ARTIFACTS/events.db` | SQLite file path |
| `EVENTS_SCHEMA_PATH` | `./schema/events.sql` | Schema/init SQL |
| `STATE_MD_PATH` | `$WORKSPACE_PATH/STATE.md` | Markdown state file (optional) |
| `ARTIFACTS_DIR` | `$WORKSPACE_PATH/ARTIFACTS` | Files shown on Artifacts tab |
| `DB_READ_ONLY` | `false` | Set `true` to disable write endpoints |

## API

### Reads
- `GET /api/health`
- `GET /api/events` — query: `domain`, `status`, `tags`, `search`, `limit`, `offset`
- `GET /api/events/pending`
- `GET /api/stats`
- `GET /api/state`
- `GET /api/artifacts`
- `GET /api/artifacts/:filename`

### Writes
- `POST /api/events` — create an event row
- `POST /api/events/log` — alias
- `PATCH /api/events/:eventId/status` — append a new status transition row

## Examples

Create a requested event:

```bash
curl -sS -X POST http://localhost:3847/api/events \
  -H 'Content-Type: application/json' \
  -d '{
    "event_id": "OPS-20260420-001",
    "domain": "ops",
    "action": "daily-report",
    "status": "requested",
    "tags": ["automation"],
    "data": {"owner":"agent-main"}
  }'
```

Transition it to done:

```bash
curl -sS -X PATCH http://localhost:3847/api/events/OPS-20260420-001/status \
  -H 'Content-Type: application/json' \
  -d '{
    "status": "done",
    "note": "Report delivered",
    "data": {"message_id":"12345"}
  }'
```

Check for incomplete tasks (run at session start):

```bash
curl -sS http://localhost:3847/api/events/pending
```

## Openclaw integration

`npm run install-skill` symlinks `skill/` into `~/.openclaw/skills/oml-event-log/`. Openclaw's skill system activates the rules on-demand (any time the agent is about to start, complete, or fail a task). No session-start magic, no always-on context burn.

If you're not on openclaw, the install step no-ops cleanly. Use `RULES.md` verbatim in any other agent's system prompt.

## Read-only mode

Set `DB_READ_ONLY=true` to serve the dashboard and query endpoints without exposing writes. Useful if you want to point a public dashboard at a private DB.

## License

MIT. See `LICENSE`.
