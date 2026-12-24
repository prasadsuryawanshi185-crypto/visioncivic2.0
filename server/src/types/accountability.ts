export type VerificationStatus =
  | 'PENDING_VERIFICATION'
  | 'VERIFIED'
  | 'REJECTED'
  | 'SUSPICIOUS_EVIDENCE'
  | 'MANUAL_REVIEW_REQUIRED';

export type DataProvenance = 'VERIFIED_REAL' | 'ESTIMATED' | 'SIMULATED' | 'MISSING';

export interface SlaPolicy {
  id: string;
  category: string; // IssueType or '*'
  severity: string; // IssueSeverity or '*'
  department: string; // Department name or '*'
  isEmergency: boolean;
  resolutionHours: number;
  acceptHours: number;
  inactivityHours: number;
  warningPercent: number; // e.g., 25 => warn when <=25% time remains
  l1AfterHours: number;
  l2AfterHours: number;
  l3AfterHours: number;
  updatedBy: string;
  updatedAt: string;
}

export interface SlaMonitorState {
  issueId: string;
  policyId: string;
  assignedAt: string;
  acceptedAt: string | null;
  lastProgressAt: string;
  deadlineAt: string;
  currentLevel: number; // 0-3
  state: 'ON_TRACK' | 'AT_RISK' | 'OVERDUE' | 'INACTIVE' | 'UNACCEPTED' | 'COMPLETED';
  remainingMinutes: number;
  elapsedPercent: number;
  updatedAt: string;
}

export interface EscalationEvent {
  id: string;
  issueId: string;
  fromLevel: number;
  toLevel: number;
  reasonCode: 'UNACCEPTED' | 'INACTIVITY' | 'APPROACHING_DEADLINE' | 'OVERDUE' | 'HIGH_RISK_CRITICAL';
  reasonMessage: string;
  targetRole: string;
  triggeredBy: string;
  emailSent: boolean;
  emailStatus: string;
  createdAt: string;
}

export interface MasterIncident {
  id: string;
  title: string;
  category: string;
  wardId: string;
  wardName: string;
  department: string;
  centerLat: number;
  centerLng: number;
  status: string;
  combinedPriority: number;
  uniqueAffectedCitizens: number;
  totalLinkedReports: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface MasterIncidentLink {
  id: string;
  masterId: string;
  complaintId: string;
  similarityScore: number;
  linkMethod: 'AUTO_SUGGESTED' | 'MANUAL_MERGE';
  status: 'ACTIVE' | 'UNLINKED';
  linkedBy: string;
  linkedAt: string;
  unlinkedAt: string | null;
}

export interface MergeAuditLog {
  id: string;
  masterId: string;
  complaintId: string | null;
  action: 'MASTER_CREATED' | 'REPORT_LINKED' | 'REPORT_UNLINKED' | 'CANDIDATE_REJECTED';
  reason: string;
  actor: string;
  createdAt: string;
}

export interface ContractorWeights {
  repairQuality: number;
  repeatFailure: number;
  citizenFeedback: number;
  timelyCompletion: number;
  verificationCompliance: number;
  updatedBy: string;
  updatedAt: string;
}

export interface VerificationWeights {
  visualImprovement: number;
  locationConsistency: number;
  timestampValidity: number;
  evidenceCompleteness: number;
  citizenConfirmation: number;
  updatedBy: string;
  updatedAt: string;
}

export interface RepairEvidenceRecord {
  id: string;
  issueId: string;
  contractorId: string;
  submittedBy: string;
  beforeImageUrl: string;
  afterImageUrl: string;
  claimedLat: number | null;
  claimedLng: number | null;
  claimedCaptureAt: string | null;
  serverSubmittedAt: string;
  repairDescription: string;
  completionDetails: string;
  fileIntegrityOk: boolean;
}

export interface VerificationCheckItem {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  status: 'PASS' | 'WARN' | 'FAIL' | 'UNAVAILABLE';
  reason: string;
}

export interface VerificationResultRecord {
  id: string;
  evidenceId: string;
  issueId: string;
  status: VerificationStatus;
  confidenceScore: number;
  aiUsed: boolean;
  aiProvider: string;
  aiVerdict: string;
  aiExplanation: string;
  checks: VerificationCheckItem[];
  caveat: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  decisionNotes: string | null;
  createdAt: string;
}

export interface InfrastructureObservation {
  id: string;
  wardId: string;
  department: string;
  category: string;
  issueId: string | null;
  phase: 'BEFORE' | 'AFTER' | 'PERIODIC';
  metricName: string;
  metricValue: number;
  unit: string;
  provenance: DataProvenance;
  notes: string;
  observedAt: string;
  recordedBy: string;
}
