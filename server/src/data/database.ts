import fs from 'fs';
import { DatabaseSchema } from '../types/index.js';
import { buildSeedDatabase } from './seed.js';
import { DB_FILE, ensureServerDirs } from '../utils/paths.js';
import { mirrorCoreDbSnapshot, tryRecoverCoreDbJsonFromSqlite } from './persistentStorage.js';

let dbCache: DatabaseSchema | null = null;

export function reloadDbFromDisk(): DatabaseSchema {
  dbCache = null;
  return loadDb();
}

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
      console.warn('Corrupt database JSON detected, checking SQLite mirror before reseeding:', err);
    }
  }

  // Recovery step: if JSON file is missing or corrupt, recover from SQLite mirror BEFORE reseeding demo data
  const recoveredRaw = tryRecoverCoreDbJsonFromSqlite();
  if (recoveredRaw) {
    try {
      const recovered = JSON.parse(recoveredRaw) as DatabaseSchema;
      if (recovered && Array.isArray(recovered.issues) && Array.isArray(recovered.wards)) {
        dbCache = recovered;
        const tmpFile = `${DB_FILE}.tmp`;
        fs.writeFileSync(tmpFile, recoveredRaw, 'utf8');
        fs.renameSync(tmpFile, DB_FILE);
        console.log('[Storage] Recovered core DB from SQLite app_state_store mirror.');
        return dbCache;
      }
    } catch {}
  }

  dbCache = buildSeedDatabase();
  saveDb(dbCache);
  return dbCache;
}

export function saveDb(db: DatabaseSchema): void {
  ensureServerDirs();
  dbCache = db;
  const serialized = JSON.stringify(db, null, 2);
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, serialized, 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
  mirrorCoreDbSnapshot(serialized);
}

export function resetDb(): DatabaseSchema {
  const fresh = buildSeedDatabase();
  saveDb(fresh);
  return fresh;
}

export function getDbFilePath(): string {
  return DB_FILE;
}
