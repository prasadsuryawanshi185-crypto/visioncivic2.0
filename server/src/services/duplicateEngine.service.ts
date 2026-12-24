import crypto from 'crypto';
import { getAccountabilityDb, logAudit, withTransaction } from '../data/accountabilityDb.js';
import { loadDb } from '../data/database.js';
import { Issue } from '../types/index.js';
import { MasterIncident, MasterIncidentLink, MergeAuditLog } from '../types/accountability.js';
import { haversineDistanceMeters } from './geo.service.js';
import { jaccardSimilarity } from './duplicate.service.js';

function bigramSimilarity(a: string, b: string): number {
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const sa = clean(a);
  const sb = clean(b);
  if (sa.length < 2 || sb.length < 2) return 0;
  const setA = new Set<string>();
  const setB = new Set<string>();
  for (let i = 0; i < sa.length - 1; i++) setA.add(sa.slice(i, i + 2));
  for (let i = 0; i < sb.length - 1; i++) setB.add(sb.slice(i, i + 2));
  let inter = 0;
  for (const g of setA) if (setB.has(g)) inter++;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

export interface DuplicateEvaluation {
  sourceId: string;
  candidateId: string;
  gpsDistanceMeters: number;
  categoryMatch: boolean;
  descriptionSimilarity: number;
  timeDeltaHours: number;
  infraSegmentMatch: boolean;
  confidenceScore: number; // 0-100
  eligibleForSuggestion: boolean;
  rejectionReason?: string;
  breakdown: {
    gpsScore: number;
    categoryScore: number;
    textScore: number;
    timeScore: number;
    infraScore: number;
  };
}

/**
 * Multi-signal duplicate comparison.
 * IMPORTANT: Never suggests/merges complaints based on location alone or category alone.
 */
export function evaluatePairSimilarity(
  a: Issue,
  b: Issue,
  options?: { maxRadiusMeters?: number; minConfidence?: number }
): DuplicateEvaluation {
  const maxRadius = options?.maxRadiusMeters ?? 350;
  const minConfidence = options?.minConfidence ?? 55;

  const gpsDistanceMeters = haversineDistanceMeters(a.latitude, a.longitude, b.latitude, b.longitude);
  const categoryMatch = a.type.toLowerCase() === b.type.toLowerCase();
  const textA = `${a.description} ${a.locationName}`;
  const textB = `${b.description} ${b.locationName}`;
  const descriptionSimilarity = Number(
    Math.min(1, jaccardSimilarity(textA, textB) * 0.65 + bigramSimilarity(textA, textB) * 0.35).toFixed(2)
  );
  const timeDeltaHours = Number(
    (Math.abs(new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) / 3600_000).toFixed(1)
  );
  const infraSegmentMatch =
    Boolean(a.roadSegment && b.roadSegment) && a.roadSegment.toLowerCase() === b.roadSegment.toLowerCase();

  // Weighted score (max 100): GPS 35 + Category 25 + Description 25 + Time 10 + Infra 5
  const gpsScore = gpsDistanceMeters <= maxRadius ? Math.round((1 - gpsDistanceMeters / maxRadius) * 35) : 0;
  const categoryScore = categoryMatch ? 25 : 0;
  const textScore = Math.round(descriptionSimilarity * 25);
  const timeScore = timeDeltaHours <= 72 ? 10 : timeDeltaHours <= 24 * 14 ? 7 : timeDeltaHours <= 24 * 30 ? 4 : 1;
  const infraScore = infraSegmentMatch ? 5 : 0;
  const confidenceScore = Math.min(100, gpsScore + categoryScore + textScore + timeScore + infraScore);

  let eligible = false;
  let rejectionReason: string | undefined;

  if (gpsDistanceMeters > maxRadius) {
    rejectionReason = `Too far apart (${gpsDistanceMeters}m > ${maxRadius}m threshold).`;
  } else if (!categoryMatch && descriptionSimilarity < 0.35) {
    rejectionReason = `Different categories (${a.type} vs ${b.type}) without strong description overlap — never merge on location alone.`;
  } else if (categoryMatch && gpsDistanceMeters > 100 && descriptionSimilarity < 0.14 && !infraSegmentMatch) {
    rejectionReason = `Category matches but insufficient text/segment similarity at ${gpsDistanceMeters}m — never merge on category alone.`;
  } else if (confidenceScore < minConfidence) {
    rejectionReason = `Combined confidence ${confidenceScore}/100 below threshold (${minConfidence}).`;
  } else {
    eligible = true;
  }

  return {
    sourceId: a.id,
    candidateId: b.id,
    gpsDistanceMeters,
    categoryMatch,
    descriptionSimilarity,
    timeDeltaHours,
    infraSegmentMatch,
    confidenceScore,
    eligibleForSuggestion: eligible,
    rejectionReason,
    breakdown: { gpsScore, categoryScore, textScore, timeScore, infraScore },
  };
}

export function scanAllDuplicateCandidates(options?: { minConfidence?: number; maxRadiusMeters?: number }) {
  const minConfidence = options?.minConfidence ?? 55;
  const maxRadiusMeters = options?.maxRadiusMeters ?? 350;
  const appDb = loadDb();
  const db = getAccountabilityDb();
  const issues = appDb.issues;
  const now = new Date().toISOString();

  // Map active links so we know what's already merged
  const activeLinks = db
    .prepare("SELECT complaint_id, master_id FROM master_incident_links WHERE status = 'ACTIVE'")
    .all() as Array<{ complaint_id: string; master_id: string }>;
  const masterByComplaint = new Map(activeLinks.map((l) => [l.complaint_id, l.master_id]));

  const suggestions: Array<DuplicateEvaluation & { sourceSummary: object; candidateSummary: object; existingDecision: string }> = [];

  for (let i = 0; i < issues.length; i++) {
    for (let j = i + 1; j < issues.length; j++) {
      const a = issues[i];
      const b = issues[j];
      const ev = evaluatePairSimilarity(a, b, { maxRadiusMeters, minConfidence });
      if (!ev.eligibleForSuggestion) continue;

      // Skip if both are already actively linked to the SAME master
      const mA = masterByComplaint.get(a.id);
      const mB = masterByComplaint.get(b.id);
      if (mA && mB && mA === mB) continue;

      const existing = db
        .prepare(
          'SELECT decision FROM duplicate_detections WHERE (source_complaint_id = ? AND candidate_complaint_id = ?) OR (source_complaint_id = ? AND candidate_complaint_id = ?)'
        )
        .get(a.id, b.id, b.id, a.id) as { decision: string } | undefined;

      if (!existing) {
        db.prepare(
          `INSERT OR IGNORE INTO duplicate_detections
            (id, source_complaint_id, candidate_complaint_id, gps_distance_m, category_match, description_similarity, time_delta_hours, infra_match, confidence_score, decision, breakdown_json, detected_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_REVIEW', ?, ?)`
        ).run(
          `DUP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          a.id,
          b.id,
          ev.gpsDistanceMeters,
          ev.categoryMatch ? 1 : 0,
          ev.descriptionSimilarity,
          ev.timeDeltaHours,
          ev.infraSegmentMatch ? 1 : 0,
          ev.confidenceScore,
          JSON.stringify(ev.breakdown),
          now
        );
      }

      const decision = existing?.decision || 'PENDING_REVIEW';
      if (decision === 'REJECTED') continue;

      suggestions.push({
        ...ev,
        existingDecision: decision,
        sourceSummary: {
          id: a.id,
          type: a.type,
          locationName: a.locationName,
          wardName: a.wardName,
          status: a.status,
          reports: a.reports,
          masterId: mA || null,
        },
        candidateSummary: {
          id: b.id,
          type: b.type,
          locationName: b.locationName,
          wardName: b.wardName,
          status: b.status,
          reports: b.reports,
          masterId: mB || null,
        },
      });
    }
  }

  return suggestions.sort((x, y) => y.confidenceScore - x.confidenceScore);
}

function recalculateMasterAggregates(db: ReturnType<typeof getAccountabilityDb>, masterId: string): MasterIncident {
  const appDb = loadDb();
  const issueById = new Map(appDb.issues.map((i) => [i.id, i]));
  const links = db
    .prepare("SELECT complaint_id FROM master_incident_links WHERE master_id = ? AND status = 'ACTIVE'")
    .all(masterId) as Array<{ complaint_id: string }>;

  const linkedIssues = links.map((l) => issueById.get(l.complaint_id)).filter((i): i is Issue => Boolean(i));

  // Count UNIQUE citizens across all linked complaints so repeat submissions cannot inflate priority
  const uniqueCitizenKeys = new Set<string>();
  for (const iss of linkedIssues) {
    if (iss.citizenReports.length === 0) {
      uniqueCitizenKeys.add(iss.createdByUserId || `ANON:${iss.id}`);
      continue;
    }
    for (const r of iss.citizenReports) {
      const key = r.reporterId || r.reporterEmail || `${r.reporterLabel}:${iss.id}`;
      uniqueCitizenKeys.add(key);
    }
  }

  const uniqueCount = Math.max(1, uniqueCitizenKeys.size);
  const maxBasePriority =
    linkedIssues.length > 0 ? Math.max(...linkedIssues.map((i) => i.priorityScore)) : 50;
  // Logarithmic boost capped at +15 based strictly on UNIQUE affected citizens
  const uniqueBoost = Math.min(15, Math.round(Math.log2(uniqueCount) * 4));
  const combinedPriority = Math.min(100, maxBasePriority + uniqueBoost);

  const now = new Date().toISOString();
  db.prepare(
    'UPDATE master_incidents SET unique_affected_citizens = ?, combined_priority = ?, updated_at = ? WHERE id = ?'
  ).run(uniqueCount, combinedPriority, now, masterId);

  const row = db.prepare('SELECT * FROM master_incidents WHERE id = ?').get(masterId) as Record<string, unknown>;
  return {
    id: String(row.id),
    title: String(row.title),
    category: String(row.category),
    wardId: String(row.ward_id),
    wardName: String(row.ward_name),
    department: String(row.department),
    centerLat: Number(row.center_lat),
    centerLng: Number(row.center_lng),
    status: String(row.status),
    combinedPriority: Number(row.combined_priority),
    uniqueAffectedCitizens: Number(row.unique_affected_citizens),
    totalLinkedReports: links.length,
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function createOrLinkMasterIncident(
  input: {
    complaintIds: string[];
    masterId?: string;
    title?: string;
    reason?: string;
    linkMethod?: 'AUTO_SUGGESTED' | 'MANUAL_MERGE';
  },
  actor: string
): MasterIncident {
  const uniqueIds = Array.from(new Set(input.complaintIds.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('At least one valid complaint ID is required.');
  }

  const appDb = loadDb();
  const issues = uniqueIds.map((id) => {
    const found = appDb.issues.find((i) => i.id.toUpperCase() === id);
    if (!found) throw new Error(`Complaint ${id} not found.`);
    return found;
  });

  // Prevent circular master references (never accept a master ID as a complaint ID)
  const dbCheck = getAccountabilityDb();
  for (const id of uniqueIds) {
    const isMaster = dbCheck.prepare('SELECT id FROM master_incidents WHERE id = ?').get(id);
    if (isMaster) {
      throw new Error(`Circular link rejected: ${id} is already a master incident ID.`);
    }
  }

  const now = new Date().toISOString();
  return withTransaction((db) => {
    let targetMasterId = input.masterId?.trim().toUpperCase();

    if (targetMasterId) {
      const exists = db.prepare('SELECT id FROM master_incidents WHERE id = ?').get(targetMasterId);
      if (!exists) throw new Error(`Master incident ${targetMasterId} not found.`);
    } else {
      // Check if any selected complaint is already actively linked to a master — reuse to prevent duplicate masters
      for (const iss of issues) {
        const existingLink = db
          .prepare("SELECT master_id FROM master_incident_links WHERE complaint_id = ? AND status = 'ACTIVE'")
          .get(iss.id) as { master_id: string } | undefined;
        if (existingLink) {
          if (targetMasterId && targetMasterId !== existingLink.master_id) {
            throw new Error(
              `Conflicting merge: complaints already belong to different masters (${targetMasterId} and ${existingLink.master_id}). Unlink first.`
            );
          }
          targetMasterId = existingLink.master_id;
        }
      }
    }

    if (!targetMasterId) {
      const primary = issues[0];
      const avgLat = Number((issues.reduce((s, i) => s + i.latitude, 0) / issues.length).toFixed(5));
      const avgLng = Number((issues.reduce((s, i) => s + i.longitude, 0) / issues.length).toFixed(5));
      targetMasterId = `MI-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      db.prepare(
        `INSERT INTO master_incidents
          (id, title, category, ward_id, ward_name, department, center_lat, center_lng, status, combined_priority, unique_affected_citizens, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      ).run(
        targetMasterId,
        input.title?.trim() || `${primary.type} Cluster — ${primary.locationName}`,
        primary.type,
        primary.wardId,
        primary.wardName,
        primary.department,
        avgLat,
        avgLng,
        primary.status,
        primary.priorityScore,
        actor,
        now,
        now
      );

      db.prepare(
        `INSERT INTO merge_audit_logs (id, master_id, complaint_id, action, reason, actor, created_at)
         VALUES (?, ?, ?, 'MASTER_CREATED', ?, ?, ?)`
      ).run(
        `MAL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        targetMasterId,
        primary.id,
        input.reason || 'Created master incident grouping related citizen complaints.',
        actor,
        now
      );
      logAudit(db, 'MASTER_INCIDENT', targetMasterId, 'MASTER_CREATED', actor, { complaintIds: uniqueIds });
    }

    // Link each complaint if not already linked to this master
    const anchor = issues[0];
    for (const iss of issues) {
      const existingActive = db
        .prepare("SELECT master_id FROM master_incident_links WHERE complaint_id = ? AND status = 'ACTIVE'")
        .get(iss.id) as { master_id: string } | undefined;

      if (existingActive) {
        if (existingActive.master_id === targetMasterId) continue; // Idempotent
        throw new Error(`Complaint ${iss.id} is already linked to ${existingActive.master_id}. Unlink it first.`);
      }

      const sim = iss.id === anchor.id ? 100 : evaluatePairSimilarity(anchor, iss).confidenceScore;
      db.prepare(
        `INSERT INTO master_incident_links
          (id, master_id, complaint_id, similarity_score, link_method, status, linked_by, linked_at)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
      ).run(
        `LNK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        targetMasterId,
        iss.id,
        sim,
        input.linkMethod || 'MANUAL_MERGE',
        actor,
        now
      );

      db.prepare(
        `INSERT INTO merge_audit_logs (id, master_id, complaint_id, action, reason, actor, created_at)
         VALUES (?, ?, ?, 'REPORT_LINKED', ?, ?, ?)`
      ).run(
        `MAL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        targetMasterId,
        iss.id,
        input.reason || `Linked report ${iss.id} (similarity ${sim}%).`,
        actor,
        now
      );

      // Mark duplicate detection record approved if present
      db.prepare(
        `UPDATE duplicate_detections SET decision = 'MERGED'
         WHERE (source_complaint_id = ? OR candidate_complaint_id = ?)
           AND (source_complaint_id IN (SELECT complaint_id FROM master_incident_links WHERE master_id = ? AND status='ACTIVE')
             OR candidate_complaint_id IN (SELECT complaint_id FROM master_incident_links WHERE master_id = ? AND status='ACTIVE'))`
      ).run(iss.id, iss.id, targetMasterId, targetMasterId);
    }

    return recalculateMasterAggregates(db, targetMasterId);
  });
}

export function unlinkComplaintFromMaster(masterId: string, complaintId: string, reason: string, actor: string): MasterIncident {
  const mId = masterId.trim().toUpperCase();
  const cId = complaintId.trim().toUpperCase();
  const now = new Date().toISOString();

  return withTransaction((db) => {
    const res = db
      .prepare(
        "UPDATE master_incident_links SET status = 'UNLINKED', unlinked_at = ? WHERE master_id = ? AND complaint_id = ? AND status = 'ACTIVE'"
      )
      .run(now, mId, cId);

    if (Number(res.changes) === 0) {
      throw new Error(`Active link between ${mId} and ${cId} was not found.`);
    }

    db.prepare(
      `INSERT INTO merge_audit_logs (id, master_id, complaint_id, action, reason, actor, created_at)
       VALUES (?, ?, ?, 'REPORT_UNLINKED', ?, ?, ?)`
    ).run(
      `MAL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      mId,
      cId,
      reason || 'Unlinked after manual review.',
      actor,
      now
    );

    logAudit(db, 'MASTER_INCIDENT', mId, 'REPORT_UNLINKED', actor, { complaintId: cId, reason });
    return recalculateMasterAggregates(db, mId);
  });
}

export function rejectDuplicateCandidate(sourceId: string, candidateId: string, reason: string, actor: string): void {
  const now = new Date().toISOString();
  withTransaction((db) => {
    db.prepare(
      `UPDATE duplicate_detections SET decision = 'REJECTED'
       WHERE (source_complaint_id = ? AND candidate_complaint_id = ?)
          OR (source_complaint_id = ? AND candidate_complaint_id = ?)`
    ).run(sourceId, candidateId, candidateId, sourceId);

    db.prepare(
      `INSERT INTO merge_audit_logs (id, master_id, complaint_id, action, reason, actor, created_at)
       VALUES (?, ?, ?, 'CANDIDATE_REJECTED', ?, ?, ?)`
    ).run(
      `MAL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      sourceId,
      candidateId,
      reason || 'Marked distinct after manual review.',
      actor,
      now
    );
  });
}

export function listMasterIncidents(): Array<
  MasterIncident & { linkedComplaints: Array<MasterIncidentLink & { issueSummary: object | null }> }
> {
  const db = getAccountabilityDb();
  const appDb = loadDb();
  const issueById = new Map(appDb.issues.map((i) => [i.id, i]));
  const rows = db.prepare('SELECT * FROM master_incidents ORDER BY combined_priority DESC, updated_at DESC').all() as Array<
    Record<string, unknown>
  >;

  return rows.map((row) => {
    const id = String(row.id);
    const links = db
      .prepare("SELECT * FROM master_incident_links WHERE master_id = ? AND status = 'ACTIVE' ORDER BY linked_at ASC")
      .all(id) as Array<Record<string, unknown>>;

    return {
      id,
      title: String(row.title),
      category: String(row.category),
      wardId: String(row.ward_id),
      wardName: String(row.ward_name),
      department: String(row.department),
      centerLat: Number(row.center_lat),
      centerLng: Number(row.center_lng),
      status: String(row.status),
      combinedPriority: Number(row.combined_priority),
      uniqueAffectedCitizens: Number(row.unique_affected_citizens),
      totalLinkedReports: links.length,
      createdBy: String(row.created_by),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      linkedComplaints: links.map((l) => {
        const cid = String(l.complaint_id);
        const iss = issueById.get(cid);
        return {
          id: String(l.id),
          masterId: String(l.master_id),
          complaintId: cid,
          similarityScore: Number(l.similarity_score),
          linkMethod: String(l.link_method) as MasterIncidentLink['linkMethod'],
          status: String(l.status) as MasterIncidentLink['status'],
          linkedBy: String(l.linked_by),
          linkedAt: String(l.linked_at),
          unlinkedAt: l.unlinked_at ? String(l.unlinked_at) : null,
          issueSummary: iss
            ? {
                id: iss.id,
                type: iss.type,
                locationName: iss.locationName,
                status: iss.status,
                severity: iss.severity,
                priorityScore: iss.priorityScore,
                reportsCount: iss.reports,
                createdAt: iss.createdAt,
              }
            : null,
        };
      }),
    };
  });
}

export function getMergeAuditLogs(limit = 50): MergeAuditLog[] {
  const db = getAccountabilityDb();
  const rows = db.prepare('SELECT * FROM merge_audit_logs ORDER BY created_at DESC LIMIT ?').all(limit) as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    masterId: String(r.master_id),
    complaintId: r.complaint_id ? String(r.complaint_id) : null,
    action: String(r.action) as MergeAuditLog['action'],
    reason: String(r.reason),
    actor: String(r.actor),
    createdAt: String(r.created_at),
  }));
}
