import { Request, Response } from 'express';
import { loadDb, resetDb, saveDb } from '../data/database.js';
import {
  ContractorScorecard,
  DashboardStats,
  EmergencyObstructionAlert,
  WeatherScenario,
} from '../types/index.js';
import { computeWardHealthSummaries, findNearestWard, haversineDistanceMeters } from '../services/geo.service.js';
import { calculatePriority, getDepartmentForType, getSlaHoursForPriority } from '../services/priority.service.js';
import { generatePredictions, generateSeasonalForecast } from '../services/prediction.service.js';
import { buildGeospatialClusters } from '../services/duplicate.service.js';
import { buildRootCauseGraph } from '../services/rootCause.service.js';
import { askMunicipalCopilot } from '../services/gemini.service.js';
import { recalculateAllPriorities } from './issue.controller.js';

function computeContractorScorecards(db: ReturnType<typeof loadDb>): ContractorScorecard[] {
  return db.contractors.map((c) => {
    const assigned = db.issues.filter((i) => i.assignedContractorId === c.id);
    const verified = assigned.filter((i) => i.status === 'VERIFIED');
    const reopened = assigned.filter((i) => i.status === 'REOPENED');
    const pending = assigned.filter((i) => ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'REOPENED'].includes(i.status));
    const warrantyFails = db.warranties.filter(
      (w) => w.contractorId === c.id && w.status === 'CLAIMED_FAILURE'
    ).length;
    const repairFails = db.repairRecords.filter(
      (r) => r.contractorId === c.id && r.qualityOutcome === 'FAILED_AGAIN'
    ).length;

    const avgCompletionHours =
      verified.length > 0
        ? Math.round(
            verified.reduce((sum, i) => {
              const ms =
                new Date(i.resolvedAt || i.updatedAt).getTime() - new Date(i.createdAt).getTime();
              return sum + Math.max(4, ms / (1000 * 60 * 60));
            }, 0) / verified.length
          )
        : 36;

    const wos = db.workOrders.filter((w) => w.contractorId === c.id);
    const overdue = wos.filter(
      (w) => w.status !== 'COMPLETED' && new Date(w.slaDueAt).getTime() < Date.now()
    ).length;
    const onTimeRate = wos.length > 0 ? Math.round(((wos.length - overdue) / wos.length) * 100) : 100;

    const computedScore = Math.max(
      35,
      Math.min(
        98,
        Math.round(78 + verified.length * 6 - reopened.length * 10 - warrantyFails * 8 - repairFails * 4 - overdue * 6)
      )
    );

    return {
      ...c,
      totalAssigned: assigned.length,
      completedVerified: verified.length,
      pendingCount: pending.length,
      reopenedCount: reopened.length,
      avgCompletionHours,
      onTimeRate,
      warrantyFailureCount: warrantyFails + repairFails,
      computedScore,
    };
  });
}

