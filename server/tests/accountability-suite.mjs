import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const PORT = 5094;
const BASE = `http://localhost:${PORT}`;
const SERVER_ENTRY = path.resolve('dist/server.js');
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'civicsense-acc-'));
const DATA_DIR = path.join(TMP_ROOT, 'data');
const UPLOADS_DIR = path.join(TMP_ROOT, 'uploads');
const SQLITE_PATH = path.join(DATA_DIR, 'civicsense-accountability.sqlite');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(extraEnv = {}) {
  return spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'production',
      JWT_SECRET: 'acc_test_secret_minimum_32_characters_long',
      CLIENT_ORIGIN: 'https://client-tau-wheat-72.vercel.app',
      CIVICSENSE_DATA_DIR: DATA_DIR,
      CIVICSENSE_UPLOADS_DIR: UPLOADS_DIR,
      GEMINI_API_KEY: '', // Deterministic fallback verification test
      DISABLE_SLA_SCHEDULER: 'true',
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
  await waitForHealth();

  // Logins
  const autLogin = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'authority@civicsense.demo', password: 'demo123' }),
  });
  const citLogin = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'citizen@civicsense.demo', password: 'demo123' }),
  });
  const conLogin = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'contractor@civicsense.demo', password: 'demo123' }),
  });
  assert.equal(autLogin.status, 200);
  assert.equal(citLogin.status, 200);
  assert.equal(conLogin.status, 200);

  const autH = { Authorization: `Bearer ${autLogin.body.data.token}` };
  const citH = { Authorization: `Bearer ${citLogin.body.data.token}` };
  const conH = { Authorization: `Bearer ${conLogin.body.data.token}` };

  // ==========================================
  // RBAC SECURITY
  // ==========================================
  await test('RBAC blocks citizen from SLA policy updates & verification decisions', async () => {
    const r1 = await jsonReq('/api/accountability/sla/policies', {
      method: 'POST',
      headers: citH,
      body: JSON.stringify({ category: 'Pothole', severity: 'HIGH', department: '*', resolutionHours: 12, acceptHours: 2, inactivityHours: 4, l1AfterHours: 3, l2AfterHours: 8, l3AfterHours: 12 }),
    });
    assert.equal(r1.status, 403);
    const r2 = await jsonReq('/api/accountability/sla/evaluate', { method: 'POST', headers: citH });
    assert.equal(r2.status, 403);
  });

  // ==========================================
  // FEATURE 1: SLA & ESCALATION ENGINE
  // ==========================================
  let slaIssueId = '';
  await test('SLA policy creation & monitor sync', async () => {
    const pol = await jsonReq('/api/accountability/sla/policies', {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({
        category: 'Pothole',
        severity: 'CRITICAL',
        department: '*',
        isEmergency: true,
        resolutionHours: 10,
        acceptHours: 2,
        inactivityHours: 4,
        warningPercent: 25,
        l1AfterHours: 2,
        l2AfterHours: 6,
        l3AfterHours: 12,
      }),
    });
    assert.equal(pol.status, 200);

    const created = await jsonReq('/api/issues', {
      method: 'POST',
      headers: citH,
      body: JSON.stringify({
        type: 'Pothole',
        severity: 'CRITICAL',
        latitude: 12.9746,
        longitude: 77.6062,
        locationName: 'Test SLA Junction',
        description: 'Deep arterial pothole blocking emergency ambulance bay entrance.',
      }),
    });
    assert.equal(created.status, 201);
    slaIssueId = created.body.data.id;

    const overview = await jsonReq('/api/accountability/sla/overview', { headers: autH });
    assert.equal(overview.status, 200);
    assert.ok(overview.body.data.timers.some((t) => t.issueId === slaIssueId));
    assert.equal(overview.body.data.smtpConfigured, false);
  });

  await test('SLA overdue/inactivity escalation & duplicate prevention', async () => {
    // Backdate assigned_at and last_progress_at in SQLite to simulate an overdue complaint
    const sqlDb = new DatabaseSync(SQLITE_PATH);
    const oldTime = new Date(Date.now() - 15 * 3600_000).toISOString();
    sqlDb.prepare('UPDATE sla_monitor_state SET assigned_at = ?, last_progress_at = ?, deadline_at = ? WHERE issue_id = ?').run(
      oldTime,
      oldTime,
      new Date(Date.now() - 5 * 3600_000).toISOString(),
      slaIssueId
    );
    sqlDb.close();

    const sweep1 = await jsonReq('/api/accountability/sla/evaluate', { method: 'POST', headers: autH });
    assert.equal(sweep1.status, 200);
    const hit1 = sweep1.body.data.newEscalations.filter((e) => e.issueId === slaIssueId);
    assert.ok(hit1.length >= 1, 'Expected overdue escalation event to be generated');

    // Second immediate sweep MUST NOT create duplicate escalation event
    const sweep2 = await jsonReq('/api/accountability/sla/evaluate', { method: 'POST', headers: autH });
    assert.equal(sweep2.status, 200);
    const hit2 = sweep2.body.data.newEscalations.filter((e) => e.issueId === slaIssueId);
    assert.equal(hit2.length, 0, 'Duplicate escalation event must be prevented');
  });

  // ==========================================
  // FEATURE 2: INTELLIGENT DUPLICATE MERGING
  // ==========================================
  let dupA = '';
  let dupB = '';
  let diffIssue = '';
  await test('Duplicate detection matches similar issue & rejects nearby different category', async () => {
    const rA = await jsonReq('/api/issues', {
      method: 'POST',
      headers: citH,
      body: JSON.stringify({
        type: 'Drainage Blockage',
        severity: 'HIGH',
        latitude: 12.931,
        longitude: 77.621,
        locationName: 'Test Market Culvert Gate',
        description: 'Stormwater drain culvert completely choked with plastic waste causing overflow',
      }),
    });
    const rB = await jsonReq('/api/issues', {
      method: 'POST',
      headers: citH,
      body: JSON.stringify({
        type: 'Drainage Blockage',
        severity: 'HIGH',
        latitude: 12.9312,
        longitude: 77.6211,
        locationName: 'Test Market Culvert Gate',
        description: 'Stormwater drain culvert choked with plastic debris overflowing onto curb',
      }),
    });
    const rDiff = await jsonReq('/api/issues', {
      method: 'POST',
      headers: citH,
      body: JSON.stringify({
        type: 'Broken Streetlight',
        severity: 'LOW',
        latitude: 12.93105,
        longitude: 77.62105,
        locationName: 'Test Market Pole 14',
        description: 'LED lamp driver flickering late at night near corner bench',
      }),
    });
    dupA = rA.body.data.id;
    dupB = rB.body.data.id;
    diffIssue = rDiff.body.data.id;

    const sug = await jsonReq('/api/accountability/duplicates/suggestions?minConfidence=50', { headers: autH });
    assert.equal(sug.status, 200);
    const hasMatch = sug.body.data.some(
      (s) => (s.sourceId === dupA && s.candidateId === dupB) || (s.sourceId === dupB && s.candidateId === dupA)
    );
    assert.ok(hasMatch, 'Expected duplicate pair between dupA and dupB');

    const hasWrongMatch = sug.body.data.some(
      (s) => (s.sourceId === dupA && s.candidateId === diffIssue) || (s.sourceId === diffIssue && s.candidateId === dupA)
    );
    assert.equal(hasWrongMatch, false, 'Nearby different-category issue must NOT be suggested as duplicate');
  });

  await test('Master incident merge, circular prevention, preserve originals & unlink', async () => {
    const merged = await jsonReq('/api/accountability/master-incidents', {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({
        complaintIds: [dupA, dupB],
        title: 'Market Culvert Drainage Cluster',
        reason: 'Automated QA merge test',
      }),
    });
    assert.equal(merged.status, 201);
    const masterId = merged.body.data.id;
    assert.equal(merged.body.data.totalLinkedReports, 2);
    // Same reporter submitted both -> uniqueAffectedCitizens must NOT be artificially inflated to 2!
    assert.equal(merged.body.data.uniqueAffectedCitizens, 1);

    // Circular link rejected
    const circular = await jsonReq('/api/accountability/master-incidents', {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({ complaintIds: [masterId] }),
    });
    assert.equal(circular.status, 400);

    // Unlink preserves original complaint
    const unlinked = await jsonReq(`/api/accountability/master-incidents/${masterId}/unlink/${dupB}`, {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({ reason: 'Testing unlink' }),
    });
    assert.equal(unlinked.status, 200);
    assert.equal(unlinked.body.data.totalLinkedReports, 1);

    const checkOrig = await jsonReq(`/api/issues/${dupB}`, { headers: autH });
    assert.equal(checkOrig.status, 200, 'Original complaint must remain preserved after unlink');
  });

  // ==========================================
  // FEATURE 3: CONTRACTOR PERFORMANCE ENGINE
  // ==========================================
  await test('Contractor insufficient data, repeat-failure penalty & weight recalculation', async () => {
    // Create brand-new contractor with 0 records => INSUFFICIENT_DATA
    const newCon = await jsonReq('/api/accountability/contractors/profile', {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({
        name: 'New Test Contractor Co',
        department: 'Public Works Department (PWD)',
        contactEmail: 'new@test.in',
      }),
    });
    assert.equal(newCon.status, 200);
    assert.equal(newCon.body.data.status, 'INSUFFICIENT_DATA');
    assert.equal(newCon.body.data.computedScore, null);
    assert.equal(newCon.body.data.displayScore, 'Insufficient data');

    // Check weight update recalculates cleanly
    const beforeDash = await jsonReq('/api/accountability/contractors/dashboard');
    assert.equal(beforeDash.status, 200);
    const con1Before = beforeDash.body.data.contractors.find((c) => c.id === 'CON-1');
    assert.ok(con1Before && con1Before.computedScore !== null);

    const wUp = await jsonReq('/api/accountability/contractors/weights', {
      method: 'PUT',
      headers: autH,
      body: JSON.stringify({
        repairQuality: 20,
        repeatFailure: 60, // Heavily penalize repeat failures
        citizenFeedback: 10,
        timelyCompletion: 5,
        verificationCompliance: 5,
      }),
    });
    assert.equal(wUp.status, 200);
    assert.equal(wUp.body.data.repeatFailure, 60);

    // Repeat failure factor should reduce score if contractor has repeat failures
    const afterDash = await jsonReq('/api/accountability/contractors/dashboard');
    const con1After = afterDash.body.data.contractors.find((c) => c.id === 'CON-1');
    assert.ok(con1After.factors.find((f) => f.key === 'repeatFailure').score < 100);
  });

  // ==========================================
  // FEATURE 4: AUTHENTICITY-BASED VERIFICATION
  // ==========================================
  await test('Verification flags bad GPS / future timestamp as SUSPICIOUS & AI fallback as MANUAL_REVIEW_REQUIRED', async () => {
    // Missing/invalid GPS far away (>250m) + future timestamp => SUSPICIOUS_EVIDENCE
    const badRes = await jsonReq('/api/accountability/verification/evidence', {
      method: 'POST',
      headers: conH,
      body: JSON.stringify({
        issueId: slaIssueId,
        contractorId: 'CON-1',
        afterImageUrl: 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=800&q=80',
        claimedLat: 13.05,
        claimedLng: 77.75,
        claimedCaptureAt: new Date(Date.now() + 86400_000).toISOString(), // Future timestamp!
        repairDescription: 'Completed asphalt patch test submission.',
      }),
    });
    assert.equal(badRes.status, 201);
    assert.equal(badRes.body.data.status, 'SUSPICIOUS_EVIDENCE');
    assert.equal(badRes.body.data.aiUsed, false, 'Fallback mode must never claim aiUsed=true');

    // Good GPS & timestamp, but Gemini key empty => MANUAL_REVIEW_REQUIRED (never claims AI verified)
    const fbRes = await jsonReq('/api/accountability/verification/evidence', {
      method: 'POST',
      headers: conH,
      body: JSON.stringify({
        issueId: slaIssueId,
        contractorId: 'CON-1',
        afterImageUrl: 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=800&q=80',
        claimedLat: 12.9746,
        claimedLng: 77.6062,
        claimedCaptureAt: new Date().toISOString(),
        repairDescription: 'Filled pothole with hot-mix bitumen and compacted thoroughly.',
      }),
    });
    assert.equal(fbRes.status, 201);
    assert.equal(fbRes.body.data.aiUsed, false);
    assert.equal(fbRes.body.data.status, 'MANUAL_REVIEW_REQUIRED');

    // Official approval persists audit trail
    const dec = await jsonReq(`/api/accountability/verification/${fbRes.body.data.resultId}/decision`, {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({ decision: 'VERIFIED', notes: 'Approved after visual spot inspection.' }),
    });
    assert.equal(dec.status, 200);
    assert.equal(dec.body.data.status, 'VERIFIED');

    // Citizen disagreement reopens & flags for neutral review
    const citFlag = await jsonReq('/api/accountability/verification/citizen-confirm', {
      method: 'POST',
      headers: citH,
      body: JSON.stringify({
        issueId: slaIssueId,
        confirmedResolved: false,
        requestReinspection: true,
        rating: 2,
        comment: 'Edge is crumbling again after heavy truck passed.',
      }),
    });
    assert.equal(citFlag.status, 201);
    assert.equal(citFlag.body.data.status, 'REOPENED');
  });

  // ==========================================
  // FEATURE 5: IMPACT ANALYTICS
  // ==========================================
  await test('Impact analytics computes before/after deltas, provenance & respects filters', async () => {
    const obs1 = await jsonReq('/api/accountability/impact/observations', {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({
        wardId: 'W-112',
        department: 'Public Works Department (PWD)',
        category: 'Pothole',
        phase: 'BEFORE',
        metricName: 'QA Pothole Depth',
        metricValue: 10,
        unit: 'cm',
        provenance: 'VERIFIED_REAL',
      }),
    });
    assert.equal(obs1.status, 201);

    const obs2 = await jsonReq('/api/accountability/impact/observations', {
      method: 'POST',
      headers: autH,
      body: JSON.stringify({
        wardId: 'W-112',
        department: 'Public Works Department (PWD)',
        category: 'Pothole',
        phase: 'AFTER',
        metricName: 'QA Pothole Depth',
        metricValue: 0,
        unit: 'cm',
        provenance: 'VERIFIED_REAL',
      }),
    });
    assert.equal(obs2.status, 201);

    const ana = await jsonReq('/api/accountability/impact/analytics?period=monthly&wardId=W-112&category=Pothole');
    assert.equal(ana.status, 200);
    assert.equal(ana.body.data.beforeAfterComparisons.length, 1);
    assert.ok(ana.body.data.beforeAfterComparisons[0].improvementPercent > 0);
    assert.ok(ana.body.data.provenanceCounts.VERIFIED_REAL >= 2);
  });

  // ==========================================
  // RESTART-SAFE PERSISTENCE CHECK
  // ==========================================
  await test('SQLite state & audit trail survive full server restart', async () => {
    serverProc.kill();
    await sleep(600);
    serverProc = startServer();
    await waitForHealth();

    const audit = await jsonReq('/api/accountability/audit-trail', { headers: autH });
    assert.equal(audit.status, 200);
    assert.ok(audit.body.data.length >= 5, 'Expected persisted SQLite audit log records after restart');
  });

  console.log(`\nALL ${passed} ACCOUNTABILITY & IMPACT ENGINE TESTS PASSED`);
} finally {
  serverProc.kill();
  await sleep(500);
  try {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}
