import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getAccountabilityDb, logAudit, withTransaction } from '../data/accountabilityDb.js';
import { readUploadedMedia } from '../data/persistentStorage.js';
import { loadDb, saveDb } from '../data/database.js';
import { VerificationCheckItem, VerificationStatus, VerificationWeights } from '../types/accountability.js';
import { haversineDistanceMeters } from './geo.service.js';
import { verifyRepairWithGemini } from './gemini.service.js';
import { isValidImageSignature } from '../middleware/security.middleware.js';
import { UPLOADS_DIR } from '../utils/paths.js';
import { recordContractorAssignment, submitContractorFeedback } from './contractorEngine.service.js';
import { syncIssueSlaState } from './slaEngine.service.js';

const EVIDENCE_CAVEAT =
  'Supporting evidence only: GPS coordinates, client capture timestamps, and AI visual comparison are NOT absolute proof of physical authenticity. Final approval requires authorized human inspection.';

export function getVerificationWeights(): VerificationWeights {
  const db = getAccountabilityDb();
  const row = db.prepare('SELECT * FROM verification_weights WHERE id = 1').get() as Record<string, unknown>;
  return {
    visualImprovement: Number(row.visual_improvement),
    locationConsistency: Number(row.location_consistency),
    timestampValidity: Number(row.timestamp_validity),
    evidenceCompleteness: Number(row.evidence_completeness),
    citizenConfirmation: Number(row.citizen_confirmation),
    updatedBy: String(row.updated_by),
    updatedAt: String(row.updated_at),
  };
}

export function updateVerificationWeights(
  input: Partial<
    Pick<
      VerificationWeights,
      'visualImprovement' | 'locationConsistency' | 'timestampValidity' | 'evidenceCompleteness' | 'citizenConfirmation'
    >
  >,
  actor: string
): VerificationWeights {
  const cur = getVerificationWeights();
  const raw = {
    visualImprovement: Math.max(0, Number(input.visualImprovement ?? cur.visualImprovement)),
    locationConsistency: Math.max(0, Number(input.locationConsistency ?? cur.locationConsistency)),
    timestampValidity: Math.max(0, Number(input.timestampValidity ?? cur.timestampValidity)),
    evidenceCompleteness: Math.max(0, Number(input.evidenceCompleteness ?? cur.evidenceCompleteness)),
    citizenConfirmation: Math.max(0, Number(input.citizenConfirmation ?? cur.citizenConfirmation)),
  };
  const sum =
    raw.visualImprovement +
    raw.locationConsistency +
    raw.timestampValidity +
    raw.evidenceCompleteness +
    raw.citizenConfirmation;
  if (sum <= 0) throw new Error('At least one verification weight must be positive.');

  const normalized = {
    visualImprovement: Number(((raw.visualImprovement / sum) * 100).toFixed(2)),
    locationConsistency: Number(((raw.locationConsistency / sum) * 100).toFixed(2)),
    timestampValidity: Number(((raw.timestampValidity / sum) * 100).toFixed(2)),
    evidenceCompleteness: Number(((raw.evidenceCompleteness / sum) * 100).toFixed(2)),
    citizenConfirmation: 0,
  };
  normalized.citizenConfirmation = Number(
    Math.max(
      0,
      100 -
        (normalized.visualImprovement +
          normalized.locationConsistency +
          normalized.timestampValidity +
          normalized.evidenceCompleteness)
    ).toFixed(2)
  );
  const now = new Date().toISOString();

  return withTransaction((db) => {
    db.prepare(
      `UPDATE verification_weights SET
        visual_improvement = ?, location_consistency = ?, timestamp_validity = ?, evidence_completeness = ?, citizen_confirmation = ?, updated_by = ?, updated_at = ?
       WHERE id = 1`
    ).run(
      normalized.visualImprovement,
      normalized.locationConsistency,
      normalized.timestampValidity,
      normalized.evidenceCompleteness,
      normalized.citizenConfirmation,
      actor,
      now
    );
    logAudit(db, 'VERIFICATION_WEIGHTS', 'GLOBAL', 'WEIGHTS_UPDATED', actor, normalized);
    return { ...normalized, updatedBy: actor, updatedAt: now };
  });
}

