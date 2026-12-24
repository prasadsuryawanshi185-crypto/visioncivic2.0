import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = 5091;
const BASE = `http://localhost:${PORT}`;
const SERVER_ENTRY = path.resolve('dist/server.js');
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'civicsense-qa-'));
const DATA_DIR = path.join(TMP_ROOT, 'data');
const UPLOADS_DIR = path.join(TMP_ROOT, 'uploads');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(extraEnv = {}) {
  return spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'production',
      JWT_SECRET: 'qa_test_secret_minimum_32_characters_long',
      CLIENT_ORIGIN: 'https://client-tau-wheat-72.vercel.app',
      CIVICSENSE_DATA_DIR: DATA_DIR,
      CIVICSENSE_UPLOADS_DIR: UPLOADS_DIR,
      GEMINI_API_KEY: '', // Force deterministic fallback mode in automated tests
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(250);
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
  return { status: res.status, headers: res.headers, body };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`[PASS] ${name}`);
  passed += 1;
}

let serverProc = startServer();
try {
  await waitForHealth();

  let citToken = '';
  let autToken = '';
  let conToken = '';
  let createdIssueId = '';
  let spoofFileRejected = false;

  await test('Security headers present', async () => {
    const res = await fetch(`${BASE}/health`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  });

  await test('Wildcard evil *.vercel.app CORS blocked in production', async () => {
    const res = await fetch(`${BASE}/api/public/stats`, {
      headers: { Origin: 'https://evil-attacker.vercel.app' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  await test('Configured CLIENT_ORIGIN allowed via CORS', async () => {
    const res = await fetch(`${BASE}/api/public/stats`, {
      headers: { Origin: 'https://client-tau-wheat-72.vercel.app' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://client-tau-wheat-72.vercel.app');
  });

  await test('Auth logins succeed for CITIZEN, AUTHORITY, CONTRACTOR', async () => {
    const c = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'citizen@civicsense.demo', password: 'demo123' }),
    });
    const a = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'authority@civicsense.demo', password: 'demo123' }),
    });
    const k = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'contractor@civicsense.demo', password: 'demo123' }),
    });
    assert.equal(c.status, 200);
    assert.equal(a.status, 200);
    assert.equal(k.status, 200);
    citToken = c.body.data.token;
    autToken = a.body.data.token;
    conToken = k.body.data.token;
  });

  await test('Tampered JWT rejected with 401', async () => {
    const r = await jsonReq('/api/auth/me', {
      headers: { Authorization: `Bearer ${autToken}X` },
    });
    assert.equal(r.status, 401);
  });

  await test('RBAC blocks unauthenticated demo reset & citizen copilot/assign', async () => {
    const resetUnauth = await jsonReq('/api/admin/demo/reset', { method: 'POST' });
    assert.equal(resetUnauth.status, 401);
    const copCit = await jsonReq('/api/copilot/ask', {
      method: 'POST',
      headers: { Authorization: `Bearer ${citToken}` },
      body: JSON.stringify({ question: 'test' }),
    });
    assert.equal(copCit.status, 403);
    const assignCit = await jsonReq('/api/issues/CIV-1042/assign', {
      method: 'POST',
      headers: { Authorization: `Bearer ${citToken}` },
      body: JSON.stringify({ contractorId: 'CON-1' }),
    });
    assert.equal(assignCit.status, 403);
  });

  await test('PATCH /api/notifications/:id/read requires auth & enforces ownership', async () => {
    const unauth = await jsonReq('/api/notifications/NOTIF-1/read', { method: 'PATCH' });
    assert.equal(unauth.status, 401);
    const citTryAuthNotif = await jsonReq('/api/notifications/NOTIF-1/read', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${citToken}` },
    });
    assert.equal(citTryAuthNotif.status, 403);
    const autMark = await jsonReq('/api/notifications/NOTIF-1/read', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${autToken}` },
    });
    assert.equal(autMark.status, 200);
  });

  await test('Spoofed non-image upload rejected by magic-byte check & deleted', async () => {
    const form = new FormData();
    const fakePng = new Blob(['not-a-real-png-payload'], { type: 'image/png' });
    form.append('image', fakePng, 'spoof.png');
    const res = await fetch(`${BASE}/api/analyze`, { method: 'POST', body: form });
    assert.equal(res.status, 400);
    spoofFileRejected = true;
    const files = fs.existsSync(UPLOADS_DIR) ? fs.readdirSync(UPLOADS_DIR) : [];
    assert.equal(files.length, 0);
  });

  await test('AI fallback mode cleanly labelled when GEMINI_API_KEY absent', async () => {
    const ai = await jsonReq('/api/analyze', {
      method: 'POST',
      body: JSON.stringify({ hint: 'pothole.jpg' }),
    });
    assert.equal(ai.status, 200);
    assert.equal(ai.body.data.isDemoMode, true);
    assert.equal(ai.body.data.fallbackReason, 'NO_API_KEY');
  });

  await test('Full Citizen -> Duplicate -> Authority -> Contractor -> Human Verify lifecycle', async () => {
    // Citizen creates issue with offline draft idempotency key
    const createBody = {
      type: 'Pothole',
      severity: 'CRITICAL',
      latitude: 12.9722,
      longitude: 77.5936,
      locationName: 'QA Test Hospital Gate',
      description: 'Deep pothole near hospital ambulance lane',
      roadImportance: 'ARTERIAL',
      clientDraftId: 'QA-DRAFT-1',
    };
    const r1 = await jsonReq('/api/issues', {
      method: 'POST',
      headers: { Authorization: `Bearer ${citToken}` },
      body: JSON.stringify(createBody),
    });
    assert.equal(r1.status, 201);
    createdIssueId = r1.body.data.id;

    // Duplicate offline retry prevented
    const rRetry = await jsonReq('/api/issues', {
      method: 'POST',
      headers: { Authorization: `Bearer ${citToken}` },
      body: JSON.stringify(createBody),
    });
    assert.equal(rRetry.status, 200);
    assert.equal(rRetry.body.duplicatePrevented, true);
    assert.equal(rRetry.body.data.id, createdIssueId);

    // Root-cause explorer includes ALL issues (no .slice(0, 8) truncation)
    const rcAll = await jsonReq('/api/intelligence/root-cause');
    assert.ok(rcAll.body.data.length >= 12);

    // Authority cannot skip straight to human verify; must run contractor -> review
    const assign = await jsonReq(`/api/issues/${createdIssueId}/assign`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${autToken}` },
      body: JSON.stringify({ contractorId: 'CON-1', estimatedCostInr: 50000 }),
    });
    assert.equal(assign.status, 200);
    assert.equal(assign.body.data.issue.status, 'ASSIGNED');

    // Contractor uploads completion & marks resolved
    const comp = await jsonReq(`/api/issues/${createdIssueId}/completion-photo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${conToken}` },
      body: JSON.stringify({
        notes: 'Asphalt restored',
        afterImageUrl: 'https://images.unsplash.com/photo-1584467735871-8e85353a8413?auto=format&fit=crop&w=800&q=80',
      }),
    });
    assert.equal(comp.status, 200);
    assert.equal(comp.body.data.status, 'RESOLVED');

    // AI advisory scan CANNOT auto-certify status to VERIFIED
    const aiVer = await jsonReq(`/api/issues/${createdIssueId}/verify-ai`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${autToken}` },
    });
    assert.equal(aiVer.status, 200);
    assert.equal(aiVer.body.data.status, 'RESOLVED');
    assert.equal(aiVer.body.data.verification.humanStatus, 'AWAITING_HUMAN_REVIEW');

    // Human Authority approval sets VERIFIED, warranty & civic points
    const rev = await jsonReq(`/api/issues/${createdIssueId}/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${autToken}` },
      body: JSON.stringify({ decision: 'APPROVE', notes: 'Approved QA', warrantyMonths: 12 }),
    });
    assert.equal(rev.status, 200);
    assert.equal(rev.body.data.status, 'VERIFIED');
    assert.ok(rev.body.data.warrantyId);
  });

  await test('Zero PII email leaks in public endpoints', async () => {
    const pub = await jsonReq('/api/public/stats');
    assert.equal(pub.status, 200);
    const leaked = pub.body.data.publicIssues.filter((i) => i.reporterEmail).length;
    assert.equal(leaked, 0);
  });

  // Restart server and verify disk persistence!
  serverProc.kill();
  await sleep(700);
  serverProc = startServer();
  await waitForHealth();

  await test('Created & verified issue persisted across full server restart', async () => {
    const persisted = await jsonReq(`/api/issues/${createdIssueId}`);
    assert.equal(persisted.status, 200);
    assert.equal(persisted.body.data.status, 'VERIFIED');
    assert.equal(spoofFileRejected, true);
  });

  console.log(`\nQA_SUITE_PASSED: ${passed}/${passed} tests green.`);
} finally {
  serverProc.kill();
  fs.rmSync(TMP_ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