function buildDashboardStats(db: ReturnType<typeof loadDb>): DashboardStats {
  const issues = db.issues;
  const wardSummaries = computeWardHealthSummaries(
    db.wards,
    issues,
    db.repairRecords,
    db.weatherState.rainfallMmPerHour
  );

  const totalIncidents = issues.length;
  const totalCitizenReports = issues.reduce((s, i) => s + i.reports, 0);
  const criticalIssues = issues.filter((i) => i.severity === 'CRITICAL' && i.status !== 'VERIFIED').length;
  const pendingIssues = issues.filter((i) => ['REPORTED', 'UNDER_REVIEW', 'REOPENED'].includes(i.status)).length;
  const assignedOrInProgressIssues = issues.filter((i) => ['ASSIGNED', 'IN_PROGRESS'].includes(i.status)).length;
  const resolvedIssues = issues.filter((i) => i.status === 'RESOLVED').length;
  const verifiedIssues = issues.filter((i) => i.status === 'VERIFIED').length;
  const reopenedIssues = issues.filter((i) => i.status === 'REOPENED').length;
  const repeatFailuresCount = issues.filter((i) => i.repeatFailureInfo?.isRepeatFailure).length;
  const duplicateReportsMerged = issues.reduce((s, i) => s + Math.max(0, i.reports - 1), 0);
  const overdueWorkOrders = db.workOrders.filter(
    (w) => w.status !== 'COMPLETED' && new Date(w.slaDueAt).getTime() < Date.now()
  ).length;

  const closedWithDates = issues.filter((i) => i.resolvedAt || i.verifiedAt);
  const avgResolutionDays =
    closedWithDates.length > 0
      ? Number(
          (
            closedWithDates.reduce((sum, i) => {
              const ms =
                new Date(i.verifiedAt || i.resolvedAt || i.updatedAt).getTime() -
                new Date(i.createdAt).getTime();
              return sum + Math.max(0.5, ms / (1000 * 60 * 60 * 24));
            }, 0) / closedWithDates.length
          ).toFixed(1)
        )
      : 0;

  const sectorScore = (types: string[]) => {
    const relevant = issues.filter((i) => types.includes(i.type));
    if (relevant.length === 0) return 90;
    const open = relevant.filter((i) => !['RESOLVED', 'VERIFIED'].includes(i.status));
    const crit = open.filter((i) => i.severity === 'CRITICAL').length;
    const closed = relevant.length - open.length;
    return Math.max(25, Math.min(98, Math.round(88 - open.length * 9 - crit * 10 + closed * 4)));
  };

  const roads = sectorScore(['Pothole', 'Damaged Road', 'Damaged Footpath']);
  const drainage = sectorScore(['Drainage Blockage', 'Waterlogging']);
  const streetlights = sectorScore(['Broken Streetlight']);
  const waterManagement = sectorScore(['Water Leakage']);
  const sanitation = sectorScore(['Garbage Accumulation']);
  const overall = Math.round((roads + drainage + streetlights + waterManagement + sanitation) / 5);

  const worst = wardSummaries[0] || null;

  const catMap: Record<string, number> = {};
  for (const i of issues) catMap[i.type] = (catMap[i.type] || 0) + 1;

  const statusMap: Record<string, number> = {};
  for (const i of issues) statusMap[i.status] = (statusMap[i.status] || 0) + 1;

  const bySeverity = [
    { name: 'Critical', count: issues.filter((i) => i.severity === 'CRITICAL').length, color: '#ef4444' },
    { name: 'High', count: issues.filter((i) => i.severity === 'HIGH').length, color: '#f97316' },
    { name: 'Medium', count: issues.filter((i) => i.severity === 'MEDIUM').length, color: '#eab308' },
    { name: 'Low', count: issues.filter((i) => i.severity === 'LOW').length, color: '#22c55e' },
  ];

  // Compute resolution trend directly from actual timestamps in the database (last 5 weeks/buckets or monthly)
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const now = new Date();
  const resolutionTrend: { month: string; reported: number; resolved: number }[] = [];
  for (let offset = 2; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const y = d.getFullYear();
    const m = d.getMonth();
    const label = offset === 0 ? `${monthNames[m]} (Current)` : monthNames[m];
    const reported = issues.filter((i) => {
      const cd = new Date(i.createdAt);
      return cd.getFullYear() === y && cd.getMonth() === m;
    }).length;
    const resolved = issues.filter((i) => {
      const ref = i.verifiedAt || i.resolvedAt;
      if (!ref) return false;
      const rd = new Date(ref);
      return rd.getFullYear() === y && rd.getMonth() === m;
    }).length;
    resolutionTrend.push({ month: label, reported, resolved });
  }

  return {
    totalIncidents,
    totalCitizenReports,
    criticalIssues,
    pendingIssues,
    assignedOrInProgressIssues,
    resolvedIssues,
    verifiedIssues,
    reopenedIssues,
    repeatFailuresCount,
    duplicateReportsMerged,
    overdueWorkOrders,
    avgResolutionDays,
    activeMonsoonMode: db.weatherState.monsoonMode,
    weatherScenario: db.weatherState.scenario,
    infrastructureHealth: {
      overall,
      roads,
      drainage,
      streetlights,
      waterManagement,
      sanitation,
      mostAffectedWard: worst
        ? {
            id: worst.ward.id,
            name: worst.ward.name,
            healthScore: worst.healthScore,
            criticalCount: worst.criticalUnresolved,
          }
        : null,
    },
    analytics: {
      byCategory: Object.entries(catMap).map(([name, count]) => ({ name, count })),
      bySeverity,
      byStatus: Object.entries(statusMap).map(([name, count]) => ({ name, count })),
      resolutionTrend,
      wardComparison: wardSummaries.map((w) => ({
        ward: `W-${w.ward.number}`,
        healthScore: w.healthScore,
        pending: w.pendingCount + w.inProgressCount,
        critical: w.criticalUnresolved,
      })),
    },
    dataLabel: 'Computed live from database (seeded demo dataset clearly labelled)',
  };
}

