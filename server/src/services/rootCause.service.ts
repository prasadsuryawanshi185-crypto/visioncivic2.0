import { Issue, RepairRecord, RootCauseEdge, RootCauseGraph, RootCauseNode } from '../types/index.js';
import { haversineDistanceMeters } from './geo.service.js';

export function buildRootCauseGraph(
  issue: Issue,
  allIssues: Issue[],
  repairRecords: RepairRecord[]
): RootCauseGraph {
  const nearbyIssues = allIssues.filter(
    (other) =>
      other.id !== issue.id &&
      haversineDistanceMeters(issue.latitude, issue.longitude, other.latitude, other.longitude) <= 950
  );

  const nearbyDrainage = nearbyIssues.find((i) => i.type === 'Drainage Blockage');
  const nearbyWater = nearbyIssues.find((i) => i.type === 'Waterlogging' || i.type === 'Water Leakage');
  const nearbyRoad = nearbyIssues.find((i) => i.type === 'Pothole' || i.type === 'Damaged Road');
  const nearbyGarbage = nearbyIssues.find((i) => i.type === 'Garbage Accumulation');
  const priorFailedRepair = repairRecords.find(
    (r) =>
      r.qualityOutcome === 'FAILED_AGAIN' &&
      haversineDistanceMeters(issue.latitude, issue.longitude, r.latitude, r.longitude) <= 300
  );

  const nodes: RootCauseNode[] = [];
  const edges: RootCauseEdge[] = [];

  // Incorporate officer-persisted root-cause tags directly into the dependency graph
  const persistedTags = issue.rootCauseTags || [];
  for (const tag of persistedTags) {
    const tid = `tag-${tag.id}`;
    nodes.push({
      id: tid,
      label: tag.tag,
      category: 'ROOT_CAUSE',
      evidenceStatus: tag.evidenceStatus,
      detail: `${tag.notes ? tag.notes + ' · ' : ''}Tagged by ${tag.taggedBy} (${new Date(tag.taggedAt).toLocaleDateString()})`,
    });
    edges.push({
      from: tid,
      to: 'primary',
      label: tag.evidenceStatus === 'VERIFIED' ? 'verified root cause' : 'suspected tag',
      evidenceStatus: tag.evidenceStatus,
    });
  }

  if (issue.type === 'Pothole' || issue.type === 'Damaged Road') {
    nodes.push({
      id: 'drainage',
      label: nearbyDrainage ? `Drainage Blockage (${nearbyDrainage.id})` : 'Suspected Drainage Blockage',
      category: 'ROOT_CAUSE',
      evidenceStatus: nearbyDrainage ? 'VERIFIED' : 'SUSPECTED',
      detail: nearbyDrainage
        ? `Nearby logged drainage blockage at ${nearbyDrainage.locationName} (${nearbyDrainage.status}).`
        : 'Blocked roadside inlets commonly retain rainwater along asphalt edges (field verification required).',
      linkedIssueId: nearbyDrainage?.id,
    });
    nodes.push({
      id: 'water',
      label: nearbyWater ? `${nearbyWater.type} (${nearbyWater.id})` : 'Standing Water / Moisture Seepage',
      category: 'INTERMEDIATE',
      evidenceStatus: nearbyWater ? 'VERIFIED' : 'SUSPECTED',
      detail: nearbyWater
        ? `Corroborated by active ${nearbyWater.type.toLowerCase()} record at ${nearbyWater.locationName}.`
        : 'Surface runoff seepage softens sub-base aggregate under repeated vehicle loads.',
      linkedIssueId: nearbyWater?.id,
    });
    if (priorFailedRepair) {
      nodes.push({
        id: 'repair',
        label: `Prior Failed Repair (${priorFailedRepair.id})`,
        category: 'ROOT_CAUSE',
        evidenceStatus: 'VERIFIED',
        detail: `Previous repair by ${priorFailedRepair.contractorName} on ${new Date(priorFailedRepair.repairedAt).toLocaleDateString()} failed again.`,
      });
    }
    nodes.push({
      id: 'primary',
      label: `${issue.type} (${issue.id})`,
      category: 'PRIMARY_ISSUE',
      evidenceStatus: 'VERIFIED',
      detail: `${issue.severity} severity issue at ${issue.locationName} with ${issue.reports} citizen report(s).`,
      linkedIssueId: issue.id,
    });
    nodes.push({
      id: 'impact',
      label: 'Traffic Disruption & Safety Hazard',
      category: 'IMPACT',
      evidenceStatus: 'SUSPECTED',
      detail: `Estimated ~${issue.affectedPeopleEstimate.toLocaleString()} daily commuters potentially slowed or exposed to collision risk.`,
    });

    edges.push({
      from: 'drainage',
      to: 'water',
      label: 'causes runoff accumulation',
      evidenceStatus: nearbyDrainage && nearbyWater ? 'VERIFIED' : 'SUSPECTED',
    });
    edges.push({
      from: 'water',
      to: 'primary',
      label: 'weakens sub-base & erodes asphalt',
      evidenceStatus: nearbyWater ? 'VERIFIED' : 'SUSPECTED',
    });
    if (priorFailedRepair) {
      edges.push({
        from: 'repair',
        to: 'primary',
        label: 'premature patch failure',
        evidenceStatus: 'VERIFIED',
      });
    }
    edges.push({
      from: 'primary',
      to: 'impact',
      label: 'triggers braking, slowdowns & hazard',
      evidenceStatus: 'SUSPECTED',
    });
  } else if (issue.type === 'Waterlogging' || issue.type === 'Drainage Blockage') {
    nodes.push({
      id: 'garbage',
      label: nearbyGarbage ? `Garbage Accumulation (${nearbyGarbage.id})` : 'Suspected Solid Waste / Silt Debris',
      category: 'ROOT_CAUSE',
      evidenceStatus: nearbyGarbage ? 'VERIFIED' : 'SUSPECTED',
      detail: nearbyGarbage
        ? `Co-located garbage accumulation report at ${nearbyGarbage.locationName}.`
        : 'Plastic waste and road silt frequently choke stormwater gratings.',
      linkedIssueId: nearbyGarbage?.id,
    });
    nodes.push({
      id: 'primary',
      label: `${issue.type} (${issue.id})`,
      category: 'PRIMARY_ISSUE',
      evidenceStatus: 'VERIFIED',
      detail: `${issue.severity} severity at ${issue.locationName}.`,
      linkedIssueId: issue.id,
    });
    nodes.push({
      id: 'road',
      label: nearbyRoad ? `Road Damage / Pothole (${nearbyRoad.id})` : 'Projected Road Surface Erosion',
      category: 'INTERMEDIATE',
      evidenceStatus: nearbyRoad ? 'VERIFIED' : 'SUSPECTED',
      detail: nearbyRoad
        ? `Existing adjacent ${nearbyRoad.type.toLowerCase()} record nearby.`
        : 'Prolonged water retention typically initiates cracking and pothole formation.',
      linkedIssueId: nearbyRoad?.id,
    });
    nodes.push({
      id: 'impact',
      label: 'Commute Stalling & Health Exposure',
      category: 'IMPACT',
      evidenceStatus: 'SUSPECTED',
      detail: 'Stagnant runoff can disrupt transit corridors and elevate waterborne/slip risks.',
    });

    edges.push({
      from: 'garbage',
      to: 'primary',
      label: 'chokes catch-pit / inlet flow',
      evidenceStatus: nearbyGarbage ? 'VERIFIED' : 'SUSPECTED',
    });
    edges.push({
      from: 'primary',
      to: 'road',
      label: 'accelerates asphalt stripping',
      evidenceStatus: nearbyRoad ? 'VERIFIED' : 'SUSPECTED',
    });
    edges.push({
      from: 'road',
      to: 'impact',
      label: 'compounds urban disruption',
      evidenceStatus: 'SUSPECTED',
    });
  } else {
    nodes.push({
      id: 'cause',
      label: issue.type === 'Broken Streetlight' ? 'Suspected Weather / Power Relay Fault' : 'Suspected Aging Infrastructure / Load',
      category: 'ROOT_CAUSE',
      evidenceStatus: 'SUSPECTED',
      detail: 'Requires field technician diagnostic confirmation before attributing root engineering cause.',
    });
    nodes.push({
      id: 'primary',
      label: `${issue.type} (${issue.id})`,
      category: 'PRIMARY_ISSUE',
      evidenceStatus: 'VERIFIED',
      detail: `${issue.severity} severity defect at ${issue.locationName}.`,
      linkedIssueId: issue.id,
    });
    nodes.push({
      id: 'impact',
      label: issue.type === 'Broken Streetlight' ? 'Nighttime Pedestrian Safety Risk' : 'Localized Service & Safety Impact',
      category: 'IMPACT',
      evidenceStatus: 'SUSPECTED',
      detail: `Affects ~${issue.affectedPeopleEstimate.toLocaleString()} nearby citizens/commuters.`,
    });
    edges.push({ from: 'cause', to: 'primary', label: 'may trigger fault', evidenceStatus: 'SUSPECTED' });
    edges.push({ from: 'primary', to: 'impact', label: 'creates civic hazard', evidenceStatus: 'SUSPECTED' });
  }

  const affectedNearbyLocations = Array.from(
    new Set([issue.locationName, ...nearbyIssues.slice(0, 3).map((i) => i.locationName)])
  );

  const preventiveIntervention =
    issue.type === 'Pothole' || issue.type === 'Damaged Road'
      ? 'Inspect and clear nearby stormwater inlets FIRST, then seal/compact the sub-base before resurfacing so the repair holds through rainfall.'
      : issue.type === 'Waterlogging' || issue.type === 'Drainage Blockage'
      ? 'Clear upstream litter/silt traps, install trash screens, and schedule pre-monsoon jetting along the linked road corridor.'
      : `Dispatch ${issue.department} field inspection to confirm the suspected root cause before finalizing corrective scope.`;

  return {
    issueId: issue.id,
    primaryIssue: `${issue.type} — ${issue.locationName}`,
    wardName: issue.wardName,
    locationName: issue.locationName,
    nodes,
    edges,
    affectedNearbyLocations,
    preventiveIntervention,
    disclaimer:
      'Nodes marked "SUSPECTED" are rule/data-assisted hypotheses, not confirmed civil engineering findings. "VERIFIED" reflects co-located database records.',
  };
}
