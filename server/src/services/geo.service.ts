import { CriticalFacility, Issue, RepairRecord, Ward, WardHealthSummary } from '../types/index.js';

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function findNearestWard(lat: number, lng: number, wards: Ward[]): Ward {
  let nearest = wards[0];
  let bestDist = Infinity;
  for (const w of wards) {
    const d = haversineDistanceMeters(lat, lng, w.centerLat, w.centerLng);
    if (d < bestDist) {
      bestDist = d;
      nearest = w;
    }
  }
  return nearest;
}

export function findNearbyFacilities(
  lat: number,
  lng: number,
  facilities: CriticalFacility[],
  radiusMeters = 800
): Array<{ facility: CriticalFacility; distanceMeters: number }> {
  return facilities
    .map((facility) => ({
      facility,
      distanceMeters: haversineDistanceMeters(lat, lng, facility.latitude, facility.longitude),
    }))
    .filter((entry) => entry.distanceMeters <= radiusMeters)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}

export function computeWardHealthSummaries(
  wards: Ward[],
  issues: Issue[],
  repairRecords: RepairRecord[],
  rainfallMmPerHour: number
): WardHealthSummary[] {
  const summaries: WardHealthSummary[] = wards.map((ward) => {
    const wardIssues = issues.filter((i) => i.wardId === ward.id);
    const wardRepairs = repairRecords.filter((r) => r.wardId === ward.id);
    const totalIssues = wardIssues.length;

    const unresolved = wardIssues.filter((i) => i.status !== 'VERIFIED' && i.status !== 'RESOLVED');
    const criticalUnresolved = unresolved.filter((i) => i.severity === 'CRITICAL').length;
    const highUnresolved = unresolved.filter((i) => i.severity === 'HIGH').length;
    const pendingCount = wardIssues.filter((i) =>
      ['REPORTED', 'UNDER_REVIEW', 'REOPENED'].includes(i.status)
    ).length;
    const inProgressCount = wardIssues.filter((i) =>
      ['ASSIGNED', 'IN_PROGRESS'].includes(i.status)
    ).length;
    const resolvedCount = wardIssues.filter((i) =>
      ['RESOLVED', 'VERIFIED'].includes(i.status)
    ).length;
    const repeatFailures =
      wardIssues.filter((i) => i.repeatFailureInfo?.isRepeatFailure).length +
      wardRepairs.filter((r) => r.qualityOutcome === 'FAILED_AGAIN').length;

    // Transparent, consistent ward health score (0-100)
    const densityPenalty = Math.min(unresolved.length * 6, 28);
    const criticalPenalty = Math.min(criticalUnresolved * 11 + highUnresolved * 4, 30);
    const repeatPenalty = Math.min(repeatFailures * 5, 18);
    const weatherStress =
      rainfallMmPerHour >= 30
        ? Math.round((ward.drainageVulnerability / 100) * 14)
        : rainfallMmPerHour >= 10
        ? Math.round((ward.drainageVulnerability / 100) * 7)
        : 0;
    const resolutionBonus = totalIssues > 0 ? Math.round((resolvedCount / totalIssues) * 14) : 10;

    const healthScore = Math.max(
      12,
      Math.min(100, Math.round(92 - densityPenalty - criticalPenalty - repeatPenalty - weatherStress + resolutionBonus))
    );

    let healthCategory: WardHealthSummary['healthCategory'] = 'EXCELLENT';
    if (healthScore < 40) healthCategory = 'CRITICAL';
    else if (healthScore < 55) healthCategory = 'POOR';
    else if (healthScore < 70) healthCategory = 'FAIR';
    else if (healthScore < 85) healthCategory = 'GOOD';

    const riskScore = Math.min(
      100,
      Math.round(
        ward.drainageVulnerability * 0.4 +
          criticalUnresolved * 14 +
          repeatFailures * 10 +
          (rainfallMmPerHour > 0 ? Math.min(rainfallMmPerHour * 0.5, 22) : 0)
      )
    );

    // Average resolution days computed from resolved/verified issues in ward
    const closed = wardIssues.filter((i) => i.resolvedAt || i.verifiedAt);
    const avgResolutionDays =
      closed.length > 0
        ? Number(
            (
              closed.reduce((sum, i) => {
                const start = new Date(i.createdAt).getTime();
                const end = new Date(i.verifiedAt || i.resolvedAt || i.updatedAt).getTime();
                const days = Math.max(0.5, (end - start) / (1000 * 60 * 60 * 24));
                return sum + days;
              }, 0) / closed.length
            ).toFixed(1)
          )
        : 0;

    const problemCounts: Record<string, number> = {};
    for (const iss of unresolved) {
      problemCounts[iss.type] = (problemCounts[iss.type] || 0) + 1;
    }
    const majorProblems = Object.entries(problemCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([type, count]) => `${type} (${count})`);

    return {
      ward,
      healthScore,
      healthCategory,
      totalIssues,
      criticalUnresolved,
      pendingCount,
      inProgressCount,
      resolvedCount,
      repeatFailures,
      riskScore,
      avgResolutionDays,
      majorProblems,
      rank: 0,
    };
  });

  // Sort by healthScore ascending for priority visibility, but assign rank 1 = healthiest
  const byBest = [...summaries].sort((a, b) => b.healthScore - a.healthScore);
  byBest.forEach((s, idx) => {
    s.rank = idx + 1;
  });

  return summaries.sort((a, b) => a.healthScore - b.healthScore);
}