export const getDashboardStats = (_req: Request, res: Response) => {
  const db = loadDb();
  res.json({ success: true, data: buildDashboardStats(db) });
};

export const getPublicTransparencyStats = (_req: Request, res: Response) => {
  const db = loadDb();
  const stats = buildDashboardStats(db);
  const wardSummaries = computeWardHealthSummaries(
    db.wards,
    db.issues,
    db.repairRecords,
    db.weatherState.rainfallMmPerHour
  );
  const contractorScorecards = computeContractorScorecards(db).map(({ contactEmail: _ce, ...pub }) => pub);
  // Anonymize issues strictly (no citizen PII)
  const publicIssues = db.issues.map((i) => ({
    id: i.id,
    type: i.type,
    wardName: i.wardName,
    locationName: i.locationName,
    latitude: i.latitude,
    longitude: i.longitude,
    severity: i.severity,
    priorityScore: i.priorityScore,
    status: i.status,
    reports: i.reports,
    department: i.department,
    createdAt: i.createdAt,
  }));

  res.json({
    success: true,
    data: {
      stats,
      wards: wardSummaries,
      contractors: contractorScorecards,
      budgets: db.budgetRecords,
      publicIssues,
      weather: db.weatherState,
      privacyNote: 'Personal citizen names, emails, and contact details are excluded from public transparency APIs.',
    },
  });
};

export const getWards = (_req: Request, res: Response) => {
  const db = loadDb();
  const summaries = computeWardHealthSummaries(
    db.wards,
    db.issues,
    db.repairRecords,
    db.weatherState.rainfallMmPerHour
  );
  res.json({ success: true, data: summaries });
};

export const getPredictions = (_req: Request, res: Response) => {
  const db = loadDb();
  const predictions = generatePredictions(db.wards, db.issues, db.repairRecords, db.weatherState);
  res.json({
    success: true,
    data: predictions,
    disclaimer: 'All risk scores are transparent prototype estimates derived from demo/historical records, not validated ML forecasts.',
  });
};

export const getClusters = (req: Request, res: Response) => {
  const db = loadDb();
  const radius = Math.min(2000, Math.max(100, Number(req.query.radiusMeters) || 450));
  const clusters = buildGeospatialClusters(db.issues, radius);
  const totalAvoided = clusters.reduce((s, c) => s + c.duplicateWorkOrdersAvoided, 0);
  res.json({
    success: true,
    radiusMeters: radius,
    clusterCount: clusters.length,
    totalDuplicateWorkOrdersAvoided: totalAvoided,
    data: clusters,
  });
};

export const getSeasonalForecast = (req: Request, res: Response) => {
  const db = loadDb();
  const wardId = typeof req.query.wardId === 'string' ? req.query.wardId : 'ALL';
  const forecast = generateSeasonalForecast(db.wards, db.issues, db.repairRecords, wardId);
  res.json({ success: true, data: forecast });
};

