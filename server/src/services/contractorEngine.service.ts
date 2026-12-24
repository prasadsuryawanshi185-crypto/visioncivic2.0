import crypto from 'crypto';
import { getAccountabilityDb, logAudit, withTransaction } from '../data/accountabilityDb.js';
import { ContractorWeights } from '../types/accountability.js';

export const MIN_RECORDS_FOR_SCORE = 2;

export function getContractorWeights(): ContractorWeights {
  const db = getAccountabilityDb();
  const row = db.prepare('SELECT * FROM contractor_scoring_weights WHERE id = 1').get() as Record<string, unknown>;
  return {
    repairQuality: Number(row.repair_quality),
    repeatFailure: Number(row.repeat_failure),
    citizenFeedback: Number(row.citizen_feedback),
    timelyCompletion: Number(row.timely_completion),
    verificationCompliance: Number(row.verification_compliance),
    updatedBy: String(row.updated_by),
    updatedAt: String(row.updated_at),
  };
}

export function updateContractorWeights(
  input: Partial<Pick<ContractorWeights, 'repairQuality' | 'repeatFailure' | 'citizenFeedback' | 'timelyCompletion' | 'verificationCompliance'>>,
  actor: string
): ContractorWeights {
  const cur = getContractorWeights();
  const raw = {
    repairQuality: Math.max(0, Number(input.repairQuality ?? cur.repairQuality)),
    repeatFailure: Math.max(0, Number(input.repeatFailure ?? cur.repeatFailure)),
    citizenFeedback: Math.max(0, Number(input.citizenFeedback ?? cur.citizenFeedback)),
    timelyCompletion: Math.max(0, Number(input.timelyCompletion ?? cur.timelyCompletion)),
    verificationCompliance: Math.max(0, Number(input.verificationCompliance ?? cur.verificationCompliance)),
  };
  const sum = raw.repairQuality + raw.repeatFailure + raw.citizenFeedback + raw.timelyCompletion + raw.verificationCompliance;
  if (sum <= 0) {
    throw new Error('At least one scoring weight must be greater than zero.');
  }

  // Normalize weights to sum cleanly to 100
  const normalized = {
    repairQuality: Number(((raw.repairQuality / sum) * 100).toFixed(2)),
    repeatFailure: Number(((raw.repeatFailure / sum) * 100).toFixed(2)),
    citizenFeedback: Number(((raw.citizenFeedback / sum) * 100).toFixed(2)),
    timelyCompletion: Number(((raw.timelyCompletion / sum) * 100).toFixed(2)),
    verificationCompliance: 0,
  };
  normalized.verificationCompliance = Number(
    Math.max(
      0,
      100 - (normalized.repairQuality + normalized.repeatFailure + normalized.citizenFeedback + normalized.timelyCompletion)
    ).toFixed(2)
  );

  const now = new Date().toISOString();
  return withTransaction((db) => {
    db.prepare(
      `UPDATE contractor_scoring_weights SET
        repair_quality = ?, repeat_failure = ?, citizen_feedback = ?, timely_completion = ?, verification_compliance = ?, updated_by = ?, updated_at = ?
       WHERE id = 1`
    ).run(
      normalized.repairQuality,
      normalized.repeatFailure,
      normalized.citizenFeedback,
      normalized.timelyCompletion,
      normalized.verificationCompliance,
      actor,
      now
    );
    logAudit(db, 'CONTRACTOR_WEIGHTS', 'GLOBAL', 'WEIGHTS_UPDATED', actor, normalized);
    return { ...normalized, updatedBy: actor, updatedAt: now };
  });
}

