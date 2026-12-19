import {
  Issue,
  IssueType,
  PredictionItem,
  RepairRecord,
  SeasonalForecastPoint,
  SeasonalForecastResponse,
  Ward,
  WeatherState,
} from '../types/index.js';

function getConfidenceIndicator(supportingCount: number): PredictionItem['confidenceIndicator'] {
  if (supportingCount >= 4) return 'HIGH_HISTORY';
  if (supportingCount >= 2) return 'MODERATE_DATA';
  return 'LOW_DATA';
}

export function generatePredictions(
  wards: Ward[],
  issues: Issue[],
  repairRecords: RepairRecord[],
  weather: WeatherState
): PredictionItem[] {
  const predictions: PredictionItem[] = [];

  for (const ward of wards) {
    const wardIssues = issues.filter((i) => i.wardId === ward.id);
    const wardRepairs = repairRecords.filter((r) => r.wardId === ward.id);

    // 1. Waterlogging / Drainage Risk
    const drainageIssues = wardIssues.filter((i) =>
      ['Drainage Blockage', 'Waterlogging'].includes(i.type)
    );
    const drainageRepairs = wardRepairs.filter((r) =>
      ['Drainage Blockage', 'Waterlogging'].includes(r.category)
    );
    const rainfallMultiplier = weather.monsoonMode
      ? 1.35
      : weather.rainfallMmPerHour >= 15
      ? 1.18
      : 1.0;

    const drainBase =
      ward.drainageVulnerability * 0.45 +
      drainageIssues.length * 14 +
      drainageRepairs.filter((r) => r.qualityOutcome === 'FAILED_AGAIN').length * 12;
    const drainRisk = Math.min(98, Math.max(15, Math.round(drainBase * rainfallMultiplier)));

    if (drainRisk >= 42 || drainageIssues.length > 0) {
      const factors: string[] = [];
      if (ward.drainageVulnerability >= 60) {
        factors.push(`Elevated ward drainage vulnerability index (${ward.drainageVulnerability}/100)`);
      }
      if (drainageIssues.length > 0) {
        factors.push(`${drainageIssues.length} active/historical drainage or waterlogging report(s)`);
      }
      const failed = drainageRepairs.filter((r) => r.qualityOutcome === 'FAILED_AGAIN').length;
      if (failed > 0) {
        factors.push(`${failed} repeated drainage repair failure(s) on record`);
      }
      if (weather.rainfallMmPerHour >= 10 || weather.monsoonMode) {
        factors.push(`Current rainfall scenario: ${weather.rainfallMmPerHour} mm/hr (${weather.scenario.replace('_', ' ')})`);
      }

      const riskCategory: PredictionItem['riskCategory'] =
        drainRisk >= 80 ? 'CRITICAL' : drainRisk >= 64 ? 'HIGH' : drainRisk >= 45 ? 'MODERATE' : 'LOW';

      const anchor = drainageIssues[0] || wardIssues[0];
      predictions.push({
        id: `PRED-DRN-${ward.id}`,
        wardId: ward.id,
        wardName: ward.name,
        locationName: anchor ? anchor.locationName : `${ward.name} Low-Lying Corridor`,
        infrastructureType: 'Waterlogging',
        riskScore: drainRisk,
        riskCategory,
        contributingFactors: factors.length > 0 ? factors : ['Baseline historical ward drainage profile'],
        expectedRiskPeriod:
          weather.monsoonMode || weather.rainfallMmPerHour >= 25
            ? 'Next 24–72 hours (Active Rain Scenario)'
            : 'Next Monsoon / Heavy Rainfall Event',
        explanation: `${riskCategory} prototype risk of recurring waterlogging in ${ward.name} due to ${
          drainageIssues.length > 0 ? 'repeated drainage/waterlogging complaints' : 'elevated terrain vulnerability'
        }${weather.rainfallMmPerHour >= 10 ? ' and active rainfall exposure' : ''}.`,
        preventiveRecommendation:
          'Pre-position desilting/jetting crews, clear storm-drain catch pits, and inspect culvert grates before peak rainfall.',
        relatedIssueIds: drainageIssues.map((i) => i.id),
        latitude: anchor ? anchor.latitude : ward.centerLat,
        longitude: anchor ? anchor.longitude : ward.centerLng,
        confidenceIndicator: getConfidenceIndicator(drainageIssues.length + drainageRepairs.length),
        supportingRecordsCount: drainageIssues.length + drainageRepairs.length,
        isPrototypeEstimate: true,
        methodologyNote: 'Transparent heuristic prototype score from demo/historical records (not a validated ML forecast).',
      });
    }

    // 2. Road / Pothole Repeat-Failure Risk
    const roadIssues = wardIssues.filter((i) => ['Pothole', 'Damaged Road'].includes(i.type));
    const roadRepairsFailed = wardRepairs.filter(
      (r) => ['Pothole', 'Damaged Road'].includes(r.category) && r.qualityOutcome === 'FAILED_AGAIN'
    );

    if (roadIssues.length > 0 || roadRepairsFailed.length > 0) {
      const hasWaterCombo = drainageIssues.length > 0;
      const roadRaw =
        roadIssues.length * 14 +
        roadRepairsFailed.length * 16 +
        (hasWaterCombo ? 18 : 0) +
        (ward.roadDensity === 'VERY_HIGH' ? 14 : ward.roadDensity === 'HIGH' ? 9 : 4) +
        (weather.rainfallMmPerHour >= 10 ? 10 : 0);
      const roadRisk = Math.min(96, Math.max(18, Math.round(roadRaw)));

      const riskCategory: PredictionItem['riskCategory'] =
        roadRisk >= 80 ? 'CRITICAL' : roadRisk >= 64 ? 'HIGH' : roadRisk >= 45 ? 'MODERATE' : 'LOW';

      const factors: string[] = [];
      if (roadIssues.length > 0) factors.push(`${roadIssues.length} pothole/road-damage incident(s) in ward`);
      if (roadRepairsFailed.length > 0) factors.push(`${roadRepairsFailed.length} prior road patch failure(s)`);
      if (hasWaterCombo) factors.push('Co-located drainage/waterlogging risk accelerates asphalt erosion');
      factors.push(`Traffic density tier: ${ward.roadDensity.replace('_', ' ')}`);

      const anchor = roadIssues[0] || wardIssues[0];
      predictions.push({
        id: `PRED-RD-${ward.id}`,
        wardId: ward.id,
        wardName: ward.name,
        locationName: anchor ? anchor.locationName : `${ward.name} Arterial Segment`,
        infrastructureType: 'Pothole',
        riskScore: roadRisk,
        riskCategory,
        contributingFactors: factors,
        expectedRiskPeriod: hasWaterCombo && weather.monsoonMode ? 'Next 1–2 weeks' : 'Next 30–45 days',
        explanation: `${riskCategory} prototype risk of asphalt surface failure in ${ward.name} driven by traffic load${
          roadRepairsFailed.length > 0 ? ', prior failed patches,' : ''
        }${hasWaterCombo ? ' and moisture intrusion from nearby drainage issues.' : '.'}`,
        preventiveRecommendation:
          'Perform core sub-base inspection, seal micro-cracks before rain, and evaluate polymer-modified asphalt overlay.',
        relatedIssueIds: roadIssues.map((i) => i.id),
        latitude: anchor ? anchor.latitude + 0.002 : ward.centerLat + 0.002,
        longitude: anchor ? anchor.longitude - 0.001 : ward.centerLng - 0.001,
        confidenceIndicator: getConfidenceIndicator(roadIssues.length + roadRepairsFailed.length),
        supportingRecordsCount: roadIssues.length + roadRepairsFailed.length,
        isPrototypeEstimate: true,
        methodologyNote: 'Transparent heuristic prototype score from demo/historical records (not a validated ML forecast).',
      });
    }

    // 3. Utility / Streetlight cluster risk if >= 2 open
    const lightIssues = wardIssues.filter((i) => i.type === 'Broken Streetlight');
    if (lightIssues.length >= 1) {
      const score = Math.min(82, 34 + lightIssues.length * 16 + (weather.monsoonMode ? 12 : 0));
      const cat: PredictionItem['riskCategory'] =
        score >= 80 ? 'CRITICAL' : score >= 64 ? 'HIGH' : score >= 45 ? 'MODERATE' : 'LOW';
      const anchor = lightIssues[0];
      predictions.push({
        id: `PRED-EL-${ward.id}`,
        wardId: ward.id,
        wardName: ward.name,
        locationName: anchor.locationName,
        infrastructureType: 'Broken Streetlight' as IssueType,
        riskScore: score,
        riskCategory: cat,
        contributingFactors: [
          `${lightIssues.length} reported luminaire failure(s) in ${ward.name}`,
          weather.monsoonMode ? 'Storm/moisture risk to junction boxes and feeder relays' : 'Routine grid aging check recommended',
        ],
        expectedRiskPeriod: 'Next 2–4 weeks',
        explanation: `${cat} prototype risk of corridor lighting outage around ${anchor.locationName}.`,
        preventiveRecommendation: 'Waterproof junction boxes, inspect feeder cables, and batch-test LED drivers along corridor.',
        relatedIssueIds: lightIssues.map((i) => i.id),
        latitude: anchor.latitude,
        longitude: anchor.longitude,
        confidenceIndicator: getConfidenceIndicator(lightIssues.length),
        supportingRecordsCount: lightIssues.length,
        isPrototypeEstimate: true,
        methodologyNote: 'Transparent heuristic prototype score from demo/historical records (not a validated ML forecast).',
      });
    }
  }

  return predictions.sort((a, b) => b.riskScore - a.riskScore);
}

