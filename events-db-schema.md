# Events Database Schema

**Created:** 2026-02-15  
**Purpose:** SQLite schema for the OML operational events logging system

---

## Design Principles

1. **Append-only**: All events are INSERTs. Status transitions create new rows with the same event_id.
2. **Two-phase logging**: Events start with `status=requested`, then complete with `status=done` (or `blocked`).
3. **Flexible data storage**: Arbitrary key-value pairs stored as JSON for extensibility.
4. **Query-optimized**: Indexes on common access patterns (status, domain, tags, timestamp).
5. **Audit trail**: Every row has `created_at` to track when it was logged (not when the event occurred).

---

## Schema

### Table: events

```sql
CREATE TABLE events (
    row_id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    domain TEXT NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('requested', 'in-progress', 'done', 'blocked')),
    tags TEXT,
    data TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CONSTRAINT valid_timestamp CHECK(timestamp LIKE '____-__-__T__:__:__%')
);
```

### Indexes

```sql
-- Find all events by ID (to check for requested→done pairs)
CREATE INDEX idx_event_id ON events(event_id);

-- Find all events by status (to find pending work)
CREATE INDEX idx_status ON events(status);

-- Find events by domain (e.g., all ops.* or ads.* events)
CREATE INDEX idx_domain ON events(domain);

-- Find events by timestamp (chronological queries)
CREATE INDEX idx_timestamp ON events(timestamp DESC);

-- Composite index for common query: find requested events without done
CREATE INDEX idx_status_id ON events(status, event_id);

-- Full-text search on tags (comma-separated list)
CREATE INDEX idx_tags ON events(tags);
```

---

## Field Explanations

| Field | Type | Description |
|-------|------|-------------|
| `row_id` | INTEGER | Auto-incrementing primary key. Unique per row. |
| `event_id` | TEXT | Event identifier (e.g., `OPS-20260420-1432-01`). NOT unique (multiple rows for same event). |
| `timestamp` | TEXT | When the event occurred (ISO 8601 format). From the log entry, not when inserted. |
| `domain` | TEXT | Event domain (e.g., `ops`, `ads`, `infra`). |
| `action` | TEXT | Event action (e.g., `daily_report`, `lead_research`). |
| `status` | TEXT | Event status: `requested`, `in-progress`, `done`, or `blocked`. |
| `tags` | TEXT | Comma-separated project tags (e.g., `automation,reporting`). |
| `data` | TEXT | JSON object with arbitrary key-value pairs from the event line. |
| `created_at` | TEXT | Audit timestamp: when this row was inserted into the DB (UTC). |

---

## Design Decisions

### Why separate event_id and row_id?
- `row_id` is the database's internal unique identifier.
- `event_id` represents the logical event and can appear in multiple rows (requested → done).
- This allows querying "all status updates for event OPS-20260420-1432-01" without UPDATE operations.

### Why TEXT for timestamps?
- SQLite doesn't have native datetime types.
- ISO 8601 text format sorts correctly and is human-readable.
- The CHECK constraint enforces format validity.

### Why JSON for data?
- Flexibility: events have different fields (e.g., `company=X` for leads, `amount=Y` for transactions).
- No need to alter schema when new event types are added.
- SQLite 3.38+ has JSON functions for querying: `json_extract(data, '$.company')`.

### Why append-only (no UPDATEs)?
- Preserves full audit trail.
- Simplifies concurrency (no locks on rows).
- Makes it easy to see when status changed (via `created_at`).
- Prevents accidental loss of historical context.

### Why CHECK constraint on status?
- Enforces valid status values at the database level.
- Prevents typos (`dnoe` vs `done`).

---

## Example Queries

### Find all pending (incomplete) events

```sql
SELECT DISTINCT event_id, timestamp, domain, action, tags, data
FROM events
WHERE event_id IN (
    SELECT event_id
    FROM events
    WHERE status = 'requested'
    EXCEPT
    SELECT event_id
    FROM events
    WHERE status IN ('done', 'blocked')
)
ORDER BY timestamp DESC;
```

### Get all events for a specific event_id (full lifecycle)

```sql
SELECT timestamp, status, data, created_at
FROM events
WHERE event_id = 'OPS-20260420-1432-01'
ORDER BY created_at ASC;
```

### Find all events in the 'ops' domain from the last 7 days

```sql
SELECT event_id, timestamp, action, status, tags, data
FROM events
WHERE domain = 'ops'
  AND timestamp >= date('now', '-7 days')
ORDER BY timestamp DESC;
```

### Find all events tagged with 'automation'

```sql
SELECT event_id, timestamp, domain, action, status, data
FROM events
WHERE tags LIKE '%automation%'
ORDER BY timestamp DESC;
```

### Get the most recent status for each event

```sql
SELECT event_id, timestamp, domain, action, status, tags, data
FROM events e1
WHERE created_at = (
    SELECT MAX(created_at)
    FROM events e2
    WHERE e2.event_id = e1.event_id
)
ORDER BY timestamp DESC;
```

### Count events by domain

```sql
SELECT domain, COUNT(*) as event_count
FROM events
GROUP BY domain
ORDER BY event_count DESC;
```

---

## Migration Notes

- The existing `EVENTS.log` format maps directly to this schema:
  - `TIMESTAMP | domain.action | id=... | status=... | key=value ...`
  - Split `domain.action` on the first `.` to get `domain` and `action`.
  - Parse `id=X` → `event_id`, `status=X` → `status`, `tags=X` → `tags`.
  - All other `key=value` pairs → JSON object in `data`.

- The `created_at` field for migrated events will be the migration timestamp (not the original event timestamp).

---

## Maintenance

### Backups
- Before each write, create a timestamped backup: `events.db.backup-YYYYMMDD-HHMMSS`
- Keep backups in `ARTIFACTS/events-backups/`

### Vacuum (optional)
- SQLite can accumulate overhead over time.
- Periodically run `VACUUM;` to reclaim space (not critical for this use case).

### Read-only mode
- For analysis, open in read-only mode to prevent accidental writes:
  ```bash
  sqlite3 'file:events.db?mode=ro'
  ```

---

## Future Enhancements (Optional)

1. **Partitioning**: Split events by date range if volume grows (monthly tables).
2. **Full-text search**: Use SQLite FTS5 for text search in `data` JSON.
3. **Triggers**: Add triggers to enforce business rules (e.g., auto-create `done` after certain conditions).
4. **Views**: Create materialized views for common queries (e.g., "latest status per event").

---

**Schema Version:** 1.0  
**Last Updated:** 2026-02-15
