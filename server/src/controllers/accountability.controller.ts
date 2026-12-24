import { Request, Response } from 'express';
import {
  deleteSlaPolicy,
  evaluateAllSlaStates,
  getSlaDashboard,
  listSlaPolicies,
  upsertSlaPolicy,
} from '../services/slaEngine.service.js';
import {
  createOrLinkMasterIncident,
  getMergeAuditLogs,
  listMasterIncidents,
  rejectDuplicateCandidate,
  scanAllDuplicateCandidates,
  unlinkComplaintFromMaster,
} from '../services/duplicateEngine.service.js';
import {
  evaluateContractor,
  getContractorPerformanceDashboard,
  getContractorWeights,
  submitContractorFeedback,
  updateContractorWeights,
  upsertContractorProfile,
} from '../services/contractorEngine.service.js';
import {
  decideVerification,
  getVerificationWeights,
  listVerificationQueue,
  submitCitizenConfirmation,
  submitRepairEvidence,
  updateVerificationWeights,
} from '../services/verificationEngine.service.js';
import { getImpactAnalytics, recordObservation, TimePeriod } from '../services/impactEngine.service.js';
import { cleanText } from '../utils/validation.js';
import { getAccountabilityDb } from '../data/accountabilityDb.js';
import { exportBackupSummary, getStorageStatus } from '../data/persistentStorage.js';

function actorLabel(req: Request): string {
  return req.authUser?.name || req.authUser?.email || 'System User';
}

// ==========================================
// FEATURE 1: SLA & ESCALATION ENGINE
// ==========================================
export const getSlaOverview = (_req: Request, res: Response) => {
  try {
    res.json({ success: true, data: getSlaDashboard() });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'SLA dashboard error' });
  }
};

export const getSlaPolicies = (_req: Request, res: Response) => {
  res.json({ success: true, data: listSlaPolicies() });
};

export const saveSlaPolicy = (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const saved = upsertSlaPolicy(
      {
        id: b.id ? String(b.id) : undefined,
        category: cleanText(b.category, '*', 80),
        severity: cleanText(b.severity, '*', 30),
        department: cleanText(b.department, '*', 100),
        isEmergency: Boolean(b.isEmergency),
        resolutionHours: Number(b.resolutionHours),
        acceptHours: Number(b.acceptHours),
        inactivityHours: Number(b.inactivityHours),
        warningPercent: Number(b.warningPercent ?? 25),
        l1AfterHours: Number(b.l1AfterHours),
        l2AfterHours: Number(b.l2AfterHours),
        l3AfterHours: Number(b.l3AfterHours),
      },
      actorLabel(req)
    );
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Invalid SLA policy.' });
  }
};

export const removeSlaPolicy = (req: Request, res: Response) => {
  try {
    const deleted = deleteSlaPolicy(req.params.id, actorLabel(req));
    if (!deleted) return res.status(404).json({ success: false, message: 'SLA policy not found.' });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Cannot delete policy.' });
  }
};

export const triggerSlaSweep = (req: Request, res: Response) => {
  try {
    const result = evaluateAllSlaStates({ triggeredBy: actorLabel(req) });
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'SLA sweep failed.' });
  }
};

