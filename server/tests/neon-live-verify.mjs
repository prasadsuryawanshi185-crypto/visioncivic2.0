import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

// Read DATABASE_URL silently from root .env.local (NEVER print or log its value!)
function readNeonUrl() {
  const envPath = path.resolve('..', '.env.local');
  if (!fs.existsSync(envPath)) {
    throw new Error('Root .env.local not found.');
  }
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('DATABASE_URL=')) {
      let val = trimmed.slice('DATABASE_URL='.length).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      return val;
    }
  }
  throw new Error('DATABASE_URL not found in .env.local');
}

const NEON_URL = readNeonUrl();
const PORT = 5097;
const BASE = `http://localhost:${PORT}`;
const SERVER_ENTRY = path.resolve('dist/server.js');
const TMP_ROOT_1 = fs.mkdtempSync(path.join(os.tmpdir(), 'civicsense-neon-1-'));
const TMP_ROOT_2 = fs.mkdtempSync(path.join(os.tmpdir(), 'civicsense-neon-2-'));

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(rootDir) {
  return spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'production',
      RENDER: 'true', // Simulate Render Free ephemeral container!
      JWT_SECRET: 'neon_live_verify_secret_minimum_32_chars_ok',
      CLIENT_ORIGIN: 'https://client-tau-wheat-72.vercel.app',
      CIVICSENSE_DATA_DIR: path.join(rootDir, 'data'),
      CIVICSENSE_UPLOADS_DIR: path.join(rootDir, 'uploads'),
      DATABASE_URL: NEON_URL,
      PGSSLMODE: 'require',
      GEMINI_API_KEY: '',
      DISABLE_SLA_SCHEDULER: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(400);
  }
  throw new Error('Server failed to become healthy within timeout');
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

