import crypto from 'crypto';
import { getAccountabilityDb, logAudit, withTransaction } from '../data/accountabilityDb.js';
import { loadDb, saveDb } from '../data/database.js';
import { awaitDurableCommit } from '../data/persistentStorage.js';
import { Issue } from '../types/index.js';
import { EscalationEvent, SlaMonitorState, SlaPolicy } from '../types/accountability.js';

const LEVEL_ROLE_LABELS: Record<number, string> = {
  0: 'Assigned Department',
  1: 'Department Supervisor',
  2: 'Municipal Administrator',
  3: 'Senior Authority',
};

let schedulerTimer: NodeJS.Timeout | null = null;
let isSweepRunning = false;

function mapPolicyRow(row: Record<string, unknown>): SlaPolicy {
  return {
    id: String(row.id),
    category: String(row.category),
    severity: String(row.severity),
    department: String(row.department),
    isEmergency: Boolean(row.is_emergency),
    resolutionHours: Number(row.resolution_hours),
    acceptHours: Number(row.accept_hours),
    inactivityHours: Number(row.inactivity_hours),
    warningPercent: Number(row.warning_percent),
    l1AfterHours: Number(row.l1_after_hours),
    l2AfterHours: Number(row.l2_after_hours),
    l3AfterHours: Number(row.l3_after_hours),
    updatedBy: String(row.updated_by),
    updatedAt: String(row.updated_at),
  };
}

function mapMonitorRow(row: Record<string, unknown>): SlaMonitorState {
  return {
    issueId: String(row.issue_id),
    policyId: String(row.policy_id),
    assignedAt: String(row.assigned_at),
    acceptedAt: row.accepted_at ? String(row.accepted_at) : null,
    lastProgressAt: String(row.last_progress_at),
    deadlineAt: String(row.deadline_at),
    currentLevel: Number(row.current_level),
    state: String(row.state) as SlaMonitorState['state'],
    remainingMinutes: Number(row.remaining_minutes),
    elapsedPercent: Number(row.elapsed_percent),
    updatedAt: String(row.updated_at),
  };
}

function mapEscalationRow(row: Record<string, unknown>): EscalationEvent {
  return {
    id: String(row.id),
    issueId: String(row.issue_id),
    fromLevel: Number(row.from_level),
    toLevel: Number(row.to_level),
    reasonCode: String(row.reason_code) as EscalationEvent['reasonCode'],
    reasonMessage: String(row.reason_message),
    targetRole: String(row.target_role),
    triggeredBy: String(row.triggered_by),
    emailSent: Boolean(row.email_sent),
    emailStatus: String(row.email_status),
    createdAt: String(row.created_at),
  };
}