export const getRepeatFailures = (_req: Request, res: Response) => {
  const db = loadDb();
  const flagged = db.issues
    .filter((i) => i.repeatFailureInfo?.isRepeatFailure)
    .sort((a, b) => (b.repeatFailureInfo?.repeatCount || 0) - (a.repeatFailureInfo?.repeatCount || 0));

  res.json({
    success: true,
    count: flagged.length,
    data: flagged,
    repairHistory: db.repairRecords,
  });
};

export const getRootCause = (req: Request, res: Response) => {
  const db = loadDb();
  const id = req.params.id;
  if (id) {
    const issue = db.issues.find((i) => i.id.toUpperCase() === id.toUpperCase());
    if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });
    return res.json({ success: true, data: buildRootCauseGraph(issue, db.issues, db.repairRecords) });
  }

  const graphs = [...db.issues]
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .map((i) => buildRootCauseGraph(i, db.issues, db.repairRecords));
  res.json({ success: true, data: graphs });
};

export const getWeatherState = (_req: Request, res: Response) => {
  const db = loadDb();
  res.json({ success: true, data: db.weatherState });
};

export const toggleMonsoonMode = (req: Request, res: Response) => {
  const db = loadDb();
  const { monsoonMode, scenario } = req.body || {};

  const scenarioPresets: Record<
    WeatherScenario,
    { rain: number; humidity: number; summary: string; advisory: string; recommendations: string[] }
  > = {
    NORMAL: {
      rain: 0,
      humidity: 52,
      summary: 'Dry conditions across metropolitan wards (Demo Scenario).',
      advisory: 'Standard infrastructure monitoring active. Ideal window for hot-mix asphalt patching.',
      recommendations: [
        'Execute scheduled pothole resurfacing on arterial corridors.',
        'Perform preventive catch-pit desilting ahead of seasonal rain.',
      ],
    },
    LIGHT_RAIN: {
      rain: 12,
      humidity: 78,
      summary: 'Light intermittent showers expected over central & eastern wards (Demo Scenario).',
      advisory: 'Monitor low-lying drainage inlets in Ward 3 and Ward 150.',
      recommendations: [
        'Verify stormwater grate clearance near hospitals & schools.',
        'Standby portable pump units along Bellandur ORR.',
      ],
    },
    HEAVY_RAIN: {
      rain: 34,
      humidity: 91,
      summary: 'Heavy rainfall warning with localized flash waterlogging risk (Demo Scenario).',
      advisory: 'Prioritize drainage blockage and waterlogging tickets; pause cold-mix patching until dry.',
      recommendations: [
        'Deploy jetting/desilting units to Ward 3 (Shivajinagar) and Ward 150 (Bellandur).',
        'Issue obstruction warnings along Hospital Approach corridors.',
        'Monitor pump backup power at underpasses.',
      ],
    },
    MONSOON_ALERT: {
      rain: 58,
      humidity: 96,
      summary: 'SEVERE MONSOON ALERT — simulated 58 mm/hr cloudburst scenario across low-lying wards.',
      advisory: 'Emergency Disaster Mode ACTIVE: all weather-sensitive priority scores dynamically elevated.',
      recommendations: [
        'Activate mobile dewatering trailers at Ward 150 Bellandur Underpass.',
        'Clear all identified blockage points in Ward 3 immediately.',
        'Keep hospital and fire station access routes under continuous monitoring.',
        'Re-route municipal maintenance crews from cosmetic work to emergency stabilization.',
      ],
    },
  };

  const nextMonsoon = typeof monsoonMode === 'boolean' ? monsoonMode : !db.weatherState.monsoonMode;
  const nextScenario: WeatherScenario =
    scenario && scenarioPresets[scenario as WeatherScenario]
      ? (scenario as WeatherScenario)
      : nextMonsoon
      ? 'MONSOON_ALERT'
      : 'LIGHT_RAIN';

  const preset = scenarioPresets[nextScenario];
  db.weatherState = {
    monsoonMode: nextMonsoon,
    scenario: nextScenario,
    rainfallMmPerHour: preset.rain,
    humidityPercent: preset.humidity,
    forecastSummary: preset.summary,
    advisory: preset.advisory,
    recommendations: preset.recommendations,
    updatedAt: new Date().toISOString(),
    updatedBy: req.authUser?.name || 'Municipal Authority',
    isDemoScenario: true,
  };

  // Recompute dynamic priority scores with updated weather exposure!
  recalculateAllPriorities(db);

  db.notifications.unshift({
    id: `NOTIF-MON-${Date.now()}`,
    targetRole: 'ALL',
    title: nextMonsoon ? `Monsoon Mode ACTIVATED (${nextScenario.replace('_', ' ')})` : 'Monsoon Mode Deactivated',
    message: `Demo weather scenario updated to ${preset.rain} mm/hr. Dynamic priority scores recalculated.`,
    type: 'MONSOON',
    read: false,
    createdAt: new Date().toISOString(),
  });

  saveDb(db);
  res.json({ success: true, data: db.weatherState });
};

