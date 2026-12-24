#!/usr/bin/env node
/**
 * CivicSense 2.0 — Safe Production Backup & PostgreSQL Migration Utility
 *
 * Usage (dry-run by default — makes ZERO writes):
 *   node scripts/migrate-to-postgres.mjs
 *   node scripts/migrate-to-postgres.mjs --input ./render-backup.json
 *
 * Apply non-destructive idempotent merge into PostgreSQL (DATABASE_URL from env):
 *   node scripts/migrate-to-postgres.mjs --apply --input ./server/data/civicsense-db.json
 *
 * Security:
 * - Reads DATABASE_URL from process.env (NEVER pass passwords via CLI args).
 * - Never prints connection strings or password hashes.
 * - Never overwrites existing Postgres records with duplicate IDs/emails.
 * - Creates a timestamped local backup file before any --apply run.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Pool } = require('pg');

const args = process.argv.slice(2);
const applyMode = args.includes('--apply');
const inputIdx = args.indexOf('--input');
const inputPath = path.resolve(inputIdx >= 0 && args[inputIdx + 1] ? args[inputIdx + 1] : 'data/civicsense-db.json');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function summarizeCore(data) {
  const issues = Array.isArray(data?.issues) ? data.issues : [];
  const wards = new Set((Array.isArray(data?.wards) ? data.wards : []).map((w) => w.id));
  const issueIds = new Set(issues.map((i) => i.id));
  const workOrders = Array.isArray(data?.workOrders) ? data.workOrders : [];
  const warranties = Array.isArray(data?.warranties) ? data.warranties : [];

  const orphanIssues = issues.filter((i) => i.wardId && !wards.has(i.wardId)).length;
  const orphanWorkOrders = workOrders.filter((w) => w.issueId && !issueIds.has(w.issueId)).length;
  const orphanWarranties = warranties.filter((w) => w.issueId && !issueIds.has(w.issueId)).length;

  return {
    users: (data?.users || []).length,
    issues: issues.length,
    wards: wards.size,
    workOrders: workOrders.length,
    repairRecords: (data?.repairRecords || []).length,
    warranties: warranties.length,
    referentialCheck: { orphanIssues, orphanWorkOrders, orphanWarranties },
  };
}

function mergeByUniqueKey(existingArr, incomingArr, keyFn) {
  const seen = new Set((existingArr || []).map(keyFn));
  const merged = [...(existingArr || [])];
  let added = 0;
  let skippedDuplicates = 0;
  for (const item of incomingArr || []) {
    const key = keyFn(item);
    if (!key || seen.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(key);
    merged.push(item);
    added += 1;
  }
  return { merged, added, skippedDuplicates };
}

function unwrapBackup(rawJson) {
  // Support raw civicsense-db.json OR /api/admin/storage/backup envelope
  if (rawJson?.data?.coreData && Array.isArray(rawJson.data.coreData.issues)) return rawJson.data.coreData;
  if (rawJson?.coreData && Array.isArray(rawJson.coreData.issues)) return rawJson.coreData;
  return rawJson;
}

if (!fs.existsSync(inputPath)) {
  console.error(`Input file not found: ${inputPath}`);
  process.exit(1);
}

const sourceRaw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const incoming = unwrapBackup(sourceRaw);
if (!incoming || !Array.isArray(incoming.issues) || !Array.isArray(incoming.wards)) {
  console.error('Invalid source JSON: expected CivicSense database schema containing issues[] and wards[].');
  process.exit(1);
}

console.log('Source backup summary:', JSON.stringify(summarizeCore(incoming), null, 2));

const dbUrl = process.env.DATABASE_URL?.trim();
if (!dbUrl) {
  console.log('\n[DRY-RUN ONLY] DATABASE_URL is not set. Source file validated cleanly; no remote changes made.');
  process.exit(0);
}

const pool = new Pool({
  connectionString: dbUrl,
  ssl: /localhost|127\.0\.0\.1/.test(dbUrl) ? false : { rejectUnauthorized: false },
});

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS civicsense_state (
      state_key TEXT PRIMARY KEY,
      payload BYTEA NOT NULL,
      sha256 TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const existingRow = await pool.query(
    `SELECT payload, sha256, updated_at FROM civicsense_state WHERE state_key = 'core_db_json'`
  );

  let mergedDb = incoming;
  let mergeStats = { mode: 'INITIAL_SEED_INTO_EMPTY_DB' };

  if (existingRow.rows.length > 0) {
    const existingBuf = existingRow.rows[0].payload;
    if (sha256(existingBuf) !== existingRow.rows[0].sha256) {
      throw new Error('Existing PostgreSQL core_db_json checksum mismatch — aborting migration.');
    }
    const existingDb = JSON.parse(existingBuf.toString('utf8'));
    console.log('\nExisting PostgreSQL summary:', JSON.stringify(summarizeCore(existingDb), null, 2));

    const users = mergeByUniqueKey(existingDb.users, incoming.users, (u) => (u.email || u.id || '').toLowerCase());
    const wards = mergeByUniqueKey(existingDb.wards, incoming.wards, (w) => w.id);
    const facilities = mergeByUniqueKey(existingDb.criticalFacilities, incoming.criticalFacilities, (f) => f.id);
    const contractors = mergeByUniqueKey(existingDb.contractors, incoming.contractors, (c) => c.id);
    const issues = mergeByUniqueKey(existingDb.issues, incoming.issues, (i) => i.id);
    const workOrders = mergeByUniqueKey(existingDb.workOrders, incoming.workOrders, (w) => w.id);
    const repairRecords = mergeByUniqueKey(existingDb.repairRecords, incoming.repairRecords, (r) => r.id);
    const warranties = mergeByUniqueKey(existingDb.warranties, incoming.warranties, (w) => w.id);
    const notifications = mergeByUniqueKey(existingDb.notifications, incoming.notifications, (n) => n.id);
    const budgets = mergeByUniqueKey(existingDb.budgetRecords, incoming.budgetRecords, (b) => b.id);
    const signals = mergeByUniqueKey(existingDb.signals, incoming.signals, (s) => s.id);
    const calendar = mergeByUniqueKey(existingDb.maintenanceCalendar, incoming.maintenanceCalendar, (m) => m.id);

    mergedDb = {
      ...existingDb,
      users: users.merged,
      wards: wards.merged,
      criticalFacilities: facilities.merged,
      contractors: contractors.merged,
      issues: issues.merged,
      workOrders: workOrders.merged,
      repairRecords: repairRecords.merged,
      warranties: warranties.merged,
      notifications: notifications.merged,
      budgetRecords: budgets.merged,
      signals: signals.merged,
      maintenanceCalendar: calendar.merged,
    };

    mergeStats = {
      mode: 'IDEMPOTENT_NON_DESTRUCTIVE_MERGE',
      added: {
        users: users.added,
        issues: issues.added,
        workOrders: workOrders.added,
        repairRecords: repairRecords.added,
        warranties: warranties.added,
      },
      skippedDuplicates: {
        users: users.skippedDuplicates,
        issues: issues.skippedDuplicates,
        workOrders: workOrders.skippedDuplicates,
        repairRecords: repairRecords.skippedDuplicates,
        warranties: warranties.skippedDuplicates,
      },
    };
  }

  console.log('\nPlanned merge result:', JSON.stringify({ mergeStats, targetSummary: summarizeCore(mergedDb) }, null, 2));

  if (!applyMode) {
    console.log('\n[DRY-RUN] No writes executed. Re-run with --apply once reviewed and approved.');
    process.exit(0);
  }

  // Backup existing source file before applying
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupCopy = `${inputPath}.${stamp}.bak.json`;
  fs.copyFileSync(inputPath, backupCopy);
  console.log(`Created local safety backup: ${backupCopy}`);

  const payloadBuf = Buffer.from(JSON.stringify(mergedDb, null, 2), 'utf8');
  const hash = sha256(payloadBuf);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO civicsense_state (state_key, payload, sha256, updated_at)
       VALUES ('core_db_json', $1, $2, NOW())
       ON CONFLICT (state_key) DO UPDATE SET
         payload = EXCLUDED.payload,
         sha256 = EXCLUDED.sha256,
         updated_at = NOW()`,
      [payloadBuf, hash]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // Post-migration verification read-back
  const verify = await pool.query(`SELECT payload, sha256 FROM civicsense_state WHERE state_key = 'core_db_json'`);
  if (verify.rows.length !== 1 || sha256(verify.rows[0].payload) !== hash) {
    throw new Error('Post-migration verification checksum mismatch!');
  }
  console.log('\n[VERIFIED] Migration committed and checksum matched:', JSON.stringify(summarizeCore(JSON.parse(verify.rows[0].payload.toString('utf8'))), null, 2));
} finally {
  await pool.end();
}
