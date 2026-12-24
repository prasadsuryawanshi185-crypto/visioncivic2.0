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
  zeroDebounceTransactionalWrites: boolean;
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
  zeroDebounceTransactionalWrites: true,
  postgresConfigured: false,
  postgresConnected: false,
  renderEnvironment: false,
  renderDiskPathPresent: false,
  lastPostgresSyncAt: null,
  lastMigrationNote: null,
  lastError: null,
};

let pgPool: Pool | null = null;
let latestCoreJson: string | null = null;
let dirtyCore = false;
let dirtySqlite = false;
let commitChain: Promise<void> = Promise.resolve();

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
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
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
  state.renderDiskPathPresent =
    process.env.CIVICSENSE_DISK_MOUNTED === 'true' ||
    (state.renderEnvironment &&
      fs.existsSync('/opt/render/project/src/server/data') &&
      process.env.RENDER_PERSISTENT_DISK === 'true');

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
      max: 6,
      connectionTimeoutMillis: 12_000,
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

    const existingCore = await pgPool.query<{ payload: Buffer; sha256: string }>(
      `SELECT payload, sha256 FROM civicsense_state WHERE state_key = 'core_db_json'`
    );
    const existingSqlite = await pgPool.query<{ payload: Buffer; sha256: string }>(
      `SELECT payload, sha256 FROM civicsense_state WHERE state_key = 'accountability_sqlite'`
    );

    if (existingCore.rows.length > 0) {
      const coreBuf = existingCore.rows[0].payload;
      if (sha256(coreBuf) !== existingCore.rows[0].sha256) {
        throw new Error('PostgreSQL core_db_json checksum mismatch detected on boot.');
      }
      writeAtomic(DB_FILE, coreBuf);

      if (existingSqlite.rows.length > 0) {
        const sqlBuf = existingSqlite.rows[0].payload;
        if (sha256(sqlBuf) !== existingSqlite.rows[0].sha256) {
          throw new Error('PostgreSQL accountability_sqlite checksum mismatch detected on boot.');
        }
        closeAccountabilityDb();
        writeAtomic(SQLITE_DB_FILE, sqlBuf);
        for (const sidecar of [`${SQLITE_DB_FILE}-wal`, `${SQLITE_DB_FILE}-shm`]) {
          try {
            if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
          } catch {}
        }
      }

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
      state.lastMigrationNote = `Restored state from PostgreSQL (core DB + ${existingSqlite.rows.length ? 'SQLite snapshot' : 'fresh SQLite'} + ${restoredFiles} media file(s) rehydrated).`;
      console.log(`[Storage] ${state.lastMigrationNote}`);
    } else {
      createOneTimePreMigrationBackup();
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        if (fs.existsSync(DB_FILE)) {
          const buf = fs.readFileSync(DB_FILE);
          await client.query(
            `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
             VALUES ('core_db_json', $1, $2, NOW())
             ON CONFLICT (state_key) DO NOTHING`,
            [buf, sha256(buf)]
          );
        }
        getAccountabilityDb();
        const snap = createConsistentSqliteSnapshotBuffer();
        if (snap) {
          await client.query(
            `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
             VALUES ('accountability_sqlite', $1, $2, NOW())
             ON CONFLICT (state_key) DO NOTHING`,
            [snap, sha256(snap)]
          );
        }
        let migratedMedia = 0;
        if (fs.existsSync(UPLOADS_DIR)) {
          for (const entry of fs.readdirSync(UPLOADS_DIR)) {
            const full = path.join(UPLOADS_DIR, entry);
            if (!fs.statSync(full).isFile()) continue;
            const buf = fs.readFileSync(full);
            if (!isValidImageBuffer(buf)) continue;
            await client.query(
              `INSERT INTO civicsense_media (filename, mime_type, byte_size, sha256, data_blob, created_at)
               VALUES ($1, $2, $3, $4, $5, NOW())
               ON CONFLICT (filename) DO NOTHING`,
              [entry, detectMimeFromExt(entry), buf.length, sha256(buf), buf]
            );
            migratedMedia += 1;
          }
        }
        await client.query('COMMIT');
        state.lastPostgresSyncAt = new Date().toISOString();
        state.lastMigrationNote = `Initial transactional migration to PostgreSQL completed (${migratedMedia} existing image(s) preserved).`;
        console.log(`[Storage] ${state.lastMigrationNote}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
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

  if (fs.existsSync(DB_FILE)) {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    db.prepare(
      `INSERT INTO app_state_store (state_key, payload_json, sha256, schema_version, updated_at)
       VALUES ('core_db_json', ?, ?, 1, ?)
       ON CONFLICT(state_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         sha256 = excluded.sha256,
         updated_at = excluded.updated_at`
    ).run(raw, sha256(raw), now);
  }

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
      '[Storage WARNING] Running on Render WITHOUT DATABASE_URL or confirmed persistent disk! Data WILL be lost on container restarts/redeploys.'
    );
  }
  return { ...state };
}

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

/**
 * Mirrors core JSON synchronously to SQLite and marks PostgreSQL dirty for immediate transactional commit.
 * No 400ms debounce timer — callers await `awaitDurableCommit()` before returning HTTP success.
 */
export function mirrorCoreDbSnapshot(jsonString: string): void {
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

  latestCoreJson = jsonString;
  dirtyCore = true;
}

/**
 * Marks SQLite accountability DB dirty for immediate transactional commit (no 1000ms debounce).
 */
export function scheduleSqliteRemoteSync(): void {
  dirtySqlite = true;
}

/**
 * Executes a serialized, atomic PostgreSQL BEGIN...COMMIT transaction persisting
 * any dirty core JSON and/or SQLite accountability snapshot BEFORE returning success.
 * Throws if PostgreSQL is active and the transaction fails (caller returns HTTP 503).
 */
export function awaitDurableCommit(options?: { includeCore?: boolean; includeSqlite?: boolean }): Promise<void> {
  if (!pgPool || !state.postgresConnected) {
    return Promise.resolve();
  }

  const runCommit = async () => {
    if (!pgPool || !state.postgresConnected) return;
    const writeCore = Boolean(options?.includeCore || dirtyCore);
    const writeSqlite = Boolean(options?.includeSqlite || dirtySqlite);
    if (!writeCore && !writeSqlite) return;

    const corePayload = writeCore
      ? latestCoreJson ?? (fs.existsSync(DB_FILE) ? fs.readFileSync(DB_FILE, 'utf8') : null)
      : null;
    const sqliteBuf = writeSqlite ? createConsistentSqliteSnapshotBuffer() : null;
    if (!corePayload && !sqliteBuf) return;

    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      if (corePayload) {
        const coreBuf = Buffer.from(corePayload, 'utf8');
        await client.query(
          `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
           VALUES ('core_db_json', $1, $2, NOW())
           ON CONFLICT (state_key) DO UPDATE SET
             payload = EXCLUDED.payload,
             sha256 = EXCLUDED.sha256,
             updated_at = NOW()`,
          [coreBuf, sha256(coreBuf)]
        );
      }
      if (sqliteBuf) {
        await client.query(
          `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
           VALUES ('accountability_sqlite', $1, $2, NOW())
           ON CONFLICT (state_key) DO UPDATE SET
             payload = EXCLUDED.payload,
             sha256 = EXCLUDED.sha256,
             updated_at = NOW()`,
          [sqliteBuf, sha256(sqliteBuf)]
        );
      }
      await client.query('COMMIT');
      if (writeCore) dirtyCore = false;
      if (writeSqlite) dirtySqlite = false;
      state.lastPostgresSyncAt = new Date().toISOString();
      state.lastError = null;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      state.lastError = err instanceof Error ? err.message : String(err);
      throw new Error(`Durable database commit failed: ${state.lastError}`);
    } finally {
      client.release();
    }
  };

  // Serialize commits so concurrent requests never overwrite newer snapshots
  const next = commitChain.then(runCommit, runCommit);
  commitChain = next.catch(() => {});
  return next;
}

export async function flushPendingRemoteSync(): Promise<void> {
  await awaitDurableCommit({ includeCore: dirtyCore, includeSqlite: dirtySqlite });
}

export async function closeRemoteStorage(): Promise<void> {
  try {
    await flushPendingRemoteSync();
  } catch (err) {
    console.error('[Storage] Error flushing on shutdown:', err instanceof Error ? err.message : err);
  }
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
  dirtySqlite = true;

  // 2. If PostgreSQL is active, commit image + updated SQLite mirror transactionally BEFORE returning
  if (pgPool && state.postgresConnected) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO civicsense_media (filename, mime_type, byte_size, sha256, data_blob, created_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (filename) DO UPDATE SET
           mime_type = EXCLUDED.mime_type,
           byte_size = EXCLUDED.byte_size,
           sha256 = EXCLUDED.sha256,
           data_blob = EXCLUDED.data_blob`,
        [safeName, normalizedMime, buf.length, hash, buf]
      );
      await client.query('COMMIT');
      state.lastPostgresSyncAt = new Date().toISOString();
      state.lastError = null;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      state.lastError = err instanceof Error ? err.message : String(err);
      throw new Error(`Durable media commit failed: ${state.lastError}`);
    } finally {
      client.release();
    }
    await awaitDurableCommit({ includeSqlite: true });
  }
}

export async function readUploadedMedia(
  filename: string
): Promise<{ buffer: Buffer; mimeType: string; source: string } | null> {
  const safeName = path.basename(filename);
  const fullPath = path.join(UPLOADS_DIR, safeName);

  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    return {
      buffer: fs.readFileSync(fullPath),
      mimeType: detectMimeFromExt(safeName),
      source: 'DISK_CACHE',
    };
  }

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
    pendingCoreSync: dirtyCore,
    pendingSqliteSync: dirtySqlite,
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
    .prepare(
      `SELECT filename, mime_type, byte_size, sha256, storage_backend, created_at FROM uploaded_media ORDER BY created_at DESC`
    )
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