export const getEmergencyRoutes = (_req: Request, res: Response) => {
  const db = loadDb();
  const alerts: EmergencyObstructionAlert[] = [];
  const unresolved = db.issues.filter((i) => !['VERIFIED', 'RESOLVED'].includes(i.status));

  for (const facility of db.criticalFacilities) {
    for (const issue of unresolved) {
      const dist = haversineDistanceMeters(
        facility.latitude,
        facility.longitude,
        issue.latitude,
        issue.longitude
      );
      if (dist <= 650 && ['CRITICAL', 'HIGH'].includes(issue.severity)) {
        alerts.push({
          id: `EMR-${facility.id}-${issue.id}`,
          facilityId: facility.id,
          facilityName: facility.name,
          facilityType: facility.type,
          issueId: issue.id,
          issueType: issue.type,
          issueSeverity: issue.severity,
          issueStatus: issue.status,
          locationName: issue.locationName,
          distanceMeters: dist,
          potentialImpact:
            facility.type === 'HOSPITAL'
              ? 'Potential ambulance slowdown or unsafe patient approach along hospital corridor.'
              : facility.type === 'FIRE_STATION'
              ? 'Potential delay to fire & rescue turnout vehicle departure.'
              : facility.type === 'SCHOOL'
              ? 'Student/pedestrian crossing safety hazard during peak pickup hours.'
              : 'Emergency hub corridor obstruction risk.',
          recommendedAction: `Prioritize ${issue.id} for immediate stabilization and notify ${facility.name} dispatch desk.`,
          routingNote:
            'Obstruction warning only — live turn-by-turn alternate routing data is not integrated in this prototype.',
          latitude: issue.latitude,
          longitude: issue.longitude,
          facilityLat: facility.latitude,
          facilityLng: facility.longitude,
        });
      }
    }
  }

  alerts.sort((a, b) => a.distanceMeters - b.distanceMeters);

  res.json({
    success: true,
    facilities: db.criticalFacilities,
    alerts,
    note: 'Distances computed dynamically via Haversine formula. No invented alternate routes are shown.',
  });
};

export const getWorkOrders = (req: Request, res: Response) => {
  const db = loadDb();
  let orders = [...db.workOrders];
  if (req.authUser?.role === 'CONTRACTOR' && req.authUser.contractorId) {
    orders = orders.filter((w) => w.contractorId === req.authUser!.contractorId);
  }
  const enriched = orders.map((wo) => {
    const issue = db.issues.find((i) => i.id === wo.issueId);
    const isOverdue = wo.status !== 'COMPLETED' && new Date(wo.slaDueAt).getTime() < Date.now();
    return {
      ...wo,
      isOverdue,
      issue: issue
        ? {
            id: issue.id,
            type: issue.type,
            locationName: issue.locationName,
            wardName: issue.wardName,
            severity: issue.severity,
            status: issue.status,
            image: issue.image,
            afterImage: issue.afterImage,
            priorityScore: issue.priorityScore,
            verification: issue.verification,
          }
        : null,
    };
  });
  res.json({ success: true, data: enriched });
};

