import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { DATA_DIR, DB_FILE, SQLITE_DB_FILE, UPLOADS_DIR, ensureServerDirs } from '../utils/paths.js';
import {
  closeAccountabilityDb,
  createConsistentSqliteSnapshotBuffer,
  getAccountabilityDb,
} from './accountabilityDb.js';

export type StorageBackendMode = 'REMOTE_POSTGRES' | 'LOCAL_PERSISTENT_DISK' | 'EPHEMERAL_LOCAL_WARNING';

interface StorageDiagnostics {
  mode: StorageBackendMode;
  durableAcrossRedeploys: boolean;
  postgresConfigured: boolean;
  postgresConnected: boolean;
  renderEnvironment: boolean;
  renderDiskPathPresent: boolean;
  lastPostgresSyncAt: string | null;
  lastMigrationNote: string | null;
  lastError: string | null;
}

const state: StorageDiagnostics = {
  mode: 'LOCAL_PERSISTENT_DISK',
  durableAcrossRedeploys: true,
  postgresConfigured: false,
  postgresConnected: false,
  renderEnvironment: false,
  renderDiskPathPresent: false,
  lastPostgresSyncAt: null,
  lastMigrationNote: null,
  lastError: null,
};

let pgPool: Pool | null = null;
let sqliteSyncTimer: NodeJS.Timeout | null = null;
let coreDbSyncTimer: NodeJS.Timeout | null = null;
let pendingCoreJson: string | null = null;
let sqliteSyncInFlight = false;

function sha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function detectMimeFromExt(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function isValidImageBuffer(buf: Buffer): boolean {
  if (!buf || buf.length < 4) return false;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng =
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;
  const isWebp =
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP';
  return isJpeg || isPng || isWebp;
}

function shouldUseSsl(connectionString: string): boolean {
  const explicit = (process.env.PGSSLMODE || '').toLowerCase();
  if (explicit === 'disable') return false;
  if (explicit === 'require' || explicit === 'verify-full') return true;
  try {
    const parsed = new URL(connectionString);
    return !['localhost', '127.0.0.1'].includes(parsed.hostname);
  } catch {
    return true;
  }
}

function writeAtomic(filePath: string, data: string | Buffer): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, filePath);
}

function createOneTimePreMigrationBackup(): void {
  try {
    if (!fs.existsSync(DB_FILE)) return;
    const backupPath = path.join(DATA_DIR, 'civicsense-db.pre-migration.json');
    if (!fs.existsSync(backupPath)) {
      fs.copyFileSync(DB_FILE, backupPath);
      console.log(`[Storage] Created one-time pre-migration backup: ${backupPath}`);
    }
  } catch (err) {
    console.warn('[Storage] Unable to create pre-migration backup:', err instanceof Error ? err.message : err);
  }
}

function isOnRender(): boolean {
  return Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.RENDER_EXTERNAL_URL);
}

function computeStorageMode(): void {
  const dbUrl = process.env.DATABASE_URL?.trim();
  state.postgresConfigured = Boolean(dbUrl);
  state.renderEnvironment = isOnRender();
  // Detect Render persistent disk presence via explicit env or configured disk mount path
  state.renderDiskPathPresent =
    process.env.CIVICSENSE_DISK_MOUNTED === 'true' ||
    (state.renderEnvironment && fs.existsSync('/opt/render/project/src/server/data') && process.env.RENDER_PERSISTENT_DISK === 'true');

  if (state.postgresConnected) {
    state.mode = 'REMOTE_POSTGRES';
    state.durableAcrossRedeploys = true;
  } else if (state.renderEnvironment && !state.renderDiskPathPresent) {
    state.mode = 'EPHEMERAL_LOCAL_WARNING';
    state.durableAcrossRedeploys = false;
  } else {
    state.mode = 'LOCAL_PERSISTENT_DISK';
    state.durableAcrossRedeploys = true;
  }
}

