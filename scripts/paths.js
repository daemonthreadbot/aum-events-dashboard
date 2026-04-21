const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');

function resolveDefaultWorkspace() {
  const openclaw = path.join(os.homedir(), '.openclaw', 'workspace');
  if (fs.existsSync(openclaw)) return openclaw;
  return path.join(REPO_ROOT, 'data');
}

function resolveWorkspace() {
  return process.env.WORKSPACE_PATH || resolveDefaultWorkspace();
}

function resolveEventsDbPath() {
  if (process.env.EVENTS_DB_PATH) return process.env.EVENTS_DB_PATH;
  return path.join(resolveWorkspace(), 'ARTIFACTS', 'events.db');
}

function resolveStateMdPath() {
  return process.env.STATE_MD_PATH || path.join(resolveWorkspace(), 'STATE.md');
}

function resolveArtifactsDir() {
  return process.env.ARTIFACTS_DIR || path.join(resolveWorkspace(), 'ARTIFACTS');
}

function resolveSchemaPath() {
  return process.env.EVENTS_SCHEMA_PATH || path.join(REPO_ROOT, 'schema', 'events.sql');
}

module.exports = {
  resolveWorkspace,
  resolveEventsDbPath,
  resolveStateMdPath,
  resolveArtifactsDir,
  resolveSchemaPath,
  REPO_ROOT,
};
