import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { login, register, getMe } from '../controllers/auth.controller.js';
import {
  addRootCauseTag,
  analyzeImage,
  assignContractor,
  checkDuplicates,
  createIssue,
  flagUnresolvedByCitizen,
  getAllIssues,
  getIssueById,
  removeRootCauseTag,
  reviewVerification,
  runAiRepairVerification,
  updateIssueStatus,
  uploadCompletionPhoto,
} from '../controllers/issue.controller.js';
import {
  convertSignalToIssue,
  createMaintenanceEvent,
  deleteMaintenanceEvent,
  getBudgets,
  getClusters,
  getContractors,
  getDashboardStats,
  getEmergencyRoutes,
  getMaintenanceCalendar,
  getNotifications,
  getPredictions,
  getPublicTransparencyStats,
  getRepeatFailures,
  getRootCause,
  getSeasonalForecast,
  getSignals,
  getWards,
  getWarranties,
  getWeatherState,
  getWorkOrders,
  markNotificationRead,
  resetDemoData,
  runCopilot,
  runEscalations,
  toggleMonsoonMode,
  updateBudgetRecord,
} from '../controllers/intelligence.controller.js';
import { authenticate, optionalAuth, requireRole } from '../middleware/auth.middleware.js';
import { createRateLimiter, verifyUploadedImage } from '../middleware/security.middleware.js';
import { UPLOADS_DIR, ensureServerDirs } from '../utils/paths.js';

const router = Router();

const authLimiter = createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'auth' });
const aiLimiter = createRateLimiter({ windowMs: 60_000, max: 15, keyPrefix: 'ai' });
const submitLimiter = createRateLimiter({ windowMs: 60_000, max: 25, keyPrefix: 'submit' });

ensureServerDirs();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext.toLowerCase()) ? ext : '.jpg';
    cb(null, `civicsense-${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) return cb(null, true);
    cb(new Error('Only image uploads are allowed.'));
  },
});

// Auth routes
router.post('/auth/login', authLimiter, login);
router.post('/auth/register', authLimiter, register);
router.get('/auth/me', authenticate, getMe);

// Public transparency & weather (no PII)
router.get('/public/stats', getPublicTransparencyStats);
router.get('/weather', getWeatherState);
router.get('/wards', getWards);

// Issues & AI reporting
router.get('/issues', optionalAuth, getAllIssues);
router.get('/issues/:id', optionalAuth, getIssueById);
router.post('/analyze', aiLimiter, optionalAuth, upload.single('image'), verifyUploadedImage, analyzeImage);
router.post('/issues/check-duplicates', optionalAuth, checkDuplicates);
router.post('/issues', submitLimiter, optionalAuth, createIssue);

// Issue lifecycle & RBAC-protected actions
router.patch('/issues/:id/status', authenticate, requireRole('AUTHORITY', 'CONTRACTOR'), updateIssueStatus);
router.post('/issues/:id/assign', authenticate, requireRole('AUTHORITY'), assignContractor);
router.post(
  '/issues/:id/completion-photo',
  authenticate,
  requireRole('AUTHORITY', 'CONTRACTOR'),
  upload.single('image'),
  verifyUploadedImage,
  uploadCompletionPhoto
);
router.post('/issues/:id/verify-ai', aiLimiter, authenticate, requireRole('AUTHORITY'), runAiRepairVerification);
router.post('/issues/:id/review', authenticate, requireRole('AUTHORITY'), reviewVerification);
router.post('/issues/:id/flag-unresolved', authenticate, requireRole('CITIZEN', 'AUTHORITY'), flagUnresolvedByCitizen);
router.post('/issues/:id/root-cause-tags', authenticate, requireRole('AUTHORITY'), addRootCauseTag);
router.delete('/issues/:id/root-cause-tags/:tagId', authenticate, requireRole('AUTHORITY'), removeRootCauseTag);

// Intelligence Layer
router.get('/dashboard/stats', getDashboardStats);
router.get('/intelligence/predictions', getPredictions);
router.get('/intelligence/seasonal-forecast', getSeasonalForecast);
router.get('/intelligence/clusters', getClusters);
router.get('/intelligence/repeat-failures', getRepeatFailures);
router.get('/intelligence/root-cause', getRootCause);
router.get('/intelligence/root-cause/:id', getRootCause);
router.get('/intelligence/emergency-routes', getEmergencyRoutes);

// Monsoon mode (Authority only)
router.post('/weather/monsoon-mode', authenticate, requireRole('AUTHORITY'), toggleMonsoonMode);

// Operations & Supporting Modules
router.get('/work-orders', authenticate, requireRole('AUTHORITY', 'CONTRACTOR'), getWorkOrders);
router.get('/contractors', getContractors);
router.get('/warranties', getWarranties);
router.get('/maintenance-calendar', getMaintenanceCalendar);
router.post('/maintenance-calendar', authenticate, requireRole('AUTHORITY'), createMaintenanceEvent);
router.delete('/maintenance-calendar/:id', authenticate, requireRole('AUTHORITY'), deleteMaintenanceEvent);
router.get('/budgets', getBudgets);
router.patch('/budgets/:id', authenticate, requireRole('AUTHORITY'), updateBudgetRecord);
router.get('/signals', getSignals);
router.post('/signals/:id/convert', authenticate, requireRole('AUTHORITY'), convertSignalToIssue);
router.get('/notifications', optionalAuth, getNotifications);
router.patch('/notifications/:id/read', authenticate, markNotificationRead);

// AI Copilot (Authority only)
router.post('/copilot/ask', aiLimiter, authenticate, requireRole('AUTHORITY'), runCopilot);

// Escalation sweep & Reset demo database (Authority only)
router.post('/admin/run-escalations', authenticate, requireRole('AUTHORITY'), runEscalations);
router.post('/admin/demo/reset', authenticate, requireRole('AUTHORITY'), resetDemoData);

export default router;
