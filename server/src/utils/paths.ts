import path from 'path';
import fs from 'fs';

// Always resolve relative to the server package root unless overridden by env vars
export const SERVER_ROOT = path.resolve(__dirname, '..', '..');
export const DATA_DIR = process.env.CIVICSENSE_DATA_DIR
  ? path.resolve(process.env.CIVICSENSE_DATA_DIR)
  : path.join(SERVER_ROOT, 'data');
export const DB_FILE = path.join(DATA_DIR, 'civicsense-db.json');
export const SQLITE_DB_FILE = path.join(DATA_DIR, 'civicsense-accountability.sqlite');
export const UPLOADS_DIR = process.env.CIVICSENSE_UPLOADS_DIR
  ? path.resolve(process.env.CIVICSENSE_UPLOADS_DIR)
  : path.join(SERVER_ROOT, 'uploads');

export function ensureServerDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}
