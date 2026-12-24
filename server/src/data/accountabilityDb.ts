import { DatabaseSync } from 'node:sqlite';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { SQLITE_DB_FILE, ensureServerDirs } from '../utils/paths.js';
import { loadDb } from './database.js';

let sqliteInstance: DatabaseSync | null = null;
let initializedPath: string | null = null;
let onMutationCallback: (() => void) | null = null;

export function setSqliteMutationHook(cb: () => void): void {
  onMutationCallback = cb;
}

export function getAccountabilityDb(): DatabaseSync {
  ensureServerDirs();
  if (sqliteInstance && initializedPath === SQLITE_DB_FILE) {
    return sqliteInstance;
  }
  sqliteInstance = new DatabaseSync(SQLITE_DB_FILE);
  initializedPath = SQLITE_DB_FILE;
  sqliteInstance.exec('PRAGMA journal_mode = WAL;');
  sqliteInstance.exec('PRAGMA foreign_keys = ON;');
  sqliteInstance.exec('PRAGMA busy_timeout = 5000;');
  runMigrations(sqliteInstance);
  syncBaselineData(sqliteInstance);
  return sqliteInstance;
}

export function closeAccountabilityDb(): void {
  if (sqliteInstance) {
    try {
      sqliteInstance.close();
    } catch {}
    sqliteInstance = null;
    initializedPath = null;
  }
}

export function getSqliteIfInitialized(): DatabaseSync | null {
  return sqliteInstance;
}

