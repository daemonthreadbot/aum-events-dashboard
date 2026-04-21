---
name: oml-event-log
description: Use BEFORE starting, AFTER completing, and ON failure of any meaningful task that must survive context loss. Also use at session start to check for pending/incomplete events. Covers lifecycle logging (requested → done/blocked), context-reset recovery, and failure capture via the local OML server on :3847.
---

# OML Event Log

Durable, queryable lifecycle logging for any task that matters. If an action could outlive your context window, log it.

## Quick facts

- Base URL: `http://localhost:3847` (override with `PORT`)
- DB: SQLite at `~/.openclaw/workspace/ARTIFACTS/events.db` (or `./data/events.db` standalone)
- Health: `curl http://localhost:3847/api/health`

## Core rule

If an action matters, log it. No mental notes. Persist to OML.

## Event lifecycle (MANDATORY)

Two-phase logging. No exceptions.

1. BEFORE work starts: log `status=requested`. This is the recovery anchor.
2. DURING long-running work (optional): log `status=in-progress`.
3. AFTER work ends: log `status=done` on success, `status=blocked` on failure.

Never skip the terminal status. A `requested` event with no `done` or `blocked` is a context-loss bug.

## Event ID format

`<DOMAIN>-<YYYYMMDD>-<HHMM>-<NN>`

Example: `OPS-20260420-1432-01`. Reuse the same `event_id` across status transitions — the DB appends a new row per transition.

## Domains

`ads`, `ops`, `finance`, `research`, `code`, `legal`, `infra`, `vendor`, `content`, `automation`. Extend as needed.

## Tags

At least one tag per event. Comma-separated string or array. Tag by project or workstream.

## Payload fields

| Field | Required | Notes |
|---|---|---|
| `event_id` | recommended | Stable across lifecycle. Server auto-generates if omitted. |
| `domain` | yes | Functional area |
| `action` | yes | Concise verb phrase (`send-quote`, `refresh-tracking`) |
| `status` | yes | `requested` \| `in-progress` \| `done` \| `blocked` |
| `tags` | recommended | Array or comma-separated string |
| `data` | recommended | JSON object with context (owner, error, links, outputs) |

## Status semantics

- `requested` — received, about to start. Logged BEFORE execution.
- `in-progress` — active multi-step work. Optional.
- `done` — finished and verified.
- `blocked` — cannot proceed. MUST include `data.error` and `data.next_step`.

## Create event (before work)

```bash
curl -sS -X POST http://localhost:3847/api/events \
  -H 'Content-Type: application/json' \
  -d '{
    "event_id": "OPS-20260420-1432-01",
    "domain": "ops",
    "action": "daily-report",
    "status": "requested",
    "tags": ["automation"],
    "data": {"owner":"agent-main"}
  }'
```

## Transition (after work)

```bash
curl -sS -X PATCH http://localhost:3847/api/events/OPS-20260420-1432-01/status \
  -H 'Content-Type: application/json' \
  -d '{
    "status": "done",
    "note": "Report delivered",
    "data": {"message_id": "12345"}
  }'
```

## Log a failure

```bash
curl -sS -X PATCH http://localhost:3847/api/events/OPS-20260420-1432-01/status \
  -H 'Content-Type: application/json' \
  -d '{
    "status": "blocked",
    "note": "API timeout",
    "data": {
      "error": "fetch timed out after 30s",
      "next_step": "retry in 15m",
      "retry": true
    }
  }'
```

## Context-reset recovery (run AT SESSION START)

```bash
curl -sS http://localhost:3847/api/events/pending
```

Returns every event stuck in `requested` with no terminal row. For each:

1. Verify whether work actually completed (files, APIs, confirmations).
2. If done → PATCH to `done` with a recovery note in `data`.
3. If truly incomplete → resume, or PATCH to `blocked` with a reason.
4. Never leave a pending event unresolved across sessions.

## Idempotency check (before any side-effecting action)

```bash
curl -sS "http://localhost:3847/api/events?search=<keyword>&limit=10"
```

If the same action was already logged as `done`, do NOT redo it. Return the existing event ID.

## Failure payload contract

When `status=blocked`, `data` MUST include:

- `error` — verbatim error text
- `next_step` — concrete next action
- `retry` — boolean hint (optional)
