import crypto from 'crypto';
import { getAccountabilityDb, logAudit, withTransaction } from '../data/accountabilityDb.js';
import { loadDb } from '../data/database.js';
import { DataProvenance, InfrastructureObservation } from '../types/accountability.js';
import { computeWardHealthSummaries } from './geo.service.js';
import { getContractorPerformanceDashboard } from './contractorEngine.service.js';

export type TimePeriod = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

function mapObs(row: Record<string, unknown>): InfrastructureObservation {
  return {
    id: String(row.id),
    wardId: String(row.ward_id),
    department: String(row.department),
    category: String(row.category),
    issueId: row.issue_id ? String(row.issue_id) : null,
    phase: String(row.phase) as InfrastructureObservation['phase'],
    metricName: String(row.metric_name),
    metricValue: Number(row.metric_value),
    unit: String(row.unit),
    provenance: String(row.provenance) as DataProvenance,
    notes: String(row.notes),
    observedAt: String(row.observed_at),
    recordedBy: String(row.recorded_by),
  };
}

export function recordObservation(
  input: {
    wardId: string;
    department: string;
    category: string;
    issueId?: string | null;
    phase: 'BEFORE' | 'AFTER' | 'PERIODIC';
    metricName: string;
    metricValue: number;
    unit: string;
    provenance: DataProvenance;
    notes?: string;
    observedAt?: string;
  },
  actor: string
): InfrastructureObservation {
  const validPhases = new Set(['BEFORE', 'AFTER', 'PERIODIC']);
  const validProv = new Set(['VERIFIED_REAL', 'ESTIMATED', 'SIMULATED', 'MISSING']);
  if (!validPhases.has(input.phase)) throw new Error('phase must be BEFORE, AFTER, or PERIODIC.');
  if (!validProv.has(input.provenance)) {
    throw new Error('provenance must be VERIFIED_REAL, ESTIMATED, SIMULATED, or MISSING.');
  }
  const value = Number(input.metricValue);
  if (!Number.isFinite(value)) throw new Error('metricValue must be a finite number.');

  const id = `OBS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const observedAt = input.observedAt && Number.isFinite(new Date(input.observedAt).getTime())
    ? new Date(input.observedAt).toISOString()
    : new Date().toISOString();

  return withTransaction((db) => {
    db.prepare(
      `INSERT INTO infrastructure_observations
        (id, ward_id, department, category, issue_id, phase, metric_name, metric_value, unit, provenance, notes, observed_at, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.wardId.trim(),
      input.department.trim(),
      input.category.trim(),
      input.issueId || null,
      input.phase,
      input.metricName.trim(),
      value,
      input.unit.trim() || 'count',
      input.provenance,
      (input.notes || '').trim(),
      observedAt,
      actor
    );
    logAudit(db, 'INFRA_OBSERVATION', id, 'OBSERVATION_RECORDED', actor, {
      wardId: input.wardId,
      category: input.category,
      phase: input.phase,
      provenance: input.provenance,
    });
    const row = db.prepare('SELECT * FROM infrastructure_observations WHERE id = ?').get(id) as Record<string, unknown>;
    return mapObs(row);
  });
}

