export type UserRole = 'CITIZEN' | 'AUTHORITY' | 'CONTRACTOR' | 'PUBLIC';

export type IssueType =
  | 'Pothole'
  | 'Damaged Road'
  | 'Garbage Accumulation'
  | 'Waterlogging'
  | 'Drainage Blockage'
  | 'Broken Streetlight'
  | 'Water Leakage'
  | 'Damaged Footpath'
  | 'Other';

export type IssueSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type IssueStatus =
  | 'REPORTED'
  | 'UNDER_REVIEW'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'VERIFIED'
  | 'REOPENED';

export type PriorityLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type WeatherScenario = 'NORMAL' | 'LIGHT_RAIN' | 'HEAVY_RAIN' | 'MONSOON_ALERT';

export interface User {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  passwordSalt: string;
  role: Exclude<UserRole, 'PUBLIC'>;
  wardId?: string;
  contractorId?: string;
  department?: string;
  civicPoints: number;
  createdAt: string;
  isDemoData?: boolean;
}

export type PublicUser = Omit<User, 'passwordHash' | 'passwordSalt'>;

export interface Ward {
  id: string;
  number: number;
  name: string;
  zone: string;
  centerLat: number;
  centerLng: number;
  population: number;
  drainageVulnerability: number; // 0-100 baseline susceptibility
  roadDensity: 'LOW' | 'MEDIUM' | 'HIGH' | 'VERY_HIGH';
  historicalTrend: { month: string; healthScore: number }[];
  isDemoData: boolean;
}

export interface WardHealthSummary {
  ward: Ward;
  healthScore: number;
  healthCategory: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR' | 'CRITICAL';
  totalIssues: number;
  criticalUnresolved: number;
  pendingCount: number;
  inProgressCount: number;
  resolvedCount: number;
  repeatFailures: number;
  riskScore: number;
  avgResolutionDays: number;
  majorProblems: string[];
  rank: number;
}

export interface CriticalFacility {
  id: string;
  name: string;
  type: 'HOSPITAL' | 'FIRE_STATION' | 'EMERGENCY_HUB' | 'SCHOOL' | 'TRANSIT_CORRIDOR';
  wardId: string;
  latitude: number;
  longitude: number;
  corridorName: string;
  importanceWeight: number; // 1-10
  isDemoData: boolean;
}

export interface PriorityFactorBreakdown {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  reason: string;
}

export interface PriorityCalculationResult {
  priorityScore: number;
  priorityLevel: PriorityLevel;
  breakdown: PriorityFactorBreakdown[];
  explanation: string;
  recommendedAction: string;
}

export interface CitizenSubmission {
  id: string;
  reporterId?: string;
  reporterLabel: string; // Anonymized for public views
  reporterEmail?: string; // Never exposed to public
  description: string;
  image?: string;
  latitude: number;
  longitude: number;
  submittedAt: string;
  source: 'CITIZEN_PORTAL' | 'VOICE_PROTOTYPE' | 'OFFLINE_SYNC' | 'DEMO_SEED';
}

export interface IssueTimelineEvent {
  id: string;
  date: string;
  timestamp: string;
  label: string;
  description: string;
  actor?: string;
  type: 'report' | 'ai' | 'duplicate' | 'assignment' | 'repair' | 'verification' | 'escalation' | 'citizen_feedback';
}

export interface RepairVerification {
  aiComparedAt?: string;
  aiVerdict: 'PENDING' | 'LIKELY_RESOLVED' | 'PARTIALLY_RESOLVED' | 'ISSUE_STILL_VISIBLE' | 'INCONCLUSIVE';
  aiConfidence?: number | null;
  aiExplanation?: string;
  aiProvider?: string;
  isDemoMode?: boolean;
  humanStatus: 'AWAITING_AI' | 'AWAITING_HUMAN_REVIEW' | 'APPROVED' | 'REJECTED_REOPENED';
  reviewedBy?: string;
  reviewedAt?: string;
  humanNotes?: string;
}

export interface RepairWarranty {
  id: string;
  issueId: string;
  contractorId: string;
  contractorName: string;
  repairedAt: string;
  warrantyMonths: number;
  expiresAt: string;
  status: 'ACTIVE' | 'EXPIRED' | 'CLAIMED_FAILURE';
  notes: string;
}

export interface RepairRecord {
  id: string;
  issueId?: string;
  wardId: string;
  roadSegment: string;
  latitude: number;
  longitude: number;
  category: IssueType;
  contractorId: string;
  contractorName: string;
  repairedAt: string;
  costEstimateInr: number;
  warrantyMonths: number;
  qualityOutcome: 'HELD' | 'FAILED_AGAIN';
  notes: string;
  isDemoData: boolean;
}

