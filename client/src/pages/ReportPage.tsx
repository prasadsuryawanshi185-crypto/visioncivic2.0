import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Cpu,
  GitMerge,
  MapPin,
  Mic,
  MicOff,
  Navigation,
  WifiOff,
  Upload,
} from 'lucide-react';
import {
  AIAnalysisResult,
  ALL_ISSUE_TYPES,
  DuplicateCandidate,
  IssueSeverity,
  IssueType,
} from '../types';
import { analyzeImageFile, checkDuplicates, submitIssueReport } from '../services/api';
import { MapComponent } from '../components/MapComponent';
import { SeverityBadge } from '../components/StatusBadge';

const DRAFT_KEY = 'civicsense_offline_drafts';

const SAMPLE_PHOTOS = [
  {
    label: 'Pothole (Hospital Rd)',
    url: 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=800&q=80',
    hint: 'pothole',
    location: 'MG Road Junction near City General Hospital',
    lat: 12.9716,
    lng: 77.5946,
  },
  {
    label: 'Drainage Blockage',
    url: 'https://images.unsplash.com/photo-1541888946425-d0fbb186a5b7?auto=format&fit=crop&w=800&q=80',
    hint: 'drainage',
    location: 'Shivajinagar Main Commercial Drain',
    lat: 12.9854,
    lng: 77.6056,
  },
  {
    label: 'Waterlogging',
    url: 'https://images.unsplash.com/photo-1515694346937-94d85e41e6f0?auto=format&fit=crop&w=800&q=80',
    hint: 'waterlogging',
    location: 'Bellandur Flyover Underpass',
    lat: 12.9279,
    lng: 77.6811,
  },
];