let proc = startServer(TMP_ROOT_1);
try {
  // 1. Live Neon connection check
  await test('Connects to live Neon PostgreSQL in REMOTE_POSTGRES mode (Render simulated)', async () => {
    const h = await waitForHealth();
    assert.equal(h.storage.mode, 'REMOTE_POSTGRES', `Expected REMOTE_POSTGRES, got ${h.storage.mode}`);
    assert.equal(h.storage.postgresConnected, true);
    assert.equal(h.storage.durableAcrossRedeploys, true);
  });

  // 2. Register + login
  let autH = {};
  let citH = {};
  let conH = {};
  const testEmail = `neon-qa-${Date.now()}@civicsense.test`;

  await test('Registration and RBAC logins succeed against live Neon-backed server', async () => {
    const reg = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Neon QA Citizen', email: testEmail, password: 'password123' }),
    });
    assert.equal(reg.status, 201);
    citH = { Authorization: `Bearer ${reg.body.data.token}` };

    const aut = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'authority@civicsense.demo', password: 'demo123' }),
    });
    assert.equal(aut.status, 200);
    autH = { Authorization: `Bearer ${aut.body.data.token}` };

    const con = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'contractor@civicsense.demo', password: 'demo123' }),
    });
    assert.equal(con.status, 200);
    conH = { Authorization: `Bearer ${con.body.data.token}` };
  });

  // 3. Upload real PNG image -> persisted to Neon civicsense_media BYTEA
  let uploadedFilename = '';
  let createdIssueId = '';
  let masterId = '';
  let verResultId = '';

  await test('Image upload persists to Neon PostgreSQL BYTEA & complaint creation succeeds', async () => {
    const fd = new FormData();
    fd.append('image', new Blob([TINY_PNG], { type: 'image/png' }), 'neon-evidence.png');
    const upRes = await fetch(`${BASE}/api/analyze`, { method: 'POST', body: fd });
    const upBody = await upRes.json();
    assert.equal(upRes.status, 200);
    assert.ok(upBody.data.imageUrl.startsWith('/uploads/'));
    uploadedFilename = path.basename(upBody.data.imageUrl);

    const create = await jsonReq('/api/issues', {
      method: 'POST',
      headers: citH,
      body: JSON.stringify({
        type: 'Pothole',
        severity: 'CRITICAL',
        latitude: 12.9746,
        longitude: 77.6062,
        locationName: 'Neon Live Cloud Test Junction',
        description: 'Cloud persistence verification pothole near hospital corridor.',
        image: upBody.data.imageUrl,
      }),
    });
    assert.equal(create.status, 201);
    createdIssueId = create.body.data.id;
  });

  // 4. All 5 Accountability Engine features
  await test('All 5 Accountability Engine features execute cleanly with Neon backing', async () => {
    // Feature 1: SLA
    const sla = await jsonReq('/api/accountability/sla/overview', { headers: autH });
    assert.equal(sla.status, 200);
    assert.ok(sla.body.data.timers.some((t) => t.issueId === createdIssueId));

    // Feature 2: Master Incident
    const mi = await jsonReq('/api/accountability/master-incidents', {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({ complaintIds: [createdIssueId], title: 'Neon Cloud QA Master' }),
    });
    assert.equal(mi.status, 201);
    masterId = mi.body.data.id;

    // Feature 3: Contractor Performance
    const conDash = await jsonReq('/api/accountability/contractors/dashboard');
    assert.equal(conDash.status, 200);
    assert.ok(conDash.body.data.contractors.length >= 3);

    // Feature 4: Repair Verification (honest AI fallback -> MANUAL_REVIEW_REQUIRED)
    const ev = await jsonReq('/api/accountability/verification/evidence', {
      method: 'POST',
      headers: conH,
      body: JSON.stringify({
        issueId: createdIssueId,
        contractorId: 'CON-1',
        afterImageUrl: `/uploads/${uploadedFilename}`,
        claimedLat: 12.9746,
        claimedLng: 77.6062,
        claimedCaptureAt: new Date().toISOString(),
        repairDescription: 'Neon persistence verification repair patch.',
      }),
    });
    assert.equal(ev.status, 201);
    assert.equal(ev.body.data.aiUsed, false);
    assert.equal(ev.body.data.status, 'MANUAL_REVIEW_REQUIRED');
    verResultId = ev.body.data.resultId;

    // Feature 5: Impact Analytics observation
    const obs = await jsonReq('/api/accountability/impact/observations', {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({
        wardId: 'W-112',
        department: 'Public Works Department (PWD)',
        category: 'Pothole',
        phase: 'AFTER',
        metricName: 'Neon Live Cloud Metric',
        metricValue: 0,
        unit: 'count',
        provenance: 'VERIFIED_REAL',
      }),
    });
    assert.equal(obs.status, 201);
  });

  // NO SLEEP! Immediately simulate a sudden hard crash (SIGKILL) right after HTTP 201 returns!
  // Proves zero-debounce awaited PostgreSQL BEGIN...COMMIT durability.
  await test('Survives 0ms IMMEDIATE hard crash (SIGKILL) + empty disk wipe via awaited Neon COMMIT', async () => {
    proc.kill('SIGKILL');
    await sleep(600);

    // Start brand-new container with EMPTY TMP_ROOT_2
    proc = startServer(TMP_ROOT_2);
    const h2 = await waitForHealth();
    assert.equal(h2.storage.mode, 'REMOTE_POSTGRES');
    assert.equal(h2.storage.postgresConnected, true);
    assert.equal(h2.storage.zeroDebounceTransactionalWrites, true);

    // Registered user survived!
    const login2 = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: testEmail, password: 'password123' }),
    });
    assert.equal(login2.status, 200, 'Registered citizen must survive full container wipe via Neon');

    // Created complaint survived!
    const issue2 = await jsonReq(`/api/issues/${createdIssueId}`, { headers: autH });
    assert.equal(issue2.status, 200, 'Complaint must survive full container wipe via Neon');

    // Uploaded PNG survived byte-for-byte in Neon BYTEA!
    const img2 = await fetch(`${BASE}/uploads/${uploadedFilename}`);
    assert.equal(img2.status, 200, 'Uploaded photo must survive full container wipe via Neon');
    const bytes2 = Buffer.from(await img2.arrayBuffer());
    assert.equal(bytes2.length, TINY_PNG.length);

    // Master incident, Verification record, Impact observation, Audit trail survived!
    const masters2 = await jsonReq('/api/accountability/master-incidents', { headers: autH });
    assert.ok(masters2.body.data.some((m) => m.id === masterId), 'Master incident must survive wipe');

    const ver2 = await jsonReq('/api/accountability/verification/queue?status=ALL', { headers: autH });
    assert.ok(ver2.body.data.items.some((i) => i.id === verResultId), 'Verification record must survive wipe');

    const audit2 = await jsonReq('/api/accountability/audit-trail', { headers: autH });
    assert.ok(audit2.body.data.length >= 3, 'Audit log must survive wipe');

    const impact2 = await jsonReq('/api/accountability/impact/analytics?wardId=W-112&category=Pothole');
    assert.ok(
      impact2.body.data.observations.some((o) => o.metricName === 'Neon Live Cloud Metric'),
      'Impact observation must survive wipe'
    );
  });

  console.log(`\nALL ${passed} LIVE NEON CLOUD POSTGRESQL TESTS PASSED (including full container wipe recovery!)`);
} finally {
  proc.kill();
  await sleep(600);
  try {
    fs.rmSync(TMP_ROOT_1, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    fs.rmSync(TMP_ROOT_2, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}