export const getContractors = (_req: Request, res: Response) => {
  const db = loadDb();
  res.json({ success: true, data: computeContractorScorecards(db) });
};

export const getWarranties = (_req: Request, res: Response) => {
  const db = loadDb();
  res.json({ success: true, data: db.warranties });
};

export const getMaintenanceCalendar = (_req: Request, res: Response) => {
  const db = loadDb();
  const sorted = [...db.maintenanceCalendar].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );
  res.json({ success: true, data: sorted });
};

export const createMaintenanceEvent = (req: Request, res: Response) => {
  const db = loadDb();
  const { title, wardId, date, type, department, priority, linkedIssueId, notes } = req.body || {};
  if (!title || !wardId) {
    return res.status(400).json({ success: false, message: 'Title and ward are required.' });
  }
  const ward = db.wards.find((w) => w.id === wardId) || db.wards[0];
  const ev = {
    id: `CAL-${Date.now().toString().slice(-6)}`,
    title: String(title).trim().slice(0, 140),
    wardId: ward.id,
    wardName: ward.name,
    date: date ? new Date(date).toISOString() : new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
    type: type || 'PREVENTIVE',
    department: department || 'Public Works Department (PWD)',
    priority: priority || 'HIGH',
    linkedIssueId: linkedIssueId || undefined,
    notes: String(notes || 'Scheduled via Authority Maintenance Calendar.'),
    isAutoSuggested: false,
  };
  db.maintenanceCalendar.unshift(ev);
  saveDb(db);
  res.status(201).json({ success: true, data: ev });
};

export const deleteMaintenanceEvent = (req: Request, res: Response) => {
  const db = loadDb();
  db.maintenanceCalendar = db.maintenanceCalendar.filter((e) => e.id !== req.params.id);
  saveDb(db);
  res.json({ success: true });
};

export const getBudgets = (_req: Request, res: Response) => {
  const db = loadDb();
  res.json({ success: true, data: db.budgetRecords });
};

export const updateBudgetRecord = (req: Request, res: Response) => {
  const db = loadDb();
  const budget = db.budgetRecords.find((b) => b.id === req.params.id);
  if (!budget) return res.status(404).json({ success: false, message: 'Budget record not found.' });
  const { allocatedInr, utilizedInr, status } = req.body || {};
  if (Number.isFinite(Number(allocatedInr)) && Number(allocatedInr) >= 0) {
    budget.allocatedInr = Math.round(Number(allocatedInr));
  }
  if (Number.isFinite(Number(utilizedInr)) && Number(utilizedInr) >= 0) {
    budget.utilizedInr = Math.round(Number(utilizedInr));
  }
  if (status === 'VERIFIED_RECORD' || status === 'DEMO_ESTIMATE') {
    budget.status = status;
  }
  saveDb(db);
  res.json({ success: true, data: budget });
};

export const getSignals = (_req: Request, res: Response) => {
  const db = loadDb();
  res.json({
    success: true,
    data: db.signals,
    note: 'Simulated prototype vehicle-camera, social media, and news signals — NOT live external feeds.',
  });
};