export function createConsistentSqliteSnapshotBuffer(): Buffer | null {
  if (!sqliteInstance) return null;
  const tmpFile = path.join(
    os.tmpdir(),
    `civicsense-snap-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
  );
  try {
    const escaped = tmpFile.replace(/'/g, "''");
    sqliteInstance.exec(`VACUUM INTO '${escaped}';`);
    return fs.readFileSync(tmpFile);
  } catch {
    try {
      sqliteInstance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      if (initializedPath && fs.existsSync(initializedPath)) {
        return fs.readFileSync(initializedPath);
      }
    } catch {}
    return null;
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {}
  }
}

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getAccountabilityDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    if (onMutationCallback) onMutationCallback();
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {}
    throw err;
  }
}

export function logAudit(
  db: DatabaseSync,
  entityType: string,
  entityId: string,
  action: string,
  actor: string,
  details: Record<string, unknown> = {}
): void {
  db.prepare(
    `INSERT INTO accountability_audit_log (id, entity_type, entity_id, action, actor, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `AUD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    entityType,
    entityId,
    action,
    actor,
    JSON.stringify(details),
    new Date().toISOString()
  );
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map((r) => r.version)
  );

  if (!applied.has(1)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS accountability_audit_log (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_entity ON accountability_audit_log(entity_type, entity_id);

      -- Feature 1: SLA & Escalation Engine
      CREATE TABLE IF NOT EXISTS sla_policies (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        department TEXT NOT NULL,
        is_emergency INTEGER NOT NULL DEFAULT 0,
        resolution_hours REAL NOT NULL,
        accept_hours REAL NOT NULL,
        inactivity_hours REAL NOT NULL,
        warning_percent REAL NOT NULL DEFAULT 25,
        l1_after_hours REAL NOT NULL,
        l2_after_hours REAL NOT NULL,
        l3_after_hours REAL NOT NULL,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sla_monitor_state (
        issue_id TEXT PRIMARY KEY,
        policy_id TEXT NOT NULL,
        assigned_at TEXT NOT NULL,
        accepted_at TEXT,
        last_progress_at TEXT NOT NULL,
        deadline_at TEXT NOT NULL,
        current_level INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL,
        remaining_minutes INTEGER NOT NULL DEFAULT 0,
        elapsed_percent REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (policy_id) REFERENCES sla_policies(id)
      );

      CREATE TABLE IF NOT EXISTS escalation_history (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL,
        from_level INTEGER NOT NULL,
        to_level INTEGER NOT NULL,
        reason_code TEXT NOT NULL,
        reason_message TEXT NOT NULL,
        target_role TEXT NOT NULL,
        triggered_by TEXT NOT NULL,
        email_sent INTEGER NOT NULL DEFAULT 0,
        email_status TEXT NOT NULL DEFAULT 'SMTP_NOT_CONFIGURED',
        created_at TEXT NOT NULL,
        UNIQUE(issue_id, to_level, reason_code)
      );
      CREATE INDEX IF NOT EXISTS idx_esc_issue ON escalation_history(issue_id);

      -- Feature 2: Intelligent Duplicate Merging Engine
      CREATE TABLE IF NOT EXISTS master_incidents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        ward_id TEXT NOT NULL,
        ward_name TEXT NOT NULL,
        department TEXT NOT NULL,
        center_lat REAL NOT NULL,
        center_lng REAL NOT NULL,
        status TEXT NOT NULL,
        combined_priority REAL NOT NULL,
        unique_affected_citizens INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS master_incident_links (
        id TEXT PRIMARY KEY,
        master_id TEXT NOT NULL,
        complaint_id TEXT NOT NULL,
        similarity_score REAL NOT NULL,
        link_method TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        linked_by TEXT NOT NULL,
        linked_at TEXT NOT NULL,
        unlinked_at TEXT,
        FOREIGN KEY (master_id) REFERENCES master_incidents(id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_active_complaint_link
        ON master_incident_links(complaint_id) WHERE status = 'ACTIVE';
      CREATE INDEX IF NOT EXISTS idx_master_links_master ON master_incident_links(master_id);

      CREATE TABLE IF NOT EXISTS duplicate_detections (
        id TEXT PRIMARY KEY,
        source_complaint_id TEXT NOT NULL,
        candidate_complaint_id TEXT NOT NULL,
        gps_distance_m REAL NOT NULL,
        category_match INTEGER NOT NULL,
        description_similarity REAL NOT NULL,
        time_delta_hours REAL NOT NULL,
        infra_match INTEGER NOT NULL,
        confidence_score REAL NOT NULL,
        decision TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
        breakdown_json TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        UNIQUE(source_complaint_id, candidate_complaint_id)
      );

      CREATE TABLE IF NOT EXISTS merge_audit_logs (
        id TEXT PRIMARY KEY,
        master_id TEXT NOT NULL,
        complaint_id TEXT,
        action TEXT NOT NULL,
        reason TEXT NOT NULL,
        actor TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      -- Feature 3: Contractor Performance Evaluation Engine
      CREATE TABLE IF NOT EXISTS contractor_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        department TEXT NOT NULL,
        contact_email TEXT NOT NULL,
        specializations_json TEXT NOT NULL,
        zones_json TEXT NOT NULL,
        active_crew_count INTEGER NOT NULL DEFAULT 4,
        is_demo_data INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS contractor_scoring_weights (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        repair_quality REAL NOT NULL DEFAULT 30,
        repeat_failure REAL NOT NULL DEFAULT 25,
        citizen_feedback REAL NOT NULL DEFAULT 20,
        timely_completion REAL NOT NULL DEFAULT 15,
        verification_compliance REAL NOT NULL DEFAULT 10,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS contractor_assignments (
        id TEXT PRIMARY KEY,
        contractor_id TEXT NOT NULL,
        issue_id TEXT NOT NULL,
        assigned_at TEXT NOT NULL,
        completed_at TEXT,
        due_at TEXT,
        verification_passed INTEGER,
        reopened INTEGER NOT NULL DEFAULT 0,
        repeat_failed INTEGER NOT NULL DEFAULT 0,
        evidence_complete INTEGER NOT NULL DEFAULT 0,
        source_provenance TEXT NOT NULL DEFAULT 'DEMO_SEED',
        FOREIGN KEY (contractor_id) REFERENCES contractor_profiles(id),
        UNIQUE(contractor_id, issue_id)
      );

      CREATE TABLE IF NOT EXISTS contractor_feedback (
        id TEXT PRIMARY KEY,
        contractor_id TEXT NOT NULL,
        issue_id TEXT NOT NULL,
        user_id TEXT,
        rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (contractor_id) REFERENCES contractor_profiles(id)
      );

      -- Feature 4: Authenticity-Based Resolution Verification Engine
      CREATE TABLE IF NOT EXISTS verification_weights (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        visual_improvement REAL NOT NULL DEFAULT 35,
        location_consistency REAL NOT NULL DEFAULT 20,
        timestamp_validity REAL NOT NULL DEFAULT 15,
        evidence_completeness REAL NOT NULL DEFAULT 15,
        citizen_confirmation REAL NOT NULL DEFAULT 15,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS repair_evidence (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL,
        contractor_id TEXT NOT NULL,
        submitted_by TEXT NOT NULL,
        before_image_url TEXT NOT NULL,
        after_image_url TEXT NOT NULL,
        claimed_lat REAL,
        claimed_lng REAL,
        claimed_capture_at TEXT,
        server_submitted_at TEXT NOT NULL,
        repair_description TEXT NOT NULL,
        completion_details TEXT NOT NULL,
        file_integrity_ok INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_evidence_issue ON repair_evidence(issue_id);

      CREATE TABLE IF NOT EXISTS verification_results (
        id TEXT PRIMARY KEY,
        evidence_id TEXT NOT NULL,
        issue_id TEXT NOT NULL,
        status TEXT NOT NULL,
        confidence_score REAL NOT NULL,
        ai_used INTEGER NOT NULL DEFAULT 0,
        ai_provider TEXT NOT NULL,
        ai_verdict TEXT NOT NULL,
        ai_explanation TEXT NOT NULL,
        checks_json TEXT NOT NULL,
        caveat TEXT NOT NULL,
        reviewed_by TEXT,
        reviewed_at TEXT,
        decision_notes TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (evidence_id) REFERENCES repair_evidence(id)
      );
      CREATE INDEX IF NOT EXISTS idx_ver_issue ON verification_results(issue_id);

      CREATE TABLE IF NOT EXISTS citizen_confirmations (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_label TEXT NOT NULL,
        confirmed_resolved INTEGER NOT NULL,
        request_reinspection INTEGER NOT NULL DEFAULT 0,
        rating INTEGER CHECK (rating BETWEEN 1 AND 5),
        comment TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      -- Feature 5: Impact-Based Performance Analytics Engine
      CREATE TABLE IF NOT EXISTS infrastructure_observations (
        id TEXT PRIMARY KEY,
        ward_id TEXT NOT NULL,
        department TEXT NOT NULL,
        category TEXT NOT NULL,
        issue_id TEXT,
        phase TEXT NOT NULL CHECK (phase IN ('BEFORE', 'AFTER', 'PERIODIC')),
        metric_name TEXT NOT NULL,
        metric_value REAL NOT NULL,
        unit TEXT NOT NULL,
        provenance TEXT NOT NULL CHECK (provenance IN ('VERIFIED_REAL', 'ESTIMATED', 'SIMULATED', 'MISSING')),
        notes TEXT NOT NULL DEFAULT '',
        observed_at TEXT NOT NULL,
        recorded_by TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_obs_ward ON infrastructure_observations(ward_id, category, phase);
    `);

    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      1,
      'initial_accountability_impact_engine',
      new Date().toISOString()
    );
  }

  if (!applied.has(2)) {
    db.exec(`
      -- v2: Unified Persistent Storage Mirror (Core JSON State + Uploaded Media BLOBs)
      CREATE TABLE IF NOT EXISTS app_state_store (
        state_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS uploaded_media (
        filename TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        data_blob BLOB NOT NULL,
        storage_backend TEXT NOT NULL DEFAULT 'LOCAL_DISK_AND_SQLITE',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_created ON uploaded_media(created_at DESC);
    `);

    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      2,
      'unified_persistent_state_and_media_mirror',
      new Date().toISOString()
    );
  }
}

