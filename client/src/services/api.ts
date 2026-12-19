import {
  AIAnalysisResult,
  BudgetRecord,
  ContractorScorecard,
  CopilotResponse,
  CriticalFacility,
  DashboardStats,
  DuplicateCandidate,
  EmergencyObstructionAlert,
  GeospatialCluster,
  Issue,
  IssueType,
  MaintenanceEvent,
  NotificationItem,
  PredictionItem,
  PublicUser,
  RepairRecord,
  RepairWarranty,
  RootCauseGraph,
  SeasonalForecastResponse,
  SignalPrototype,
  WardHealthSummary,
  WeatherScenario,
  WeatherState,
  WorkOrder,
} from '../types';

const API_BASE = import.meta.env.VITE_API_URL || '/api';
const TOKEN_KEY = 'civicsense_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = { ...(options.headers as Record<string, string> || {}) };
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const json = await res.json().catch(() => ({ success: false, message: 'Unexpected server response' }));
  if (!res.ok) {
    throw new Error(json.message || `Request failed (${res.status})`);
  }
  return json as T;
}

// Auth
export async function loginRequest(email: string, password: string) {
  const json = await apiFetch<{ data: { token: string; user: PublicUser } }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return json.data;
}

export async function registerRequest(name: string, email: string, password: string, wardId?: string) {
  const json = await apiFetch<{ data: { token: string; user: PublicUser } }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name, email, password, wardId }),
  });
  return json.data;
}

export async function fetchMe() {
  const json = await apiFetch<{ data: PublicUser }>('/auth/me');
  return json.data;
}

// Issues
export async function fetchIssues(params?: {
  type?: string;
  severity?: string;
  status?: string;
  wardId?: string;
  mine?: boolean;
  repeatOnly?: boolean;
  search?: string;
}): Promise<Issue[]> {
  const q = new URLSearchParams();
  if (params?.type && params.type !== 'ALL') q.set('type', params.type);
  if (params?.severity && params.severity !== 'ALL') q.set('severity', params.severity);
  if (params?.status && params.status !== 'ALL') q.set('status', params.status);
  if (params?.wardId && params.wardId !== 'ALL') q.set('wardId', params.wardId);
  if (params?.mine) q.set('mine', 'true');
  if (params?.repeatOnly) q.set('repeatOnly', 'true');
  if (params?.search) q.set('search', params.search);
  const qs = q.toString();
  const json = await apiFetch<{ data: Issue[] }>(`/issues${qs ? `?${qs}` : ''}`);
  return json.data;
}

export async function fetchIssueById(id: string): Promise<Issue> {
  const json = await apiFetch<{ data: Issue }>(`/issues/${id}`);
  return json.data;
}

export async function analyzeImageFile(file?: File, hint?: string, imageUrl?: string): Promise<AIAnalysisResult> {
  const formData = new FormData();
  if (file) formData.append('image', file);
  if (hint) formData.append('hint', hint);
  if (!file && imageUrl) formData.append('imageUrl', imageUrl);
  const json = await apiFetch<{ data: AIAnalysisResult }>('/analyze', {
    method: 'POST',
    body: formData,
  });
  return json.data;
}

