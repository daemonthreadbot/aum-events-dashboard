const express = require('express');
const fs = require('fs');
const path = require('path');
const { marked } = require('marked');
const Database = require('better-sqlite3');

const app = express();
app.use(express.json({ limit: '1mb' }));

const {
  resolveWorkspace,
  resolveEventsDbPath,
  resolveStateMdPath,
  resolveArtifactsDir,
  resolveSchemaPath,
} = require('./scripts/paths');

const PORT = Number(process.env.PORT || 3847);
const WORKSPACE = resolveWorkspace();
const EVENTS_DB = resolveEventsDbPath();
const STATE_MD = resolveStateMdPath();
const ARTIFACTS_DIR = resolveArtifactsDir();
const DB_READ_ONLY = (process.env.DB_READ_ONLY || 'false').toLowerCase() === 'true';
const SCHEMA_PATH = resolveSchemaPath();

const VALID_STATUSES = new Set(['requested', 'in-progress', 'done', 'blocked']);

let db = null;

function safeParseData(data) {
  if (!data) return {};
  try {
    return JSON.parse(data);
  } catch {
    return {};
  }
}

function normalizeTags(input) {
  if (!input) return '';
  if (Array.isArray(input)) return input.map((x) => String(x).trim()).filter(Boolean).join(',');
  return String(input)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .join(',');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateStatus(status) {
  return VALID_STATUSES.has(status);
}

function ensureSchema() {
  if (!fs.existsSync(SCHEMA_PATH)) {
    throw new Error(`Schema file not found at ${SCHEMA_PATH}`);
  }
  const sql = fs.readFileSync(SCHEMA_PATH, 'utf-8');
  db.exec(sql);
}

function openDatabase() {
  try {
    fs.mkdirSync(path.dirname(EVENTS_DB), { recursive: true });
    db = new Database(EVENTS_DB, {
      readonly: DB_READ_ONLY,
      fileMustExist: false,
    });

    if (!DB_READ_ONLY) {
      ensureSchema();
    }
  } catch (err) {
    console.error('Failed to open events database:', err.message);
  }
}

openDatabase();

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    dbConnected: Boolean(db),
    eventsDbPath: EVENTS_DB,
    workspacePath: WORKSPACE,
    readOnly: DB_READ_ONLY,
  });
});

function mapEventRow(row) {
  return {
    event_id: row.event_id,
    timestamp: row.timestamp,
    domain: row.domain,
    action: row.action,
    status: row.status,
    tags: row.tags || '',
    data: safeParseData(row.data),
    created_at: row.created_at,
  };
}