export const ReportPage: React.FC = () => {
  const navigate = useNavigate();

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [serverImageUrl, setServerImageUrl] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [aiResult, setAiResult] = useState<AIAnalysisResult | null>(null);

  // Editable fields (user can correct AI classification!)
  const [issueType, setIssueType] = useState<IssueType>('Pothole');
  const [severity, setSeverity] = useState<IssueSeverity>('HIGH');
  const [department, setDepartment] = useState('Public Works Department (PWD)');
  const [description, setDescription] = useState('');
  const [locationName, setLocationName] = useState('MG Road Junction near City General Hospital');
  const [lat, setLat] = useState(12.9716);
  const [lng, setLng] = useState(77.5946);
  const [roadImportance, setRoadImportance] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'ARTERIAL'>('ARTERIAL');
  const [source, setSource] = useState<'CITIZEN_PORTAL' | 'VOICE_PROTOTYPE'>('CITIZEN_PORTAL');

  const [duplicates, setDuplicates] = useState<DuplicateCandidate[]>([]);
  const [listening, setListening] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{ id: string; merged: boolean; message: string; score: number } | null>(null);
  const [offlineDraftCount, setOfflineDraftCount] = useState(0);

  const [voiceLang, setVoiceLang] = useState<'en-IN' | 'hi-IN' | 'mr-IN'>('en-IN');
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [drafts, setDrafts] = useState<
    Array<{
      clientDraftId: string;
      type: IssueType;
      severity: IssueSeverity;
      department: string;
      description: string;
      locationName: string;
      latitude: number;
      longitude: number;
      savedAt: string;
      syncStatus: 'PENDING_SYNC' | 'SYNCING' | 'FAILED';
      lastError?: string;
    }>
  >([]);
  const [syncingDrafts, setSyncingDrafts] = useState(false);

  const loadDrafts = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || '[]');
      const normalized = Array.isArray(saved) ? saved : [];
      setDrafts(normalized);
      setOfflineDraftCount(normalized.length);
    } catch {
      setDrafts([]);
      setOfflineDraftCount(0);
    }
  };

  useEffect(() => {
    loadDrafts();
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Auto-check duplicates when coordinates or category change
  useEffect(() => {
    const t = setTimeout(() => {
      checkDuplicates({ type: issueType, latitude: lat, longitude: lng, description })
        .then(setDuplicates)
        .catch(() => setDuplicates([]));
    }, 350);
    return () => clearTimeout(t);
  }, [issueType, lat, lng, description]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setPreviewUrl(URL.createObjectURL(f));
    setServerImageUrl('');
    setAiResult(null);
  };

  const handleSample = (sample: (typeof SAMPLE_PHOTOS)[number]) => {
    setFile(null);
    setPreviewUrl(sample.url);
    setServerImageUrl(sample.url);
    setLocationName(sample.location);
    setLat(sample.lat);
    setLng(sample.lng);
    setAiResult(null);
  };

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setError(null);
    try {
      const sampleHint = SAMPLE_PHOTOS.find((s) => s.url === previewUrl)?.hint || file?.name || '';
      const res = await analyzeImageFile(
        file || undefined,
        sampleHint,
        !file && previewUrl.startsWith('https://images.unsplash.com/') ? previewUrl : undefined
      );
      setAiResult(res);
      setIssueType(res.issueType);
      setSeverity(res.severity);
      setDepartment(res.department);
      setDescription(res.description);
      if (res.imageUrl) setServerImageUrl(res.imageUrl);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleUseGPS = () => {
    setGeoStatus(null);
    if (!navigator.geolocation) {
      setGeoStatus('Geolocation API is not supported by this browser. Click directly on the map to pick coordinates.');
      return;
    }
    setGeoStatus('Requesting device GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(5)));
        setLng(Number(pos.coords.longitude.toFixed(5)));
        setGeoStatus(`GPS locked (±${Math.round(pos.coords.accuracy)}m accuracy).`);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoStatus('Location permission denied. Enable location access or click directly on the map.');
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGeoStatus('Location unavailable on this device. Please select a point on the map.');
        } else {
          setGeoStatus('GPS request timed out. Please retry or click on the map.');
        }
      },
      { timeout: 8000, enableHighAccuracy: false }
    );
  };

  const handleVoiceToggle = () => {
    setVoiceStatus(null);
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceStatus(
        'Web Speech API is not supported in this browser (try Chrome or Edge). Please type your description below.'
      );
      return;
    }
    if (listening) {
      setListening(false);
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const recognition = new (SpeechRec as any)();
      recognition.lang = voiceLang;
      recognition.interimResults = false;
      setListening(true);
      setSource('VOICE_PROTOTYPE');
      setVoiceStatus(`Listening in ${voiceLang === 'hi-IN' ? 'Hindi' : voiceLang === 'mr-IN' ? 'Marathi' : 'English'}...`);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recognition.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setDescription((prev) => `${prev ? prev + ' ' : ''}${transcript}`);
          setVoiceStatus('Transcribed successfully. Please review before submitting.');
        } else {
          setVoiceStatus('No speech detected. Please try again or type manually.');
        }
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recognition.onerror = (event: any) => {
        setListening(false);
        const code = event?.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setVoiceStatus('Microphone permission denied. Allow microphone access or type manually.');
        } else if (code === 'no-speech') {
          setVoiceStatus('No speech detected. Please speak clearly and retry.');
        } else if (code === 'network') {
          setVoiceStatus('Speech recognition network error. Type description manually.');
        } else {
          setVoiceStatus(`Voice capture unavailable (${code || 'error'}). Type manually.`);
        }
      };
      recognition.onend = () => setListening(false);
      recognition.start();
    } catch {
      setListening(false);
      setVoiceStatus('Could not start voice capture. Please type manually.');
    }
  };

  const persistDrafts = (next: typeof drafts) => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
    setDrafts(next);
    setOfflineDraftCount(next.length);
  };

  const saveOfflineDraft = () => {
    const draft = {
      clientDraftId: `DRAFT-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      type: issueType,
      severity,
      department,
      description: description || `${issueType} reported at ${locationName}`,
      locationName,
      latitude: lat,
      longitude: lng,
      savedAt: new Date().toISOString(),
      syncStatus: 'PENDING_SYNC' as const,
    };
    persistDrafts([draft, ...drafts]);
    setError(null);
    setGeoStatus(`Saved locally as ${draft.clientDraftId} (NOT yet submitted to server).`);
  };

  const removeDraft = (draftId: string) => {
    persistDrafts(drafts.filter((d) => d.clientDraftId !== draftId));
  };

  const syncOfflineDrafts = async () => {
    if (!navigator.onLine) {
      setError('Still offline — reconnect to the internet before syncing pending drafts.');
      return;
    }
    setSyncingDrafts(true);
    setError(null);
    const remaining: typeof drafts = [];
    for (const d of drafts) {
      try {
        await submitIssueReport({ ...d, source: 'OFFLINE_SYNC' });
      } catch (err) {
        remaining.push({
          ...d,
          syncStatus: 'FAILED',
          lastError: (err as Error).message || 'Sync failed',
        });
      }
    }
    persistDrafts(remaining);
    setSyncingDrafts(false);
    if (remaining.length === 0 && drafts.length > 0) {
      setGeoStatus('All queued offline drafts synced and confirmed by the backend!');
    } else if (remaining.length > 0) {
      setError(`${remaining.length} draft(s) failed to sync and remain safely queued locally.`);
    }
  };

  const handleSubmit = async (mergeIntoIssueId?: string) => {
    if (!navigator.onLine) {
      saveOfflineDraft();
      setError('You are currently offline. Your report was saved locally and NOT yet submitted to the server.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        type: issueType,
        severity,
        department,
        description: description || `${issueType} reported at ${locationName}`,
        locationName,
        latitude: lat,
        longitude: lng,
        roadImportance,
        image: serverImageUrl || (previewUrl.startsWith('http') ? previewUrl : undefined),
        confidence: aiResult?.confidence ?? 0.78,
        aiDetectedType: aiResult?.issueType,
        aiUserCorrected: Boolean(aiResult && aiResult.issueType !== issueType),
        aiIsDemoMode: aiResult?.isDemoMode ?? false,
        aiProvider: aiResult?.provider || 'Manual Entry',
        riskFactors: aiResult?.riskFactors,
        recommendedAction: aiResult?.recommendedAction,
        source,
        mergeIntoIssueId,
      };
      const res = await submitIssueReport(payload);
      setSuccessInfo({
        id: res.data.id,
        merged: Boolean(res.merged),
        message: res.message,
        score: res.data.priorityScore,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  if (successInfo) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center space-y-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 shadow-sm">
        <div className="h-14 w-14 mx-auto rounded-full bg-emerald-100 dark:bg-emerald-950 flex items-center justify-center text-emerald-600">
          <CheckCircle2 className="h-8 w-8" />
        </div>
        <h2 className="text-2xl font-bold">
          {successInfo.merged ? 'Linked to Existing Work Order' : 'Civic Report Logged Successfully'}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">{successInfo.message}</p>
        <div className="inline-flex items-center gap-3 px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold text-blue-700 dark:text-sky-400">
          <span>ID: {successInfo.id}</span>
          <span>·</span>
          <span>Priority {successInfo.score}/100</span>
        </div>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <button
            onClick={() => navigate(`/issues/${successInfo.id}`)}
            className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold text-sm"
          >
            Open Full Incident View
          </button>
          <button
            onClick={() => navigate('/dashboard')}
            className="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold text-sm"
          >
            Authority Dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            AI-Assisted Civic Issue Reporting
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Upload a photograph, verify or edit AI classification, pick GPS location, and check for nearby duplicates.
          </p>
        </div>

        {!isOnline && (
          <div className="w-full p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200 flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              <strong>Offline Mode:</strong> Submissions will be saved locally as pending drafts and only sent after
              reconnecting.
            </span>
          </div>
        )}

        {offlineDraftCount > 0 && (
          <button
            onClick={syncOfflineDrafts}
            disabled={syncingDrafts || !isOnline}
            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
          >
            <WifiOff className="h-3.5 w-3.5" />
            {syncingDrafts ? 'Syncing...' : `Sync ${offlineDraftCount} Pending Draft(s)`}
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Photo & AI Analysis */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm flex items-center gap-2">
              <Camera className="h-4 w-4 text-teal-600" /> 1. Evidence Photo & AI Detection
            </h2>
            <span className="text-[11px] text-slate-500">JPG / PNG / WebP · max 10MB</span>
          </div>

          <label className="block border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 rounded-xl p-4 text-center cursor-pointer transition-colors bg-slate-50 dark:bg-slate-950">
            <input type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
            {previewUrl ? (
              <img src={previewUrl} alt="Preview" className="h-52 w-full object-cover rounded-lg" />
            ) : (
              <div className="py-10 space-y-2 text-slate-500">
                <Upload className="h-8 w-8 mx-auto text-slate-400" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  Click to upload an infrastructure photo
                </p>
                <p className="text-xs">Or select a demo sample below for quick testing</p>
              </div>
            )}
          </label>

          <div className="flex flex-wrap gap-2">
            {SAMPLE_PHOTOS.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => handleSample(s)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700"
              >
                Sample: {s.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleAnalyze}
            disabled={analyzing || (!file && !previewUrl)}
            className="w-full py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2"
          >
            <Cpu className={`h-4 w-4 ${analyzing ? 'animate-spin' : ''}`} />
            {analyzing ? 'Analyzing Image...' : 'Run AI Issue Classification'}
          </button>

          {aiResult && (
            <div
              className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                aiResult.isDemoMode
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                  : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">
                  {aiResult.isDemoMode ? '⚠ Fallback Classifier (Demo Mode)' : '✓ Live Gemini Vision Detection'}
                </span>
                <span className="font-mono text-[10px]">{aiResult.provider}</span>
              </div>
              <p className="text-slate-700 dark:text-slate-300">
                Detected: <strong>{aiResult.issueType}</strong> · Severity: <strong>{aiResult.severity}</strong> ·
                Suggested Dept: <strong>{aiResult.department}</strong>. You may edit any field on the right before
                submitting.
              </p>
            </div>
          )}

          {/* Location Picker Map */}
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-1.5">
                <MapPin className="h-4 w-4 text-blue-600" /> 2. Location (Click Map or Use GPS)
              </span>
              <button
                type="button"
                onClick={handleUseGPS}
                className="px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-xs font-semibold flex items-center gap-1"
              >
                <Navigation className="h-3 w-3" /> Use GPS
              </button>
            </div>
            <MapComponent
              issues={[]}
              height="240px"
              center={[lat, lng]}
              zoom={14}
              pickMode
              pickedLocation={[lat, lng]}
              onPickLocation={(newLat, newLng) => {
                setLat(newLat);
                setLng(newLng);
              }}
              disableDetailLink
            />
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-slate-500">
              <span>Lat: {lat}</span>
              <span>Lng: {lng}</span>
            </div>
            {geoStatus && (
              <p className="text-[11px] text-teal-700 dark:text-teal-300 bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 rounded-lg px-2.5 py-1.5">
                {geoStatus}
              </p>
            )}
          </div>
        </div>

        {/* Right: Editable Classification & Duplicate Detection */}
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="font-bold text-sm">3. Review & Correct Issue Details</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                  Issue Category {aiResult && aiResult.issueType !== issueType && <span className="text-teal-600">(Corrected)</span>}
                </label>
                <select
                  value={issueType}
                  onChange={(e) => setIssueType(e.target.value as IssueType)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  {ALL_ISSUE_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">Severity</label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as IssueSeverity)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                  <option value="CRITICAL">Critical</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                  Responsible Department
                </label>
                <input
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">Road Importance</label>
                <select
                  value={roadImportance}
                  onChange={(e) => setRoadImportance(e.target.value as typeof roadImportance)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="LOW">Low (Local Street)</option>
                  <option value="MEDIUM">Medium (Residential)</option>
                  <option value="HIGH">High (Collector Road)</option>
                  <option value="ARTERIAL">Arterial / Emergency Corridor</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                Location / Landmark Name
              </label>
              <input
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Issue Description
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={voiceLang}
                    onChange={(e) => setVoiceLang(e.target.value as 'en-IN' | 'hi-IN' | 'mr-IN')}
                    aria-label="Voice recognition language"
                    className="text-[11px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="en-IN">EN (en-IN)</option>
                    <option value="hi-IN">हिन्दी (hi-IN)</option>
                    <option value="mr-IN">मराठी (mr-IN)</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleVoiceToggle}
                    className={`min-h-[34px] px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 border ${
                      listening
                        ? 'bg-red-100 text-red-700 border-red-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {listening ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                    {listening ? 'Listening...' : 'Voice Input'}
                  </button>
                </div>
              </div>
              {voiceStatus && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/70 rounded-lg px-2.5 py-1.5 mb-1.5">
                  {voiceStatus}
                </p>
              )}
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe visible damage, safety hazards, or proximity to hospitals/schools..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit()}
                className="flex-1 py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white font-bold text-sm"
              >
                {submitting ? 'Submitting...' : 'Submit New Civic Report'}
              </button>
              <button
                type="button"
                onClick={saveOfflineDraft}
                className="py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5"
                title="Save locally if connectivity is poor"
              >
                <WifiOff className="h-3.5 w-3.5" /> Save Offline Draft
              </button>
            </div>
          </div>

          {/* Offline Drafts Queue */}
          {drafts.length > 0 && (
            <div className="bg-amber-50/60 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800 rounded-2xl p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <WifiOff className="h-4 w-4" /> Pending Local Drafts ({drafts.length})
                </span>
                <button
                  type="button"
                  disabled={syncingDrafts || !isOnline}
                  onClick={syncOfflineDrafts}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-semibold"
                >
                  {syncingDrafts ? 'Syncing...' : isOnline ? 'Sync All Now' : 'Waiting for Network'}
                </button>
              </div>
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                Stored locally in this browser only — <strong>not submitted to the server</strong> until sync succeeds. Each
                draft carries a unique <code>clientDraftId</code> to prevent duplicate tickets on retry.
              </p>
              <div className="space-y-1.5">
                {drafts.map((d) => (
                  <div
                    key={d.clientDraftId}
                    className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 flex items-start justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold">
                        {d.type} — {d.locationName}
                        <span
                          className={`ml-2 text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                            d.syncStatus === 'FAILED' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {d.syncStatus.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">{d.clientDraftId}</div>
                      {d.lastError && <div className="text-[10px] text-red-600 mt-0.5">{d.lastError}</div>}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeDraft(d.clientDraftId)}
                      className="text-slate-400 hover:text-red-600 font-bold text-sm px-1"
                      title="Discard local draft"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Duplicate Intelligence Panel */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <GitMerge className="h-4 w-4 text-indigo-600" /> Live Duplicate Detection
              </h3>
              <span className="text-[11px] font-mono text-slate-500">300m radius check</span>
            </div>

            {duplicates.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No matching open reports found within 300m. Submitting will create a fresh incident ticket.
              </p>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    Found <strong>{duplicates.length}</strong> similar nearby report(s). You can link yours to avoid
                    duplicate work orders while keeping your tracking history.
                  </span>
                </div>
                {duplicates.map((d) => (
                  <div
                    key={d.issueId}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold">{d.issueId} · {d.type}</span>
                        <SeverityBadge severity={d.matchScore >= 75 ? 'HIGH' : 'MEDIUM'} />
                        <span className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400">
                          {d.matchScore}% match
                        </span>
                      </div>
                      <p className="text-slate-500 dark:text-slate-400">{d.locationName}</p>
                      <p className="text-[11px] text-slate-500">{d.reason} · {d.reportsCount} report(s)</p>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleSubmit(d.issueId)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shrink-0"
                    >
                      Link to {d.issueId}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
