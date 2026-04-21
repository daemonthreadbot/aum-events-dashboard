const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { resolveEventsDbPath, resolveSchemaPath } = require('./paths');

const EVENTS_DB = resolveEventsDbPath();
const SCHEMA_PATH = resolveSchemaPath();

if (!fs.existsSync(SCHEMA_PATH)) {
  console.error(`Schema file missing: ${SCHEMA_PATH}`);
  process.exit(1);
}

fs.mkdirSync(path.dirname(EVENTS_DB), { recursive: true });
const db = new Database(EVENTS_DB);

const sql = fs.readFileSync(SCHEMA_PATH, 'utf-8');
db.exec(sql);

db.close();
console.log(`Initialized events DB at: ${EVENTS_DB}`);