app.get('/api/events', (req, res) => {
  try {
    if (!db) return res.json([]);

    const { domain, status, tags, search } = req.query;
    const limit = req.query.limit ? Number(req.query.limit) : null;
    const offset = req.query.offset ? Number(req.query.offset) : null;

    let sql = 'SELECT event_id, timestamp, domain, action, status, tags, data, created_at FROM events WHERE 1=1';
    const params = [];

    if (domain) {
      sql += ' AND domain = ?';
      params.push(String(domain));
    }

    if (status) {
      sql += ' AND status = ?';
      params.push(String(status));
    }

    if (tags) {
      const tag = String(tags);
      sql += ' AND (tags LIKE ? OR tags LIKE ? OR tags LIKE ? OR tags = ?)';
      params.push(`${tag},%`, `%,${tag},%`, `%,${tag}`, tag);
    }

    if (search) {
      const searchTerm = `%${String(search)}%`;
      sql += ' AND (event_id LIKE ? OR domain LIKE ? OR action LIKE ? OR tags LIKE ? OR data LIKE ?)';
      params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
    }

    sql += ' ORDER BY timestamp DESC';

    if (limit && Number.isFinite(limit)) {
      sql += ' LIMIT ?';
      params.push(Math.max(1, Math.floor(limit)));
    }

    if (offset && Number.isFinite(offset)) {
      sql += ' OFFSET ?';
      params.push(Math.max(0, Math.floor(offset)));
    }

    const rows = db.prepare(sql).all(...params);
    res.json(rows.map(mapEventRow));
  } catch (err) {
    console.error('Error querying events:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/events/pending', (_req, res) => {
  try {
    if (!db) return res.json([]);

    const sql = `
      SELECT e1.event_id, e1.timestamp, e1.domain, e1.action, e1.status, e1.tags, e1.data, e1.created_at
      FROM events e1
      WHERE e1.status = 'requested'
        AND NOT EXISTS (
          SELECT 1 FROM events e2
          WHERE e2.event_id = e1.event_id
            AND e2.status IN ('done', 'blocked')
        )
      ORDER BY e1.timestamp DESC
    `;

    const rows = db.prepare(sql).all();
    res.json(rows.map(mapEventRow));
  } catch (err) {
    console.error('Error querying pending events:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/stats', (_req, res) => {
  try {
    if (!db) return res.json({ byStatus: {}, byDomain: {} });

    const statusSql = `
      SELECT status, COUNT(*) as count
      FROM (
        SELECT event_id, status
        FROM events e1
        WHERE created_at = (
          SELECT MAX(created_at)
          FROM events e2
          WHERE e2.event_id = e1.event_id
        )
      )
      GROUP BY status
    `;

    const domainSql = `
      SELECT domain, COUNT(*) as count
      FROM (
        SELECT event_id, domain
        FROM events e1
        WHERE created_at = (
          SELECT MAX(created_at)
          FROM events e2
          WHERE e2.event_id = e1.event_id
        )
      )
      GROUP BY domain
      ORDER BY count DESC
    `;

    const byStatus = {};
    db.prepare(statusSql).all().forEach((row) => {
      byStatus[row.status] = row.count;
    });

    const byDomain = {};
    db.prepare(domainSql).all().forEach((row) => {
      byDomain[row.domain] = row.count;
    });

    res.json({ byStatus, byDomain });
  } catch (err) {
    console.error('Error computing stats:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/events', (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: 'Database unavailable' });
    if (DB_READ_ONLY) return res.status(403).json({ error: 'DB_READ_ONLY is enabled' });

    const {
      event_id,
      timestamp,
      domain,
      action,
      status,
      tags,
      data,
    } = req.body || {};

    if (!domain || !action || !status) {
      return res.status(400).json({ error: 'domain, action, and status are required' });
    }

    if (!validateStatus(status)) {
      return res.status(400).json({ error: 'Invalid status value' });
    }

    if (data !== undefined && !isPlainObject(data)) {
      return res.status(400).json({ error: 'data must be an object when provided' });
    }

    const normalizedEventId = event_id || `EVT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const normalizedTimestamp = timestamp || new Date().toISOString();
    const normalizedTags = normalizeTags(tags);
    const payloadData = data || {};

    db.prepare(
      `INSERT INTO events (event_id, timestamp, domain, action, status, tags, data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(normalizedEventId),
      String(normalizedTimestamp),
      String(domain),
      String(action),
      String(status),
      normalizedTags,
      JSON.stringify(payloadData)
    );

    const row = db.prepare(
      `SELECT event_id, timestamp, domain, action, status, tags, data, created_at
       FROM events WHERE event_id = ? ORDER BY row_id DESC LIMIT 1`
    ).get(String(normalizedEventId));

    return res.status(201).json(mapEventRow(row));
  } catch (err) {
    console.error('Error inserting event:', err);
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/events/log', (req, res) => {
  req.url = '/api/events';
  app._router.handle(req, res);
});

app.patch('/api/events/:eventId/status', (req, res) => {
  try {
    if (!db) return res.status(500).json({ error: 'Database unavailable' });
    if (DB_READ_ONLY) return res.status(403).json({ error: 'DB_READ_ONLY is enabled' });

    const { eventId } = req.params;
    const { status, note, data, timestamp, tags, domain, action } = req.body || {};

    if (!status || !validateStatus(status)) {
      return res.status(400).json({ error: 'Valid status is required' });
    }

    if (data !== undefined && !isPlainObject(data)) {
      return res.status(400).json({ error: 'data must be an object when provided' });
    }

    const latest = db.prepare(
      `SELECT event_id, domain, action, tags, data FROM events
       WHERE event_id = ? ORDER BY row_id DESC LIMIT 1`
    ).get(String(eventId));

    if (!latest) {
      return res.status(404).json({ error: 'event_id not found' });
    }

    const mergedData = {
      ...safeParseData(latest.data),
      ...(data || {}),
    };

    if (note) {
      mergedData.note = String(note);
    }

    db.prepare(
      `INSERT INTO events (event_id, timestamp, domain, action, status, tags, data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(eventId),
      String(timestamp || new Date().toISOString()),
      String(domain || latest.domain),
      String(action || latest.action),
      String(status),
      normalizeTags(tags || latest.tags),
      JSON.stringify(mergedData)
    );

    const row = db.prepare(
      `SELECT event_id, timestamp, domain, action, status, tags, data, created_at
       FROM events WHERE event_id = ? ORDER BY row_id DESC LIMIT 1`
    ).get(String(eventId));

    return res.json(mapEventRow(row));
  } catch (err) {
    console.error('Error updating event status:', err);
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/state', (_req, res) => {
  try {
    if (!fs.existsSync(STATE_MD)) return res.json({ html: '<p>No STATE.md found.</p>' });
    const content = fs.readFileSync(STATE_MD, 'utf-8');
    res.json({ html: marked(content), raw: content });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/artifacts', (_req, res) => {
  try {
    if (!fs.existsSync(ARTIFACTS_DIR)) return res.json([]);

    const files = fs
      .readdirSync(ARTIFACTS_DIR)
      .filter((f) => !f.startsWith('.'))
      .map((f) => {
        const stat = fs.statSync(path.join(ARTIFACTS_DIR, f));
        return {
          name: f,
          size: stat.size,
          modified: stat.mtime,
          isDir: stat.isDirectory(),
        };
      })
      .filter((f) => !f.isDir)
      .sort((a, b) => new Date(b.modified) - new Date(a.modified));

    res.json(files);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/artifacts/:filename', (req, res) => {
  try {
    const filePath = path.join(ARTIFACTS_DIR, req.params.filename);
    const resolved = path.resolve(filePath);
    const allowedRoot = path.resolve(ARTIFACTS_DIR);

    if (!resolved.startsWith(allowedRoot)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (!fs.existsSync(resolved)) {
      return res.status(404).json({ error: 'Not found' });
    }

    const content = fs.readFileSync(resolved, 'utf-8');
    if (req.params.filename.endsWith('.md')) {
      return res.json({ html: marked(content), raw: content });
    }

    return res.json({ raw: content });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`OML Event Log running at http://localhost:${PORT}`);
  if (!db) {
    console.warn(`Events database unavailable at ${EVENTS_DB}`);
  } else {
    console.log(`Events database connected (${DB_READ_ONLY ? 'read-only' : 'writable'})`);
  }
});