function syncBaselineData(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const appDb = loadDb();

  // Default SLA policies (idempotent)
  const defaultPolicies = [
    ['POL-EMRG', '*', 'CRITICAL', '*', 1, 18, 2, 6, 25, 4, 12, 24],
    ['POL-POT-CRIT', 'Pothole', 'CRITICAL', 'Public Works Department (PWD)', 0, 24, 4, 8, 25, 6, 18, 36],
    ['POL-POT-HIGH', 'Pothole', 'HIGH', 'Public Works Department (PWD)', 0, 48, 6, 16, 25, 12, 36, 60],
    ['POL-DRN-CRIT', 'Drainage Blockage', 'CRITICAL', 'Stormwater & Drainage Board', 1, 16, 2, 6, 25, 4, 12, 24],
    ['POL-WTL-CRIT', 'Waterlogging', 'CRITICAL', 'Stormwater & Drainage Board', 1, 12, 2, 4, 25, 3, 8, 16],
    ['POL-LIGHT-HIGH', 'Broken Streetlight', 'HIGH', 'Electrical Utilities Department', 0, 48, 8, 18, 25, 14, 36, 64],
    ['POL-DEFAULT-HIGH', '*', 'HIGH', '*', 0, 48, 8, 18, 25, 12, 36, 64],
    ['POL-DEFAULT-MED', '*', 'MEDIUM', '*', 0, 120, 16, 36, 25, 36, 84, 144],
    ['POL-DEFAULT-LOW', '*', 'LOW', '*', 0, 240, 24, 72, 25, 72, 168, 288],
  ] as const;

  const insertPolicy = db.prepare(`
    INSERT OR IGNORE INTO sla_policies
      (id, category, severity, department, is_emergency, resolution_hours, accept_hours, inactivity_hours, warning_percent, l1_after_hours, l2_after_hours, l3_after_hours, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'System Seed', ?)
  `);
  for (const p of defaultPolicies) insertPolicy.run(...p, now);

  // Default scoring weights (idempotent)
  db.prepare(`
    INSERT OR IGNORE INTO contractor_scoring_weights
      (id, repair_quality, repeat_failure, citizen_feedback, timely_completion, verification_compliance, updated_by, updated_at)
    VALUES (1, 30, 25, 20, 15, 10, 'System Default', ?)
  `).run(now);

  db.prepare(`
    INSERT OR IGNORE INTO verification_weights
      (id, visual_improvement, location_consistency, timestamp_validity, evidence_completeness, citizen_confirmation, updated_by, updated_at)
    VALUES (1, 35, 20, 15, 15, 15, 'System Default', ?)
  `).run(now);

  // Sync contractors from existing DB without overwriting edits
  const deptByCon: Record<string, string> = {
    'CON-1': 'Public Works Department (PWD)',
    'CON-2': 'Stormwater & Drainage Board',
    'CON-3': 'Electrical Utilities Department',
  };
  const insCon = db.prepare(`
    INSERT OR IGNORE INTO contractor_profiles
      (id, name, department, contact_email, specializations_json, zones_json, active_crew_count, is_demo_data, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of appDb.contractors) {
    insCon.run(
      c.id,
      c.name,
      deptByCon[c.id] || 'Municipal Operations Cell',
      c.contactEmail,
      JSON.stringify(c.specialization),
      JSON.stringify(c.zoneCoverage),
      c.activeCrewCount,
      c.isDemoData ? 1 : 0,
      now
    );
  }

  // Sync existing repair records & assignments into SQLite (idempotent)
  const insAssign = db.prepare(`
    INSERT OR IGNORE INTO contractor_assignments
      (id, contractor_id, issue_id, assigned_at, completed_at, due_at, verification_passed, reopened, repeat_failed, evidence_complete, source_provenance)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const iss of appDb.issues) {
    if (!iss.assignedContractorId) continue;
    const wo = appDb.workOrders.find((w) => w.id === iss.workOrderId);
    insAssign.run(
      `ASG-${iss.id}`,
      iss.assignedContractorId,
      iss.id,
      wo?.createdAt || iss.createdAt,
      iss.resolvedAt || iss.verifiedAt || null,
      wo?.slaDueAt || null,
      iss.status === 'VERIFIED' ? 1 : iss.status === 'REOPENED' ? 0 : null,
      iss.status === 'REOPENED' ? 1 : 0,
      iss.repeatFailureInfo?.isRepeatFailure ? 1 : 0,
      iss.afterImage ? 1 : 0,
      iss.isDemoData ? 'SIMULATED' : 'VERIFIED_REAL'
    );
  }
  for (const rep of appDb.repairRecords) {
    if (!rep.issueId) {
      insAssign.run(
        `ASG-${rep.id}`,
        rep.contractorId,
        rep.id,
        rep.repairedAt,
        rep.repairedAt,
        null,
        rep.qualityOutcome === 'HELD' ? 1 : 0,
        rep.qualityOutcome === 'FAILED_AGAIN' ? 1 : 0,
        rep.qualityOutcome === 'FAILED_AGAIN' ? 1 : 0,
        1,
        rep.isDemoData ? 'SIMULATED' : 'VERIFIED_REAL'
      );
    }
  }

  // Seed initial citizen feedback rows if empty (labelled as demo seed)
  const fbCount = (db.prepare('SELECT COUNT(*) AS c FROM contractor_feedback').get() as { c: number }).c;
  if (fbCount === 0) {
    const insFb = db.prepare(`
      INSERT INTO contractor_feedback (id, contractor_id, issue_id, user_id, rating, comment, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insFb.run('FB-SEED-1', 'CON-1', 'CIV-611', 'USR-CIT-1', 5, 'Smooth patch held well after light rain (Demo seed).', now);
    insFb.run('FB-SEED-2', 'CON-1', 'CIV-1042', null, 2, 'Previous patch wore down quickly near hospital turn (Demo seed).', now);
    insFb.run('FB-SEED-3', 'CON-2', 'CIV-409', null, 3, 'Pump cleared part of lane; still awaiting full drain clearance (Demo seed).', now);
  }

  // Seed initial before/after infrastructure observations (explicitly labelled SIMULATED)
  const obsCount = (db.prepare('SELECT COUNT(*) AS c FROM infrastructure_observations').get() as { c: number }).c;
  if (obsCount === 0) {
    const insObs = db.prepare(`
      INSERT INTO infrastructure_observations
        (id, ward_id, department, category, issue_id, phase, metric_name, metric_value, unit, provenance, notes, observed_at, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const daysAgo = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
    insObs.run('OBS-1', 'W-112', 'Public Works Department (PWD)', 'Pothole', 'CIV-1042', 'BEFORE', 'Surface Pothole Count', 4, 'count', 'SIMULATED', 'Hospital approach baseline observation (demo seed).', daysAgo(12), 'System Seed');
    insObs.run('OBS-2', 'W-174', 'Public Works Department (PWD)', 'Pothole', 'CIV-611', 'BEFORE', 'Surface Pothole Count', 3, 'count', 'SIMULATED', 'HSR 27th Main pre-repair baseline (demo seed).', daysAgo(16), 'System Seed');
    insObs.run('OBS-3', 'W-174', 'Public Works Department (PWD)', 'Pothole', 'CIV-611', 'AFTER', 'Surface Pothole Count', 0, 'count', 'VERIFIED_REAL', 'Verified post-repair inspection.', daysAgo(3), 'Meera Krishnan');
    insObs.run('OBS-4', 'W-150', 'Stormwater & Drainage Board', 'Waterlogging', 'CIV-409', 'BEFORE', 'Standing Water Depth', 35, 'cm', 'ESTIMATED', 'Commuter-estimated standing water depth during rain.', daysAgo(4), 'System Seed');
    insObs.run('OBS-5', 'W-150', 'Stormwater & Drainage Board', 'Waterlogging', 'CIV-409', 'AFTER', 'Standing Water Depth', 5, 'cm', 'ESTIMATED', 'Post-pump estimate during dewatering operation.', daysAgo(1), 'System Seed');
    insObs.run('OBS-6', 'W-3', 'Stormwater & Drainage Board', 'Drainage Blockage', 'CIV-812', 'BEFORE', 'Blocked Inlets', 3, 'count', 'SIMULATED', 'Shivajinagar main commercial drain baseline (demo seed).', daysAgo(10), 'System Seed');
    insObs.run('OBS-7', 'W-88', 'Public Works Department (PWD)', 'Damaged Footpath', 'CIV-951', 'BEFORE', 'Broken Paver Slabs', 14, 'meters', 'ESTIMATED', 'Metro walk pre-repair measurement.', daysAgo(18), 'System Seed');
    insObs.run('OBS-8', 'W-88', 'Public Works Department (PWD)', 'Damaged Footpath', 'CIV-951', 'AFTER', 'Broken Paver Slabs', 0, 'meters', 'VERIFIED_REAL', 'Verified 14m paver strip restoration.', daysAgo(10), 'Meera Krishnan');
  }

  // Seed one flagship Master Incident linking CIV-1042 cleanly (idempotent)
  const miCount = (db.prepare('SELECT COUNT(*) AS c FROM master_incidents').get() as { c: number }).c;
  if (miCount === 0) {
    const civ1042 = appDb.issues.find((i) => i.id === 'CIV-1042');
    if (civ1042) {
      db.prepare(`
        INSERT OR IGNORE INTO master_incidents
          (id, title, category, ward_id, ward_name, department, center_lat, center_lng, status, combined_priority, unique_affected_citizens, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'System Seed', ?, ?)
      `).run(
        'MI-1042',
        'MG Road Hospital Junction Pothole Cluster',
        civ1042.type,
        civ1042.wardId,
        civ1042.wardName,
        civ1042.department,
        civ1042.latitude,
        civ1042.longitude,
        civ1042.status,
        civ1042.priorityScore,
        Math.max(1, civ1042.citizenReports.length),
        civ1042.createdAt,
        now
      );
      db.prepare(`
        INSERT OR IGNORE INTO master_incident_links
          (id, master_id, complaint_id, similarity_score, link_method, status, linked_by, linked_at)
        VALUES (?, ?, ?, 100, 'MANUAL_MERGE', 'ACTIVE', 'System Seed', ?)
      `).run('LNK-SEED-1042', 'MI-1042', 'CIV-1042', now);
      db.prepare(`
        INSERT INTO merge_audit_logs (id, master_id, complaint_id, action, reason, actor, created_at)
        VALUES (?, 'MI-1042', 'CIV-1042', 'MASTER_CREATED', 'Initialized flagship master incident for MG Road hospital corridor.', 'System Seed', ?)
      `).run('MAL-SEED-1', now);
    }
  }
}
