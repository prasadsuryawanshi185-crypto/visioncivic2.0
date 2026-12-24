import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import path from 'path';
import apiRoutes from './routes/api.routes.js';
import { getDbFilePath, loadDb, reloadDbFromDisk } from './data/database.js';
import { closeAccountabilityDb, getAccountabilityDb, setSqliteMutationHook } from './data/accountabilityDb.js';
import {
  closeRemoteStorage,
  getStorageStatus,
  initializePersistentStorage,
  readUploadedMedia,
  scheduleSqliteRemoteSync,
} from './data/persistentStorage.js';
import { startSlaScheduler, stopSlaScheduler } from './services/slaEngine.service.js';
import { requireDurableCommit, securityHeaders } from './middleware/security.middleware.js';
import { SERVER_ROOT, SQLITE_DB_FILE, UPLOADS_DIR, ensureServerDirs } from './utils/paths.js';

// Always load server/.env regardless of the launch working directory
dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

const app = express();
const PORT = Number(process.env.PORT) || 5000;

app.set('trust proxy', 1);
app.use(securityHeaders);
ensureServerDirs();

const configuredOrigins = (process.env.CLIENT_ORIGIN || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const allowedOrigins = new Set<string>([
  ...configuredOrigins,
  ...(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:5173', 'http://localhost:3000']),
]);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/+$/, '');
      if (allowedOrigins.has(normalized)) {
        return callback(null, true);
      }
      if (process.env.NODE_ENV !== 'production' && /^http:\/\/localhost:\d+$/.test(normalized)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '12mb' }));
app.use(express.urlencoded({ extended: true, limit: '12mb' }));

// Static uploads with self-healing SQLite BLOB / PostgreSQL BYTEA fallback
app.use('/uploads', express.static(UPLOADS_DIR));
app.get('/uploads/:filename', async (req, res) => {
  try {
    const filename = path.basename(req.params.filename || '');
    if (!filename || filename.includes('..')) {
      return res.status(400).json({ success: false, message: 'Invalid filename.' });
    }
    const media = await readUploadedMedia(filename);
    if (!media) {
      return res.status(404).json({ success: false, message: 'Image not found.' });
    }
    res.setHeader('Content-Type', media.mimeType);
    res.setHeader('X-Storage-Source', media.source);
    return res.send(media.buffer);
  } catch {
    return res.status(500).json({ success: false, message: 'Failed retrieving image.' });
  }
});

// API routes (all mutating routes await PostgreSQL COMMIT before returning 2xx)
app.use('/api', requireDurableCommit, apiRoutes);

// Health check with honest persistence & runtime status
app.get('/health', (_req, res) => {
  const key = process.env.GEMINI_API_KEY;
  const geminiConfigured = Boolean(key && key.trim().length > 10 && !key.includes('your_gemini_api_key'));
  const db = loadDb();
  const storage = getStorageStatus();
  res.json({
    status: 'online',
    service: 'CivicSense Smart Civic Infrastructure Engine',
    nodeVersion: process.version,
    geminiConfigured,
    persistence:
      storage.mode === 'REMOTE_POSTGRES'
        ? 'PostgreSQL (core DB + SQLite accountability snapshot + BYTEA media) + local cache'
        : `JSON Store (${path.relative(process.cwd(), getDbFilePath()) || 'server/data/civicsense-db.json'}) + SQLite (${path.relative(process.cwd(), SQLITE_DB_FILE) || 'server/data/civicsense-accountability.sqlite'})`,
    storage: {
      mode: storage.mode,
      durableAcrossRedeploys: storage.durableAcrossRedeploys,
      zeroDebounceTransactionalWrites: storage.zeroDebounceTransactionalWrites,
      postgresConfigured: storage.postgresConfigured,
      postgresConnected: storage.postgresConnected,
      sqliteMediaMirrorCount: storage.sqliteMediaMirrorCount,
      schemaMigrationsApplied: storage.schemaMigrations.length,
    },
    registeredUsers: db.users.length,
    seededIssues: db.issues.length,
    wards: db.wards.length,
    timestamp: new Date().toISOString(),
  });
});

// Error handler for Multer/CORS
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Server Error:', err.message);
  res.status(400).json({ success: false, message: err.message || 'Request failed.' });
});

async function boot() {
  // 1. Initialize durable storage & run non-destructive migrations BEFORE serving traffic
  const storageInfo = await initializePersistentStorage();
  setSqliteMutationHook(scheduleSqliteRemoteSync);

  // 2. Load restored/migrated DB state & SQLite Accountability Engine
  const db = reloadDbFromDisk();
  getAccountabilityDb();
  startSlaScheduler(60_000);

  const server = app.listen(PORT, () => {
    const key = process.env.GEMINI_API_KEY;
    const geminiActive = Boolean(key && key.trim().length > 10 && !key.includes('your_gemini_api_key'));
    console.log(`\n==================================================`);
    console.log(`CivicSense API Server running on port ${PORT} (Node ${process.version})`);
    console.log(`API Base:     http://localhost:${PORT}/api`);
    console.log(`Health Check: http://localhost:${PORT}/health`);
    console.log(`Gemini AI:    ${geminiActive ? 'LIVE API ACTIVE' : 'LABELLED FALLBACK / DEMO MODE'}`);
    console.log(`Storage Mode: ${storageInfo.mode} (durable=${storageInfo.durableAcrossRedeploys})`);
    console.log(`Records:      ${db.users.length} users, ${db.issues.length} incidents across ${db.wards.length} wards`);
    console.log(`==================================================\n`);
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopSlaScheduler();
    await closeRemoteStorage();
    server.close(() => {
      closeAccountabilityDb();
      process.exit(0);
    });
    setTimeout(() => {
      closeAccountabilityDb();
      process.exit(0);
    }, 2000).unref();
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

boot().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
