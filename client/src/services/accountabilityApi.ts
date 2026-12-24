import { getStoredToken } from './api';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

async function accFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = { ...((options.headers as Record<string, string>) || {}) };
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}/accountability${path}`, { ...options, headers });
  const json = await res.json().catch(() => ({ success: false, message: 'Unexpected server response' }));
  if (!res.ok) {
    throw new Error(json.message || `Request failed (${res.status})`);
  }
  return json as T;
}

// SLA
export const fetchSlaOverview = () => accFetch<{ success: boolean; data: any }>('/sla/overview').then((r) => r.data);
export const saveSlaPolicy = (payload: Record<string, unknown>) =>
  accFetch<{ success: boolean; data: any }>('/sla/policies', { method: 'POST', body: JSON.stringify(payload) }).then((r) => r.data);
export const deleteSlaPolicy = (id: string) =>
  accFetch<{ success: boolean }>(`/sla/policies/${id}`, { method: 'DELETE' });
export const triggerSlaEvaluation = () =>
  accFetch<{ success: boolean; data: any }>('/sla/evaluate', { method: 'POST' }).then((r) => r.data);

// Master Incidents & Duplicates
export const fetchDuplicateSuggestions = (minConfidence = 55) =>
  accFetch<{ success: boolean; count: number; data: any[] }>(`/duplicates/suggestions?minConfidence=${minConfidence}`);
export const rejectDuplicateCandidate = (sourceId: string, candidateId: string, reason: string) =>
  accFetch<{ success: boolean }>('/duplicates/reject', {
    method: 'POST',
    body: JSON.stringify({ sourceId, candidateId, reason }),
  });
export const fetchMasterIncidents = () =>
  accFetch<{ success: boolean; data: any[]; auditLogs: any[] }>('/master-incidents');
export const mergeMasterIncident = (payload: {
  complaintIds: string[];
  masterId?: string;
  title?: string;
  reason?: string;
  linkMethod?: 'AUTO_SUGGESTED' | 'MANUAL_MERGE';
}) => accFetch<{ success: boolean; data: any }>('/master-incidents', { method: 'POST', body: JSON.stringify(payload) }).then((r) => r.data);
export const unlinkComplaint = (masterId: string, complaintId: string, reason: string) =>
  accFetch<{ success: boolean; data: any }>(`/master-incidents/${masterId}/unlink/${complaintId}`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  }).then((r) => r.data);

// Contractor Performance
export const fetchContractorPerformance = () =>
  accFetch<{ success: boolean; data: any }>('/contractors/dashboard').then((r) => r.data);
export const updateContractorWeightsApi = (weights: Record<string, number>) =>
  accFetch<{ success: boolean; data: any }>('/contractors/weights', {
    method: 'PUT',
    body: JSON.stringify(weights),
  }).then((r) => r.data);
export const saveContractorProfileApi = (payload: Record<string, unknown>) =>
  accFetch<{ success: boolean; data: any }>('/contractors/profile', {
    method: 'POST',
    body: JSON.stringify(payload),
  }).then((r) => r.data);
export const submitContractorFeedbackApi = (payload: {
  contractorId: string;
  issueId: string;
  rating: number;
  comment: string;
}) => accFetch<{ success: boolean; data: any }>('/contractors/feedback', { method: 'POST', body: JSON.stringify(payload) }).then((r) => r.data);

// Verification Center
export const fetchVerificationQueue = (status = 'ALL') =>
  accFetch<{ success: boolean; data: any }>(`/verification/queue?status=${encodeURIComponent(status)}`).then((r) => r.data);
export const submitVerificationEvidence = (formData: FormData) =>
  accFetch<{ success: boolean; data: any }>('/verification/evidence', { method: 'POST', body: formData }).then((r) => r.data);
export const decideVerificationApi = (
  resultId: string,
  decision: 'VERIFIED' | 'REJECTED' | 'SUSPICIOUS_EVIDENCE' | 'MANUAL_REVIEW_REQUIRED',
  notes: string
) =>
  accFetch<{ success: boolean; data: any }>(`/verification/${resultId}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision, notes }),
  }).then((r) => r.data);
export const submitCitizenConfirmationApi = (payload: {
  issueId: string;
  confirmedResolved: boolean;
  requestReinspection?: boolean;
  rating?: number;
  comment?: string;
}) =>
  accFetch<{ success: boolean; data: any }>('/verification/citizen-confirm', {
    method: 'POST',
    body: JSON.stringify(payload),
  }).then((r) => r.data);
export const updateVerificationWeightsApi = (weights: Record<string, number>) =>
  accFetch<{ success: boolean; data: any }>('/verification/weights', {
    method: 'PUT',
    body: JSON.stringify(weights),
  }).then((r) => r.data);

// Impact Analytics
export const fetchImpactAnalytics = (params: Record<string, string>) => {
  const qs = new URLSearchParams(params).toString();
  return accFetch<{ success: boolean; data: any }>(`/impact/analytics?${qs}`).then((r) => r.data);
};
export const recordObservationApi = (payload: Record<string, unknown>) =>
  accFetch<{ success: boolean; data: any }>('/impact/observations', {
    method: 'POST',
    body: JSON.stringify(payload),
  }).then((r) => r.data);