async function checkImageIntegrity(imageUrl: string): Promise<{ ok: boolean; reason: string }> {
  if (!imageUrl || imageUrl.trim().length < 5) {
    return { ok: false, reason: 'Image URL or file path is missing.' };
  }
  if (imageUrl.startsWith('/uploads/')) {
    const filename = path.basename(imageUrl);
    const fullPath = path.join(UPLOADS_DIR, filename);
    if (fs.existsSync(fullPath)) {
      if (!isValidImageSignature(fullPath)) {
        return { ok: false, reason: 'Uploaded file failed JPEG/PNG/WebP magic-byte integrity validation.' };
      }
      return { ok: true, reason: 'Local upload passed magic-byte integrity check.' };
    }
    const recovered = await readUploadedMedia(filename);
    if (recovered) {
      return { ok: true, reason: `Image recovered from durable mirror (${recovered.source}) and verified.` };
    }
    return { ok: false, reason: 'Uploaded file could not be found on disk or in durable media mirror.' };
  }
  if (imageUrl.startsWith('https://') || imageUrl.startsWith('http://')) {
    return { ok: true, reason: 'External image reference provided (cannot run local binary magic-byte inspection).' };
  }
  return { ok: false, reason: 'Unsupported image path format.' };
}

export async function submitRepairEvidence(
  input: {
    issueId: string;
    contractorId: string;
    beforeImageUrl?: string;
    afterImageUrl: string;
    claimedLat?: number | null;
    claimedLng?: number | null;
    claimedCaptureAt?: string | null;
    repairDescription?: string;
    completionDetails?: string;
    skipAi?: boolean;
  },
  actor: string
) {
  const appDb = loadDb();
  const issue = appDb.issues.find((i) => i.id.toUpperCase() === input.issueId.trim().toUpperCase());
  if (!issue) throw new Error(`Issue ${input.issueId} not found.`);

  const serverSubmittedAt = new Date().toISOString();
  const serverMs = new Date(serverSubmittedAt).getTime();
  const beforeUrl = (input.beforeImageUrl || issue.image || '').trim();
  const afterUrl = (input.afterImageUrl || '').trim();

  const weights = getVerificationWeights();
  const checks: VerificationCheckItem[] = [];
  let suspiciousFlag = false;
  let manualReviewFlag = false;

  // Check 1: Evidence completeness & file integrity
  const beforeIntegrity = await checkImageIntegrity(beforeUrl);
  const afterIntegrity = await checkImageIntegrity(afterUrl);
  const hasBothImages = Boolean(beforeUrl && afterUrl);
  const hasDescription = Boolean(input.repairDescription && input.repairDescription.trim().length >= 10);
  let completenessRatio = 0;
  if (beforeIntegrity.ok) completenessRatio += 0.35;
  if (afterIntegrity.ok) completenessRatio += 0.4;
  if (hasDescription) completenessRatio += 0.25;

  const completenessStatus: VerificationCheckItem['status'] =
    !afterIntegrity.ok || !hasBothImages ? 'FAIL' : hasDescription ? 'PASS' : 'WARN';
  if (!afterIntegrity.ok) suspiciousFlag = true;
  if (!hasBothImages) manualReviewFlag = true;

  checks.push({
    key: 'evidenceCompleteness',
    label: 'Evidence Completeness & File Integrity',
    score: Number((completenessRatio * weights.evidenceCompleteness).toFixed(1)),
    maxScore: weights.evidenceCompleteness,
    status: completenessStatus,
    reason: `Before: ${beforeIntegrity.reason} | After: ${afterIntegrity.reason}${hasDescription ? ' | Repair description provided.' : ' | Repair description brief/missing.'}`,
  });

  // Check 2: GPS Proximity vs original complaint
  let locRatio = 0.2;
  let locStatus: VerificationCheckItem['status'] = 'WARN';
  let locReason = 'No completion GPS coordinates provided — manual location review required.';
  const claimedLat = input.claimedLat !== undefined && input.claimedLat !== null ? Number(input.claimedLat) : null;
  const claimedLng = input.claimedLng !== undefined && input.claimedLng !== null ? Number(input.claimedLng) : null;

  if (claimedLat !== null && claimedLng !== null && Number.isFinite(claimedLat) && Number.isFinite(claimedLng)) {
    const distM = haversineDistanceMeters(issue.latitude, issue.longitude, claimedLat, claimedLng);
    if (distM <= 100) {
      locRatio = 1;
      locStatus = 'PASS';
      locReason = `Claimed GPS is ${distM}m from original complaint (within 100m tolerance; client GPS is supporting evidence only).`;
    } else if (distM <= 250) {
      locRatio = 0.65;
      locStatus = 'WARN';
      locReason = `Claimed GPS is ${distM}m from original complaint (moderate drift — verify street landmark visually).`;
      manualReviewFlag = true;
    } else {
      locRatio = 0;
      locStatus = 'FAIL';
      locReason = `Claimed GPS is ${distM}m away from reported location (>250m mismatch). Flagged as suspicious evidence.`;
      suspiciousFlag = true;
    }
  } else {
    manualReviewFlag = true;
  }

  checks.push({
    key: 'locationConsistency',
    label: 'GPS Proximity Consistency',
    score: Number((locRatio * weights.locationConsistency).toFixed(1)),
    maxScore: weights.locationConsistency,
    status: locStatus,
    reason: locReason,
  });

  // Check 3: Timestamp consistency (client capture vs complaint created vs server receipt)
  let tsRatio = 0.35;
  let tsStatus: VerificationCheckItem['status'] = 'WARN';
  let tsReason = `No client capture timestamp provided; server recorded receipt at ${serverSubmittedAt}.`;
  if (input.claimedCaptureAt) {
    const capMs = new Date(input.claimedCaptureAt).getTime();
    const issueCreatedMs = new Date(issue.createdAt).getTime();
    if (!Number.isFinite(capMs)) {
      tsRatio = 0;
      tsStatus = 'FAIL';
      tsReason = 'Invalid client capture timestamp format.';
      suspiciousFlag = true;
    } else if (capMs > serverMs + 10 * 60_000) {
      tsRatio = 0;
      tsStatus = 'FAIL';
      tsReason = `Client capture timestamp is in the future relative to server receipt (${serverSubmittedAt}).`;
      suspiciousFlag = true;
    } else if (capMs < issueCreatedMs - 5 * 60_000) {
      tsRatio = 0;
      tsStatus = 'FAIL';
      tsReason = `Client capture timestamp (${input.claimedCaptureAt}) predates complaint creation (${issue.createdAt}).`;
      suspiciousFlag = true;
    } else if (serverMs - capMs > 14 * 86400_000) {
      tsRatio = 0.45;
      tsStatus = 'WARN';
      tsReason = `Photo capture timestamp is >14 days older than server upload (${serverSubmittedAt}).`;
      manualReviewFlag = true;
    } else {
      tsRatio = 1;
      tsStatus = 'PASS';
      tsReason = `Capture timestamp falls between complaint creation and server receipt (${serverSubmittedAt}).`;
    }
  } else {
    manualReviewFlag = true;
  }

  checks.push({
    key: 'timestampValidity',
    label: 'Timestamp Consistency (Server-Anchored)',
    score: Number((tsRatio * weights.timestampValidity).toFixed(1)),
    maxScore: weights.timestampValidity,
    status: tsStatus,
    reason: tsReason,
  });

  // Check 4: Visual comparison via Gemini Vision when configured & available (NEVER fake AI success on fallback)
  let aiUsed = false;
  let aiProvider = 'Not Executed';
  let aiVerdict = 'UNAVAILABLE';
  let aiExplanation = 'Visual AI comparison skipped or unavailable; manual inspection required.';
  let visRatio = 0;
  let visStatus: VerificationCheckItem['status'] = 'UNAVAILABLE';

  if (!input.skipAi && beforeIntegrity.ok && afterIntegrity.ok) {
    const tempIssue = {
      ...issue,
      image: beforeUrl,
      afterImage: afterUrl,
      completionNotes: input.repairDescription || issue.completionNotes,
    };
    const aiRes = await verifyRepairWithGemini(tempIssue);
    aiProvider = aiRes.aiProvider;
    aiExplanation = aiRes.aiExplanation;
    if (!aiRes.isDemoMode) {
      aiUsed = true;
      aiVerdict = aiRes.aiVerdict;
      if (aiRes.aiVerdict === 'LIKELY_RESOLVED') {
        visRatio = aiRes.aiConfidence ?? 0.85;
        visStatus = 'PASS';
      } else if (aiRes.aiVerdict === 'PARTIALLY_RESOLVED') {
        visRatio = 0.5;
        visStatus = 'WARN';
        manualReviewFlag = true;
      } else if (aiRes.aiVerdict === 'ISSUE_STILL_VISIBLE') {
        visRatio = 0.05;
        visStatus = 'FAIL';
        suspiciousFlag = true;
      } else {
        visRatio = 0.25;
        visStatus = 'WARN';
        manualReviewFlag = true;
      }
    } else {
      // Strictly never claim AI succeeded when fallback ran!
      aiUsed = false;
      aiVerdict = 'FALLBACK_MANUAL_REVIEW';
      aiExplanation = `AI Vision unavailable (${aiRes.aiProvider}). Fallback logic CANNOT certify repair quality — manual engineer review is required.`;
      visRatio = 0;
      visStatus = 'UNAVAILABLE';
      manualReviewFlag = true;
    }
  } else {
    manualReviewFlag = true;
  }

  checks.push({
    key: 'visualImprovement',
    label: 'Visual Repair Comparison (Gemini Vision)',
    score: Number((visRatio * weights.visualImprovement).toFixed(1)),
    maxScore: weights.visualImprovement,
    status: visStatus,
    reason: aiUsed ? `${aiVerdict}: ${aiExplanation}` : aiExplanation,
  });

  // Check 5: Citizen confirmations currently recorded for this issue
  const dbCheck = getAccountabilityDb();
  const confirmations = dbCheck
    .prepare('SELECT confirmed_resolved FROM citizen_confirmations WHERE issue_id = ?')
    .all(issue.id) as Array<{ confirmed_resolved: number }>;
  let citRatio = 0.5;
  let citStatus: VerificationCheckItem['status'] = 'WARN';
  let citReason = 'Awaiting citizen confirmation.';
  if (confirmations.length > 0) {
    const pos = confirmations.filter((c) => Number(c.confirmed_resolved) === 1).length;
    citRatio = pos / confirmations.length;
    if (citRatio >= 0.7) {
      citStatus = 'PASS';
      citReason = `${pos}/${confirmations.length} citizen response(s) confirm resolution.`;
    } else {
      citStatus = 'FAIL';
      citReason = `${confirmations.length - pos}/${confirmations.length} citizen response(s) report incomplete repair or request reinspection.`;
      manualReviewFlag = true;
    }
  }

  checks.push({
    key: 'citizenConfirmation',
    label: 'Citizen Confirmation',
    score: Number((citRatio * weights.citizenConfirmation).toFixed(1)),
    maxScore: weights.citizenConfirmation,
    status: citStatus,
    reason: citReason,
  });

  const confidenceScore = Number(
    Math.max(0, Math.min(100, checks.reduce((sum, c) => sum + c.score, 0))).toFixed(1)
  );

  let status: VerificationStatus = 'PENDING_VERIFICATION';
  if (suspiciousFlag) {
    status = 'SUSPICIOUS_EVIDENCE';
  } else if (manualReviewFlag || !aiUsed) {
    status = 'MANUAL_REVIEW_REQUIRED';
  } else {
    status = 'PENDING_VERIFICATION'; // Always requires authorized human sign-off!
  }

  const evidenceId = `EVD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const resultId = `VER-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  withTransaction((db) => {
    db.prepare(
      `INSERT INTO repair_evidence
        (id, issue_id, contractor_id, submitted_by, before_image_url, after_image_url, claimed_lat, claimed_lng, claimed_capture_at, server_submitted_at, repair_description, completion_details, file_integrity_ok)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      evidenceId,
      issue.id,
      input.contractorId || issue.assignedContractorId || 'CON-1',
      actor,
      beforeUrl,
      afterUrl,
      claimedLat,
      claimedLng,
      input.claimedCaptureAt || null,
      serverSubmittedAt,
      (input.repairDescription || '').trim(),
      (input.completionDetails || '').trim(),
      beforeIntegrity.ok && afterIntegrity.ok ? 1 : 0
    );

    db.prepare(
      `INSERT INTO verification_results
        (id, evidence_id, issue_id, status, confidence_score, ai_used, ai_provider, ai_verdict, ai_explanation, checks_json, caveat, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      resultId,
      evidenceId,
      issue.id,
      status,
      confidenceScore,
      aiUsed ? 1 : 0,
      aiProvider,
      aiVerdict,
      aiExplanation,
      JSON.stringify(checks),
      EVIDENCE_CAVEAT,
      serverSubmittedAt
    );

    logAudit(db, 'VERIFICATION_EVIDENCE', resultId, 'EVIDENCE_SUBMITTED', actor, {
      issueId: issue.id,
      evidenceId,
      status,
      confidenceScore,
      aiUsed,
      suspiciousFlag,
    });
  });

  // Update contractor assignment evidence completeness flag
  recordContractorAssignment({
    contractorId: input.contractorId || issue.assignedContractorId || 'CON-1',
    issueId: issue.id,
    evidenceComplete: beforeIntegrity.ok && afterIntegrity.ok && hasDescription,
    provenance: 'VERIFIED_REAL',
  });

  // Sync issue fields in JSON store without ever auto-approving
  issue.afterImage = afterUrl;
  issue.completionNotes = input.repairDescription || issue.completionNotes;
  issue.completionUploadedAt = serverSubmittedAt;
  if (issue.status !== 'VERIFIED') issue.status = 'RESOLVED';
  issue.resolvedAt = issue.resolvedAt || serverSubmittedAt;
  issue.verification = {
    aiComparedAt: serverSubmittedAt,
    aiVerdict: aiUsed
      ? (aiVerdict as 'LIKELY_RESOLVED' | 'PARTIALLY_RESOLVED' | 'ISSUE_STILL_VISIBLE' | 'INCONCLUSIVE')
      : 'INCONCLUSIVE',
    aiConfidence: aiUsed ? Number((visRatio).toFixed(2)) : null,
    aiExplanation: aiExplanation,
    aiProvider,
    isDemoMode: !aiUsed,
    humanStatus: 'AWAITING_HUMAN_REVIEW',
  };
  saveDb(appDb);
  syncIssueSlaState(issue, { progressAt: serverSubmittedAt });

  return {
    evidenceId,
    resultId,
    issueId: issue.id,
    status,
    confidenceScore,
    aiUsed,
    aiProvider,
    aiVerdict,
    aiExplanation,
    checks,
    caveat: EVIDENCE_CAVEAT,
    serverSubmittedAt,
  };
}

export function decideVerification(
  resultId: string,
  decision: 'VERIFIED' | 'REJECTED' | 'SUSPICIOUS_EVIDENCE' | 'MANUAL_REVIEW_REQUIRED',
  notes: string,
  actor: string
) {
  const now = new Date().toISOString();
  const updated = withTransaction((db) => {
    const row = db.prepare('SELECT * FROM verification_results WHERE id = ?').get(resultId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new Error(`Verification record ${resultId} not found.`);

    const prevStatus = String(row.status);
    db.prepare(
      `UPDATE verification_results SET status = ?, reviewed_by = ?, reviewed_at = ?, decision_notes = ? WHERE id = ?`
    ).run(decision, actor, now, notes || `Official decision: ${decision}`, resultId);

    logAudit(db, 'VERIFICATION_RESULT', resultId, `OFFICIAL_DECISION_${decision}`, actor, {
      previousStatus: prevStatus,
      nextStatus: decision,
      issueId: String(row.issue_id),
      notes,
    });

    const ev = db.prepare('SELECT * FROM repair_evidence WHERE id = ?').get(String(row.evidence_id)) as
      | Record<string, unknown>
      | undefined;
    return {
      resultId,
      issueId: String(row.issue_id),
      contractorId: ev ? String(ev.contractor_id) : 'CON-1',
      status: decision,
      reviewedBy: actor,
      reviewedAt: now,
      decisionNotes: notes,
    };
  });

  // Propagate official decision to main issue store, contractor scorecard, and SLA state
  const appDb = loadDb();
  const issue = appDb.issues.find((i) => i.id === updated.issueId);
  if (issue) {
    if (decision === 'VERIFIED') {
      issue.status = 'VERIFIED';
      issue.verifiedAt = now;
      issue.verification = {
        ...issue.verification,
        humanStatus: 'APPROVED',
        reviewedBy: actor,
        reviewedAt: now,
        humanNotes: notes || 'Approved via Verification Center.',
      };
      recordContractorAssignment({
        contractorId: updated.contractorId,
        issueId: issue.id,
        completedAt: now,
        verificationPassed: true,
        evidenceComplete: true,
        provenance: 'VERIFIED_REAL',
      });
    } else if (decision === 'REJECTED' || decision === 'SUSPICIOUS_EVIDENCE') {
      issue.status = 'REOPENED';
      issue.escalationLevel = Math.min(3, issue.escalationLevel + 1);
      issue.verification = {
        ...issue.verification,
        humanStatus: 'REJECTED_REOPENED',
        reviewedBy: actor,
        reviewedAt: now,
        humanNotes: notes || `Flagged as ${decision}. Reopened for inspection/rework.`,
      };
      recordContractorAssignment({
        contractorId: updated.contractorId,
        issueId: issue.id,
        verificationPassed: false,
        reopened: true,
        provenance: 'VERIFIED_REAL',
      });
    }
    issue.updatedAt = now;
    issue.timeline.push({
      id: `TL-VER-${Date.now()}`,
      date: 'Just now',
      timestamp: now,
      label: `Verification Decision: ${decision.replace(/_/g, ' ')}`,
      description: notes || `Official review completed by ${actor}.`,
      actor,
      type: 'verification',
    });
    saveDb(appDb);
    syncIssueSlaState(issue, { progressAt: now });
  }

  return updated;
}

export function submitCitizenConfirmation(
  input: {
    issueId: string;
    userId: string;
    userLabel: string;
    confirmedResolved: boolean;
    requestReinspection?: boolean;
    rating?: number;
    comment?: string;
  },
  actor: string
) {
  const appDb = loadDb();
  const issue = appDb.issues.find((i) => i.id.toUpperCase() === input.issueId.trim().toUpperCase());
  if (!issue) throw new Error(`Issue ${input.issueId} not found.`);

  const now = new Date().toISOString();
  const id = `CCF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  withTransaction((db) => {
    db.prepare(
      `INSERT INTO citizen_confirmations
        (id, issue_id, user_id, user_label, confirmed_resolved, request_reinspection, rating, comment, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      issue.id,
      input.userId,
      input.userLabel,
      input.confirmedResolved ? 1 : 0,
      input.requestReinspection ? 1 : 0,
      input.rating && input.rating >= 1 && input.rating <= 5 ? Math.round(input.rating) : null,
      (input.comment || '').trim(),
      now
    );

    // Disagreement flags latest verification for MANUAL_REVIEW_REQUIRED without accusing fraud
    if (!input.confirmedResolved || input.requestReinspection) {
      const latest = db
        .prepare('SELECT id FROM verification_results WHERE issue_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(issue.id) as { id: string } | undefined;
      if (latest) {
        db.prepare(
          `UPDATE verification_results SET status = 'MANUAL_REVIEW_REQUIRED' WHERE id = ? AND status != 'REJECTED'`
        ).run(latest.id);
      }
    }

    logAudit(db, 'CITIZEN_CONFIRMATION', id, input.confirmedResolved ? 'CITIZEN_CONFIRMED' : 'CITIZEN_FLAGGED_REVIEW', actor, {
      issueId: issue.id,
      requestReinspection: Boolean(input.requestReinspection),
      rating: input.rating,
    });
  });

  // Also record contractor feedback if rating provided and contractor assigned
  if (input.rating && issue.assignedContractorId) {
    try {
      submitContractorFeedback(
        {
          contractorId: issue.assignedContractorId,
          issueId: issue.id,
          userId: input.userId,
          rating: input.rating,
          comment: input.comment,
        },
        actor
      );
    } catch {}
  }

  // Reopen / flag for review if citizen disagrees (neutral tone — never accuse fraud)
  if (!input.confirmedResolved || input.requestReinspection) {
    issue.status = 'REOPENED';
    issue.updatedAt = now;
    issue.timeline.push({
      id: `TL-CCF-${Date.now()}`,
      date: 'Just now',
      timestamp: now,
      label: 'Citizen Requested Reinspection',
      description: `${input.userLabel} reported the issue may need further attention: "${input.comment || 'Follow-up inspection requested.'}" (Neutral review flag — not a fraud finding.)`,
      actor: input.userLabel,
      type: 'citizen_feedback',
    });
    appDb.notifications.unshift({
      id: `NOTIF-CCF-${Date.now()}`,
      targetRole: 'AUTHORITY',
      title: `Reinspection Requested: ${issue.id}`,
      message: `Citizen feedback flagged ${issue.locationName} for manual review.`,
      type: 'VERIFICATION',
      issueId: issue.id,
      read: false,
      createdAt: now,
    });
    saveDb(appDb);
    syncIssueSlaState(issue, { progressAt: now });
  }

  return { id, issueId: issue.id, confirmedResolved: input.confirmedResolved, status: issue.status, createdAt: now };
}

export function listVerificationQueue(statusFilter?: string) {
  const db = getAccountabilityDb();
  const weights = getVerificationWeights();
  let sql = `
    SELECT vr.*, re.contractor_id, re.submitted_by, re.before_image_url, re.after_image_url,
           re.claimed_lat, re.claimed_lng, re.claimed_capture_at, re.server_submitted_at,
           re.repair_description, re.completion_details, re.file_integrity_ok
    FROM verification_results vr
    JOIN repair_evidence re ON re.id = vr.evidence_id
  `;
  const params: string[] = [];
  if (statusFilter && statusFilter !== 'ALL') {
    sql += ' WHERE vr.status = ?';
    params.push(statusFilter.toUpperCase());
  }
  sql += ' ORDER BY vr.created_at DESC LIMIT 100';

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  const confRows = db
    .prepare('SELECT * FROM citizen_confirmations ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;

  const confByIssue = new Map<string, Array<Record<string, unknown>>>();
  for (const c of confRows) {
    const k = String(c.issue_id);
    if (!confByIssue.has(k)) confByIssue.set(k, []);
    confByIssue.get(k)!.push(c);
  }

  const items = rows.map((r) => ({
    id: String(r.id),
    evidenceId: String(r.evidence_id),
    issueId: String(r.issue_id),
    status: String(r.status) as VerificationStatus,
    confidenceScore: Number(r.confidence_score),
    aiUsed: Boolean(r.ai_used),
    aiProvider: String(r.ai_provider),
    aiVerdict: String(r.ai_verdict),
    aiExplanation: String(r.ai_explanation),
    checks: JSON.parse(String(r.checks_json || '[]')) as VerificationCheckItem[],
    caveat: String(r.caveat),
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    decisionNotes: r.decision_notes ? String(r.decision_notes) : null,
    createdAt: String(r.created_at),
    evidence: {
      contractorId: String(r.contractor_id),
      submittedBy: String(r.submitted_by),
      beforeImageUrl: String(r.before_image_url),
      afterImageUrl: String(r.after_image_url),
      claimedLat: r.claimed_lat === null ? null : Number(r.claimed_lat),
      claimedLng: r.claimed_lng === null ? null : Number(r.claimed_lng),
      claimedCaptureAt: r.claimed_capture_at ? String(r.claimed_capture_at) : null,
      serverSubmittedAt: String(r.server_submitted_at),
      repairDescription: String(r.repair_description),
      completionDetails: String(r.completion_details),
      fileIntegrityOk: Boolean(r.file_integrity_ok),
    },
    citizenConfirmations: (confByIssue.get(String(r.issue_id)) || []).map((c) => ({
      id: String(c.id),
      userLabel: String(c.user_label),
      confirmedResolved: Boolean(c.confirmed_resolved),
      requestReinspection: Boolean(c.request_reinspection),
      rating: c.rating === null ? null : Number(c.rating),
      comment: String(c.comment),
      createdAt: String(c.created_at),
    })),
  }));

  return {
    weights,
    caveat: EVIDENCE_CAVEAT,
    items,
  };
}
