import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import path from 'path';
import apiRoutes from './routes/api.routes.js';
import { getDbFilePath, loadDb } from './data/database.js';
import { getAccountabilityDb, closeAccountabilityDb } from './data/accountabilityDb.js';
import { startSlaScheduler, stopSlaScheduler } from './services/slaEngine.service.js';
import { securityHeaders } from './middleware/security.middleware.js';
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

// Static uploads directory (always resolved to server/uploads/)
app.use('/uploads', express.static(UPLOADS_DIR));

// Initialize persistent JSON DB + normalized SQLite Accountability Engine on boot
const db = loadDb();
getAccountabilityDb();
startSlaScheduler(60_000);

// API routes
app.use('/api', apiRoutes);

// Health check
app.get('/health', (_req, res) => {
  const key = process.env.GEMINI_API_KEY;
  const geminiConfigured = Boolean(key && key.trim().length > 10 && !key.includes('your_gemini_api_key'));
  res.json({
    status: 'online',
    service: 'CivicSense Smart Civic Infrastructure Engine',
    geminiConfigured,
    persistence: `JSON Store (${path.relative(process.cwd(), getDbFilePath()) || 'server/data/civicsense-db.json'}) + SQLite (${path.relative(process.cwd(), SQLITE_DB_FILE) || 'server/data/civicsense-accountability.sqlite'})`,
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

const server = app.listen(PORT, () => {
  const key = process.env.GEMINI_API_KEY;
  const geminiActive = Boolean(key && key.trim().length > 10 && !key.includes('your_gemini_api_key'));
  console.log(`\n==================================================`);
  console.log(`CivicSense API Server running on port ${PORT}`);
  console.log(`API Base:     http://localhost:${PORT}/api`);
  console.log(`Health Check: http://localhost:${PORT}/health`);
  console.log(`Gemini AI:    ${geminiActive ? 'LIVE API ACTIVE' : 'LABELLED FALLBACK / DEMO MODE'}`);
  console.log(`Records:      ${db.issues.length} incidents across ${db.wards.length} wards`);
  console.log(`==================================================\n`);
});

function shutdown() {
  stopSlaScheduler();
  server.close(() => {
    closeAccountabilityDb();
    process.exit(0);
  });
  setTimeout(() => {
    closeAccountabilityDb();
    process.exit(0);
  }, 1500).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