export function listSlaPolicies(): SlaPolicy[] {
  const db = getAccountabilityDb();
  const rows = db
    .prepare('SELECT * FROM sla_policies ORDER BY is_emergency DESC, resolution_hours ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapPolicyRow);
}

export function upsertSlaPolicy(
  input: {
    id?: string;
    category: string;
    severity: string;
    department: string;
    isEmergency?: boolean;
    resolutionHours: number;
    acceptHours: number;
    inactivityHours: number;
    warningPercent?: number;
    l1AfterHours: number;
    l2AfterHours: number;
    l3AfterHours: number;
  },
  actor: string
): SlaPolicy {
  const resolutionHours = Math.max(1, Math.min(720, Number(input.resolutionHours) || 48));
  const acceptHours = Math.max(0.5, Math.min(resolutionHours, Number(input.acceptHours) || 4));
  const inactivityHours = Math.max(1, Math.min(resolutionHours * 2, Number(input.inactivityHours) || 12));
  const warningPercent = Math.max(5, Math.min(75, Number(input.warningPercent) || 25));
  const l1AfterHours = Math.max(0.5, Number(input.l1AfterHours) || Math.round(resolutionHours * 0.25));
  const l2AfterHours = Math.max(l1AfterHours, Number(input.l2AfterHours) || Math.round(resolutionHours * 0.75));
  const l3AfterHours = Math.max(l2AfterHours, Number(input.l3AfterHours) || Math.round(resolutionHours * 1.25));
  const now = new Date().toISOString();
  const id = input.id?.trim() || `POL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  return withTransaction((db) => {
    db.prepare(
      `INSERT INTO sla_policies
        (id, category, severity, department, is_emergency, resolution_hours, accept_hours, inactivity_hours, warning_percent, l1_after_hours, l2_after_hours, l3_after_hours, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        severity = excluded.severity,
        department = excluded.department,
        is_emergency = excluded.is_emergency,
        resolution_hours = excluded.resolution_hours,
        accept_hours = excluded.accept_hours,
        inactivity_hours = excluded.inactivity_hours,
        warning_percent = excluded.warning_percent,
        l1_after_hours = excluded.l1_after_hours,
        l2_after_hours = excluded.l2_after_hours,
        l3_after_hours = excluded.l3_after_hours,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`
    ).run(
      id,
      input.category || '*',
      (input.severity || '*').toUpperCase(),
      input.department || '*',
      input.isEmergency ? 1 : 0,
      resolutionHours,
      acceptHours,
      inactivityHours,
      warningPercent,
      l1AfterHours,
      l2AfterHours,
      l3AfterHours,
      actor,
      now
    );

    logAudit(db, 'SLA_POLICY', id, input.id ? 'POLICY_UPDATED' : 'POLICY_CREATED', actor, {
      category: input.category,
      severity: input.severity,
      department: input.department,
      resolutionHours,
    });

    const row = db.prepare('SELECT * FROM sla_policies WHERE id = ?').get(id) as Record<string, unknown>;
    return mapPolicyRow(row);
  });
}

export function deleteSlaPolicy(policyId: string, actor: string): boolean {
  return withTransaction((db) => {
    const inUse = (
      db.prepare('SELECT COUNT(*) AS c FROM sla_monitor_state WHERE policy_id = ?').get(policyId) as { c: number }
    ).c;
    if (inUse > 0) {
      throw new Error(`Policy ${policyId} is actively linked to ${inUse} complaint(s) and cannot be deleted.`);
    }
    const res = db.prepare('DELETE FROM sla_policies WHERE id = ?').run(policyId);
    if (Number(res.changes) > 0) {
      logAudit(db, 'SLA_POLICY', policyId, 'POLICY_DELETED', actor);
      return true;
    }
    return false;
  });
}

export function matchPolicyForIssue(
  issue: Pick<Issue, 'type' | 'severity' | 'department' | 'priorityLevel'>,
  policies?: SlaPolicy[]
): SlaPolicy {
  const list = policies ?? listSlaPolicies();
  const isEmergency = issue.severity === 'CRITICAL' || issue.priorityLevel === 'CRITICAL';

  let best: SlaPolicy | undefined;
  let bestScore = -1;
  for (const p of list) {
    const catOk = p.category === '*' || p.category.toLowerCase() === issue.type.toLowerCase();
    const sevOk = p.severity === '*' || p.severity.toUpperCase() === issue.severity.toUpperCase();
    const deptOk = p.department === '*' || p.department.toLowerCase() === issue.department.toLowerCase();
    if (!catOk || !sevOk || !deptOk) continue;

    let score = 0;
    if (p.category !== '*') score += 8;
    if (p.severity !== '*') score += 4;
    if (p.department !== '*') score += 2;
    if (p.isEmergency && isEmergency) score += 6;
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }

  return (
    best ||
    list[list.length - 1] || {
      id: 'POL-FALLBACK',
      category: '*',
      severity: '*',
      department: '*',
      isEmergency: false,
      resolutionHours: 72,
      acceptHours: 8,
      inactivityHours: 24,
      warningPercent: 25,
      l1AfterHours: 18,
      l2AfterHours: 48,
      l3AfterHours: 72,
      updatedBy: 'System',
      updatedAt: new Date().toISOString(),
    }
  );
}

function resolveEmailStatus(): { emailSent: boolean; emailStatus: string } {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) {
    return { emailSent: false, emailStatus: 'SMTP_NOT_CONFIGURED' };
  }
  return { emailSent: false, emailStatus: 'SMTP_CONFIGURED_TRANSPORT_DEFERRED' };
}

export function syncIssueSlaState(
  issue: Issue,
  options?: { acceptedAt?: string | null; progressAt?: string; nowMs?: number }
): SlaMonitorState {
  const policies = listSlaPolicies();
  const policy = matchPolicyForIssue(issue, policies);
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withTransaction((db) => {
    const existingRow = db
      .prepare('SELECT * FROM sla_monitor_state WHERE issue_id = ?')
      .get(issue.id) as Record<string, unknown> | undefined;

    const assignedAt = existingRow ? String(existingRow.assigned_at) : issue.createdAt || nowIso;
    const assignedMs = new Date(assignedAt).getTime();
    const deadlineMs = assignedMs + policy.resolutionHours * 3600_000;
    const deadlineAt = new Date(deadlineMs).toISOString();

    const inferredAccepted =
      options?.acceptedAt !== undefined
        ? options.acceptedAt
        : existingRow?.accepted_at
          ? String(existingRow.accepted_at)
          : ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'VERIFIED'].includes(issue.status)
            ? issue.updatedAt || nowIso
            : null;

    const lastProgressAt =
      options?.progressAt ||
      (existingRow?.last_progress_at
        ? new Date(Math.max(new Date(String(existingRow.last_progress_at)).getTime(), new Date(issue.updatedAt || nowIso).getTime())).toISOString()
        : issue.updatedAt || assignedAt);

    const lastProgressMs = new Date(lastProgressAt).getTime();
    const totalMs = Math.max(1, deadlineMs - assignedMs);
    const remainingMs = deadlineMs - nowMs;
    const remainingMinutes = Math.round(remainingMs / 60_000);
    const elapsedPercent = Number(Math.max(0, Math.min(200, ((nowMs - assignedMs) / totalMs) * 100)).toFixed(1));
    const remainingPercent = Math.max(0, (remainingMs / totalMs) * 100);
    const hoursSinceAssign = (nowMs - assignedMs) / 3600_000;
    const hoursSinceProgress = (nowMs - lastProgressMs) / 3600_000;

    let state: SlaMonitorState['state'] = 'ON_TRACK';
    if (issue.status === 'VERIFIED' || issue.status === 'RESOLVED') {
      state = 'COMPLETED';
    } else if (remainingMs < 0) {
      state = 'OVERDUE';
    } else if (!inferredAccepted && hoursSinceAssign >= policy.acceptHours) {
      state = 'UNACCEPTED';
    } else if (hoursSinceProgress >= policy.inactivityHours) {
      state = 'INACTIVE';
    } else if (remainingPercent <= policy.warningPercent) {
      state = 'AT_RISK';
    }

    const currentLevel = existingRow ? Number(existingRow.current_level) : Math.max(0, issue.escalationLevel || 0);

    db.prepare(
      `INSERT INTO sla_monitor_state
        (issue_id, policy_id, assigned_at, accepted_at, last_progress_at, deadline_at, current_level, state, remaining_minutes, elapsed_percent, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(issue_id) DO UPDATE SET
        policy_id = excluded.policy_id,
        accepted_at = COALESCE(excluded.accepted_at, sla_monitor_state.accepted_at),
        last_progress_at = excluded.last_progress_at,
        deadline_at = excluded.deadline_at,
        state = excluded.state,
        remaining_minutes = excluded.remaining_minutes,
        elapsed_percent = excluded.elapsed_percent,
        updated_at = excluded.updated_at`
    ).run(
      issue.id,
      policy.id,
      assignedAt,
      inferredAccepted,
      lastProgressAt,
      deadlineAt,
      currentLevel,
      state,
      remainingMinutes,
      elapsedPercent,
      nowIso
    );

    const updated = db.prepare('SELECT * FROM sla_monitor_state WHERE issue_id = ?').get(issue.id) as Record<
      string,
      unknown
    >;
    return mapMonitorRow(updated);
  });
}

export function evaluateAllSlaStates(options?: { triggeredBy?: string; nowMs?: number }): {
  evaluated: number;
  newEscalations: EscalationEvent[];
  summary: Record<string, number>;
} {
  const triggeredBy = options?.triggeredBy || 'SLA_SCHEDULER';
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const appDb = loadDb();
  const policies = listSlaPolicies();
  const newEscalations: EscalationEvent[] = [];
  const summary: Record<string, number> = {
    ON_TRACK: 0,
    AT_RISK: 0,
    OVERDUE: 0,
    INACTIVE: 0,
    UNACCEPTED: 0,
    COMPLETED: 0,
  };
  let notificationsDirty = false;

  for (const issue of appDb.issues) {
    const policy = matchPolicyForIssue(issue, policies);
    const monitor = syncIssueSlaState(issue, { nowMs });
    summary[monitor.state] = (summary[monitor.state] || 0) + 1;

    if (monitor.state === 'COMPLETED') continue;

    const assignedMs = new Date(monitor.assignedAt).getTime();
    const hoursElapsed = (nowMs - assignedMs) / 3600_000;
    const hoursInactive = (nowMs - new Date(monitor.lastProgressAt).getTime()) / 3600_000;

    // Determine target escalation level and reason
    let targetLevel = monitor.currentLevel;
    let reasonCode: EscalationEvent['reasonCode'] | null = null;
    let reasonMessage = '';

    if (monitor.state === 'OVERDUE') {
      reasonCode = 'OVERDUE';
      if (hoursElapsed >= policy.l3AfterHours) targetLevel = Math.max(targetLevel, 3);
      else if (hoursElapsed >= policy.l2AfterHours) targetLevel = Math.max(targetLevel, 2);
      else targetLevel = Math.max(targetLevel, 1);
      reasonMessage = `Complaint exceeded SLA deadline by ${Math.abs(Math.round(monitor.remainingMinutes / 60))}h (${policy.resolutionHours}h target).`;
    } else if (issue.severity === 'CRITICAL' && hoursElapsed >= policy.l2AfterHours) {
      reasonCode = 'HIGH_RISK_CRITICAL';
      targetLevel = Math.max(targetLevel, 2);
      reasonMessage = `Critical public-safety complaint remains unresolved after ${Math.round(hoursElapsed)}h.`;
    } else if (monitor.state === 'UNACCEPTED') {
      reasonCode = 'UNACCEPTED';
      targetLevel = Math.max(targetLevel, 1);
      reasonMessage = `Complaint has not been accepted by ${issue.department} after ${Math.round(hoursElapsed)}h (limit ${policy.acceptHours}h).`;
    } else if (monitor.state === 'INACTIVE') {
      reasonCode = 'INACTIVITY';
      targetLevel = Math.max(targetLevel, hoursInactive >= policy.l2AfterHours ? 2 : 1);
      reasonMessage = `No progress update recorded for ${Math.round(hoursInactive)}h (inactivity limit ${policy.inactivityHours}h).`;
    } else if (monitor.state === 'AT_RISK') {
      reasonCode = 'APPROACHING_DEADLINE';
      targetLevel = Math.max(targetLevel, 1);
      reasonMessage = `SLA deadline approaching (${Math.max(0, monitor.remainingMinutes)} min left, ${monitor.elapsedPercent}% elapsed).`;
    }

    if (reasonCode && targetLevel > 0) {
      const email = resolveEmailStatus();
      const inserted = withTransaction((db) => {
        const res = db
          .prepare(
            `INSERT OR IGNORE INTO escalation_history
              (id, issue_id, from_level, to_level, reason_code, reason_message, target_role, triggered_by, email_sent, email_status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            `ESC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
            issue.id,
            monitor.currentLevel,
            targetLevel,
            reasonCode,
            reasonMessage,
            LEVEL_ROLE_LABELS[targetLevel] || 'Municipal Administrator',
            triggeredBy,
            email.emailSent ? 1 : 0,
            email.emailStatus,
            nowIso
          );

        if (Number(res.changes) === 0) {
          return null;
        }

        if (targetLevel > monitor.currentLevel) {
          db.prepare('UPDATE sla_monitor_state SET current_level = ?, updated_at = ? WHERE issue_id = ?').run(
            targetLevel,
            nowIso,
            issue.id
          );
        }

        logAudit(db, 'SLA_ESCALATION', issue.id, `ESCALATED_L${targetLevel}`, triggeredBy, {
          reasonCode,
          reasonMessage,
          fromLevel: monitor.currentLevel,
          toLevel: targetLevel,
        });

        const row = db
          .prepare(
            'SELECT * FROM escalation_history WHERE issue_id = ? AND to_level = ? AND reason_code = ? ORDER BY created_at DESC LIMIT 1'
          )
          .get(issue.id, targetLevel, reasonCode) as Record<string, unknown>;
        return mapEscalationRow(row);
      });

      if (inserted) {
        newEscalations.push(inserted);
        if (targetLevel > issue.escalationLevel) {
          issue.escalationLevel = targetLevel;
          notificationsDirty = true;
        }
        appDb.notifications.unshift({
          id: `NOTIF-SLA-${Date.now()}-${Math.floor(Math.random() * 999)}`,
          targetRole: 'AUTHORITY',
          title: `SLA L${targetLevel} Escalation: ${issue.id}`,
          message: `${reasonMessage} Escalated to ${inserted.targetRole}.`,
          type: 'ESCALATION',
          issueId: issue.id,
          read: false,
          createdAt: nowIso,
        });
        notificationsDirty = true;
      }
    }
  }

  if (notificationsDirty) {
    saveDb(appDb);
  }
  if (notificationsDirty || newEscalations.length > 0) {
    void awaitDurableCommit({ includeCore: notificationsDirty, includeSqlite: newEscalations.length > 0 }).catch(
      (err) => console.error('[SLA Scheduler] Durable commit error:', err instanceof Error ? err.message : err)
    );
  }

  return {
    evaluated: appDb.issues.length,
    newEscalations,
    summary,
  };
}

export function getSlaDashboard() {
  evaluateAllSlaStates({ triggeredBy: 'SLA_DASHBOARD_SYNC' });
  const db = getAccountabilityDb();
  const appDb = loadDb();
  const policies = listSlaPolicies();
  const monitors = (db.prepare('SELECT * FROM sla_monitor_state ORDER BY remaining_minutes ASC').all() as Array<
    Record<string, unknown>
  >).map(mapMonitorRow);
  const history = (
    db.prepare('SELECT * FROM escalation_history ORDER BY created_at DESC LIMIT 100').all() as Array<
      Record<string, unknown>
    >
  ).map(mapEscalationRow);

  const issueById = new Map(appDb.issues.map((i) => [i.id, i]));
  const timers = monitors
    .map((m) => {
      const issue = issueById.get(m.issueId);
      if (!issue) return null;
      const policy = policies.find((p) => p.id === m.policyId);
      return {
        ...m,
        issueType: issue.type,
        severity: issue.severity,
        priorityScore: issue.priorityScore,
        status: issue.status,
        department: issue.department,
        wardName: issue.wardName,
        locationName: issue.locationName,
        targetRole: LEVEL_ROLE_LABELS[m.currentLevel] || 'Assigned Department',
        policyResolutionHours: policy?.resolutionHours ?? issue.slaHours,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  // Department-wise SLA compliance
  const deptMap = new Map<
    string,
    { department: string; total: number; onTrackOrMet: number; overdue: number; atRisk: number; totalHours: number; resolvedCount: number }
  >();
  for (const t of timers) {
    const entry = deptMap.get(t.department) || {
      department: t.department,
      total: 0,
      onTrackOrMet: 0,
      overdue: 0,
      atRisk: 0,
      totalHours: 0,
      resolvedCount: 0,
    };
    entry.total += 1;
    if (t.state === 'OVERDUE') entry.overdue += 1;
    else if (t.state === 'AT_RISK' || t.state === 'UNACCEPTED' || t.state === 'INACTIVE') entry.atRisk += 1;
    else entry.onTrackOrMet += 1;

    const issue = issueById.get(t.issueId);
    if (issue && (issue.resolvedAt || issue.verifiedAt)) {
      const endMs = new Date(issue.verifiedAt || issue.resolvedAt!).getTime();
      const startMs = new Date(issue.createdAt).getTime();
      entry.totalHours += Math.max(0.5, (endMs - startMs) / 3600_000);
      entry.resolvedCount += 1;
    }
    deptMap.set(t.department, entry);
  }

  const departmentCompliance = Array.from(deptMap.values()).map((d) => ({
    department: d.department,
    totalComplaints: d.total,
    overdueCount: d.overdue,
    atRiskCount: d.atRisk,
    compliancePercent: d.total > 0 ? Math.round((d.onTrackOrMet / d.total) * 100) : 100,
    avgResolutionHours: d.resolvedCount > 0 ? Number((d.totalHours / d.resolvedCount).toFixed(1)) : null,
  }));

  const resolvedHoursList = appDb.issues
    .filter((i) => i.resolvedAt || i.verifiedAt)
    .map((i) => Math.max(0.5, (new Date(i.verifiedAt || i.resolvedAt!).getTime() - new Date(i.createdAt).getTime()) / 3600_000));
  const avgResolutionHours =
    resolvedHoursList.length > 0
      ? Number((resolvedHoursList.reduce((s, h) => s + h, 0) / resolvedHoursList.length).toFixed(1))
      : null;

  return {
    counts: {
      totalMonitored: timers.length,
      active: timers.filter((t) => t.state !== 'COMPLETED').length,
      onTrack: timers.filter((t) => t.state === 'ON_TRACK').length,
      atRisk: timers.filter((t) => t.state === 'AT_RISK').length,
      overdue: timers.filter((t) => t.state === 'OVERDUE').length,
      inactive: timers.filter((t) => t.state === 'INACTIVE').length,
      unaccepted: timers.filter((t) => t.state === 'UNACCEPTED').length,
      completed: timers.filter((t) => t.state === 'COMPLETED').length,
      escalationsTotal: history.length,
    },
    avgResolutionHours,
    smtpConfigured: Boolean(process.env.SMTP_HOST?.trim()),
    emailNote: process.env.SMTP_HOST?.trim()
      ? 'SMTP host detected; transport dispatch deferred in prototype runtime.'
      : 'Email notifications disabled (SMTP_HOST not configured). In-app notifications are active.',
    policies,
    timers,
    escalationHistory: history,
    departmentCompliance,
  };
}

export function startSlaScheduler(intervalMs = 60_000): void {
  if (process.env.DISABLE_SLA_SCHEDULER === 'true') return;
  if (schedulerTimer) return;

  const tick = () => {
    if (isSweepRunning) return;
    isSweepRunning = true;
    try {
      evaluateAllSlaStates({ triggeredBy: 'SLA_SCHEDULER' });
    } catch (err) {
      console.error('[SLA Scheduler] Error during sweep:', err instanceof Error ? err.message : err);
    } finally {
      isSweepRunning = false;
    }
  };

  // Run initial safe startup sync shortly after boot
  tick();
  schedulerTimer = setInterval(tick, intervalMs);
  if (schedulerTimer.unref) schedulerTimer.unref();
}

export function stopSlaScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