export function upsertContractorProfile(
  input: {
    id?: string;
    name: string;
    department: string;
    contactEmail: string;
    specializations?: string[];
    zones?: string[];
    activeCrewCount?: number;
  },
  actor: string
) {
  const id = input.id?.trim() || `CON-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  return withTransaction((db) => {
    db.prepare(
      `INSERT INTO contractor_profiles
        (id, name, department, contact_email, specializations_json, zones_json, active_crew_count, is_demo_data, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        department = excluded.department,
        contact_email = excluded.contact_email,
        specializations_json = excluded.specializations_json,
        zones_json = excluded.zones_json,
        active_crew_count = excluded.active_crew_count,
        updated_at = excluded.updated_at`
    ).run(
      id,
      input.name.trim(),
      input.department.trim(),
      input.contactEmail.trim(),
      JSON.stringify(input.specializations || []),
      JSON.stringify(input.zones || []),
      Math.max(1, Number(input.activeCrewCount) || 4),
      now
    );
    logAudit(db, 'CONTRACTOR_PROFILE', id, input.id ? 'PROFILE_UPDATED' : 'PROFILE_CREATED', actor, {
      name: input.name,
      department: input.department,
    });
    return evaluateContractor(id);
  });
}

export function recordContractorAssignment(input: {
  contractorId: string;
  issueId: string;
  assignedAt?: string;
  dueAt?: string | null;
  completedAt?: string | null;
  verificationPassed?: boolean | null;
  reopened?: boolean;
  repeatFailed?: boolean;
  evidenceComplete?: boolean;
  provenance?: string;
}) {
  const db = getAccountabilityDb();
  const profileExists = db.prepare('SELECT id FROM contractor_profiles WHERE id = ?').get(input.contractorId);
  if (!profileExists) return;

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO contractor_assignments
      (id, contractor_id, issue_id, assigned_at, completed_at, due_at, verification_passed, reopened, repeat_failed, evidence_complete, source_provenance)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(contractor_id, issue_id) DO UPDATE SET
      completed_at = COALESCE(excluded.completed_at, contractor_assignments.completed_at),
      due_at = COALESCE(excluded.due_at, contractor_assignments.due_at),
      verification_passed = COALESCE(excluded.verification_passed, contractor_assignments.verification_passed),
      reopened = CASE WHEN excluded.reopened = 1 THEN 1 ELSE contractor_assignments.reopened END,
      repeat_failed = CASE WHEN excluded.repeat_failed = 1 THEN 1 ELSE contractor_assignments.repeat_failed END,
      evidence_complete = CASE WHEN excluded.evidence_complete = 1 THEN 1 ELSE contractor_assignments.evidence_complete END`
  ).run(
    `ASG-${input.issueId}`,
    input.contractorId,
    input.issueId,
    input.assignedAt || now,
    input.completedAt ?? null,
    input.dueAt ?? null,
    input.verificationPassed === undefined || input.verificationPassed === null ? null : input.verificationPassed ? 1 : 0,
    input.reopened ? 1 : 0,
    input.repeatFailed ? 1 : 0,
    input.evidenceComplete ? 1 : 0,
    input.provenance || 'VERIFIED_REAL'
  );
}

export function submitContractorFeedback(
  input: { contractorId: string; issueId: string; userId?: string; rating: number; comment?: string },
  actor: string
) {
  const rating = Math.round(Number(input.rating));
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new Error('Rating must be an integer between 1 and 5.');
  }
  const now = new Date().toISOString();
  const id = `FB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  return withTransaction((db) => {
    const exists = db.prepare('SELECT id FROM contractor_profiles WHERE id = ?').get(input.contractorId);
    if (!exists) throw new Error(`Contractor ${input.contractorId} not found.`);

    db.prepare(
      `INSERT INTO contractor_feedback (id, contractor_id, issue_id, user_id, rating, comment, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, input.contractorId, input.issueId, input.userId || null, rating, (input.comment || '').trim(), now);
    logAudit(db, 'CONTRACTOR_FEEDBACK', id, 'FEEDBACK_ADDED', actor, {
      contractorId: input.contractorId,
      issueId: input.issueId,
      rating,
    });
    return { id, rating, createdAt: now };
  });
}

