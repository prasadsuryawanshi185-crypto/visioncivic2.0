import {
  CriticalFacility,
  IssueSeverity,
  IssueType,
  PriorityCalculationResult,
  PriorityFactorBreakdown,
  PriorityLevel,
  WeatherState,
} from '../types/index.js';
import { findNearbyFacilities } from './geo.service.js';

export interface PriorityInput {
  type: IssueType;
  severity: IssueSeverity;
  reportsCount: number;
  ageInDays: number;
  latitude: number;
  longitude: number;
  roadImportance: 'LOW' | 'MEDIUM' | 'HIGH' | 'ARTERIAL';
  affectedPeopleEstimate?: number;
  isRepeatFailure?: boolean;
  weatherState: WeatherState;
  facilities: CriticalFacility[];
}

export function calculatePriority(input: PriorityInput): PriorityCalculationResult {
  // 1. Severity Contribution (0–25)
  const severityMap: Record<IssueSeverity, number> = {
    LOW: 6,
    MEDIUM: 13,
    HIGH: 20,
    CRITICAL: 25,
  };
  const severityScore = severityMap[input.severity];

  // 2. Public Impact Contribution (0–20)
  const affected = input.affectedPeopleEstimate ?? Math.max(50, input.reportsCount * 180);
  const publicImpactScore = Math.min(20, Math.round(Math.log10(Math.max(10, affected)) * 5.2));

  // 3. Location Importance / Critical Facility Proximity (0–18)
  const nearby = findNearbyFacilities(input.latitude, input.longitude, input.facilities, 900);
  const nearest = nearby[0];
  let locationBase =
    input.roadImportance === 'ARTERIAL'
      ? 10
      : input.roadImportance === 'HIGH'
      ? 7
      : input.roadImportance === 'MEDIUM'
      ? 4
      : 2;
  let facilityBonus = 0;
  let locationReason = `${input.roadImportance.toLowerCase()}-importance roadway`;
  if (nearest) {
    if (nearest.distanceMeters <= 250) facilityBonus = 8;
    else if (nearest.distanceMeters <= 500) facilityBonus = 6;
    else facilityBonus = 3;
    locationReason = `${nearest.distanceMeters}m from ${nearest.facility.name} (${nearest.facility.type.replace('_', ' ')})`;
  }
  const locationScore = Math.min(18, locationBase + facilityBonus);

  // 4. Complaint Density / Duplicate Cluster (0–15)
  const densityScore = Math.min(15, Math.round(input.reportsCount * 1.15) + (input.isRepeatFailure ? 3 : 0));

  // 5. Weather & Rainfall Risk (0–12)
  const isWeatherSensitive = ['Waterlogging', 'Drainage Blockage', 'Pothole', 'Damaged Road', 'Water Leakage'].includes(
    input.type
  );
  let weatherScore = 1;
  let weatherReason = `Normal weather (${input.weatherState.rainfallMmPerHour} mm/hr demo reading)`;
  if (input.weatherState.monsoonMode || input.weatherState.rainfallMmPerHour >= 30) {
    weatherScore = isWeatherSensitive ? 12 : 6;
    weatherReason = `Monsoon/heavy rainfall alert (${input.weatherState.rainfallMmPerHour} mm/hr) amplifies ${input.type.toLowerCase()} risk`;
  } else if (input.weatherState.rainfallMmPerHour >= 10) {
    weatherScore = isWeatherSensitive ? 7 : 3;
    weatherReason = `Active rain scenario (${input.weatherState.rainfallMmPerHour} mm/hr) raises hazard likelihood`;
  }

  // 6. Unresolved Duration Contribution (0–10)
  const durationScore = Math.min(10, Math.round(input.ageInDays * 0.65));

  const rawTotal = severityScore + publicImpactScore + locationScore + densityScore + weatherScore + durationScore;
  const priorityScore = Math.max(5, Math.min(100, Math.round(rawTotal)));

  let priorityLevel: PriorityLevel = 'LOW';
  if (priorityScore >= 82) priorityLevel = 'CRITICAL';
  else if (priorityScore >= 64) priorityLevel = 'HIGH';
  else if (priorityScore >= 42) priorityLevel = 'MEDIUM';

  const breakdown: PriorityFactorBreakdown[] = [
    {
      key: 'severity',
      label: 'Issue Severity',
      score: severityScore,
      maxScore: 25,
      reason: `Assessed as ${input.severity} severity`,
    },
    {
      key: 'publicImpact',
      label: 'Public Impact',
      score: publicImpactScore,
      maxScore: 20,
      reason: `Estimated ~${affected.toLocaleString()} daily commuters/residents affected`,
    },
    {
      key: 'locationImportance',
      label: 'Location & Facility Proximity',
      score: locationScore,
      maxScore: 18,
      reason: locationReason,
    },
    {
      key: 'density',
      label: 'Complaint Density',
      score: densityScore,
      maxScore: 15,
      reason: `${input.reportsCount} clustered report(s)${input.isRepeatFailure ? ' + repeat-failure penalty' : ''}`,
    },
    {
      key: 'weatherRisk',
      label: 'Weather & Rainfall Risk',
      score: weatherScore,
      maxScore: 12,
      reason: weatherReason,
    },
    {
      key: 'duration',
      label: 'Unresolved Duration',
      score: durationScore,
      maxScore: 10,
      reason: input.ageInDays === 0 ? 'Newly logged today' : `Open for ${input.ageInDays} day(s)`,
    },
  ];

  const topReasons: string[] = [];
  if (input.severity === 'CRITICAL' || input.severity === 'HIGH') {
    topReasons.push(`${input.severity.toLowerCase()} severity`);
  }
  if (nearest && nearest.distanceMeters <= 500) {
    topReasons.push(`proximity to ${nearest.facility.name} (${nearest.distanceMeters}m)`);
  }
  if (input.reportsCount >= 3) {
    topReasons.push(`${input.reportsCount} supporting citizen reports`);
  }
  if (weatherScore >= 7) {
    topReasons.push(`active rainfall/monsoon exposure (${input.weatherState.rainfallMmPerHour} mm/hr)`);
  }
  if (input.isRepeatFailure) {
    topReasons.push('repeat infrastructure failure history');
  }
  if (input.ageInDays >= 7) {
    topReasons.push(`unresolved for ${input.ageInDays} days`);
  }

  const explanation =
    topReasons.length > 0
      ? `Scored ${priorityScore}/100 (${priorityLevel}) driven by ${topReasons.join(', ')}.`
      : `Scored ${priorityScore}/100 (${priorityLevel}) under standard baseline municipal queue criteria.`;

  let recommendedAction = 'Schedule standard departmental inspection within normal SLA.';
  if (priorityLevel === 'CRITICAL') {
    recommendedAction =
      nearest && nearest.distanceMeters <= 350
        ? `Immediate emergency dispatch (<4h SLA): protect access to ${nearest.facility.name} and clear hazard.`
        : 'Immediate emergency crew dispatch (<6h SLA) with traffic cones and rapid stabilization.';
  } else if (priorityLevel === 'HIGH') {
    recommendedAction = 'Assign contractor within 24h and prioritize ahead of routine maintenance.';
  } else if (priorityLevel === 'MEDIUM') {
    recommendedAction = 'Group into weekly ward maintenance work order.';
  }

  return {
    priorityScore,
    priorityLevel,
    breakdown,
    explanation,
    recommendedAction,
  };
}

export function getDepartmentForType(type: IssueType): string {
  switch (type) {
    case 'Pothole':
    case 'Damaged Road':
    case 'Damaged Footpath':
      return 'Public Works Department (PWD)';
    case 'Drainage Blockage':
    case 'Waterlogging':
      return 'Stormwater & Drainage Board';
    case 'Broken Streetlight':
      return 'Electrical Utilities Department';
    case 'Water Leakage':
      return 'Water Supply & Sewerage Board';
    case 'Garbage Accumulation':
      return 'Solid Waste Management (SWM)';
    default:
      return 'Municipal Operations Cell';
  }
}

export function getSlaHoursForPriority(level: PriorityLevel): number {
  switch (level) {
    case 'CRITICAL':
      return 24;
    case 'HIGH':
      return 48;
    case 'MEDIUM':
      return 120;
    case 'LOW':
      return 240;
  }
}
