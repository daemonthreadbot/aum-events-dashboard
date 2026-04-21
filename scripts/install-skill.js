const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_SKILL_DIR = path.resolve(__dirname, '..', 'skill');
const OPENCLAW_SKILLS_DIR = path.join(os.homedir(), '.openclaw', 'skills');
const TARGET = path.join(OPENCLAW_SKILLS_DIR, 'oml-event-log');

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirSync(s, d);
    else fs.copyFileSync(s, d);
  }
}

function safeLstat(p) {
  try { return fs.lstatSync(p); } catch { return null; }
}

function main() {
  if (!fs.existsSync(REPO_SKILL_DIR)) {
    console.error(`Skill source missing: ${REPO_SKILL_DIR}`);
    process.exit(1);
  }

  if (!fs.existsSync(OPENCLAW_SKILLS_DIR)) {
    console.log(`~/.openclaw/skills/ not found — openclaw does not appear to be installed.`);
    console.log(`Skipping skill install (this is optional — the server still works standalone).`);
    process.exit(0);
  }

  const existing = safeLstat(TARGET);
  if (existing) {
    if (existing.isSymbolicLink()) {
      const current = fs.readlinkSync(TARGET);
      if (path.resolve(current) === REPO_SKILL_DIR) {
        console.log(`Skill already installed at ${TARGET}`);
        process.exit(0);
      }
    }
    console.error(`Refusing to overwrite existing path at ${TARGET}`);
    console.error(`Remove it manually and re-run if you want to replace it.`);
    process.exit(1);
  }

  try {
    if (process.platform === 'win32') {
      copyDirSync(REPO_SKILL_DIR, TARGET);
      console.log(`Skill copied to ${TARGET} (Windows: copy, not symlink)`);
    } else {
      fs.symlinkSync(REPO_SKILL_DIR, TARGET, 'dir');
      console.log(`Skill symlinked: ${TARGET} -> ${REPO_SKILL_DIR}`);
    }
    console.log(`\nNext: restart openclaw. The skill activates on-demand when logging lifecycle events.`);
  } catch (err) {
    console.error(`Failed to install skill: ${err.message}`);
    process.exit(1);
  }
}

main();