function getBucketKey(isoDate: string, period: TimePeriod): string {
  const d = new Date(isoDate);
  if (!Number.isFinite(d.getTime())) return 'Unknown';
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (period === 'yearly') return `${y}`;
  if (period === 'quarterly') return `${y} Q${Math.floor(m / 3) + 1}`;
  if (period === 'weekly') {
    const start = new Date(Date.UTC(y, 0, 1));
    const week = Math.ceil((((d.getTime() - start.getTime()) / 86400_000) + start.getUTCDay() + 1) / 7);
    return `${y}-W${String(week).padStart(2, '0')}`;
  }
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

export function getImpactAnalytics(filters: {
  period?: TimePeriod;
  wardId?: string;
  department?: string;
  category?: string;
  severity?: string;
  contractorId?: string;
}) {
  const period: TimePeriod =
    filters.period && ['weekly', 'monthly', 'quarterly', 'yearly'].includes(filters.period)
      ? filters.period
      : 'monthly';

  const appDb = loadDb();
  const db = getAccountabilityDb();

  let issues = [...appDb.issues];
  if (filters.wardId && filters.wardId !== 'ALL') issues = issues.filter((i) => i.wardId === filters.wardId);
  if (filters.department && filters.department !== 'ALL')
    issues = issues.filter((i) => i.department.toLowerCase() === filters.department!.toLowerCase());
  if (filters.category && filters.category !== 'ALL')
    issues = issues.filter((i) => i.type.toLowerCase() === filters.category!.toLowerCase());
  if (filters.severity && filters.severity !== 'ALL')
    issues = issues.filter((i) => i.severity.toUpperCase() === filters.severity!.toUpperCase());
  if (filters.contractorId && filters.contractorId !== 'ALL')
    issues = issues.filter((i) => i.assignedContractorId === filters.contractorId);

  const allObs = (db.prepare('SELECT * FROM infrastructure_observations ORDER BY observed_at DESC').all() as Array<
    Record<string, unknown>
  >).map(mapObs);
  const obs = allObs.filter((o) => {
    if (filters.wardId && filters.wardId !== 'ALL' && o.wardId !== filters.wardId) return false;
    if (filters.department && filters.department !== 'ALL' && o.department.toLowerCase() !== filters.department!.toLowerCase())
      return false;
    if (filters.category && filters.category !== 'ALL' && o.category.toLowerCase() !== filters.category!.toLowerCase())
      return false;
    return true;
  });

  // Provenance summary across observations
  const provenanceCounts: Record<DataProvenance, number> = {
    VERIFIED_REAL: 0,
    ESTIMATED: 0,
    SIMULATED: 0,
    MISSING: 0,
  };
  for (const o of obs) {
    provenanceCounts[o.provenance] = (provenanceCounts[o.provenance] || 0) + 1;
  }

  // Before vs After comparisons grouped by category + metricName
  const targetCategories = [
    { key: 'Pothole', label: 'Roads / Potholes' },
    { key: 'Garbage Accumulation', label: 'Garbage / Sanitation' },
    { key: 'Drainage Blockage', label: 'Drainage Blockage' },
    { key: 'Waterlogging', label: 'Waterlogging' },
    { key: 'Broken Streetlight', label: 'Streetlights' },
    { key: 'Water Leakage', label: 'Water Supply Leakage' },
  ];

  const beforeAfterComparisons = targetCategories
    .filter((tc) => !filters.category || filters.category === 'ALL' || tc.key.toLowerCase() === filters.category.toLowerCase())
    .map((tc) => {
      const catObs = obs.filter((o) => o.category.toLowerCase() === tc.key.toLowerCase());
      const beforeRows = catObs.filter((o) => o.phase === 'BEFORE');
      const afterRows = catObs.filter((o) => o.phase === 'AFTER');
      const hasBefore = beforeRows.length > 0;
      const hasAfter = afterRows.length > 0;
      const beforeAvg = hasBefore
        ? Number((beforeRows.reduce((s, r) => s + r.metricValue, 0) / beforeRows.length).toFixed(1))
        : null;
      const afterAvg = hasAfter
        ? Number((afterRows.reduce((s, r) => s + r.metricValue, 0) / afterRows.length).toFixed(1))
        : null;
      const deltaPercent =
        hasBefore && hasAfter && beforeAvg !== null && beforeAvg > 0 && afterAvg !== null
          ? Number((((beforeAvg - afterAvg) / beforeAvg) * 100).toFixed(1))
          : null;

      // Determine weakest provenance honestly
      let dataStatus: DataProvenance = 'MISSING';
      if (hasBefore || hasAfter) {
        const provs = new Set(catObs.map((r) => r.provenance));
        if (provs.has('SIMULATED')) dataStatus = 'SIMULATED';
        else if (provs.has('ESTIMATED')) dataStatus = 'ESTIMATED';
        else if (provs.has('VERIFIED_REAL')) dataStatus = 'VERIFIED_REAL';
      }

      const unit = beforeRows[0]?.unit || afterRows[0]?.unit || 'count';
      const metricName = beforeRows[0]?.metricName || afterRows[0]?.metricName || 'Defect Metric';

      return {
        category: tc.key,
        label: tc.label,
        metricName,
        unit,
        beforeAvg,
        afterAvg,
        improvementPercent: deltaPercent,
        beforeCount: beforeRows.length,
        afterCount: afterRows.length,
        dataStatus,
        repeatComplaints: issues.filter((i) => i.type === tc.key && i.repeatFailureInfo?.isRepeatFailure).length,
      };
    });

  // Core KPIs computed strictly from filtered issues
  const totalComplaints = issues.length;
  const verifiedRepairs = issues.filter((i) => i.status === 'VERIFIED').length;
  const repeatFailures = issues.filter((i) => i.repeatFailureInfo?.isRepeatFailure).length;
  const reopenedCount = issues.filter((i) => i.status === 'REOPENED').length;
  const recurrenceRate = totalComplaints > 0 ? Number(((repeatFailures / totalComplaints) * 100).toFixed(1)) : 0;
  const verifiedRepairRate = totalComplaints > 0 ? Number(((verifiedRepairs / totalComplaints) * 100).toFixed(1)) : 0;

  // Ward health scores using transparent existing methodology
  const wardHealth = computeWardHealthSummaries(
    filters.wardId && filters.wardId !== 'ALL' ? appDb.wards.filter((w) => w.id === filters.wardId) : appDb.wards,
    issues,
    appDb.repairRecords,
    appDb.weatherState.rainfallMmPerHour
  ).map((w) => ({
    wardId: w.ward.id,
    wardName: w.ward.name,
    healthScore: w.healthScore,
    healthCategory: w.healthCategory,
    activeComplaints: w.pendingCount + w.inProgressCount,
    criticalUnresolved: w.criticalUnresolved,
    repeatFailures: w.repeatFailures,
    verifiedCount: issues.filter((i) => i.wardId === w.ward.id && i.status === 'VERIFIED').length,
    provenance: 'VERIFIED_REAL' as DataProvenance,
  }));

  // Time-bucketed trends (ONLY real recorded timestamps — never manufactures empty history)
  const bucketMap = new Map<
    string,
    { bucket: string; reported: number; verified: number; repeatFailures: number }
  >();
  for (const iss of issues) {
    const b = getBucketKey(iss.createdAt, period);
    const e = bucketMap.get(b) || { bucket: b, reported: 0, verified: 0, repeatFailures: 0 };
    e.reported += 1;
    if (iss.status === 'VERIFIED') e.verified += 1;
    if (iss.repeatFailureInfo?.isRepeatFailure) e.repeatFailures += 1;
    bucketMap.set(b, e);
  }
  const timeSeries = Array.from(bucketMap.values()).sort((a, b) => a.bucket.localeCompare(b.bucket));

  // Department performance
  const deptMap = new Map<string, { department: string; total: number; verified: number; repeatFailures: number; reopened: number }>();
  for (const iss of issues) {
    const d = deptMap.get(iss.department) || { department: iss.department, total: 0, verified: 0, repeatFailures: 0, reopened: 0 };
    d.total += 1;
    if (iss.status === 'VERIFIED') d.verified += 1;
    if (iss.repeatFailureInfo?.isRepeatFailure) d.repeatFailures += 1;
    if (iss.status === 'REOPENED') d.reopened += 1;
    deptMap.set(iss.department, d);
  }
  const departmentPerformance = Array.from(deptMap.values()).map((d) => ({
    ...d,
    verifiedRate: d.total > 0 ? Math.round((d.verified / d.total) * 100) : 0,
    recurrenceRate: d.total > 0 ? Math.round((d.repeatFailures / d.total) * 100) : 0,
  }));

  const contractorSummary = getContractorPerformanceDashboard().contractors.map((c) => ({
    id: c.id,
    name: c.name,
    department: c.department,
    displayScore: c.displayScore,
    computedScore: c.computedScore,
    repeatFailureRate: c.metrics.repeatFailureRate,
    completedCount: c.metrics.completedCount,
  }));

  return {
    filtersApplied: { period, wardId: filters.wardId || 'ALL', department: filters.department || 'ALL', category: filters.category || 'ALL', severity: filters.severity || 'ALL', contractorId: filters.contractorId || 'ALL' },
    kpis: {
      totalComplaints,
      verifiedRepairs,
      verifiedRepairRate,
      repeatFailures,
      recurrenceRate,
      reopenedCount,
      avgWardHealth:
        wardHealth.length > 0
          ? Math.round(wardHealth.reduce((s, w) => s + w.healthScore, 0) / wardHealth.length)
          : null,
    },
    provenanceCounts,
    beforeAfterComparisons,
    wardHealth,
    timeSeries,
    departmentPerformance,
    contractorSummary,
    observations: obs,
    methodologyNote:
      'Ward Health Score (0–100) = 92 − min(unresolved×6, 28) − min(critical×11+high×4, 30) − min(repeatFailures×5, 18) − rainfallStress + min((resolved/total)×14, 14), clamped to [12, 100]. Before/after deltas represent observed correlations only and do not assert statistical causation. Provenance badges distinguish VERIFIED_REAL, ESTIMATED, SIMULATED, and MISSING data.',
    disclaimer:
      'Missing periods are omitted rather than fabricated. Before-and-after metrics show correlation across recorded observations, not proven causation.',
  };
}