export function evaluateContractor(contractorId: string, weightsOverride?: ContractorWeights) {
  const db = getAccountabilityDb();
  const profile = db.prepare('SELECT * FROM contractor_profiles WHERE id = ?').get(contractorId) as
    | Record<string, unknown>
    | undefined;
  if (!profile) {
    throw new Error(`Contractor ${contractorId} not found.`);
  }

  const weights = weightsOverride ?? getContractorWeights();
  const assignments = db
    .prepare('SELECT * FROM contractor_assignments WHERE contractor_id = ? ORDER BY assigned_at DESC')
    .all(contractorId) as Array<Record<string, unknown>>;
  const feedback = db
    .prepare('SELECT * FROM contractor_feedback WHERE contractor_id = ? ORDER BY created_at DESC')
    .all(contractorId) as Array<Record<string, unknown>>;

  const totalAssigned = assignments.length;
  const completedRows = assignments.filter((a) => a.completed_at !== null);
  const activeCount = totalAssigned - completedRows.length;
  const verifiedPassed = assignments.filter((a) => Number(a.verification_passed) === 1).length;
  const verificationEvaluated = assignments.filter((a) => a.verification_passed !== null);
  const reopenedCount = assignments.filter((a) => Number(a.reopened) === 1).length;
  const repeatFailedCount = assignments.filter((a) => Number(a.repeat_failed) === 1).length;
  const evidenceCompleteCount = assignments.filter((a) => Number(a.evidence_complete) === 1).length;

  const avgDurationHours =
    completedRows.length > 0
      ? Number(
          (
            completedRows.reduce((sum, a) => {
              const s = new Date(String(a.assigned_at)).getTime();
              const e = new Date(String(a.completed_at)).getTime();
              return sum + Math.max(0.5, (e - s) / 3600_000);
            }, 0) / completedRows.length
          ).toFixed(1)
        )
      : null;

  const repeatFailureRate = totalAssigned > 0 ? Number(((repeatFailedCount / totalAssigned) * 100).toFixed(1)) : 0;
  const rejectionRate =
    verificationEvaluated.length > 0
      ? Number((((verificationEvaluated.length - verifiedPassed) / verificationEvaluated.length) * 100).toFixed(1))
      : 0;
  const avgFeedbackRating =
    feedback.length > 0
      ? Number((feedback.reduce((s, f) => s + Number(f.rating), 0) / feedback.length).toFixed(2))
      : null;

  // Component scores normalized 0–100
  const repairQualityScore =
    verificationEvaluated.length > 0
      ? Math.round((verifiedPassed / verificationEvaluated.length) * 100)
      : totalAssigned > 0
        ? Math.max(0, Math.round(100 - (reopenedCount / totalAssigned) * 100))
        : 0;

  // Higher repeat-failure rate strictly reduces this score
  const repeatFailureScore = totalAssigned > 0 ? Math.max(0, Math.round(100 - (repeatFailedCount / totalAssigned) * 100)) : 0;

  const citizenFeedbackScore = avgFeedbackRating !== null ? Math.round((avgFeedbackRating / 5) * 100) : 50;

  const withDue = completedRows.filter((a) => a.due_at !== null);
  const onTimeCount = withDue.filter(
    (a) => new Date(String(a.completed_at)).getTime() <= new Date(String(a.due_at)).getTime()
  ).length;
  const timelyScore =
    withDue.length > 0
      ? Math.round((onTimeCount / withDue.length) * 100)
      : completedRows.length > 0
        ? 80
        : 50;

  const verificationComplianceScore =
    totalAssigned > 0 ? Math.round((evidenceCompleteCount / totalAssigned) * 100) : 0;

  const hasSufficientData = totalAssigned >= MIN_RECORDS_FOR_SCORE;

  const weightedScore = hasSufficientData
    ? Number(
        (
          (repairQualityScore * weights.repairQuality +
            repeatFailureScore * weights.repeatFailure +
            citizenFeedbackScore * weights.citizenFeedback +
            timelyScore * weights.timelyCompletion +
            verificationComplianceScore * weights.verificationCompliance) /
          100
        ).toFixed(1)
      )
    : null;

  return {
    id: String(profile.id),
    name: String(profile.name),
    department: String(profile.department),
    contactEmail: String(profile.contact_email),
    specializations: JSON.parse(String(profile.specializations_json || '[]')) as string[],
    zones: JSON.parse(String(profile.zones_json || '[]')) as string[],
    activeCrewCount: Number(profile.active_crew_count),
    isDemoData: Boolean(profile.is_demo_data),
    status: hasSufficientData ? ('SCORED' as const) : ('INSUFFICIENT_DATA' as const),
    computedScore: weightedScore,
    displayScore: weightedScore !== null ? `${weightedScore}/100` : 'Insufficient data',
    metrics: {
      totalAssigned,
      completedCount: completedRows.length,
      activeCount,
      verifiedPassed,
      reopenedCount,
      repeatFailedCount,
      repeatFailureRate,
      rejectionRate,
      avgDurationHours,
      avgFeedbackRating,
      feedbackCount: feedback.length,
      verificationSuccessRate:
        verificationEvaluated.length > 0 ? Math.round((verifiedPassed / verificationEvaluated.length) * 100) : null,
      evidenceCompleteCount,
    },
    factors: [
      { key: 'repairQuality', label: 'Repair Quality', weight: weights.repairQuality, score: repairQualityScore },
      {
        key: 'repeatFailure',
        label: 'Repeat-Failure Performance',
        weight: weights.repeatFailure,
        score: repeatFailureScore,
        note: `Repeat failure rate: ${repeatFailureRate}% (higher failure lowers score).`,
      },
      {
        key: 'citizenFeedback',
        label: 'Citizen Feedback',
        weight: weights.citizenFeedback,
        score: citizenFeedbackScore,
        note: avgFeedbackRating !== null ? `Avg rating ${avgFeedbackRating}/5 from ${feedback.length} review(s).` : 'Neutral baseline (no reviews yet).',
      },
      { key: 'timelyCompletion', label: 'Timely Completion', weight: weights.timelyCompletion, score: timelyScore },
      {
        key: 'verificationCompliance',
        label: 'Verification Compliance',
        weight: weights.verificationCompliance,
        score: verificationComplianceScore,
      },
    ],
    underlyingAssignments: assignments.map((a) => ({
      id: String(a.id),
      issueId: String(a.issue_id),
      assignedAt: String(a.assigned_at),
      completedAt: a.completed_at ? String(a.completed_at) : null,
      dueAt: a.due_at ? String(a.due_at) : null,
      verificationPassed: a.verification_passed === null ? null : Boolean(a.verification_passed),
      reopened: Boolean(a.reopened),
      repeatFailed: Boolean(a.repeat_failed),
      evidenceComplete: Boolean(a.evidence_complete),
      provenance: String(a.source_provenance),
    })),
    underlyingFeedback: feedback.map((f) => ({
      id: String(f.id),
      issueId: String(f.issue_id),
      rating: Number(f.rating),
      comment: String(f.comment),
      createdAt: String(f.created_at),
    })),
  };
}

