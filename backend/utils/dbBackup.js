import fs from 'node:fs';
import path from 'node:path';
import db from '../db.js';
import { DATA_DIR } from '../config.js';

export const DB_BACKUP_DIR = path.join(DATA_DIR, 'backups');
const MAX_BACKUPS = 7;

function ensureBackupDir() {
  if (!fs.existsSync(DB_BACKUP_DIR)) {
    fs.mkdirSync(DB_BACKUP_DIR, { recursive: true });
  }
}

function formatDateTag(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function listDbBackups() {
  ensureBackupDir();
  return fs.readdirSync(DB_BACKUP_DIR)
    .filter(name => /^iptv-.*\.sqlite$/.test(name))
    .map(name => {
      const fullPath = path.join(DB_BACKUP_DIR, name);
      const stat = fs.statSync(fullPath);
      return {
        name,
        sizeBytes: stat.size,
        sizeMB: (stat.size / (1024 * 1024)).toFixed(2),
        createdAt: stat.mtime.toISOString()
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function backupDatabase({ manual = false } = {}) {
  ensureBackupDir();
  const tag = formatDateTag();
  const suffix = manual ? `-${Date.now().toString().slice(-6)}` : '';
  const filename = `iptv-${tag}${suffix}.sqlite`;
  const targetPath = path.join(DB_BACKUP_DIR, filename);

  if (!manual && fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }

  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);

  // Retention: keep newest MAX_BACKUPS files
  const all = listDbBackups();
  let pruned = 0;
  if (all.length > MAX_BACKUPS) {
    for (const old of all.slice(MAX_BACKUPS)) {
      try {
        fs.unlinkSync(path.join(DB_BACKUP_DIR, old.name));
        pruned++;
      } catch {}
    }
  }

  const stat = fs.statSync(targetPath);
  console.log(`[DbBackup] Created snapshot ${filename} (${(stat.size / 1024 / 1024).toFixed(2)} MB), pruned ${pruned} old backup(s).`);
  return {
    name: filename,
    sizeBytes: stat.size,
    sizeMB: (stat.size / (1024 * 1024)).toFixed(2),
    createdAt: stat.mtime.toISOString(),
    pruned
  };
}