export function generateSeasonalForecast(
  wards: Ward[],
  issues: Issue[],
  repairRecords: RepairRecord[],
  wardId?: string
): SeasonalForecastResponse {
  const scopedWards = wardId && wardId !== 'ALL' ? wards.filter((w) => w.id === wardId) : wards;
  const targetWards = scopedWards.length > 0 ? scopedWards : wards;
  const wardIds = new Set(targetWards.map((w) => w.id));

  const scopedIssues = issues.filter((i) => wardIds.has(i.wardId));
  const scopedRepairs = repairRecords.filter((r) => wardIds.has(r.wardId));

  const avgDrainVuln =
    targetWards.reduce((s, w) => s + w.drainageVulnerability, 0) / Math.max(1, targetWards.length);
  const potholeBase = Math.min(48, 22 + scopedIssues.filter((i) => ['Pothole', 'Damaged Road'].includes(i.type)).length * 6 + scopedRepairs.filter((r) => r.qualityOutcome === 'FAILED_AGAIN').length * 5);
  const drainBase = Math.min(55, Math.round(avgDrainVuln * 0.52) + scopedIssues.filter((i) => ['Drainage Blockage', 'Waterlogging'].includes(i.type)).length * 5);
  const utilityBase = Math.min(42, 18 + scopedIssues.filter((i) => ['Broken Streetlight', 'Water Leakage'].includes(i.type)).length * 7);

  const clamp = (n: number) => Math.max(10, Math.min(98, Math.round(n)));

  const points: SeasonalForecastPoint[] = [
    {
      season: 'Winter (Dry)',
      months: 'Dec–Feb',
      potholeRisk: clamp(potholeBase * 0.8),
      waterloggingRisk: clamp(drainBase * 0.35),
      drainageRisk: clamp(drainBase * 0.5),
      utilityRisk: clamp(utilityBase * 0.85),
      overallIndex: clamp((potholeBase * 0.8 + drainBase * 0.42 + utilityBase * 0.85) / 3),
      keyDriver: 'Optimal dry window for permanent polymer asphalt patching & drain desilting.',
    },
    {
      season: 'Pre-Monsoon',
      months: 'Mar–May',
      potholeRisk: clamp(potholeBase * 1.15),
      waterloggingRisk: clamp(drainBase * 1.1),
      drainageRisk: clamp(drainBase * 1.35),
      utilityRisk: clamp(utilityBase * 1.05),
      overallIndex: clamp((potholeBase * 1.15 + drainBase * 1.25 + utilityBase * 1.05) / 3),
      keyDriver: 'Convective thunderstorms expose silted inlets and weaken cracked road shoulders.',
    },
    {
      season: 'Monsoon Peak',
      months: 'Jun–Sep',
      potholeRisk: clamp(potholeBase * 1.65),
      waterloggingRisk: clamp(drainBase * 1.75),
      drainageRisk: clamp(drainBase * 1.65),
      utilityRisk: clamp(utilityBase * 1.35),
      overallIndex: clamp((potholeBase * 1.65 + drainBase * 1.7 + utilityBase * 1.35) / 3),
      keyDriver: 'Sustained rainfall drives sub-base moisture erosion, waterlogging & feeder faults.',
    },
    {
      season: 'Post-Monsoon',
      months: 'Oct–Nov',
      potholeRisk: clamp(potholeBase * 1.35),
      waterloggingRisk: clamp(drainBase * 1.15),
      drainageRisk: clamp(drainBase * 1.1),
      utilityRisk: clamp(utilityBase * 0.95),
      overallIndex: clamp((potholeBase * 1.35 + drainBase * 1.12 + utilityBase * 0.95) / 3),
      keyDriver: 'Retreating showers leave latent potholes requiring rapid resurfacing before winter.',
    },
  ];

  const evidenceCount = scopedIssues.length + scopedRepairs.length;
  return {
    wardId: wardId && wardId !== 'ALL' ? wardId : 'ALL',
    wardName:
      wardId && wardId !== 'ALL' && targetWards.length === 1
        ? targetWards[0].name
        : 'City-Wide (All 8 Monitored Wards)',
    points,
    recommendations: [
      'Complete catch-pit desilting and culvert checks before Pre-Monsoon (Mar–May).',
      'Prioritize sub-base moisture fixes on repeat-failure segments during Winter (Dry).',
      'Pre-position mobile dewatering pumps in high-vulnerability wards for Monsoon Peak (Jun–Sep).',
      'Schedule post-monsoon asphalt audit to seal surface cracking before next cycle.',
    ],
    isPrototypeEstimate: true,
    confidenceIndicator: evidenceCount >= 8 ? 'MODERATE' : evidenceCount >= 3 ? 'LOW' : 'HEURISTIC_ONLY',
    methodologyNote:
      'Seasonal indices are derived from ward drainage vulnerability, active incident mix, and prior repair failures multiplied by seasonal exposure factors (prototype heuristic, not a meteorological model).',
  };
}