export function getContractorPerformanceDashboard() {
  const db = getAccountabilityDb();
  const weights = getContractorWeights();
  const ids = (db.prepare('SELECT id FROM contractor_profiles ORDER BY id ASC').all() as Array<{ id: string }>).map(
    (r) => r.id
  );

  const contractors = ids
    .map((id) => evaluateContractor(id, weights))
    .sort((a, b) => (b.computedScore ?? -1) - (a.computedScore ?? -1));

  // Department comparison
  const deptGroups = new Map<string, { department: string; count: number; scores: number[]; totalRepeatRate: number }>();
  for (const c of contractors) {
    const g = deptGroups.get(c.department) || { department: c.department, count: 0, scores: [], totalRepeatRate: 0 };
    g.count += 1;
    if (c.computedScore !== null) g.scores.push(c.computedScore);
    g.totalRepeatRate += c.metrics.repeatFailureRate;
    deptGroups.set(c.department, g);
  }
  const departmentComparison = Array.from(deptGroups.values()).map((g) => ({
    department: g.department,
    contractorCount: g.count,
    avgScore: g.scores.length > 0 ? Number((g.scores.reduce((s, v) => s + v, 0) / g.scores.length).toFixed(1)) : null,
    avgRepeatFailureRate: Number((g.totalRepeatRate / Math.max(1, g.count)).toFixed(1)),
  }));

  return {
    weights,
    minRecordsRequired: MIN_RECORDS_FOR_SCORE,
    formulaNote:
      'Score = weighted sum of normalized 0–100 factors (no AI-generated arbitrary scores). Contractors with fewer than 2 records display "Insufficient data".',
    contractors,
    departmentComparison,
  };
}