async function initPostgresAndSync(): Promise<void> {
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) return;

  try {
    const ssl = shouldUseSsl(dbUrl) ? { rejectUnauthorized: false } : false;
    pgPool = new Pool({
      connectionString: dbUrl,
      ssl,
      max: 4,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
    });

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS civicsense_state (
        state_key TEXT PRIMARY KEY,
        payload BYTEA NOT NULL,
        sha256 TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS civicsense_media (
        filename TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        data_blob BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    state.postgresConnected = true;
    state.lastError = null;

    // 1. Check if PostgreSQL already holds a persisted core DB state
    const existingCore = await pgPool.query<{ payload: Buffer; sha256: string; updated_at: Date }>(
      `SELECT payload, sha256, updated_at FROM civicsense_state WHERE state_key = 'core_db_json'`
    );
    const existingSqlite = await pgPool.query<{ payload: Buffer; sha256: string; updated_at: Date }>(
      `SELECT payload, sha256, updated_at FROM civicsense_state WHERE state_key = 'accountability_sqlite'`
    );

    if (existingCore.rows.length > 0) {
      // Restore durable state onto local working files BEFORE loading DB caches
      const coreBuf = existingCore.rows[0].payload;
      if (sha256(coreBuf) === existingCore.rows[0].sha256) {
        writeAtomic(DB_FILE, coreBuf);
      }
      if (existingSqlite.rows.length > 0) {
        const sqlBuf = existingSqlite.rows[0].payload;
        if (sha256(sqlBuf) === existingSqlite.rows[0].sha256) {
          closeAccountabilityDb();
          writeAtomic(SQLITE_DB_FILE, sqlBuf);
          // Clear stale WAL/SHM sidecars after atomic snapshot restore
          for (const sidecar of [`${SQLITE_DB_FILE}-wal`, `${SQLITE_DB_FILE}-shm`]) {
            try {
              if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
            } catch {}
          }
        }
      }
      // Hydrate any missing uploaded images from Postgres into local disk cache
      const mediaRows = await pgPool.query<{ filename: string; data_blob: Buffer }>(
        `SELECT filename, data_blob FROM civicsense_media`
      );
      let restoredFiles = 0;
      for (const row of mediaRows.rows) {
        const safeName = path.basename(row.filename);
        const targetPath = path.join(UPLOADS_DIR, safeName);
        if (!fs.existsSync(targetPath)) {
          writeAtomic(targetPath, row.data_blob);
          restoredFiles += 1;
        }
      }
      state.lastPostgresSyncAt = new Date().toISOString();
      state.lastMigrationNote = `Restored state from PostgreSQL (core DB + ${existingSqlite.rows.length ? 'SQLite snapshot' : 'fresh SQLite'} + ${restoredFiles} media file(s) rehydrated to cache).`;
      console.log(`[Storage] ${state.lastMigrationNote}`);
    } else {
      // First-time safe migration: preserve local existing JSON + SQLite + uploads into PostgreSQL
      createOneTimePreMigrationBackup();
      if (fs.existsSync(DB_FILE)) {
        const buf = fs.readFileSync(DB_FILE);
        await pgPool.query(
          `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
           VALUES ('core_db_json', $1, $2, NOW())
           ON CONFLICT (state_key) DO NOTHING`,
          [buf, sha256(buf)]
        );
      }
      // Ensure local SQLite migrations run and push initial snapshot
      getAccountabilityDb();
      const snap = createConsistentSqliteSnapshotBuffer();
      if (snap) {
        await pgPool.query(
          `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
           VALUES ('accountability_sqlite', $1, $2, NOW())
           ON CONFLICT (state_key) DO NOTHING`,
          [snap, sha256(snap)]
        );
      }
      // Migrate existing uploaded images from disk into Postgres
      let migratedMedia = 0;
      if (fs.existsSync(UPLOADS_DIR)) {
        for (const entry of fs.readdirSync(UPLOADS_DIR)) {
          const full = path.join(UPLOADS_DIR, entry);
          if (!fs.statSync(full).isFile()) continue;
          const buf = fs.readFileSync(full);
          if (!isValidImageBuffer(buf)) continue;
          await pgPool.query(
            `INSERT INTO civicsense_media (filename, mime_type, byte_size, sha256, data_blob, created_at)
             VALUES ($1, $2, $3, $4, $5, NOW())
             ON CONFLICT (filename) DO NOTHING`,
            [entry, detectMimeFromExt(entry), buf.length, sha256(buf), buf]
          );
          migratedMedia += 1;
        }
      }
      state.lastPostgresSyncAt = new Date().toISOString();
      state.lastMigrationNote = `Initial migration to PostgreSQL completed (${migratedMedia} existing image(s) preserved).`;
      console.log(`[Storage] ${state.lastMigrationNote}`);
    }
  } catch (err) {
    state.postgresConnected = false;
    state.lastError = err instanceof Error ? err.message : String(err);
    console.error('[Storage] PostgreSQL initialization failed — falling back to local storage:', state.lastError);
    if (pgPool) {
      try {
        await pgPool.end();
      } catch {}
      pgPool = null;
    }
  }
}

function backfillLocalSqliteMirrors(): void {
  const db = getAccountabilityDb();
  const now = new Date().toISOString();

  // Backfill core DB JSON into SQLite app_state_store if present on disk
  if (fs.existsSync(DB_FILE)) {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const hash = sha256(raw);
    db.prepare(
      `INSERT INTO app_state_store (state_key, payload_json, sha256, schema_version, updated_at)
       VALUES ('core_db_json', ?, ?, 1, ?)
       ON CONFLICT(state_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         sha256 = excluded.sha256,
         updated_at = excluded.updated_at`
    ).run(raw, hash, now);
  }

  // Backfill any existing valid images in UPLOADS_DIR into SQLite uploaded_media
  if (fs.existsSync(UPLOADS_DIR)) {
    const ins = db.prepare(
      `INSERT OR IGNORE INTO uploaded_media (filename, mime_type, byte_size, sha256, data_blob, storage_backend, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const entry of fs.readdirSync(UPLOADS_DIR)) {
      const full = path.join(UPLOADS_DIR, entry);
      try {
        if (!fs.statSync(full).isFile()) continue;
        const buf = fs.readFileSync(full);
        if (!isValidImageBuffer(buf)) continue;
        ins.run(
          entry,
          detectMimeFromExt(entry),
          buf.length,
          sha256(buf),
          buf,
          state.postgresConnected ? 'REMOTE_POSTGRES_AND_SQLITE' : 'LOCAL_DISK_AND_SQLITE',
          now
        );
      } catch {}
    }
  }
}

export async function initializePersistentStorage(): Promise<StorageDiagnostics> {
  ensureServerDirs();
  createOneTimePreMigrationBackup();
  await initPostgresAndSync();
  computeStorageMode();
  backfillLocalSqliteMirrors();

  if (state.mode === 'EPHEMERAL_LOCAL_WARNING') {
    console.warn(
      '[Storage WARNING] Running on Render WITHOUT DATABASE_URL or confirmed persistent disk! Registered users, complaints, accountability records, and uploaded photos WILL be lost on container restarts/redeploys.'
    );
  }
  return { ...state };
}

/**
 * Recovery helper: if civicsense-db.json is missing on disk, check SQLite app_state_store before reseeding.
 */
export function tryRecoverCoreDbJsonFromSqlite(): string | null {
  try {
    if (!fs.existsSync(SQLITE_DB_FILE)) return null;
    const db = getAccountabilityDb();
    const row = db
      .prepare(`SELECT payload_json, sha256 FROM app_state_store WHERE state_key = 'core_db_json'`)
      .get() as { payload_json: string; sha256: string } | undefined;
    if (!row) return null;
    if (sha256(row.payload_json) !== row.sha256) return null;
    return row.payload_json;
  } catch {
    return null;
  }
}

export function mirrorCoreDbSnapshot(jsonString: string): void {
  // 1. Synchronous SQLite local mirror (only if SQLite already initialized to avoid circular boot init)
  try {
    if (fs.existsSync(SQLITE_DB_FILE)) {
      const db = getAccountabilityDb();
      db.prepare(
        `INSERT INTO app_state_store (state_key, payload_json, sha256, schema_version, updated_at)
         VALUES ('core_db_json', ?, ?, 1, ?)
         ON CONFLICT(state_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           sha256 = excluded.sha256,
           updated_at = excluded.updated_at`
      ).run(jsonString, sha256(jsonString), new Date().toISOString());
    }
  } catch {}

  // 2. Durable PostgreSQL mirror (debounced write, flushed cleanly on shutdown)
  if (!pgPool || !state.postgresConnected) return;
  pendingCoreJson = jsonString;
  if (coreDbSyncTimer) clearTimeout(coreDbSyncTimer);
  coreDbSyncTimer = setTimeout(() => {
    void pushPendingCoreJsonToPostgres();
  }, 400);
  if (coreDbSyncTimer.unref) coreDbSyncTimer.unref();
}

async function pushPendingCoreJsonToPostgres(): Promise<void> {
  if (!pgPool || !state.postgresConnected || !pendingCoreJson) return;
  const payload = pendingCoreJson;
  pendingCoreJson = null;
  try {
    const buf = Buffer.from(payload, 'utf8');
    await pgPool.query(
      `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
       VALUES ('core_db_json', $1, $2, NOW())
       ON CONFLICT (state_key) DO UPDATE SET
         payload = EXCLUDED.payload,
         sha256 = EXCLUDED.sha256,
         updated_at = NOW()`,
      [buf, sha256(buf)]
    );
    state.lastPostgresSyncAt = new Date().toISOString();
    state.lastError = null;
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    console.error('[Storage] Failed syncing core DB to PostgreSQL:', state.lastError);
  }
}

export function scheduleSqliteRemoteSync(): void {
  if (!pgPool || !state.postgresConnected) return;
  if (sqliteSyncTimer) clearTimeout(sqliteSyncTimer);
  sqliteSyncTimer = setTimeout(() => {
    void pushSqliteSnapshotToPostgres();
  }, 1000);
  if (sqliteSyncTimer.unref) sqliteSyncTimer.unref();
}

async function pushSqliteSnapshotToPostgres(): Promise<void> {
  if (!pgPool || !state.postgresConnected || sqliteSyncInFlight) return;
  sqliteSyncInFlight = true;
  try {
    const buf = createConsistentSqliteSnapshotBuffer();
    if (!buf) return;
    await pgPool.query(
      `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
       VALUES ('accountability_sqlite', $1, $2, NOW())
       ON CONFLICT (state_key) DO UPDATE SET
         payload = EXCLUDED.payload,
         sha256 = EXCLUDED.sha256,
         updated_at = NOW()`,
      [buf, sha256(buf)]
    );
    state.lastPostgresSyncAt = new Date().toISOString();
    state.lastError = null;
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    console.error('[Storage] Failed syncing SQLite snapshot to PostgreSQL:', state.lastError);
  } finally {
    sqliteSyncInFlight = false;
  }
}

export async function flushPendingRemoteSync(): Promise<void> {
  if (coreDbSyncTimer) {
    clearTimeout(coreDbSyncTimer);
    coreDbSyncTimer = null;
  }
  if (sqliteSyncTimer) {
    clearTimeout(sqliteSyncTimer);
    sqliteSyncTimer = null;
  }
  await pushPendingCoreJsonToPostgres();
  await pushSqliteSnapshotToPostgres();
}

export async function closeRemoteStorage(): Promise<void> {
  await flushPendingRemoteSync();
  if (pgPool) {
    try {
      await pgPool.end();
    } catch {}
    pgPool = null;
  }
}

export async function persistUploadedImage(filePath: string, filename: string, mimeType: string): Promise<void> {
  const safeName = path.basename(filename);
  const buf = fs.readFileSync(filePath);
  const hash = sha256(buf);
  const now = new Date().toISOString();
  const normalizedMime = mimeType && mimeType.startsWith('image/') ? mimeType : detectMimeFromExt(safeName);

  // 1. Always mirror into SQLite uploaded_media BLOB store
  const db = getAccountabilityDb();
  db.prepare(
    `INSERT INTO uploaded_media (filename, mime_type, byte_size, sha256, data_blob, storage_backend, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(filename) DO UPDATE SET
       mime_type = excluded.mime_type,
       byte_size = excluded.byte_size,
       sha256 = excluded.sha256,
       data_blob = excluded.data_blob,
       storage_backend = excluded.storage_backend`
  ).run(
    safeName,
    normalizedMime,
    buf.length,
    hash,
    buf,
    state.postgresConnected ? 'REMOTE_POSTGRES_AND_SQLITE' : 'LOCAL_DISK_AND_SQLITE',
    now
  );

  // 2. If PostgreSQL is active, persist durably in BYTEA table immediately
  if (pgPool && state.postgresConnected) {
    try {
      await pgPool.query(
        `INSERT INTO civicsense_media (filename, mime_type, byte_size, sha256, data_blob, created_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (filename) DO UPDATE SET
           mime_type = EXCLUDED.mime_type,
           byte_size = EXCLUDED.byte_size,
           sha256 = EXCLUDED.sha256,
           data_blob = EXCLUDED.data_blob`,
        [safeName, normalizedMime, buf.length, hash, buf]
      );
      state.lastPostgresSyncAt = new Date().toISOString();
    } catch (err) {
      state.lastError = err instanceof Error ? err.message : String(err);
      console.error('[Storage] Failed persisting uploaded media to PostgreSQL:', state.lastError);
    }
  }

  scheduleSqliteRemoteSync();
}

export async function readUploadedMedia(filename: string): Promise<{ buffer: Buffer; mimeType: string; source: string } | null> {
  const safeName = path.basename(filename);
  const fullPath = path.join(UPLOADS_DIR, safeName);

  // 1. Fast disk cache lookup
  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    return {
      buffer: fs.readFileSync(fullPath),
      mimeType: detectMimeFromExt(safeName),
      source: 'DISK_CACHE',
    };
  }

  // 2. SQLite BLOB mirror fallback + self-heal disk cache
  try {
    const db = getAccountabilityDb();
    const row = db
      .prepare('SELECT data_blob, mime_type FROM uploaded_media WHERE filename = ?')
      .get(safeName) as { data_blob: Uint8Array; mime_type: string } | undefined;
    if (row && row.data_blob) {
      const buf = Buffer.from(row.data_blob);
      writeAtomic(fullPath, buf);
      return { buffer: buf, mimeType: row.mime_type || detectMimeFromExt(safeName), source: 'SQLITE_MIRROR' };
    }
  } catch {}

  // 3. PostgreSQL BYTEA fallback + self-heal disk cache
  if (pgPool && state.postgresConnected) {
    try {
      const res = await pgPool.query<{ data_blob: Buffer; mime_type: string }>(
        'SELECT data_blob, mime_type FROM civicsense_media WHERE filename = $1',
        [safeName]
      );
      if (res.rows.length > 0) {
        const buf = res.rows[0].data_blob;
        writeAtomic(fullPath, buf);
        return {
          buffer: buf,
          mimeType: res.rows[0].mime_type || detectMimeFromExt(safeName),
          source: 'POSTGRES_MEDIA',
        };
      }
    } catch {}
  }

  return null;
}

export function getStorageStatus() {
  const db = getAccountabilityDb();
  const mediaRow = db
    .prepare('SELECT COUNT(*) AS count, COALESCE(SUM(byte_size), 0) AS bytes FROM uploaded_media')
    .get() as { count: number; bytes: number };
  const migRows = db
    .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
    .all() as Array<{ version: number; name: string; applied_at: string }>;
  const auditCount = (db.prepare('SELECT COUNT(*) AS c FROM accountability_audit_log').get() as { c: number }).c;

  const coreExists = fs.existsSync(DB_FILE);
  const sqliteExists = fs.existsSync(SQLITE_DB_FILE);
  const diskUploadsCount = fs.existsSync(UPLOADS_DIR)
    ? fs.readdirSync(UPLOADS_DIR).filter((f) => fs.statSync(path.join(UPLOADS_DIR, f)).isFile()).length
    : 0;

  return {
    ...state,
    dataDir: DATA_DIR,
    uploadsDir: UPLOADS_DIR,
    coreDbFileExists: coreExists,
    sqliteDbFileExists: sqliteExists,
    diskUploadsCount,
    sqliteMediaMirrorCount: Number(mediaRow.count),
    sqliteMediaMirrorBytes: Number(mediaRow.bytes),
    auditLogEntries: Number(auditCount),
    schemaMigrations: migRows,
  };
}

export function exportBackupSummary() {
  const db = getAccountabilityDb();
  const coreRow = db
    .prepare(`SELECT payload_json, sha256, updated_at FROM app_state_store WHERE state_key = 'core_db_json'`)
    .get() as { payload_json: string; sha256: string; updated_at: string } | undefined;
  const mediaMeta = db
    .prepare(`SELECT filename, mime_type, byte_size, sha256, storage_backend, created_at FROM uploaded_media ORDER BY created_at DESC`)
    .all() as Array<Record<string, unknown>>;

  return {
    exportedAt: new Date().toISOString(),
    storageStatus: getStorageStatus(),
    coreStateChecksum: coreRow?.sha256 || null,
    coreStateUpdatedAt: coreRow?.updated_at || null,
    coreData: coreRow ? JSON.parse(coreRow.payload_json) : null,
    mediaInventory: mediaMeta,
  };
}