export const convertSignalToIssue = (req: Request, res: Response) => {
  const db = loadDb();
  const signal = db.signals.find((s) => s.id === req.params.id);
  if (!signal) return res.status(404).json({ success: false, message: 'Signal not found.' });

  if (signal.linkedIssueId) {
    const existing = db.issues.find((i) => i.id === signal.linkedIssueId);
    if (existing) {
      return res.json({
        success: true,
        alreadyLinked: true,
        message: `Signal is already linked to incident ${existing.id}.`,
        data: existing,
      });
    }
  }

  const ward = db.wards.find((w) => w.id === signal.wardId) || findNearestWard(12.9716, 77.5946, db.wards);
  const newId = `CIV-SIG-${Math.floor(100 + Math.random() * 899)}`;
  const nowIso = new Date().toISOString();
  const priority = calculatePriority({
    type: signal.detectedCategory,
    severity: 'HIGH',
    reportsCount: 1,
    ageInDays: 0,
    latitude: ward.centerLat,
    longitude: ward.centerLng,
    roadImportance: 'HIGH',
    weatherState: db.weatherState,
    facilities: db.criticalFacilities,
  });

  const newIssue = {
    id: newId,
    type: signal.detectedCategory,
    latitude: ward.centerLat,
    longitude: ward.centerLng,
    locationName: `${signal.title} (${ward.name})`,
    roadSegment: `${ward.id}-SIM-SIGNAL`,
    wardId: ward.id,
    wardName: ward.name,
    zone: ward.zone,
    severity: 'HIGH' as const,
    confidence: 0.65,
    aiIsDemoMode: true,
    aiProvider: `Simulated ${signal.source} Prototype`,
    priorityScore: priority.priorityScore,
    priorityLevel: priority.priorityLevel,
    priorityBreakdown: priority.breakdown,
    priorityExplanation: priority.explanation,
    recommendedAction: priority.recommendedAction,
    status: 'UNDER_REVIEW' as const,
    reports: 1,
    citizenReports: [
      {
        id: `SUB-${Date.now()}`,
        reporterLabel: `Simulated ${signal.source.replace('_', ' ')}`,
        description: signal.excerpt,
        latitude: ward.centerLat,
        longitude: ward.centerLng,
        submittedAt: nowIso,
        source: 'DEMO_SEED' as const,
      },
    ],
    ageInDays: 0,
    affectedPeopleEstimate: 1800,
    roadImportance: 'HIGH' as const,
    department: getDepartmentForType(signal.detectedCategory),
    description: `[Promoted from simulated ${signal.source}] ${signal.excerpt}`,
    riskFactors: ['Requires field verification (originated from simulated prototype signal)'],
    image: 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=800&q=80',
    slaHours: getSlaHoursForPriority(priority.priorityLevel),
    escalationLevel: 0,
    verification: { aiVerdict: 'PENDING' as const, humanStatus: 'AWAITING_AI' as const },
    createdAt: nowIso,
    updatedAt: nowIso,
    timeline: [
      {
        id: `TL-${Date.now()}`,
        date: 'Just now',
        timestamp: nowIso,
        label: `Promoted from Simulated ${signal.source}`,
        description: `${req.authUser?.name || 'Authority'} created review ticket from signal ${signal.id}.`,
        actor: req.authUser?.name,
        type: 'ai' as const,
      },
    ],
    isDemoData: true,
  };

  db.issues.unshift(newIssue);
  signal.linkedIssueId = newId;
  saveDb(db);
  res.status(201).json({ success: true, alreadyLinked: false, data: newIssue });
};

export const getNotifications = (req: Request, res: Response) => {
  const db = loadDb();
  const role = req.authUser?.role || 'PUBLIC';
  const uid = req.authUser?.userId;

  const list = db.notifications.filter(
    (n) =>
      n.targetRole === 'ALL' ||
      (role === 'AUTHORITY' && n.targetRole === 'AUTHORITY') ||
      (n.userId && uid && n.userId === uid) ||
      (role === 'CONTRACTOR' && n.targetRole === 'CONTRACTOR')
  );

  res.json({ success: true, data: list });
};

export const markNotificationRead = (req: Request, res: Response) => {
  const db = loadDb();
  const n = db.notifications.find((item) => item.id === req.params.id);
  if (!n) {
    return res.status(404).json({ success: false, message: 'Notification not found.' });
  }
  const role = req.authUser?.role;
  const uid = req.authUser?.userId;
  const allowed =
    n.targetRole === 'ALL' ||
    (n.userId && uid && n.userId === uid) ||
    (!n.userId && role === n.targetRole) ||
    role === 'AUTHORITY';
  if (!allowed) {
    return res.status(403).json({ success: false, message: 'Not authorized to update this notification.' });
  }
  n.read = true;
  saveDb(db);
  res.json({ success: true });
};

