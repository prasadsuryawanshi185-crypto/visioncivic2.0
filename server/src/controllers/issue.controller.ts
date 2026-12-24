import { Request, Response } from 'express';
import { loadDb, saveDb } from '../data/database.js';
import {
  CitizenSubmission,
  Issue,
  IssueSeverity,
  IssueStatus,
  IssueType,
  NotificationItem,
  RepairWarranty,
  WorkOrder,
} from '../types/index.js';
import { findNearestWard } from '../services/geo.service.js';
import { calculatePriority, getDepartmentForType, getSlaHoursForPriority } from '../services/priority.service.js';
import { detectRepeatFailure, findDuplicateCandidates } from '../services/duplicate.service.js';
import { analyzeImageWithGemini, normalizeSeverity, verifyRepairWithGemini } from '../services/gemini.service.js';
import { cleanText, isValidCoord, isValidIssueType, isValidStatus } from '../utils/validation.js';
import { syncIssueSlaState } from '../services/slaEngine.service.js';
import { recordContractorAssignment } from '../services/contractorEngine.service.js';
import { recordObservation } from '../services/impactEngine.service.js';

function pushNotification(db: ReturnType<typeof loadDb>, notif: Omit<NotificationItem, 'id' | 'read' | 'createdAt'>) {
  db.notifications.unshift({
    ...notif,
    id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 999)}`,
    read: false,
    createdAt: new Date().toISOString(),
  });
}

function stripPrivateFields(issue: Issue, viewerRole?: string, viewerId?: string): Issue {
  if (viewerRole === 'AUTHORITY') return issue;
  return {
    ...issue,
    citizenReports: issue.citizenReports.map((r) => {
      if (viewerId && r.reporterId === viewerId) return r;
      const { reporterEmail: _email, ...rest } = r;
      return {
        ...rest,
        reporterLabel: viewerRole === 'PUBLIC' || !viewerRole ? 'Verified Citizen' : rest.reporterLabel,
      };
    }),
  };
}

export function recalculateAllPriorities(db: ReturnType<typeof loadDb>): void {
  db.issues = db.issues.map((issue) => {
    const ageInDays = Math.max(
      0,
      Math.floor((Date.now() - new Date(issue.createdAt).getTime()) / (1000 * 60 * 60 * 24))
    );
    const repeatInfo = detectRepeatFailure(
      {
        id: issue.id,
        type: issue.type,
        latitude: issue.latitude,
        longitude: issue.longitude,
        roadSegment: issue.roadSegment,
      },
      db.issues,
      db.repairRecords
    );
    const p = calculatePriority({
      type: issue.type,
      severity: issue.severity,
      reportsCount: issue.reports,
      ageInDays,
      latitude: issue.latitude,
      longitude: issue.longitude,
      roadImportance: issue.roadImportance,
      affectedPeopleEstimate: issue.affectedPeopleEstimate,
      isRepeatFailure: repeatInfo.isRepeatFailure,
      weatherState: db.weatherState,
      facilities: db.criticalFacilities,
    });
    return {
      ...issue,
      ageInDays,
      priorityScore: p.priorityScore,
      priorityLevel: p.priorityLevel,
      priorityBreakdown: p.breakdown,
      priorityExplanation: p.explanation,
      recommendedAction: p.recommendedAction,
      slaHours: getSlaHoursForPriority(p.priorityLevel),
      repeatFailureInfo: repeatInfo,
    };
  });

  // Keep linked work-order priority scores synchronized with dynamic issue priority
  for (const wo of db.workOrders) {
    const linked = db.issues.find((i) => i.id === wo.issueId);
    if (linked) wo.priorityScore = linked.priorityScore;
  }
}

export const getAllIssues = (req: Request, res: Response) => {
  const db = loadDb();
  const { type, severity, status, wardId, mine, repeatOnly, search } = req.query;

  let filtered = [...db.issues];
  if (type && type !== 'ALL') {
    filtered = filtered.filter((i) => i.type.toLowerCase() === String(type).toLowerCase());
  }
  if (severity && severity !== 'ALL') {
    filtered = filtered.filter((i) => i.severity.toLowerCase() === String(severity).toLowerCase());
  }
  if (status && status !== 'ALL') {
    filtered = filtered.filter((i) => i.status.toLowerCase() === String(status).toLowerCase());
  }
  if (wardId && wardId !== 'ALL') {
    filtered = filtered.filter((i) => i.wardId === String(wardId));
  }
  if (repeatOnly === 'true') {
    filtered = filtered.filter((i) => i.repeatFailureInfo?.isRepeatFailure);
  }
  if (mine === 'true' && req.authUser) {
    filtered = filtered.filter(
      (i) =>
        i.createdByUserId === req.authUser!.userId ||
        i.citizenReports.some((r) => r.reporterId === req.authUser!.userId)
    );
  }
  if (search) {
    const q = String(search).toLowerCase();
    filtered = filtered.filter(
      (i) =>
        i.id.toLowerCase().includes(q) ||
        i.type.toLowerCase().includes(q) ||
        i.locationName.toLowerCase().includes(q) ||
        i.wardName.toLowerCase().includes(q) ||
        i.description.toLowerCase().includes(q)
    );
  }

  filtered.sort((a, b) => b.priorityScore - a.priorityScore);

  const sanitized = filtered.map((i) =>
    stripPrivateFields(i, req.authUser?.role || 'PUBLIC', req.authUser?.userId)
  );

  res.json({
    success: true,
    count: sanitized.length,
    data: sanitized,
  });
};

export const getIssueById = (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) {
    return res.status(404).json({ success: false, message: `Issue ${id} not found.` });
  }

  const duplicates = findDuplicateCandidates(
    {
      type: issue.type,
      latitude: issue.latitude,
      longitude: issue.longitude,
      description: issue.description,
      excludeIssueId: issue.id,
    },
    db.issues,
    350
  );

  const warranty = issue.warrantyId
    ? db.warranties.find((w) => w.id === issue.warrantyId)
    : db.warranties.find((w) => w.issueId === issue.id);

  res.json({
    success: true,
    data: {
      ...stripPrivateFields(issue, req.authUser?.role || 'PUBLIC', req.authUser?.userId),
      relatedDuplicates: duplicates,
      warranty: warranty || null,
    },
  });
};

export const analyzeImage = async (req: Request, res: Response) => {
  try {
    const file = req.file;
    const filePath = file ? file.path : undefined;
    const mimeType = file ? file.mimetype : 'image/jpeg';
    const originalName = file ? file.originalname : String(req.body?.hint || '');
    const remoteImageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl : undefined;
    const imageUrl = file ? `/uploads/${file.filename}` : remoteImageUrl;

    const aiResult = await analyzeImageWithGemini(filePath, mimeType, originalName, remoteImageUrl);
    res.json({
      success: true,
      data: {
        ...aiResult,
        imageUrl,
      },
    });
  } catch (error) {
    console.error('Error analyzing image:', error);
    res.status(500).json({ success: false, message: 'Failed to analyze uploaded image.' });
  }
};

export const checkDuplicates = (req: Request, res: Response) => {
  const db = loadDb();
  const { type, latitude, longitude, description } = req.body || {};
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ success: false, message: 'Valid latitude and longitude are required.' });
  }

  const candidates = findDuplicateCandidates(
    {
      type: (type || 'Pothole') as IssueType,
      latitude: lat,
      longitude: lng,
      description: String(description || ''),
    },
    db.issues,
    300
  );

  res.json({
    success: true,
    count: candidates.length,
    data: candidates,
  });
};

export const createIssue = (req: Request, res: Response) => {
  try {
    const db = loadDb();
    const {
      type,
      latitude,
      longitude,
      locationName,
      roadSegment,
      severity,
      confidence,
      aiDetectedType,
      aiUserCorrected,
      aiIsDemoMode,
      aiProvider,
      department,
      description,
      recommendedAction,
      riskFactors,
      image,
      roadImportance,
      affectedPeopleEstimate,
      source,
      mergeIntoIssueId,
      clientDraftId,
    } = req.body || {};

    // Idempotency guard for offline-synced drafts (prevents duplicate submissions on retry)
    const safeDraftId = typeof clientDraftId === 'string' && clientDraftId.trim().length > 0 ? clientDraftId.trim() : undefined;
    if (safeDraftId) {
      const existingDraftIssue = db.issues.find((i) => i.clientDraftId === safeDraftId);
      if (existingDraftIssue) {
        return res.status(200).json({
          success: true,
          merged: false,
          duplicatePrevented: true,
          message: `Offline draft was already synced as ${existingDraftIssue.id} (duplicate submission prevented).`,
          data: stripPrivateFields(existingDraftIssue, req.authUser?.role || 'CITIZEN', req.authUser?.userId),
        });
      }
    }

    const coords = isValidCoord(latitude ?? 12.9716, longitude ?? 77.5946);
    if (!coords) {
      return res.status(400).json({ success: false, message: 'Invalid latitude/longitude coordinates.' });
    }
    const lat = coords.lat;
    const lng = coords.lng;
    const issueType: IssueType = isValidIssueType(type) ? type : 'Pothole';
    const issueSeverity: IssueSeverity = normalizeSeverity(severity);
    const nowIso = new Date().toISOString();
    const safeLocationName = cleanText(locationName, '', 200);
    const safeDescription = cleanText(description, '', 1500);

    const reporterId = req.authUser?.userId;
    const reporterUser = reporterId ? db.users.find((u) => u.id === reporterId) : undefined;
    const reporterLabel = reporterUser?.name || 'Citizen Reporter';

    // Option A: Merge citizen report into an existing duplicate work order (preserving tracking history!)
    if (mergeIntoIssueId) {
      const target = db.issues.find((i) => i.id.toUpperCase() === String(mergeIntoIssueId).toUpperCase());
      if (target) {
        const sub: CitizenSubmission = {
          id: `SUB-${Date.now()}`,
          reporterId,
          reporterLabel,
          reporterEmail: reporterUser?.email,
          description: String(description || 'Supporting duplicate citizen report.'),
          image: image || undefined,
          latitude: lat,
          longitude: lng,
          submittedAt: nowIso,
          source: source || 'CITIZEN_PORTAL',
        };
        target.citizenReports.push(sub);
        target.reports = target.citizenReports.length;
        target.updatedAt = nowIso;
        target.timeline.push({
          id: `TL-${Date.now()}`,
          date: 'Just now',
          timestamp: nowIso,
          label: 'Duplicate Report Linked',
          description: `${reporterLabel} added supporting report to existing Work Order ${target.workOrderId || target.id}. Total reports: ${target.reports}.`,
          actor: reporterLabel,
          type: 'duplicate',
        });

        // Update linked work order count
        if (target.workOrderId) {
          const wo = db.workOrders.find((w) => w.id === target.workOrderId);
          if (wo) {
            wo.linkedReportsCount = target.reports;
            wo.updatedAt = nowIso;
          }
        }

        // Award small civic points for contributing verification
        if (reporterUser) {
          reporterUser.civicPoints += 10;
          pushNotification(db, {
            userId: reporterUser.id,
            targetRole: 'CITIZEN',
            title: '+10 Civic Credit Points',
            message: `Your supporting report was linked to ${target.id} (${target.locationName}).`,
            type: 'CIVIC_POINTS',
            issueId: target.id,
          });
        }

        recalculateAllPriorities(db);
        saveDb(db);

        const updatedTarget = db.issues.find((i) => i.id === target.id)!;
        return res.status(200).json({
          success: true,
          merged: true,
          message: `Linked your report into existing incident ${target.id} (${target.reports} total reports).`,
          data: stripPrivateFields(updatedTarget, req.authUser?.role || 'CITIZEN', reporterId),
        });
      }
    }

    // Option B: Create new civic issue
    const ward = findNearestWard(lat, lng, db.wards);
    const newId = `CIV-${Math.floor(1100 + Math.random() * 8800)}`;
    const seg =
      roadSegment ||
      `${ward.name.split('—')[0].trim().replace(/\s+/g, '-').toUpperCase()}-${String(locationName || 'CORRIDOR')
        .slice(0, 18)
        .replace(/[^A-Za-z0-9]/g, '-')
        .toUpperCase()}`;

    const duplicates = findDuplicateCandidates(
      { type: issueType, latitude: lat, longitude: lng, description: String(description || '') },
      db.issues,
      300
    );

    const repeatInfo = detectRepeatFailure(
      { id: newId, type: issueType, latitude: lat, longitude: lng, roadSegment: seg },
      db.issues,
      db.repairRecords
    );

    const priority = calculatePriority({
      type: issueType,
      severity: issueSeverity,
      reportsCount: 1,
      ageInDays: 0,
      latitude: lat,
      longitude: lng,
      roadImportance: roadImportance || (issueSeverity === 'CRITICAL' ? 'ARTERIAL' : 'HIGH'),
      affectedPeopleEstimate: affectedPeopleEstimate ? Number(affectedPeopleEstimate) : undefined,
      isRepeatFailure: repeatInfo.isRepeatFailure,
      weatherState: db.weatherState,
      facilities: db.criticalFacilities,
    });

    const newIssue: Issue = {
      id: newId,
      type: issueType,
      latitude: lat,
      longitude: lng,
      locationName: safeLocationName || `${ward.name} Reported Location`,
      roadSegment: seg,
      wardId: ward.id,
      wardName: ward.name,
      zone: ward.zone,
      severity: issueSeverity,
      confidence: typeof confidence === 'number' ? confidence : 0.78,
      aiDetectedType: aiDetectedType || issueType,
      aiUserCorrected: Boolean(aiUserCorrected),
      aiIsDemoMode: Boolean(aiIsDemoMode),
      aiProvider: aiProvider || 'Manual / Portal Entry',
      priorityScore: priority.priorityScore,
      priorityLevel: priority.priorityLevel,
      priorityBreakdown: priority.breakdown,
      priorityExplanation: priority.explanation,
      recommendedAction: recommendedAction || priority.recommendedAction,
      status: 'REPORTED',
      reports: 1,
      citizenReports: [
        {
          id: `SUB-${Date.now()}`,
          reporterId,
          reporterLabel,
          reporterEmail: reporterUser?.email,
          description: String(description || 'Citizen submitted civic infrastructure issue.'),
          image: image || undefined,
          latitude: lat,
          longitude: lng,
          submittedAt: nowIso,
          source: source || 'CITIZEN_PORTAL',
        },
      ],
      ageInDays: 0,
      affectedPeopleEstimate: Number(affectedPeopleEstimate) || (priority.priorityLevel === 'CRITICAL' ? 4500 : 1200),
      roadImportance: roadImportance || (issueSeverity === 'CRITICAL' ? 'ARTERIAL' : 'HIGH'),
      department: department || getDepartmentForType(issueType),
      description: safeDescription || 'Citizen reported civic infrastructure defect.',
      riskFactors: Array.isArray(riskFactors) && riskFactors.length > 0 ? riskFactors : ['Public safety & service disruption risk'],
      image: image || 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=800&q=80',
      slaHours: getSlaHoursForPriority(priority.priorityLevel),
      escalationLevel: priority.priorityLevel === 'CRITICAL' ? 1 : 0,
      verification: {
        aiVerdict: 'PENDING',
        humanStatus: 'AWAITING_AI',
      },
      repeatFailureInfo: repeatInfo,
      clientDraftId: safeDraftId,
      createdByUserId: reporterId,
      createdAt: nowIso,
      updatedAt: nowIso,
      timeline: [
        {
          id: `TL-${Date.now()}-1`,
          date: 'Just now',
          timestamp: nowIso,
          label: 'Citizen Report Logged',
          description: `Submitted via CivicSense (${aiUserCorrected ? 'AI classification manually corrected by citizen' : aiIsDemoMode ? 'Demo fallback classifier' : 'Verified portal entry'}).`,
          actor: reporterLabel,
          type: 'report',
        },
        ...(repeatInfo.isRepeatFailure
          ? [
              {
                id: `TL-${Date.now()}-2`,
                date: 'Just now',
                timestamp: nowIso,
                label: 'Repeat-Failure Warning Triggered',
                description: repeatInfo.warningMessage || 'Prior repairs detected at this segment.',
                actor: 'CivicSense Duplicate & Repeat Engine',
                type: 'ai' as const,
              },
            ]
          : []),
      ],
      isDemoData: false,
    };

    db.issues.unshift(newIssue);

    // Notifications for authority & citizen
    pushNotification(db, {
      targetRole: 'AUTHORITY',
      title: `New ${newIssue.priorityLevel} Issue: ${newIssue.id}`,
      message: `${newIssue.type} reported at ${newIssue.locationName} (Priority ${newIssue.priorityScore}/100).`,
      type: repeatInfo.isRepeatFailure ? 'REPEAT_FAILURE' : 'STATUS',
      issueId: newIssue.id,
    });
    if (reporterUser) {
      reporterUser.civicPoints += 15;
      pushNotification(db, {
        userId: reporterUser.id,
        targetRole: 'CITIZEN',
        title: `Report Logged (${newIssue.id}) · +15 pts`,
        message: `Assigned to ${newIssue.department} with priority ${newIssue.priorityScore}/100.`,
        type: 'CIVIC_POINTS',
        issueId: newIssue.id,
      });
    }

    saveDb(db);
    try {
      syncIssueSlaState(newIssue);
    } catch {}

    res.status(201).json({
      success: true,
      merged: false,
      data: newIssue,
      duplicateSuggestions: duplicates,
      message: 'Civic issue reported successfully.',
    });
  } catch (error) {
    console.error('Error creating issue:', error);
    res.status(500).json({ success: false, message: 'Failed to submit report.' });
  }
};

export const updateIssueStatus = (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const { status, note } = req.body || {};
  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });

  if (!isValidStatus(status)) {
    return res.status(400).json({ success: false, message: 'Invalid status value.' });
  }
  const nextStatus = status.toUpperCase() as IssueStatus;

  // Only Authority can mark VERIFIED directly; Contractors can only move assigned issues to IN_PROGRESS / RESOLVED
  if (nextStatus === 'VERIFIED' && req.authUser?.role !== 'AUTHORITY') {
    return res.status(403).json({
      success: false,
      message: 'Only Municipal Authority officers can approve VERIFIED status after reviewing repair evidence.',
    });
  }
  if (
    req.authUser?.role === 'CONTRACTOR' &&
    issue.assignedContractorId !== req.authUser.contractorId
  ) {
    return res.status(403).json({ success: false, message: 'This work order is not assigned to your organization.' });
  }

  const nowIso = new Date().toISOString();
  issue.status = nextStatus;
  issue.updatedAt = nowIso;
  if (nextStatus === 'RESOLVED' && !issue.resolvedAt) issue.resolvedAt = nowIso;

  if (issue.workOrderId) {
    const wo = db.workOrders.find((w) => w.id === issue.workOrderId);
    if (wo) {
      wo.updatedAt = nowIso;
      if (status === 'IN_PROGRESS') wo.status = 'IN_PROGRESS';
      else if (status === 'RESOLVED') wo.status = 'AWAITING_VERIFICATION';
      else if (status === 'VERIFIED') wo.status = 'COMPLETED';
      else if (status === 'REOPENED') wo.status = 'REOPENED';
    }
  }

  issue.timeline.push({
    id: `TL-${Date.now()}`,
    date: 'Just now',
    timestamp: nowIso,
    label: `Status → ${status.replace('_', ' ')}`,
    description: note || `Updated by ${req.authUser?.name || 'System'}.`,
    actor: req.authUser?.name || 'System',
    type: status === 'VERIFIED' ? 'verification' : 'repair',
  });

  if (issue.createdByUserId) {
    pushNotification(db, {
      userId: issue.createdByUserId,
      targetRole: 'CITIZEN',
      title: `Update on ${issue.id}: ${status.replace('_', ' ')}`,
      message: note || `Your report at ${issue.locationName} moved to ${status.replace('_', ' ')}.`,
      type: 'STATUS',
      issueId: issue.id,
    });
  }

  saveDb(db);
  try {
    syncIssueSlaState(issue, { progressAt: nowIso });
    if (issue.assignedContractorId && nextStatus === 'REOPENED') {
      recordContractorAssignment({
        contractorId: issue.assignedContractorId,
        issueId: issue.id,
        reopened: true,
        provenance: 'VERIFIED_REAL',
      });
    }
  } catch {}
  res.json({ success: true, data: issue });
};

export const assignContractor = (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const { contractorId, estimatedCostInr, notes } = req.body || {};

  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });

  const contractor = db.contractors.find((c) => c.id === contractorId);
  if (!contractor) return res.status(404).json({ success: false, message: 'Contractor not found.' });

  const nowIso = new Date().toISOString();
  issue.assignedContractorId = contractor.id;
  issue.assignedContractorName = contractor.name;
  issue.status = 'ASSIGNED';
  issue.updatedAt = nowIso;

  let workOrder: WorkOrder | undefined = issue.workOrderId
    ? db.workOrders.find((w) => w.id === issue.workOrderId)
    : undefined;

  const parsedCost = Number(estimatedCostInr);
  const safeCost = Number.isFinite(parsedCost) && parsedCost >= 0 && parsedCost <= 50000000 ? Math.round(parsedCost) : 45000;

  if (!workOrder) {
    const woId = `WO-${Math.floor(9000 + Math.random() * 999)}`;
    workOrder = {
      id: woId,
      issueId: issue.id,
      wardId: issue.wardId,
      title: `${issue.type} Repair — ${issue.locationName}`,
      department: issue.department,
      contractorId: contractor.id,
      contractorName: contractor.name,
      priorityScore: issue.priorityScore,
      status: 'OPEN',
      slaDueAt: new Date(Date.now() + issue.slaHours * 60 * 60 * 1000).toISOString(),
      createdAt: nowIso,
      updatedAt: nowIso,
      estimatedCostInr: safeCost,
      linkedReportsCount: issue.reports,
      notes: notes || issue.recommendedAction,
      isDemoData: false,
    };
    db.workOrders.unshift(workOrder);
    issue.workOrderId = woId;
  } else {
    workOrder.contractorId = contractor.id;
    workOrder.contractorName = contractor.name;
    workOrder.status = 'OPEN';
    workOrder.notes = notes || workOrder.notes;
    workOrder.updatedAt = nowIso;
  }

  issue.timeline.push({
    id: `TL-${Date.now()}`,
    date: 'Just now',
    timestamp: nowIso,
    label: `Assigned to ${contractor.name}`,
    description: `Work Order ${workOrder.id} issued by ${req.authUser?.name}. ${notes || ''}`.trim(),
    actor: req.authUser?.name,
    type: 'assignment',
  });

  pushNotification(db, {
    targetRole: 'CONTRACTOR',
    title: `New Work Order Assigned: ${workOrder.id}`,
    message: `${issue.type} at ${issue.locationName} (Priority ${issue.priorityScore}/100).`,
    type: 'ASSIGNMENT',
    issueId: issue.id,
  });

  if (issue.createdByUserId) {
    pushNotification(db, {
      userId: issue.createdByUserId,
      targetRole: 'CITIZEN',
      title: `Crew Assigned for ${issue.id}`,
      message: `${contractor.name} has been dispatched under Work Order ${workOrder.id}.`,
      type: 'ASSIGNMENT',
      issueId: issue.id,
    });
  }

  saveDb(db);
  try {
    syncIssueSlaState(issue, { acceptedAt: nowIso, progressAt: nowIso });
    recordContractorAssignment({
      contractorId: contractor.id,
      issueId: issue.id,
      assignedAt: nowIso,
      dueAt: workOrder.slaDueAt,
      provenance: 'VERIFIED_REAL',
    });
  } catch {}
  res.json({ success: true, data: { issue, workOrder } });
};

export const uploadCompletionPhoto = async (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });

  if (
    req.authUser?.role === 'CONTRACTOR' &&
    issue.assignedContractorId &&
    issue.assignedContractorId !== req.authUser.contractorId
  ) {
    return res.status(403).json({ success: false, message: 'This work order is not assigned to your organization.' });
  }

  const file = req.file;
  const fallbackUrl = req.body?.afterImageUrl;
  const afterImage = file ? `/uploads/${file.filename}` : fallbackUrl;
  if (!afterImage) {
    return res.status(400).json({ success: false, message: 'Please upload a completion photo.' });
  }

  const nowIso = new Date().toISOString();
  issue.afterImage = afterImage;
  issue.completionNotes = String(req.body?.notes || 'Completion photo submitted by field team.');
  issue.completionUploadedAt = nowIso;
  issue.status = 'RESOLVED';
  issue.resolvedAt = nowIso;
  issue.updatedAt = nowIso;
  issue.verification = {
    aiVerdict: 'PENDING',
    humanStatus: 'AWAITING_AI',
  };

  if (issue.workOrderId) {
    const wo = db.workOrders.find((w) => w.id === issue.workOrderId);
    if (wo) {
      wo.status = 'AWAITING_VERIFICATION';
      wo.updatedAt = nowIso;
    }
  }

  issue.timeline.push({
    id: `TL-${Date.now()}`,
    date: 'Just now',
    timestamp: nowIso,
    label: 'Completion Photo Uploaded',
    description: `${req.authUser?.name || 'Field team'} submitted after-repair photo: "${issue.completionNotes}"`,
    actor: req.authUser?.name,
    type: 'repair',
  });

  pushNotification(db, {
    targetRole: 'AUTHORITY',
    title: `Repair Ready for Verification: ${issue.id}`,
    message: `Completion image uploaded for ${issue.locationName}. Run AI comparison & human review.`,
    type: 'VERIFICATION',
    issueId: issue.id,
  });

  saveDb(db);
  try {
    syncIssueSlaState(issue, { progressAt: nowIso });
    if (issue.assignedContractorId) {
      recordContractorAssignment({
        contractorId: issue.assignedContractorId,
        issueId: issue.id,
        evidenceComplete: true,
        provenance: 'VERIFIED_REAL',
      });
    }
  } catch {}
  res.json({ success: true, data: issue });
};

export const runAiRepairVerification = async (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });
  if (!issue.afterImage) {
    return res.status(400).json({ success: false, message: 'No completion image uploaded yet.' });
  }

  const aiResult = await verifyRepairWithGemini(issue);
  const nowIso = new Date().toISOString();

  issue.verification = {
    aiComparedAt: nowIso,
    aiVerdict: aiResult.aiVerdict,
    aiConfidence: aiResult.aiConfidence,
    aiExplanation: aiResult.aiExplanation,
    aiProvider: aiResult.aiProvider,
    isDemoMode: aiResult.isDemoMode,
    humanStatus: 'AWAITING_HUMAN_REVIEW', // MANDATORY human approval step!
  };
  issue.updatedAt = nowIso;

  issue.timeline.push({
    id: `TL-${Date.now()}`,
    date: 'Just now',
    timestamp: nowIso,
    label: `AI Advisory Scan: ${aiResult.aiVerdict.replace(/_/g, ' ')}`,
    description: aiResult.aiExplanation,
    actor: aiResult.aiProvider,
    type: 'ai',
  });

  saveDb(db);
  res.json({ success: true, data: issue });
};

export const reviewVerification = (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const { decision, notes, warrantyMonths } = req.body || {};

  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });
  if (!['APPROVE', 'REOPEN'].includes(decision)) {
    return res.status(400).json({ success: false, message: 'decision must be APPROVE or REOPEN.' });
  }

  const nowIso = new Date().toISOString();
  issue.updatedAt = nowIso;

  if (decision === 'APPROVE') {
    issue.status = 'VERIFIED';
    issue.verifiedAt = nowIso;
    issue.verification = {
      ...issue.verification,
      humanStatus: 'APPROVED',
      reviewedBy: req.authUser?.name || 'Municipal Authority',
      reviewedAt: nowIso,
      humanNotes: notes || 'Approved after inspecting before/after evidence.',
    };

    // Create active repair warranty record
    const rawMonths = Number(warrantyMonths);
    const months = Number.isFinite(rawMonths) ? Math.max(1, Math.min(60, Math.round(rawMonths))) : 12;
    const expires = new Date();
    expires.setMonth(expires.getMonth() + months);
    const warId = `WAR-${issue.id.replace('CIV-', '')}-${Math.floor(Math.random() * 99)}`;
    const warranty: RepairWarranty = {
      id: warId,
      issueId: issue.id,
      contractorId: issue.assignedContractorId || 'CON-1',
      contractorName: issue.assignedContractorName || 'Municipal Rapid Team',
      repairedAt: issue.resolvedAt || nowIso,
      warrantyMonths: months,
      expiresAt: expires.toISOString(),
      status: 'ACTIVE',
      notes: `${months}-month quality warranty started on verification approval.`,
    };
    db.warranties.unshift(warranty);
    issue.warrantyId = warId;

    // Save repair record into history
    const repairCost = db.workOrders.find((w) => w.id === issue.workOrderId)?.estimatedCostInr || 45000;
    db.repairRecords.unshift({
      id: `REP-${Date.now().toString().slice(-6)}`,
      issueId: issue.id,
      wardId: issue.wardId,
      roadSegment: issue.roadSegment,
      latitude: issue.latitude,
      longitude: issue.longitude,
      category: issue.type,
      contractorId: issue.assignedContractorId || 'CON-1',
      contractorName: issue.assignedContractorName || 'Municipal Rapid Team',
      repairedAt: nowIso,
      costEstimateInr: repairCost,
      warrantyMonths: months,
      qualityOutcome: 'HELD',
      notes: notes || 'Verified repair completed.',
      isDemoData: false,
    });

    // Connect workflow: update ward budget utilization & verified repair count
    const wardBudget = db.budgetRecords.find((b) => b.wardId === issue.wardId);
    if (wardBudget) {
      wardBudget.utilizedInr += repairCost;
      wardBudget.verifiedRepairsCount += 1;
    }

    // Connect workflow: schedule a 30-day warranty follow-up inspection on the maintenance calendar
    const checkDate = new Date();
    checkDate.setDate(checkDate.getDate() + 30);
    db.maintenanceCalendar.unshift({
      id: `CAL-WAR-${Date.now().toString().slice(-5)}`,
      title: `Warranty Inspection: ${issue.id} (${issue.type})`,
      wardId: issue.wardId,
      wardName: issue.wardName,
      date: checkDate.toISOString(),
      type: 'WARRANTY_INSPECTION',
      department: issue.department,
      priority: 'MEDIUM',
      linkedIssueId: issue.id,
      notes: `Auto-scheduled 30-day post-verification check for warranty ${warId}.`,
      isAutoSuggested: true,
    });

    if (issue.workOrderId) {
      const wo = db.workOrders.find((w) => w.id === issue.workOrderId);
      if (wo) {
        wo.status = 'COMPLETED';
        wo.updatedAt = nowIso;
      }
    }

    // Award civic credit points to reporting citizen(s)!
    const citizenIds = new Set<string>();
    if (issue.createdByUserId) citizenIds.add(issue.createdByUserId);
    issue.citizenReports.forEach((r) => {
      if (r.reporterId) citizenIds.add(r.reporterId);
    });
    citizenIds.forEach((uid) => {
      const user = db.users.find((u) => u.id === uid);
      if (user && user.role === 'CITIZEN') {
        user.civicPoints += 50;
        pushNotification(db, {
          userId: user.id,
          targetRole: 'CITIZEN',
          title: `Repair Verified (${issue.id}) · +50 Civic Points`,
          message: `${issue.type} at ${issue.locationName} is officially verified. Thank you for strengthening CivicSense!`,
          type: 'CIVIC_POINTS',
          issueId: issue.id,
        });
      }
    });

    issue.timeline.push({
      id: `TL-${Date.now()}`,
      date: 'Just now',
      timestamp: nowIso,
      label: 'Human Verification Approved',
      description: `Officer ${req.authUser?.name} approved repair & activated ${months}-month warranty (${warId}).`,
      actor: req.authUser?.name,
      type: 'verification',
    });
  } else {
    issue.status = 'REOPENED';
    issue.escalationLevel = Math.min(3, issue.escalationLevel + 1);
    issue.verification = {
      ...issue.verification,
      humanStatus: 'REJECTED_REOPENED',
      reviewedBy: req.authUser?.name || 'Municipal Authority',
      reviewedAt: nowIso,
      humanNotes: notes || 'Repair quality insufficient — reopened for rework.',
    };

    if (issue.workOrderId) {
      const wo = db.workOrders.find((w) => w.id === issue.workOrderId);
      if (wo) {
        wo.status = 'REOPENED';
        wo.updatedAt = nowIso;
      }
    }

    pushNotification(db, {
      targetRole: 'CONTRACTOR',
      title: `Work Order Reopened: ${issue.id}`,
      message: `Authority rejected verification for ${issue.locationName}: ${notes || 'Rework required.'}`,
      type: 'ESCALATION',
      issueId: issue.id,
    });

    issue.timeline.push({
      id: `TL-${Date.now()}`,
      date: 'Just now',
      timestamp: nowIso,
      label: 'Verification Rejected — Reopened',
      description: `${req.authUser?.name} reopened ticket: ${notes || 'Quality inspection failed.'}`,
      actor: req.authUser?.name,
      type: 'escalation',
    });
  }

  saveDb(db);
  try {
    syncIssueSlaState(issue, { progressAt: nowIso });
    if (issue.assignedContractorId) {
      recordContractorAssignment({
        contractorId: issue.assignedContractorId,
        issueId: issue.id,
        completedAt: decision === 'APPROVE' ? nowIso : null,
        verificationPassed: decision === 'APPROVE',
        reopened: decision !== 'APPROVE',
        evidenceComplete: Boolean(issue.afterImage),
        provenance: 'VERIFIED_REAL',
      });
    }
    if (decision === 'APPROVE') {
      recordObservation(
        {
          wardId: issue.wardId,
          department: issue.department,
          category: issue.type,
          issueId: issue.id,
          phase: 'AFTER',
          metricName: 'Post-Verification Defect Count',
          metricValue: 0,
          unit: 'count',
          provenance: 'VERIFIED_REAL',
          notes: notes || 'Human-verified repair approval.',
          observedAt: nowIso,
        },
        req.authUser?.name || 'Municipal Authority'
      );
    }
  } catch {}
  res.json({ success: true, data: issue });
};

export const flagUnresolvedByCitizen = (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const { reason } = req.body || {};

  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });
  if (!['RESOLVED', 'VERIFIED'].includes(issue.status)) {
    return res.status(400).json({
      success: false,
      message: 'Only RESOLVED or VERIFIED issues can be flagged as unresolved to reopen.',
    });
  }

  const nowIso = new Date().toISOString();
  issue.status = 'REOPENED';
  issue.escalationLevel = Math.min(3, issue.escalationLevel + 1);
  issue.updatedAt = nowIso;

  if (issue.warrantyId) {
    const war = db.warranties.find((w) => w.id === issue.warrantyId);
    if (war) war.status = 'CLAIMED_FAILURE';
  }

  issue.timeline.push({
    id: `TL-${Date.now()}`,
    date: 'Just now',
    timestamp: nowIso,
    label: 'Citizen Flagged Issue Unresolved',
    description: `${req.authUser?.name || 'Citizen'} reported problem persists: "${reason || 'Requires re-inspection'}"`,
    actor: req.authUser?.name || 'Citizen',
    type: 'citizen_feedback',
  });

  pushNotification(db, {
    targetRole: 'AUTHORITY',
    title: `Citizen Reopened ${issue.id}`,
    message: `Citizen reported ${issue.locationName} remains unresolved. Escalated for review.`,
    type: 'ESCALATION',
    issueId: issue.id,
  });

  saveDb(db);
  try {
    syncIssueSlaState(issue, { progressAt: nowIso });
    if (issue.assignedContractorId) {
      recordContractorAssignment({
        contractorId: issue.assignedContractorId,
        issueId: issue.id,
        reopened: true,
        repeatFailed: true,
        provenance: 'VERIFIED_REAL',
      });
    }
  } catch {}
  res.json({ success: true, data: issue });
};

export const addRootCauseTag = (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const { tag, evidenceStatus, notes } = req.body || {};

  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });

  const cleanTag = cleanText(tag, '', 120);
  if (!cleanTag) {
    return res.status(400).json({ success: false, message: 'Root-cause tag label is required.' });
  }
  const status: 'VERIFIED' | 'SUSPECTED' = evidenceStatus === 'VERIFIED' ? 'VERIFIED' : 'SUSPECTED';
  const nowIso = new Date().toISOString();

  if (!issue.rootCauseTags) issue.rootCauseTags = [];
  const newTag = {
    id: `RCT-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 99)}`,
    tag: cleanTag,
    evidenceStatus: status,
    notes: cleanText(notes, '', 300) || undefined,
    taggedBy: req.authUser?.name || 'Municipal Authority',
    taggedAt: nowIso,
  };
  issue.rootCauseTags.push(newTag);
  issue.updatedAt = nowIso;

  issue.timeline.push({
    id: `TL-RCT-${Date.now()}`,
    date: 'Just now',
    timestamp: nowIso,
    label: `Root-Cause Tagged (${status}): ${cleanTag}`,
    description: newTag.notes || `Tagged by ${newTag.taggedBy}.`,
    actor: newTag.taggedBy,
    type: 'ai',
  });

  saveDb(db);
  res.status(201).json({ success: true, data: issue, tag: newTag });
};

export const removeRootCauseTag = (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id.toUpperCase();
  const { tagId } = req.params;

  const issue = db.issues.find((i) => i.id.toUpperCase() === id);
  if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });

  issue.rootCauseTags = (issue.rootCauseTags || []).filter((t) => t.id !== tagId);
  issue.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ success: true, data: issue });
};
