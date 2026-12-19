import {
  DuplicateCandidate,
  GeospatialCluster,
  Issue,
  IssueSeverity,
  IssueType,
  RepairRecord,
  RepeatFailureSummary,
} from '../types/index.js';
import { haversineDistanceMeters } from './geo.service.js';

function tokenize(text: string): Set<string> {
  const stopWords = new Set(['the', 'and', 'for', 'with', 'near', 'that', 'this', 'from', 'are', 'has', 'was', 'very', 'road']);
  return new Set(
    (text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2 && !stopWords.has(t))
  );
}

export function jaccardSimilarity(a: string, b: string): number {
  const sa = tokenize(a);
  const sb = tokenize(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let intersection = 0;
  for (const token of sa) {
    if (sb.has(token)) intersection++;
  }
  const union = sa.size + sb.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function findDuplicateCandidates(
  input: {
    type: IssueType;
    latitude: number;
    longitude: number;
    description: string;
    excludeIssueId?: string;
  },
  existingIssues: Issue[],
  radiusMeters = 300
): DuplicateCandidate[] {
  const now = Date.now();
  const candidates: DuplicateCandidate[] = [];

  for (const issue of existingIssues) {
    if (issue.id === input.excludeIssueId) continue;
    // Only consider active/open issues (or recently resolved within 14d for repeat awareness)
    if (issue.status === 'VERIFIED') continue;

    const distanceMeters = haversineDistanceMeters(
      input.latitude,
      input.longitude,
      issue.latitude,
      issue.longitude
    );
    if (distanceMeters > radiusMeters) continue;

    const categoryMatch = issue.type === input.type;
    const textSim = jaccardSimilarity(input.description, `${issue.description} ${issue.locationName}`);
    const daysOld = Math.abs(now - new Date(issue.createdAt).getTime()) / (1000 * 60 * 60 * 24);
    const timeFactor = daysOld <= 14 ? 1 : daysOld <= 30 ? 0.65 : 0.35;

    const distScore = Math.max(0, 1 - distanceMeters / radiusMeters) * 45;
    const catScore = categoryMatch ? 35 : 0;
    const textScore = textSim * 15;
    const timeScore = timeFactor * 5;
    const matchScore = Math.min(100, Math.round(distScore + catScore + textScore + timeScore));

    if (matchScore >= 42 && (categoryMatch || distanceMeters <= 120)) {
      const reasons: string[] = [];
      reasons.push(`${distanceMeters}m away`);
      if (categoryMatch) reasons.push(`same category (${issue.type})`);
      if (textSim >= 0.15) reasons.push(`${Math.round(textSim * 100)}% text overlap`);
      if (daysOld <= 14) reasons.push('reported recently');

      candidates.push({
        issueId: issue.id,
        type: issue.type,
        locationName: issue.locationName,
        wardName: issue.wardName,
        status: issue.status,
        distanceMeters,
        textSimilarity: Number(textSim.toFixed(2)),
        matchScore,
        reportsCount: issue.reports,
        workOrderId: issue.workOrderId,
        reason: reasons.join(', '),
      });
    }
  }

  return candidates.sort((a, b) => b.matchScore - a.matchScore).slice(0, 5);
}

const RELATED_TYPES: Record<IssueType, IssueType[]> = {
  Pothole: ['Pothole', 'Damaged Road', 'Waterlogging'],
  'Damaged Road': ['Damaged Road', 'Pothole', 'Waterlogging'],
  'Drainage Blockage': ['Drainage Blockage', 'Waterlogging'],
  Waterlogging: ['Waterlogging', 'Drainage Blockage', 'Pothole'],
  'Broken Streetlight': ['Broken Streetlight'],
  'Water Leakage': ['Water Leakage', 'Damaged Road', 'Pothole'],
  'Garbage Accumulation': ['Garbage Accumulation', 'Drainage Blockage'],
  'Damaged Footpath': ['Damaged Footpath', 'Damaged Road'],
  Other: ['Other'],
};

export function detectRepeatFailure(
  issue: Pick<Issue, 'id' | 'type' | 'latitude' | 'longitude' | 'roadSegment'>,
  allIssues: Issue[],
  repairRecords: RepairRecord[]
): RepeatFailureSummary {
  const related = RELATED_TYPES[issue.type] || [issue.type];

  const matchedRepairs = repairRecords.filter((r) => {
    const dist = haversineDistanceMeters(issue.latitude, issue.longitude, r.latitude, r.longitude);
    const sameSegment = r.roadSegment.toLowerCase() === issue.roadSegment.toLowerCase();
    return (sameSegment || dist <= 220) && related.includes(r.category);
  });

  const matchedClosedIssues = allIssues.filter((other) => {
    if (other.id === issue.id) return false;
    if (!['RESOLVED', 'VERIFIED', 'REOPENED'].includes(other.status)) return false;
    const dist = haversineDistanceMeters(issue.latitude, issue.longitude, other.latitude, other.longitude);
    const sameSegment = other.roadSegment.toLowerCase() === issue.roadSegment.toLowerCase();
    return (sameSegment || dist <= 220) && other.type === issue.type;
  });

  const dates = [
    ...matchedRepairs.map((r) => new Date(r.repairedAt).getTime()),
    ...matchedClosedIssues.map((i) => new Date(i.resolvedAt || i.updatedAt).getTime()),
  ].sort((a, b) => b - a);

  const repeatCount = matchedRepairs.length + matchedClosedIssues.length;

  if (repeatCount === 0) {
    return {
      isRepeatFailure: false,
      repeatCount: 0,
      previousRepairIds: [],
      previousIssueIds: [],
    };
  }

  let avgDaysBetweenFailures: number | undefined;
  if (dates.length >= 2) {
    const diffs: number[] = [];
    for (let i = 0; i < dates.length - 1; i++) {
      diffs.push(Math.max(1, (dates[i] - dates[i + 1]) / (1000 * 60 * 60 * 24)));
    }
    avgDaysBetweenFailures = Math.round(diffs.reduce((s, d) => s + d, 0) / diffs.length);
  } else if (dates.length === 1) {
    avgDaysBetweenFailures = Math.max(1, Math.round((Date.now() - dates[0]) / (1000 * 60 * 60 * 24)));
  }

  const lastRepairedAt = new Date(dates[0]).toISOString();

  return {
    isRepeatFailure: true,
    repeatCount,
    previousRepairIds: matchedRepairs.map((r) => r.id),
    previousIssueIds: matchedClosedIssues.map((i) => i.id),
    lastRepairedAt,
    avgDaysBetweenFailures,
    warningMessage: `Repeat-failure alert: ${repeatCount} prior ${issue.type.toLowerCase()} / related repair record(s) found on this segment${
      avgDaysBetweenFailures ? ` (avg recurrence ~${avgDaysBetweenFailures} days)` : ''
    }.`,
    recommendedInspection:
      issue.type === 'Pothole' || issue.type === 'Damaged Road'
        ? 'Conduct sub-base moisture & adjacent storm-drain structural audit before patching again.'
        : 'Perform root-cause engineering inspection and check contractor warranty claim eligibility.',
  };
}

const SEVERITY_RANK: Record<IssueSeverity, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export function buildGeospatialClusters(
  issues: Issue[],
  radiusMeters = 450
): GeospatialCluster[] {
  const visited = new Set<string>();
  const clusters: GeospatialCluster[] = [];

  for (const seed of issues) {
    if (visited.has(seed.id)) continue;
    const members: Issue[] = [seed];
    visited.add(seed.id);

    for (const candidate of issues) {
      if (visited.has(candidate.id)) continue;
      const dist = haversineDistanceMeters(
        seed.latitude,
        seed.longitude,
        candidate.latitude,
        candidate.longitude
      );
      if (dist <= radiusMeters) {
        members.push(candidate);
        visited.add(candidate.id);
      }
    }

    const sorted = [...members].sort((a, b) => b.priorityScore - a.priorityScore);
    const primary = sorted[0];
    const centerLat = Number((members.reduce((s, m) => s + m.latitude, 0) / members.length).toFixed(5));
    const centerLng = Number((members.reduce((s, m) => s + m.longitude, 0) / members.length).toFixed(5));
    const maxDist = Math.max(
      120,
      ...members.map((m) => haversineDistanceMeters(centerLat, centerLng, m.latitude, m.longitude))
    );
    const maxSeverity = members.reduce<IssueSeverity>(
      (best, m) => (SEVERITY_RANK[m.severity] > SEVERITY_RANK[best] ? m.severity : best),
      'LOW'
    );
    const totalReports = members.reduce((s, m) => s + m.reports, 0);
    const duplicatesAvoided = Math.max(0, totalReports - members.length);

    clusters.push({
      clusterId: `CLU-${clusters.length + 1}-${primary.wardId}`,
      wardName: primary.wardName,
      centerLat,
      centerLng,
      radiusMeters: maxDist,
      issueIds: members.map((m) => m.id),
      primaryIssueId: primary.id,
      primaryType: primary.type,
      maxSeverity,
      totalIncidents: members.length,
      totalCitizenReports: totalReports,
      duplicateWorkOrdersAvoided: duplicatesAvoided,
      explanation:
        members.length > 1
          ? `${members.length} linked incidents (${totalReports} citizen reports) within ${maxDist}m — coordinate combined inspection around ${primary.id}.`
          : `Isolated incident (${totalReports} report(s)) with ${duplicatesAvoided} duplicate submission(s) consolidated.`,
    });
  }

  return clusters.sort((a, b) => b.totalCitizenReports - a.totalCitizenReports);
}
