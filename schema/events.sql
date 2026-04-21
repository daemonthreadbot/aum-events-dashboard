CREATE TABLE IF NOT EXISTS events (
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

CREATE INDEX IF NOT EXISTS idx_event_id ON events(event_id);
CREATE INDEX IF NOT EXISTS idx_status ON events(status);
CREATE INDEX IF NOT EXISTS idx_domain ON events(domain);
CREATE INDEX IF NOT EXISTS idx_timestamp ON events(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_status_id ON events(status, event_id);
CREATE INDEX IF NOT EXISTS idx_tags ON events(tags);