// ==========================================
// FEATURE 2: MASTER INCIDENTS & DUPLICATE MERGING
// ==========================================
export const getDuplicateSuggestions = (req: Request, res: Response) => {
  try {
    const minConfidence = Number(req.query.minConfidence) || 55;
    const maxRadiusMeters = Number(req.query.maxRadiusMeters) || 350;
    const data = scanAllDuplicateCandidates({ minConfidence, maxRadiusMeters });
    res.json({ success: true, count: data.length, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Duplicate scan failed.' });
  }
};

export const getMasterIncidents = (_req: Request, res: Response) => {
  try {
    res.json({
      success: true,
      data: listMasterIncidents(),
      auditLogs: getMergeAuditLogs(60),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Failed to list master incidents.' });
  }
};

export const createOrMergeMaster = (req: Request, res: Response) => {
  try {
    const { complaintIds, masterId, title, reason, linkMethod } = req.body || {};
    if (!Array.isArray(complaintIds) || complaintIds.length === 0) {
      return res.status(400).json({ success: false, message: 'complaintIds array is required.' });
    }
    const master = createOrLinkMasterIncident(
      {
        complaintIds: complaintIds.map(String),
        masterId: masterId ? String(masterId) : undefined,
        title: title ? cleanText(title, '', 160) : undefined,
        reason: reason ? cleanText(reason, '', 400) : undefined,
        linkMethod: linkMethod === 'AUTO_SUGGESTED' ? 'AUTO_SUGGESTED' : 'MANUAL_MERGE',
      },
      actorLabel(req)
    );
    res.status(201).json({ success: true, data: master });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Merge failed.' });
  }
};

export const unlinkFromMaster = (req: Request, res: Response) => {
  try {
    const { masterId, complaintId } = req.params;
    const reason = cleanText(req.body?.reason, 'Manual unlink', 300);
    const updated = unlinkComplaintFromMaster(masterId, complaintId, reason, actorLabel(req));
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Unlink failed.' });
  }
};

export const rejectDuplicatePair = (req: Request, res: Response) => {
  try {
    const { sourceId, candidateId, reason } = req.body || {};
    if (!sourceId || !candidateId) {
      return res.status(400).json({ success: false, message: 'sourceId and candidateId are required.' });
    }
    rejectDuplicateCandidate(String(sourceId), String(candidateId), cleanText(reason, 'Marked distinct', 300), actorLabel(req));
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Rejection failed.' });
  }
};

// ==========================================
// FEATURE 3: CONTRACTOR PERFORMANCE ENGINE
// ==========================================
export const getContractorDashboard = (_req: Request, res: Response) => {
  try {
    res.json({ success: true, data: getContractorPerformanceDashboard() });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Contractor analytics error.' });
  }
};

export const getContractorDetail = (req: Request, res: Response) => {
  try {
    res.json({ success: true, data: evaluateContractor(req.params.id) });
  } catch (err) {
    res.status(404).json({ success: false, message: err instanceof Error ? err.message : 'Contractor not found.' });
  }
};

export const saveContractorProfile = (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    if (!b.name || !b.department || !b.contactEmail) {
      return res.status(400).json({ success: false, message: 'name, department, and contactEmail are required.' });
    }
    const saved = upsertContractorProfile(
      {
        id: b.id ? String(b.id) : undefined,
        name: cleanText(b.name, '', 120),
        department: cleanText(b.department, '', 120),
        contactEmail: cleanText(b.contactEmail, '', 140),
        specializations: Array.isArray(b.specializations) ? b.specializations.map(String) : [],
        zones: Array.isArray(b.zones) ? b.zones.map(String) : [],
        activeCrewCount: Number(b.activeCrewCount) || 4,
      },
      actorLabel(req)
    );
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Profile save failed.' });
  }
};

export const getContractorScoringWeights = (_req: Request, res: Response) => {
  res.json({ success: true, data: getContractorWeights() });
};

export const saveContractorScoringWeights = (req: Request, res: Response) => {
  try {
    const saved = updateContractorWeights(req.body || {}, actorLabel(req));
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Weight update failed.' });
  }
};

export const addContractorFeedback = (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const saved = submitContractorFeedback(
      {
        contractorId: String(b.contractorId || ''),
        issueId: String(b.issueId || ''),
        userId: req.authUser?.userId,
        rating: Number(b.rating),
        comment: cleanText(b.comment, '', 400),
      },
      actorLabel(req)
    );
    res.status(201).json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Feedback submission failed.' });
  }
};

// ==========================================
// FEATURE 4: AUTHENTICITY-BASED VERIFICATION CENTER
// ==========================================
export const getVerificationQueue = (req: Request, res: Response) => {
  try {
    const status = req.query.status ? String(req.query.status) : 'ALL';
    res.json({ success: true, data: listVerificationQueue(status) });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Failed to load verification queue.' });
  }
};

export const submitEvidence = async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const file = req.file;
    const afterImageUrl = file ? `/uploads/${file.filename}` : String(b.afterImageUrl || '');
    if (!b.issueId || !afterImageUrl) {
      return res.status(400).json({ success: false, message: 'issueId and afterImageUrl (or uploaded image) are required.' });
    }
    const result = await submitRepairEvidence(
      {
        issueId: String(b.issueId),
        contractorId: String(b.contractorId || req.authUser?.contractorId || 'CON-1'),
        beforeImageUrl: b.beforeImageUrl ? String(b.beforeImageUrl) : undefined,
        afterImageUrl,
        claimedLat: b.claimedLat !== undefined && b.claimedLat !== '' ? Number(b.claimedLat) : null,
        claimedLng: b.claimedLng !== undefined && b.claimedLng !== '' ? Number(b.claimedLng) : null,
        claimedCaptureAt: b.claimedCaptureAt ? String(b.claimedCaptureAt) : null,
        repairDescription: cleanText(b.repairDescription, '', 800),
        completionDetails: cleanText(b.completionDetails, '', 800),
      },
      actorLabel(req)
    );
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Evidence submission failed.' });
  }
};

