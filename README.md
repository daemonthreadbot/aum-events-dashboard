# OML Event Log

> Durable event log for LLM agents. When your context drops, your work doesn't.

**OML** — Operational Memory Layer — is a tiny writable event service that gives your agent two things it doesn't have natively: a place to say *"I'm about to do X"* before doing it, and a place to say *"X finished"* (or *"X blew up"*) after. Everything in between — the crash, the context reset, the session restart — can't erase the record.

```mermaid
sequenceDiagram
    participant A as Agent
    participant O as OML Server
    A->>O: POST /events (status=requested)
    Note over A: does the work...
    Note over A,O: context drops mid-work
    A->>O: GET /events/pending (at session start)
    O-->>A: [unfinished work]
    A->>O: PATCH /events/:id (done | blocked)
```

---

## At a glance

| | |
|---|---|
| **Stack** | Node.js · Express · SQLite (`better-sqlite3`) |
| **Dashboard** | `http://localhost:3847` |
| **Openclaw** | Ships as an installable on-demand skill |
| **Install time** | ~60 seconds, zero config |
| **License** | MIT |

### Without OML → With OML

| Failure mode | Before | After |
|---|---|---|
| Context window drops mid-task | No trace of intent | `requested` row still there, surfaced by `/pending` |
| Run crashes with an error | Error in console logs you may never read | `blocked` row with `data.error` + `data.next_step` |
| New session, no memory | "What was I doing?" | `GET /events/pending` returns the open loops |
| Agent repeats a done action | Wastes tokens, duplicates work | Idempotency check via `/events?search=...` |

---

## Install

```bash
git clone https://github.com/daemonthreadbot/oml-event-log.git
cd oml-event-log
npm install
npm run init-db
npm run install-skill   # optional — wires into ~/.openclaw/skills/
npm start
```

Open **http://localhost:3847**.

The DB lands in `~/.openclaw/workspace/ARTIFACTS/events.db` if that directory exists, otherwise `./data/events.db`. Override with env vars — see [Configuration](#configuration).

---

## How it works

Two-phase logging. The agent POSTs a `requested` event before starting work, then PATCHes it to `done` or `blocked` after. If something dies in between, the `requested` row survives.

| Status | When | Meaning on recovery |
|---|---|---|
| `requested` | before work starts | "I intended to do this — did I finish?" |
| `in-progress` | optional, for long-running work | "I started this and it's still going" |
| `done` | after success | closed loop |
| `blocked` | after failure | closed loop, with `error` and `next_step` |

At session start the agent queries `GET /api/events/pending` — anything with `requested` but no terminal row is a survivor of the last context drop. Resume it, or mark it `blocked`.

Full rules in [`RULES.md`](./RULES.md) (copy-paste into any system prompt) and [`skill/SKILL.md`](./skill/SKILL.md) (openclaw skill format).

---

## Dashboard

The browser UI at `http://localhost:3847` has four tabs:

- **Events** — search, filter by domain / tag / status. Multi-status events collapse into a lifecycle view (`requested → done`).
- **Pending banner** — count of events stuck in `requested` with no terminal row. Your recovery candidates.
- **State** — renders an optional `STATE.md` from your workspace.
- **Artifacts** — file browser for your workspace's `ARTIFACTS/` dir. Markdown renders inline.

Auto-refresh is a checkbox in the header (30s interval).

---

## Configuration

All environment variables are optional. Defaults are picked to work on a fresh clone.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3847` | HTTP port |
| `WORKSPACE_PATH` | `~/.openclaw/workspace` if present, else `./data` | Workspace root |
| `EVENTS_DB_PATH` | `$WORKSPACE_PATH/ARTIFACTS/events.db` | SQLite file path |
| `EVENTS_SCHEMA_PATH` | `./schema/events.sql` | Schema/init SQL |
| `STATE_MD_PATH` | `$WORKSPACE_PATH/STATE.md` | Markdown state file (optional) |
| `ARTIFACTS_DIR` | `$WORKSPACE_PATH/ARTIFACTS` | Files shown on Artifacts tab |
| `DB_READ_ONLY` | `false` | Set `true` to disable write endpoints |

Copy `.env.example` to `.env` to override.

---

## API

### Reads

| Method | Path | Query params | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | — | Server status + resolved DB path |
| `GET` | `/api/events` | `domain`, `status`, `tags`, `search`, `limit`, `offset` | Query events |
| `GET` | `/api/events/pending` | — | `requested` events with no terminal row |
| `GET` | `/api/stats` | — | Counts by status and domain |
| `GET` | `/api/state` | — | Rendered `STATE.md` |
| `GET` | `/api/artifacts` | — | List workspace artifacts |
| `GET` | `/api/artifacts/:filename` | — | Read a specific artifact |

### Writes

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/events` | Create an event row |
| `POST` | `/api/events/log` | Alias for `POST /api/events` |
| `PATCH` | `/api/events/:eventId/status` | Append a new status transition row (same `event_id`) |

---

## Examples

**1 — Log a `requested` event (before work):**

```bash
curl -sS -X POST http://localhost:3847/api/events \
  -H 'Content-Type: application/json' \
  -d '{
    "event_id": "OPS-20260420-001",
    "domain": "ops",
    "action": "daily-report",
    "status": "requested",
    "tags": ["automation"],
    "data": {"owner": "agent-main"}
  }'
```

**2 — Transition to `done` (after work):**

```bash
curl -sS -X PATCH http://localhost:3847/api/events/OPS-20260420-001/status \
  -H 'Content-Type: application/json' \
  -d '{
    "status": "done",
    "note": "Report delivered",
    "data": {"message_id": "12345"}
  }'
```

**3 — Transition to `blocked` on failure:**

```bash
curl -sS -X PATCH http://localhost:3847/api/events/OPS-20260420-001/status \
  -H 'Content-Type: application/json' \
  -d '{
    "status": "blocked",
    "note": "Upstream API timeout",
    "data": {
      "error": "fetch timed out after 30s",
      "next_step": "retry in 15m",
      "retry": true
    }
  }'
```

**4 — Find incomplete tasks (at session start):**

```bash
curl -sS http://localhost:3847/api/events/pending
```

---

## Openclaw integration

`npm run install-skill` symlinks `skill/` into `~/.openclaw/skills/oml-event-log/`. The skill activates **on-demand** whenever the agent is about to start, complete, or fail a task — no session-start preamble, no always-on context burn.

If openclaw isn't installed, the step no-ops cleanly. For non-openclaw agents, paste [`RULES.md`](./RULES.md) into the system prompt.

---

## Read-only mode

Set `DB_READ_ONLY=true` to serve the dashboard and query endpoints while disabling writes. Useful for pointing a public dashboard at a private DB.

```bash
DB_READ_ONLY=true npm start
```

---

## Schema

One table, append-only. Status transitions are new rows, not updates — so the full lifecycle of any `event_id` is always recoverable.

See [`events-db-schema.md`](./events-db-schema.md) for the full schema, design decisions, and example queries.

---

## License

MIT — see [`LICENSE`](./LICENSE).
