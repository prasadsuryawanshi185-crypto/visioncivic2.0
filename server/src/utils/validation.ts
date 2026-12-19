import { IssueSeverity, IssueStatus, IssueType } from '../types/index.js';

export const VALID_ISSUE_TYPES: IssueType[] = [
  'Pothole',
  'Damaged Road',
  'Garbage Accumulation',
  'Waterlogging',
  'Drainage Blockage',
  'Broken Streetlight',
  'Water Leakage',
  'Damaged Footpath',
  'Other',
];

export const VALID_SEVERITIES: IssueSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export const VALID_STATUSES: IssueStatus[] = [
  'REPORTED',
  'UNDER_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'RESOLVED',
  'VERIFIED',
  'REOPENED',
];

export function isValidEmail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function isValidCoord(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) return null;
  return { lat: nLat, lng: nLng };
}

export function isValidIssueType(value: unknown): value is IssueType {
  return typeof value === 'string' && VALID_ISSUE_TYPES.includes(value as IssueType);
}

export function isValidSeverity(value: unknown): value is IssueSeverity {
  return typeof value === 'string' && VALID_SEVERITIES.includes(value.toUpperCase() as IssueSeverity);
}

export function isValidStatus(value: unknown): value is IssueStatus {
  return typeof value === 'string' && VALID_STATUSES.includes(value.toUpperCase() as IssueStatus);
}

export function cleanText(value: unknown, fallback = '', maxLen = 1000): string {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLen) || fallback;
}