export const submitVerificationDecision = (req: Request, res: Response) => {
  try {
    const { decision, notes } = req.body || {};
    if (!['VERIFIED', 'REJECTED', 'SUSPICIOUS_EVIDENCE', 'MANUAL_REVIEW_REQUIRED'].includes(decision)) {
      return res.status(400).json({ success: false, message: 'Invalid verification decision.' });
    }
    const updated = decideVerification(
      req.params.resultId,
      decision,
      cleanText(notes, '', 500),
      actorLabel(req)
    );
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Decision failed.' });
  }
};

export const addCitizenConfirmation = (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    if (!b.issueId || typeof b.confirmedResolved !== 'boolean') {
      return res.status(400).json({ success: false, message: 'issueId and boolean confirmedResolved are required.' });
    }
    const result = submitCitizenConfirmation(
      {
        issueId: String(b.issueId),
        userId: req.authUser?.userId || 'CITIZEN',
        userLabel: req.authUser?.name || 'Verified Citizen',
        confirmedResolved: b.confirmedResolved,
        requestReinspection: Boolean(b.requestReinspection),
        rating: b.rating ? Number(b.rating) : undefined,
        comment: cleanText(b.comment, '', 400),
      },
      actorLabel(req)
    );
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Confirmation failed.' });
  }
};

export const getVerifWeights = (_req: Request, res: Response) => {
  res.json({ success: true, data: getVerificationWeights() });
};

export const saveVerifWeights = (req: Request, res: Response) => {
  try {
    const saved = updateVerificationWeights(req.body || {}, actorLabel(req));
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Weight update failed.' });
  }
};

// ==========================================
// FEATURE 5: IMPACT-BASED PERFORMANCE ANALYTICS
// ==========================================
export const getImpactDashboard = (req: Request, res: Response) => {
  try {
    const data = getImpactAnalytics({
      period: (req.query.period ? String(req.query.period) : 'monthly') as TimePeriod,
      wardId: req.query.wardId ? String(req.query.wardId) : 'ALL',
      department: req.query.department ? String(req.query.department) : 'ALL',
      category: req.query.category ? String(req.query.category) : 'ALL',
      severity: req.query.severity ? String(req.query.severity) : 'ALL',
      contractorId: req.query.contractorId ? String(req.query.contractorId) : 'ALL',
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Impact analytics error.' });
  }
};

export const addInfrastructureObservation = (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    if (!b.wardId || !b.department || !b.category || !b.metricName || b.metricValue === undefined) {
      return res.status(400).json({
        success: false,
        message: 'wardId, department, category, metricName, and metricValue are required.',
      });
    }
    const saved = recordObservation(
      {
        wardId: cleanText(b.wardId, '', 40),
        department: cleanText(b.department, '', 120),
        category: cleanText(b.category, '', 80),
        issueId: b.issueId ? cleanText(b.issueId, '', 40) : null,
        phase: String(b.phase || 'PERIODIC').toUpperCase() as 'BEFORE' | 'AFTER' | 'PERIODIC',
        metricName: cleanText(b.metricName, '', 120),
        metricValue: Number(b.metricValue),
        unit: cleanText(b.unit, 'count', 30),
        provenance: String(b.provenance || 'VERIFIED_REAL').toUpperCase() as
          | 'VERIFIED_REAL'
          | 'ESTIMATED'
          | 'SIMULATED'
          | 'MISSING',
        notes: cleanText(b.notes, '', 400),
        observedAt: b.observedAt ? String(b.observedAt) : undefined,
      },
      actorLabel(req)
    );
    res.status(201).json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Observation creation failed.' });
  }
};

// ==========================================
// IMMUTABLE AUDIT LOG VIEW
// ==========================================
export const getAuditTrail = (req: Request, res: Response) => {
  try {
    const db = getAccountabilityDb();
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 60));
    const rows = db
      .prepare('SELECT * FROM accountability_audit_log ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    res.json({
      success: true,
      data: rows.map((r) => ({
        id: String(r.id),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        action: String(r.action),
        actor: String(r.actor),
        details: JSON.parse(String(r.details_json || '{}')),
        createdAt: String(r.created_at),
      })),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Audit trail error.' });
  }
};

// ==========================================
// STORAGE DIAGNOSTICS & SAFE BACKUP EXPORT
// ==========================================
export const getAdminStorageStatus = (_req: Request, res: Response) => {
  try {
    res.json({ success: true, data: getStorageStatus() });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Storage status error.' });
  }
};

export const downloadStorageBackup = (_req: Request, res: Response) => {
  try {
    const bundle = exportBackupSummary();
    res.setHeader('Content-Disposition', `attachment; filename="civicsense-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ success: true, data: bundle });
  } catch (err) {
    res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Backup export error.' });
  }
};