export const runCopilot = async (req: Request, res: Response) => {
  const { question } = req.body || {};
  if (!question || !String(question).trim()) {
    return res.status(400).json({ success: false, message: 'Question is required.' });
  }
  const db = loadDb();
  const wardSummaries = computeWardHealthSummaries(
    db.wards,
    db.issues,
    db.repairRecords,
    db.weatherState.rainfallMmPerHour
  );
  const predictions = generatePredictions(db.wards, db.issues, db.repairRecords, db.weatherState);
  const contractorScorecards = computeContractorScorecards(db);

  const response = await askMunicipalCopilot(String(question), {
    db,
    wardSummaries,
    predictions,
    contractorScorecards,
  });

  res.json({ success: true, data: response });
};

export const runEscalations = (_req: Request, res: Response) => {
  const db = loadDb();
  const now = Date.now();
  const escalatedIds: string[] = [];

  for (const issue of db.issues) {
    if (['RESOLVED', 'VERIFIED'].includes(issue.status)) continue;
    const elapsedHours = (now - new Date(issue.createdAt).getTime()) / (1000 * 60 * 60);
    const wo = issue.workOrderId ? db.workOrders.find((w) => w.id === issue.workOrderId) : undefined;
    const woOverdue = wo && wo.status !== 'COMPLETED' && new Date(wo.slaDueAt).getTime() < now;

    let targetLevel = issue.escalationLevel;
    if (elapsedHours >= issue.slaHours * 3 || (woOverdue && issue.severity === 'CRITICAL')) {
      targetLevel = Math.max(targetLevel, 3);
    } else if (elapsedHours >= issue.slaHours * 1.5 || woOverdue) {
      targetLevel = Math.max(targetLevel, 2);
    } else if (elapsedHours >= issue.slaHours * 0.8) {
      targetLevel = Math.max(targetLevel, 1);
    }

    if (targetLevel > issue.escalationLevel) {
      issue.escalationLevel = targetLevel;
      issue.updatedAt = new Date().toISOString();
      escalatedIds.push(issue.id);
      issue.timeline.push({
        id: `TL-ESC-${Date.now()}-${Math.floor(Math.random() * 999)}`,
        date: 'Just now',
        timestamp: issue.updatedAt,
        label: `Automated SLA Escalation → L${targetLevel}`,
        description: `Exceeded SLA threshold (${issue.slaHours}h target, ${Math.round(elapsedHours)}h open).`,
        actor: 'CivicSense Escalation Engine',
        type: 'escalation',
      });
      db.notifications.unshift({
        id: `NOTIF-ESC-${Date.now()}-${Math.floor(Math.random() * 999)}`,
        targetRole: 'AUTHORITY',
        title: `SLA Escalation L${targetLevel}: ${issue.id}`,
        message: `${issue.type} at ${issue.locationName} crossed SLA limit (${Math.round(elapsedHours)}h open).`,
        type: 'ESCALATION',
        issueId: issue.id,
        read: false,
        createdAt: issue.updatedAt,
      });
    }
  }

  saveDb(db);
  res.json({
    success: true,
    escalatedCount: escalatedIds.length,
    escalatedIds,
    message:
      escalatedIds.length > 0
        ? `Escalated ${escalatedIds.length} overdue issue(s).`
        : 'No new issues crossed escalation thresholds.',
  });
};

export const resetDemoData = (_req: Request, res: Response) => {
  const fresh = resetDb();
  res.json({
    success: true,
    message: 'Demo database reset to initial state.',
    lastResetAt: fresh.lastResetAt,
    issueCount: fresh.issues.length,
  });
};