export async function checkDuplicates(payload: {
  type: IssueType;
  latitude: number;
  longitude: number;
  description: string;
}): Promise<DuplicateCandidate[]> {
  const json = await apiFetch<{ data: DuplicateCandidate[] }>('/issues/check-duplicates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return json.data;
}

export async function submitIssueReport(payload: Record<string, unknown>) {
  return apiFetch<{ data: Issue; merged?: boolean; message: string; duplicateSuggestions?: DuplicateCandidate[] }>(
    '/issues',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function updateIssueStatus(id: string, status: string, note?: string): Promise<Issue> {
  const json = await apiFetch<{ data: Issue }>(`/issues/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, note }),
  });
  return json.data;
}

export async function assignContractor(
  id: string,
  contractorId: string,
  estimatedCostInr?: number,
  notes?: string
) {
  const json = await apiFetch<{ data: { issue: Issue; workOrder: WorkOrder } }>(`/issues/${id}/assign`, {
    method: 'POST',
    body: JSON.stringify({ contractorId, estimatedCostInr, notes }),
  });
  return json.data;
}

export async function uploadCompletionPhoto(
  id: string,
  file: File | null,
  notes: string,
  afterImageUrl?: string
): Promise<Issue> {
  const form = new FormData();
  if (file) form.append('image', file);
  form.append('notes', notes);
  if (afterImageUrl) form.append('afterImageUrl', afterImageUrl);
  const json = await apiFetch<{ data: Issue }>(`/issues/${id}/completion-photo`, {
    method: 'POST',
    body: form,
  });
  return json.data;
}

export async function runAiVerification(id: string): Promise<Issue> {
  const json = await apiFetch<{ data: Issue }>(`/issues/${id}/verify-ai`, { method: 'POST' });
  return json.data;
}

export async function submitHumanReview(
  id: string,
  decision: 'APPROVE' | 'REOPEN',
  notes: string,
  warrantyMonths = 12
): Promise<Issue> {
  const json = await apiFetch<{ data: Issue }>(`/issues/${id}/review`, {
    method: 'POST',
    body: JSON.stringify({ decision, notes, warrantyMonths }),
  });
  return json.data;
}

export async function flagUnresolved(id: string, reason: string): Promise<Issue> {
  const json = await apiFetch<{ data: Issue }>(`/issues/${id}/flag-unresolved`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  return json.data;
}

// Intelligence & Smart City
export async function fetchDashboardStats(): Promise<DashboardStats> {
  const json = await apiFetch<{ data: DashboardStats }>('/dashboard/stats');
  return json.data;
}

export async function fetchPublicStats() {
  const json = await apiFetch<{
    data: {
      stats: DashboardStats;
      wards: WardHealthSummary[];
      contractors: ContractorScorecard[];
      budgets: BudgetRecord[];
      publicIssues: Array<{
        id: string;
        type: IssueType;
        wardName: string;
        locationName: string;
        latitude: number;
        longitude: number;
        severity: string;
        priorityScore: number;
        status: string;
        reports: number;
        department: string;
        createdAt: string;
      }>;
      weather: WeatherState;
      privacyNote: string;
    };
  }>('/public/stats');
  return json.data;
}

export async function fetchWards(): Promise<WardHealthSummary[]> {
  const json = await apiFetch<{ data: WardHealthSummary[] }>('/wards');
  return json.data;
}

export async function fetchPredictions(): Promise<{ data: PredictionItem[]; disclaimer: string }> {
  return apiFetch<{ data: PredictionItem[]; disclaimer: string }>('/intelligence/predictions');
}

export async function fetchClusters(radiusMeters = 450): Promise<{
  radiusMeters: number;
  clusterCount: number;
  totalDuplicateWorkOrdersAvoided: number;
  data: GeospatialCluster[];
}> {
  return apiFetch(`/intelligence/clusters?radiusMeters=${radiusMeters}`);
}

export async function fetchSeasonalForecast(wardId = 'ALL'): Promise<SeasonalForecastResponse> {
  const json = await apiFetch<{ data: SeasonalForecastResponse }>(
    `/intelligence/seasonal-forecast?wardId=${encodeURIComponent(wardId)}`
  );
  return json.data;
}

export async function addRootCauseTag(
  id: string,
  tag: string,
  evidenceStatus: 'VERIFIED' | 'SUSPECTED',
  notes?: string
): Promise<Issue> {
  const json = await apiFetch<{ data: Issue }>(`/issues/${id}/root-cause-tags`, {
    method: 'POST',
    body: JSON.stringify({ tag, evidenceStatus, notes }),
  });
  return json.data;
}

export async function removeRootCauseTag(id: string, tagId: string): Promise<Issue> {
  const json = await apiFetch<{ data: Issue }>(`/issues/${id}/root-cause-tags/${tagId}`, {
    method: 'DELETE',
  });
  return json.data;
}

export async function fetchRepeatFailures(): Promise<{ data: Issue[]; repairHistory: RepairRecord[] }> {
  return apiFetch<{ data: Issue[]; repairHistory: RepairRecord[] }>('/intelligence/repeat-failures');
}

export async function fetchRootCause(id?: string): Promise<RootCauseGraph | RootCauseGraph[]> {
  const json = await apiFetch<{ data: RootCauseGraph | RootCauseGraph[] }>(
    id ? `/intelligence/root-cause/${id}` : '/intelligence/root-cause'
  );
  return json.data;
}

export async function fetchWeather(): Promise<WeatherState> {
  const json = await apiFetch<{ data: WeatherState }>('/weather');
  return json.data;
}

export async function toggleMonsoonMode(monsoonMode: boolean, scenario?: WeatherScenario): Promise<WeatherState> {
  const json = await apiFetch<{ data: WeatherState }>('/weather/monsoon-mode', {
    method: 'POST',
    body: JSON.stringify({ monsoonMode, scenario }),
  });
  return json.data;
}

export async function fetchEmergencyRoutes(): Promise<{
  facilities: CriticalFacility[];
  alerts: EmergencyObstructionAlert[];
  note: string;
}> {
  return apiFetch('/intelligence/emergency-routes');
}

export async function fetchWorkOrders(): Promise<WorkOrder[]> {
  const json = await apiFetch<{ data: WorkOrder[] }>('/work-orders');
  return json.data;
}

export async function fetchContractors(): Promise<ContractorScorecard[]> {
  const json = await apiFetch<{ data: ContractorScorecard[] }>('/contractors');
  return json.data;
}

export async function fetchWarranties(): Promise<RepairWarranty[]> {
  const json = await apiFetch<{ data: RepairWarranty[] }>('/warranties');
  return json.data;
}

export async function fetchMaintenanceCalendar(): Promise<MaintenanceEvent[]> {
  const json = await apiFetch<{ data: MaintenanceEvent[] }>('/maintenance-calendar');
  return json.data;
}

export async function createMaintenanceEvent(payload: {
  title: string;
  wardId: string;
  date?: string;
  type?: MaintenanceEvent['type'];
  department?: string;
  priority?: string;
  notes?: string;
}): Promise<MaintenanceEvent> {
  const json = await apiFetch<{ data: MaintenanceEvent }>('/maintenance-calendar', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return json.data;
}

export async function deleteMaintenanceEvent(id: string): Promise<void> {
  await apiFetch(`/maintenance-calendar/${id}`, { method: 'DELETE' });
}

export async function fetchBudgets(): Promise<BudgetRecord[]> {
  const json = await apiFetch<{ data: BudgetRecord[] }>('/budgets');
  return json.data;
}

export async function updateBudgetRecord(
  id: string,
  payload: { allocatedInr?: number; utilizedInr?: number; status?: BudgetRecord['status'] }
): Promise<BudgetRecord> {
  const json = await apiFetch<{ data: BudgetRecord }>(`/budgets/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return json.data;
}

export async function fetchSignals(): Promise<{ data: SignalPrototype[]; note: string }> {
  return apiFetch('/signals');
}

export async function convertSignalToIssue(id: string): Promise<{ data: Issue; alreadyLinked?: boolean }> {
  return apiFetch(`/signals/${id}/convert`, { method: 'POST' });
}

export async function fetchNotifications(): Promise<NotificationItem[]> {
  const json = await apiFetch<{ data: NotificationItem[] }>('/notifications');
  return json.data;
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiFetch(`/notifications/${id}/read`, { method: 'PATCH' });
}

export async function askCopilot(question: string): Promise<CopilotResponse> {
  const json = await apiFetch<{ data: CopilotResponse }>('/copilot/ask', {
    method: 'POST',
    body: JSON.stringify({ question }),
  });
  return json.data;
}

export async function runSlaEscalations() {
  return apiFetch<{ escalatedCount: number; escalatedIds: string[]; message: string }>(
    '/admin/run-escalations',
    { method: 'POST' }
  );
}

export async function resetDemoDatabase() {
  return apiFetch<{ message: string; issueCount: number }>('/admin/demo/reset', { method: 'POST' });
}