export interface Issue {
  id: string;
  type: IssueType;
  latitude: number;
  longitude: number;
  locationName: string;
  roadSegment: string;
  wardId: string;
  wardName: string;
  zone: string;
  severity: IssueSeverity;
  confidence: number;
  aiDetectedType?: IssueType;
  aiUserCorrected?: boolean;
  aiIsDemoMode?: boolean;
  aiProvider?: string;
  priorityScore: number;
  priorityLevel: PriorityLevel;
  priorityBreakdown: PriorityFactorBreakdown[];
  priorityExplanation: string;
  recommendedAction: string;
  status: IssueStatus;
  reports: number;
  citizenReports: CitizenSubmission[];
  ageInDays: number;
  affectedPeopleEstimate: number;
  roadImportance: 'LOW' | 'MEDIUM' | 'HIGH' | 'ARTERIAL';
  department: string;
  description: string;
  riskFactors: string[];
  image: string;
  afterImage?: string;
  completionNotes?: string;
  completionUploadedAt?: string;
  workOrderId?: string;
  assignedContractorId?: string;
  assignedContractorName?: string;
  slaHours: number;
  escalationLevel: number; // 0 = normal, 1 = L1 warning, 2 = L2 overdue, 3 = critical commissioner escalation
  verification: RepairVerification;
  repeatFailureInfo?: RepeatFailureSummary;
  rootCauseTags?: RootCauseTag[];
  warrantyId?: string;
  clientDraftId?: string;
  createdByUserId?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  verifiedAt?: string;
  timeline: IssueTimelineEvent[];
  isDemoData: boolean;
}

export interface RepeatFailureSummary {
  isRepeatFailure: boolean;
  repeatCount: number;
  previousRepairIds: string[];
  previousIssueIds: string[];
  lastRepairedAt?: string;
  avgDaysBetweenFailures?: number;
  warningMessage?: string;
  recommendedInspection?: string;
}

export interface DuplicateCandidate {
  issueId: string;
  type: IssueType;
  locationName: string;
  wardName: string;
  status: IssueStatus;
  distanceMeters: number;
  textSimilarity: number;
  matchScore: number; // 0-100
  reportsCount: number;
  workOrderId?: string;
  reason: string;
}

export interface WorkOrder {
  id: string;
  issueId: string;
  wardId: string;
  title: string;
  department: string;
  contractorId: string;
  contractorName: string;
  priorityScore: number;
  status: 'OPEN' | 'IN_PROGRESS' | 'AWAITING_VERIFICATION' | 'COMPLETED' | 'REOPENED';
  slaDueAt: string;
  createdAt: string;
  updatedAt: string;
  estimatedCostInr: number;
  linkedReportsCount: number;
  notes: string;
  isDemoData: boolean;
}

export interface Contractor {
  id: string;
  name: string;
  specialization: string[];
  zoneCoverage: string[];
  contactEmail: string;
  activeCrewCount: number;
  baselineRating: number;
  isDemoData: boolean;
}

export interface ContractorScorecard extends Contractor {
  totalAssigned: number;
  completedVerified: number;
  pendingCount: number;
  reopenedCount: number;
  avgCompletionHours: number;
  onTimeRate: number;
  warrantyFailureCount: number;
  computedScore: number; // 0-100
}

export interface PredictionItem {
  id: string;
  wardId: string;
  wardName: string;
  locationName: string;
  infrastructureType: IssueType;
  riskScore: number; // 0-100
  riskCategory: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
  contributingFactors: string[];
  expectedRiskPeriod: string;
  explanation: string;
  preventiveRecommendation: string;
  relatedIssueIds: string[];
  latitude: number;
  longitude: number;
  confidenceIndicator: 'LOW_DATA' | 'MODERATE_DATA' | 'HIGH_HISTORY';
  supportingRecordsCount: number;
  isPrototypeEstimate: true;
  methodologyNote: string;
}

export interface RootCauseTag {
  id: string;
  tag: string;
  evidenceStatus: 'VERIFIED' | 'SUSPECTED';
  notes?: string;
  taggedBy: string;
  taggedAt: string;
}

export interface GeospatialCluster {
  clusterId: string;
  wardName: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  issueIds: string[];
  primaryIssueId: string;
  primaryType: IssueType;
  maxSeverity: IssueSeverity;
  totalIncidents: number;
  totalCitizenReports: number;
  duplicateWorkOrdersAvoided: number;
  explanation: string;
}

export interface SeasonalForecastPoint {
  season: 'Winter (Dry)' | 'Pre-Monsoon' | 'Monsoon Peak' | 'Post-Monsoon';
  months: string;
  potholeRisk: number;
  waterloggingRisk: number;
  drainageRisk: number;
  utilityRisk: number;
  overallIndex: number;
  keyDriver: string;
}

export interface SeasonalForecastResponse {
  wardId: string;
  wardName: string;
  points: SeasonalForecastPoint[];
  recommendations: string[];
  isPrototypeEstimate: true;
  confidenceIndicator: 'LOW' | 'MODERATE' | 'HEURISTIC_ONLY';
  methodologyNote: string;
}

export interface RootCauseNode {
  id: string;
  label: string;
  category: 'ROOT_CAUSE' | 'INTERMEDIATE' | 'PRIMARY_ISSUE' | 'IMPACT';
  evidenceStatus: 'VERIFIED' | 'SUSPECTED';
  detail: string;
  linkedIssueId?: string;
}

