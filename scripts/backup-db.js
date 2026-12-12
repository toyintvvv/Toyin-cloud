#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const dataDir = path.resolve(process.env.DATA_DIR || '/data');
const dbPath = path.resolve(process.env.SQLITE_PATH || path.join(dataDir, 'data.sqlite'));
if (!dbPath.startsWith(dataDir + path.sep)) {
  console.error(`Refusing backup: SQLITE_PATH must be under DATA_DIR (${dataDir}).`);
  process.exit(1);
}
if (!fs.existsSync(dbPath)) {
  console.error(`Database not found at ${dbPath}; no backup created.`);
  process.exit(1);
}
const backupDir = path.join(dataDir, 'backups');
fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(backupDir, `data-${stamp}.sqlite`);
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
(async () => {
  try {
    await db.backup(target);
    fs.chmodSync(target, 0o600);
    const check = new Database(target, { readonly: true, fileMustExist: true });
    const result = check.pragma('integrity_check', { simple: true });
    check.close();
    if (result !== 'ok') throw new Error(`SQLite integrity_check failed: ${result}`);
    const files = fs.readdirSync(backupDir)
      .filter(name => /^data-.*\.sqlite$/.test(name))
      .sort()
      .reverse();
    for (const old of files.slice(14)) fs.rmSync(path.join(backupDir, old), { force: true });
    console.log(`Database backup created and verified: ${target}`);
  } catch (error) {
    try { fs.rmSync(target, { force: true }); } catch {}
    console.error(`Database backup failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    db.close();
  }
})();
