import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = 5096;
const BASE = `http://localhost:${PORT}`;
const SERVER_ENTRY = path.resolve('dist/server.js');
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'civicsense-storage-'));
const DATA_DIR = path.join(TMP_ROOT, 'data');
const UPLOADS_DIR = path.join(TMP_ROOT, 'uploads');

// Minimal valid 1x1 PNG binary
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(extraEnv = {}) {
  return spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'production',
      JWT_SECRET: 'storage_test_secret_minimum_32_characters_long',
      CLIENT_ORIGIN: 'https://client-tau-wheat-72.vercel.app',
      CIVICSENSE_DATA_DIR: DATA_DIR,
      CIVICSENSE_UPLOADS_DIR: UPLOADS_DIR,
      GEMINI_API_KEY: '',
      DISABLE_SLA_SCHEDULER: 'true',
      DATABASE_URL: '',
      RENDER: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(250);
  }
  throw new Error('Server failed to become healthy');
}

async function jsonReq(urlPath, opts = {}) {
  const res = await fetch(`${BASE}${urlPath}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`[PASS] ${name}`);
  passed += 1;
}

let serverProc = startServer();
try {
  const health1 = await waitForHealth();

  await test('Health exposes honest storage diagnostics & Node version', async () => {
    assert.ok(health1.nodeVersion.startsWith('v24.') || health1.nodeVersion.startsWith('v22.'));
    assert.equal(health1.storage.mode, 'LOCAL_PERSISTENT_DISK');
    assert.equal(health1.storage.schemaMigrationsApplied, 2);
  });

  const autLogin = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'authority@civicsense.demo', password: 'demo123' }),
  });
  assert.equal(autLogin.status, 200);
  const autH = { Authorization: `Bearer ${autLogin.body.data.token}` };

  // Register a brand-new citizen
  const regRes = await jsonReq('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Durable Citizen QA',
      email: 'durable-qa@civicsense.test',
      password: 'password123',
    }),
  });
  assert.equal(regRes.status, 201);
  const citH = { Authorization: `Bearer ${regRes.body.data.token}` };

  await test('RBAC restricts storage diagnostics & backup endpoints to AUTHORITY', async () => {
    const r1 = await jsonReq('/api/admin/storage/status', { headers: citH });
    assert.equal(r1.status, 403);
    const r2 = await jsonReq('/api/admin/storage/backup', { headers: citH });
    assert.equal(r2.status, 403);

    const ok = await jsonReq('/api/admin/storage/status', { headers: autH });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.schemaMigrations.length, 2);
  });

  // Upload a valid PNG image via /api/analyze
  let uploadedFilename = '';
  await test('Uploaded photo is mirrored into SQLite uploaded_media BLOB store', async () => {
    const fd = new FormData();
    fd.append('image', new Blob([TINY_PNG], { type: 'image/png' }), 'test-pothole.png');
    const res = await fetch(`${BASE}/api/analyze`, { method: 'POST', body: fd });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.ok(body.data.imageUrl.startsWith('/uploads/'));
    uploadedFilename = path.basename(body.data.imageUrl);

    const status = await jsonReq('/api/admin/storage/status', { headers: autH });
    assert.ok(status.body.data.sqliteMediaMirrorCount >= 1);
  });

  // Wipe JSON file AND disk upload file, then restart -> verify FULL recovery from SQLite mirror!
  await test('Recovers registered user, complaints & deleted upload from SQLite mirror after disk wipe', async () => {
    serverProc.kill();
    await sleep(600);

    // Delete core JSON file and disk image file (simulating accidental loss of JSON/uploads cache)
    const jsonFile = path.join(DATA_DIR, 'civicsense-db.json');
    const diskUpload = path.join(UPLOADS_DIR, uploadedFilename);
    assert.ok(fs.existsSync(jsonFile));
    assert.ok(fs.existsSync(diskUpload));
    fs.unlinkSync(jsonFile);
    fs.unlinkSync(diskUpload);

    serverProc = startServer();
    await waitForHealth();

    // Newly registered user MUST still be able to log in (NOT lost or reseeded!)
    const loginAfter = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'durable-qa@civicsense.test', password: 'password123' }),
    });
    assert.equal(loginAfter.status, 200, 'Registered user must recover from SQLite app_state_store mirror');

    // Deleted photo MUST still be served and self-healed to disk!
    const imgRes = await fetch(`${BASE}/uploads/${uploadedFilename}`);
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('x-storage-source'), 'SQLITE_MIRROR');
    const bytes = Buffer.from(await imgRes.arrayBuffer());
    assert.equal(bytes.length, TINY_PNG.length);
    assert.ok(fs.existsSync(diskUpload), 'Disk cache should self-heal after SQLite mirror read');
  });

  await test('Backup export returns core state checksum, users, and media inventory', async () => {
    const bak = await jsonReq('/api/admin/storage/backup', { headers: autH });
    assert.equal(bak.status, 200);
    assert.ok(bak.body.data.coreStateChecksum);
    assert.ok(bak.body.data.coreData.users.some((u) => u.email === 'durable-qa@civicsense.test'));
    assert.ok(bak.body.data.mediaInventory.some((m) => m.filename === uploadedFilename));
  });

  await test('Detects Render ephemeral environment honestly when DATABASE_URL is missing', async () => {
    serverProc.kill();
    await sleep(600);
    serverProc = startServer({ RENDER: 'true', CIVICSENSE_DISK_MOUNTED: 'false', DATABASE_URL: '' });
    const h = await waitForHealth();
    assert.equal(h.storage.mode, 'EPHEMERAL_LOCAL_WARNING');
    assert.equal(h.storage.durableAcrossRedeploys, false);
  });

  await test('Pre-migration backup file preserved on disk', async () => {
    assert.ok(fs.existsSync(path.join(DATA_DIR, 'civicsense-db.pre-migration.json')));
  });

  console.log(`\nALL ${passed} PERSISTENT STORAGE & MIGRATION TESTS PASSED`);
} finally {
  serverProc.kill();
  await sleep(500);
  try {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}
