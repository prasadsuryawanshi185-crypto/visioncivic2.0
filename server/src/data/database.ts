import fs from 'fs';
import { DatabaseSchema } from '../types/index.js';
import { buildSeedDatabase } from './seed.js';
import { DB_FILE, ensureServerDirs } from '../utils/paths.js';

let dbCache: DatabaseSchema | null = null;

export function loadDb(): DatabaseSchema {
  if (dbCache) return dbCache;
  ensureServerDirs();

  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as DatabaseSchema;
      if (parsed && Array.isArray(parsed.issues) && Array.isArray(parsed.wards)) {
        dbCache = parsed;
        return dbCache;
      }
    } catch (err) {
      console.warn('Corrupt database JSON detected, reseeding fresh demo database:', err);
    }
  }

  dbCache = buildSeedDatabase();
  saveDb(dbCache);
  return dbCache;
}

export function saveDb(db: DatabaseSchema): void {
  ensureServerDirs();
  dbCache = db;
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function resetDb(): DatabaseSchema {
  const fresh = buildSeedDatabase();
  saveDb(fresh);
  return fresh;
}

export function getDbFilePath(): string {
  return DB_FILE;
}