export interface RootCauseEdge {
  from: string;
  to: string;
  label: string;
  evidenceStatus: 'VERIFIED' | 'SUSPECTED';
}

export interface RootCauseGraph {
  issueId: string;
  primaryIssue: string;
  wardName: string;
  locationName: string;
  nodes: RootCauseNode[];
  edges: RootCauseEdge[];
  affectedNearbyLocations: string[];
  preventiveIntervention: string;
  disclaimer: string;
}

export interface WeatherState {
  monsoonMode: boolean;
  scenario: WeatherScenario;
  rainfallMmPerHour: number;
  humidityPercent: number;
  forecastSummary: string;
  advisory: string;
  updatedAt: string;
  updatedBy: string;
  isDemoScenario: true;
  recommendations: string[];
}

export interface EmergencyObstructionAlert {
  id: string;
  facilityId: string;
  facilityName: string;
  facilityType: CriticalFacility['type'];
  issueId: string;
  issueType: IssueType;
  issueSeverity: IssueSeverity;
  issueStatus: IssueStatus;
  locationName: string;
  distanceMeters: number;
  potentialImpact: string;
  recommendedAction: string;
  routingNote: string;
  latitude: number;
  longitude: number;
  facilityLat: number;
  facilityLng: number;
}

export interface NotificationItem {
  id: string;
  userId?: string; // undefined = broadcast for role
  targetRole: UserRole | 'ALL';
  title: string;
  message: string;
  type: 'STATUS' | 'ESCALATION' | 'MONSOON' | 'VERIFICATION' | 'CIVIC_POINTS' | 'ASSIGNMENT' | 'REPEAT_FAILURE';
  issueId?: string;
  read: boolean;
  createdAt: string;
}

export interface BudgetRecord {
  id: string;
  wardId: string;
  wardName: string;
  department: string;
  fiscalYear: string;
  allocatedInr: number;
  utilizedInr: number;
  verifiedRepairsCount: number;
  status: 'DEMO_ESTIMATE' | 'VERIFIED_RECORD';
}

export interface SignalPrototype {
  id: string;
  source: 'VEHICLE_CAMERA' | 'SOCIAL_MEDIA' | 'LOCAL_NEWS';
  title: string;
  excerpt: string;
  wardId: string;
  wardName: string;
  detectedCategory: IssueType;
  confidenceLabel: string;
  timestamp: string;
  linkedIssueId?: string;
  isSimulated: true;
}

export interface MaintenanceEvent {
  id: string;
  title: string;
  wardId: string;
  wardName: string;
  date: string;
  type: 'PREVENTIVE' | 'SCHEDULED_REPAIR' | 'MONSOON_PREP' | 'WARRANTY_INSPECTION';
  department: string;
  priority: IssueSeverity;
  linkedIssueId?: string;
  notes: string;
  isAutoSuggested: boolean;
}

export interface AIAnalysisResult {
  issueType: IssueType;
  confidence: number;
  severity: IssueSeverity;
  description: string;
  department: string;
  recommendedAction: string;
  riskFactors: string[];
  riskScore: number;
  isDemoMode: boolean;
  fallbackReason?: 'NO_API_KEY' | 'QUOTA_EXCEEDED' | 'TIMEOUT' | 'INVALID_RESPONSE' | 'NETWORK_ERROR' | 'REMOTE_IMAGE_PAIR';
  provider: string;
  imageUrl?: string;
}

export interface DashboardStats {
  totalIncidents: number;
  totalCitizenReports: number;
  criticalIssues: number;
  pendingIssues: number;
  assignedOrInProgressIssues: number;
  resolvedIssues: number;
  verifiedIssues: number;
  reopenedIssues: number;
  repeatFailuresCount: number;
  duplicateReportsMerged: number;
  overdueWorkOrders: number;
  avgResolutionDays: number;
  activeMonsoonMode: boolean;
  weatherScenario: WeatherScenario;
  infrastructureHealth: {
    overall: number;
    roads: number;
    drainage: number;
    streetlights: number;
    waterManagement: number;
    sanitation: number;
    mostAffectedWard: {
      id: string;
      name: string;
      healthScore: number;
      criticalCount: number;
    } | null;
  };
  analytics: {
    byCategory: { name: string; count: number }[];
    bySeverity: { name: string; count: number; color: string }[];
    byStatus: { name: string; count: number }[];
    resolutionTrend: { month: string; reported: number; resolved: number }[];
    wardComparison: { ward: string; healthScore: number; pending: number; critical: number }[];
  };
  dataLabel: string;
}

export interface DatabaseSchema {
  users: User[];
  wards: Ward[];
  criticalFacilities: CriticalFacility[];
  contractors: Contractor[];
  issues: Issue[];
  workOrders: WorkOrder[];
  repairRecords: RepairRecord[];
  warranties: RepairWarranty[];
  notifications: NotificationItem[];
  weatherState: WeatherState;
  budgetRecords: BudgetRecord[];
  signals: SignalPrototype[];
  maintenanceCalendar: MaintenanceEvent[];
  lastResetAt: string;
}
