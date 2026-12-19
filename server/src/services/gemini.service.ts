import { GoogleGenerativeAI } from '@google/generative-ai';
import fs from 'fs';
import path from 'path';
import {
  AIAnalysisResult,
  ContractorScorecard,
  DatabaseSchema,
  Issue,
  IssueSeverity,
  IssueType,
  PredictionItem,
  WardHealthSummary,
} from '../types/index.js';
import { getDepartmentForType } from './priority.service.js';
import { UPLOADS_DIR } from '../utils/paths.js';

function getModelName(): string {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
}
const GEMINI_TIMEOUT_MS = 25000;

type FallbackReason = 'NO_API_KEY' | 'QUOTA_EXCEEDED' | 'TIMEOUT' | 'INVALID_RESPONSE' | 'NETWORK_ERROR' | 'REMOTE_IMAGE_PAIR';

function hasLiveGeminiKey(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 10 && !key.includes('your_gemini_api_key'));
}

async function loadImageAsInlineData(
  imageUrlOrPath?: string,
  fallbackMime = 'image/jpeg'
): Promise<{ data: string; mimeType: string } | null> {
  if (!imageUrlOrPath) return null;

  // Local uploaded file path on disk
  if (fs.existsSync(imageUrlOrPath) && fs.statSync(imageUrlOrPath).isFile()) {
    const ext = path.extname(imageUrlOrPath).toLowerCase();
    const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : fallbackMime;
    return {
      data: fs.readFileSync(imageUrlOrPath).toString('base64'),
      mimeType,
    };
  }

  // Server /uploads/<filename> URL
  if (imageUrlOrPath.startsWith('/uploads/')) {
    const filename = path.basename(imageUrlOrPath);
    const fullPath = path.join(UPLOADS_DIR, filename);
    if (fs.existsSync(fullPath)) {
      const ext = path.extname(fullPath).toLowerCase();
      const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return {
        data: fs.readFileSync(fullPath).toString('base64'),
        mimeType,
      };
    }
    return null;
  }

  // Allowlisted remote demo image (strictly images.unsplash.com to prevent SSRF)
  if (imageUrlOrPath.startsWith('https://images.unsplash.com/')) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(imageUrlOrPath, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) return null;
      const mimeType = res.headers.get('content-type')?.split(';')[0] || 'image/jpeg';
      if (!mimeType.startsWith('image/')) return null;
      const arr = await res.arrayBuffer();
      return { data: Buffer.from(arr).toString('base64'), mimeType };
    } catch {
      return null;
    }
  }

  return null;
}

async function withTimeout<T>(promise: Promise<T>, ms = GEMINI_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('GEMINI_TIMEOUT')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function classifyGeminiError(error: unknown): FallbackReason {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (msg.includes('gemini_timeout') || msg.includes('timeout')) return 'TIMEOUT';
  if (msg.includes('429') || msg.includes('quota') || msg.includes('rate limit') || msg.includes('resource_exhausted')) {
    return 'QUOTA_EXCEEDED';
  }
  if (msg.includes('json') || msg.includes('unexpected token') || msg.includes('syntaxerror')) {
    return 'INVALID_RESPONSE';
  }
  return 'NETWORK_ERROR';
}

function reasonLabel(reason: FallbackReason): string {
  switch (reason) {
    case 'NO_API_KEY':
      return 'GEMINI_API_KEY not configured';
    case 'QUOTA_EXCEEDED':
      return 'Gemini quota / rate limit reached';
    case 'TIMEOUT':
      return 'Gemini request timed out';
    case 'INVALID_RESPONSE':
      return 'Gemini returned invalid JSON';
    case 'REMOTE_IMAGE_PAIR':
      return 'Remote demo images used (upload local before/after pair for live scan)';
    default:
      return 'Gemini network/API error';
  }
}

export async function analyzeImageWithGemini(
  filePath?: string,
  fileMimeType: string = 'image/jpeg',
  originalName: string = '',
  remoteImageUrl?: string
): Promise<AIAnalysisResult> {
  if (hasLiveGeminiKey()) {
    const inlineImg = await loadImageAsInlineData(filePath || remoteImageUrl, fileMimeType);
    if (inlineImg) {
      try {
        const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
        const model = genAI.getGenerativeModel({
          model: getModelName(),
          generationConfig: { responseMimeType: 'application/json' },
        });

        const prompt = `
You are an expert civil infrastructure inspection AI for CivicSense municipal governance.
Analyze this uploaded photograph of civic infrastructure. Classify into ONE category:
"Pothole", "Damaged Road", "Garbage Accumulation", "Waterlogging", "Drainage Blockage", "Broken Streetlight", "Water Leakage", "Damaged Footpath", or "Other".

Respond ONLY with valid raw JSON matching this schema (no markdown backticks):
{
  "issueType": "Pothole" | "Damaged Road" | "Garbage Accumulation" | "Waterlogging" | "Drainage Blockage" | "Broken Streetlight" | "Water Leakage" | "Damaged Footpath" | "Other",
  "confidence": number between 0.50 and 0.99,
  "severity": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
  "description": "Concise 1-2 sentence technical inspection summary of what is visible",
  "department": "Public Works Department (PWD)" | "Stormwater & Drainage Board" | "Electrical Utilities Department" | "Water Supply & Sewerage Board" | "Solid Waste Management (SWM)" | "Municipal Operations Cell",
  "recommendedAction": "Concrete repair or mitigation step",
  "riskFactors": ["Risk 1", "Risk 2", "Risk 3"],
  "riskScore": number between 0 and 100
}`;

        const result = await withTimeout(
          model.generateContent([prompt, { inlineData: inlineImg }])
        );

        const raw = result.response.text().trim();
        const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (!parsed || typeof parsed.issueType !== 'string' || typeof parsed.severity !== 'string') {
          throw new Error('Invalid JSON structure from Gemini');
        }
        return {
          issueType: parsed.issueType,
          confidence: Math.max(0.1, Math.min(0.99, Number(parsed.confidence) || 0.85)),
          severity: normalizeSeverity(parsed.severity),
          description: String(parsed.description || 'Defect detected by Gemini Vision.'),
          department: parsed.department || getDepartmentForType(parsed.issueType),
          recommendedAction: String(parsed.recommendedAction || 'Dispatch field assessment.'),
          riskFactors: Array.isArray(parsed.riskFactors) ? parsed.riskFactors.map(String) : [],
          riskScore: Math.max(0, Math.min(100, Number(parsed.riskScore) || 70)),
          isDemoMode: false,
          provider: `Gemini Vision (${getModelName()})`,
        };
      } catch (error) {
        const reason = classifyGeminiError(error);
        console.warn(`Gemini Vision analyze fallback (${reason}):`, error instanceof Error ? error.message : error);
        return getFallbackAIAnalysis(originalName, reason);
      }
    }
  }

  return getFallbackAIAnalysis(originalName, hasLiveGeminiKey() ? 'NETWORK_ERROR' : 'NO_API_KEY');
}

export function getFallbackAIAnalysis(hintName: string = '', reason: FallbackReason = 'NO_API_KEY'): AIAnalysisResult {
  const hint = hintName.toLowerCase();

  const presets: Array<Omit<AIAnalysisResult, 'isDemoMode' | 'provider'>> = [
    {
      issueType: 'Pothole',
      confidence: 0.78,
      severity: 'HIGH',
      description:
        '[Demo Fallback] Suspected road surface depression/pothole affecting traffic lane. Please review and adjust category/severity before submitting.',
      department: 'Public Works Department (PWD)',
      recommendedAction: 'Inspect sub-base moisture, place warning cones, and schedule hot-mix asphalt compaction.',
      riskFactors: [
        'Two-wheeler loss-of-balance hazard',
        'Suspension/tire damage risk',
        'Accelerated edge cracking under rainfall',
      ],
      riskScore: 84,
    },
    {
      issueType: 'Drainage Blockage',
      confidence: 0.74,
      severity: 'HIGH',
      description:
        '[Demo Fallback] Suspected clogged stormwater inlet or debris obstruction. Please verify and correct classification if needed.',
      department: 'Stormwater & Drainage Board',
      recommendedAction: 'Clear catch-pit debris, deploy suction jetting if blocked underground, and check downstream flow.',
      riskFactors: ['Localized waterlogging during rain', 'Pedestrian slip risk', 'Hygiene exposure'],
      riskScore: 79,
    },
    {
      issueType: 'Waterlogging',
      confidence: 0.76,
      severity: 'CRITICAL',
      description:
        '[Demo Fallback] Suspected standing water accumulation obstructing roadway movement. Confirm severity and depth manually.',
      department: 'Stormwater & Drainage Board',
      recommendedAction: 'Deploy portable dewatering pump, clear culvert inlet, and alert traffic management.',
      riskFactors: ['Vehicle stalling hazard', 'Hidden pothole hazard', 'Emergency route slowdown'],
      riskScore: 89,
    },
    {
      issueType: 'Garbage Accumulation',
      confidence: 0.75,
      severity: 'MEDIUM',
      description:
        '[Demo Fallback] Suspected uncollected solid waste mound near public walkway/curb. Confirm location & volume manually.',
      department: 'Solid Waste Management (SWM)',
      recommendedAction: 'Schedule compactor collection clearance and inspect nearby drain gratings for litter blockage.',
      riskFactors: ['Drainage choke risk from plastic litter', 'Vector/sanitation hazard'],
      riskScore: 61,
    },
    {
      issueType: 'Broken Streetlight',
      confidence: 0.72,
      severity: 'HIGH',
      description:
        '[Demo Fallback] Suspected non-functional streetlight luminaire reducing nighttime visibility. Verify pole ID if visible.',
      department: 'Electrical Utilities Department',
      recommendedAction: 'Inspect LED driver/ballast, check relay circuit, and waterproof junction housing.',
      riskFactors: ['Nighttime pedestrian safety risk', 'Low vehicle visibility at crossings'],
      riskScore: 73,
    },
    {
      issueType: 'Water Leakage',
      confidence: 0.73,
      severity: 'HIGH',
      description:
        '[Demo Fallback] Suspected pressurized water main or valve leakage on roadway shoulder.',
      department: 'Water Supply & Sewerage Board',
      recommendedAction: 'Isolate nearest feeder valve, inspect pipe joint, and repair asphalt washout.',
      riskFactors: ['Potable water loss', 'Road sub-base erosion risk'],
      riskScore: 76,
    },
    {
      issueType: 'Damaged Footpath',
      confidence: 0.71,
      severity: 'MEDIUM',
      description:
        '[Demo Fallback] Suspected broken paver blocks or uneven pedestrian walkway curb.',
      department: 'Public Works Department (PWD)',
      recommendedAction: 'Re-lay interlocking pavers, reset curb stones, and ensure accessible ramp slope.',
      riskFactors: ['Pedestrian trip hazard', 'Forces pedestrians onto vehicle lanes'],
      riskScore: 58,
    },
  ];

  let selected = presets[0];
  if (hint.includes('drain') || hint.includes('sewer') || hint.includes('chok')) selected = presets[1];
  else if (hint.includes('flood') || hint.includes('waterlog') || hint.includes('rain')) selected = presets[2];
  else if (hint.includes('garbag') || hint.includes('trash') || hint.includes('waste')) selected = presets[3];
  else if (hint.includes('light') || hint.includes('lamp') || hint.includes('pole')) selected = presets[4];
  else if (hint.includes('leak') || hint.includes('pipe')) selected = presets[5];
  else if (hint.includes('footpath') || hint.includes('sidewalk') || hint.includes('walk')) selected = presets[6];

  return {
    ...selected,
    isDemoMode: true,
    fallbackReason: reason,
    provider: `Fallback Classifier (${reasonLabel(reason)})`,
  };
}

function resolveLocalUploadPath(imageUrl?: string): string | null {
  if (!imageUrl || !imageUrl.startsWith('/uploads/')) return null;
  const filename = path.basename(imageUrl);
  const fullPath = path.join(UPLOADS_DIR, filename);
  return fs.existsSync(fullPath) ? fullPath : null;
}

export async function verifyRepairWithGemini(issue: Issue): Promise<{
  aiVerdict: 'LIKELY_RESOLVED' | 'PARTIALLY_RESOLVED' | 'ISSUE_STILL_VISIBLE' | 'INCONCLUSIVE';
  aiConfidence: number | null;
  aiExplanation: string;
  aiProvider: string;
  isDemoMode: boolean;
}> {
  let fallbackReason: FallbackReason = hasLiveGeminiKey() ? 'REMOTE_IMAGE_PAIR' : 'NO_API_KEY';

  if (hasLiveGeminiKey()) {
    const [beforeImg, afterImg] = await Promise.all([
      loadImageAsInlineData(issue.image),
      loadImageAsInlineData(issue.afterImage),
    ]);
    if (beforeImg && afterImg) {
      try {
        const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
        const model = genAI.getGenerativeModel({
          model: getModelName(),
          generationConfig: { responseMimeType: 'application/json' },
        });

        const prompt = `
You are a civic repair verification assistant. Compare IMAGE 1 (BEFORE repair) and IMAGE 2 (AFTER repair) for reported issue: "${issue.type}" - "${issue.description}".
Remember: your output is ADVISORY ONLY and requires human authority review. Note clearly if the two images appear to show different locations or camera angles.

Respond ONLY with raw JSON (no markdown):
{
  "aiVerdict": "LIKELY_RESOLVED" | "PARTIALLY_RESOLVED" | "ISSUE_STILL_VISIBLE" | "INCONCLUSIVE",
  "aiConfidence": number between 0.30 and 0.98,
  "aiExplanation": "Clear 2 sentence comparison noting whether the original defect appears addressed, plus any caveats (angle, lighting, location mismatch)."
}`;

        const result = await withTimeout(
          model.generateContent([
            prompt,
            { inlineData: beforeImg },
            { inlineData: afterImg },
          ])
        );

        const raw = result.response.text().trim();
        const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (!parsed || !['LIKELY_RESOLVED', 'PARTIALLY_RESOLVED', 'ISSUE_STILL_VISIBLE', 'INCONCLUSIVE'].includes(parsed.aiVerdict)) {
          throw new Error('Invalid verdict JSON');
        }

        return {
          aiVerdict: parsed.aiVerdict,
          aiConfidence: typeof parsed.aiConfidence === 'number' ? Math.max(0.1, Math.min(0.99, Number(parsed.aiConfidence.toFixed(2)))) : null,
          aiExplanation: `${parsed.aiExplanation} (Human approval required before closing work order.)`,
          aiProvider: `Gemini Vision (${getModelName()})`,
          isDemoMode: false,
        };
      } catch (error) {
        fallbackReason = classifyGeminiError(error);
        console.warn(`Gemini before/after verification fallback (${fallbackReason}):`, error instanceof Error ? error.message : error);
      }
    }
  }

  // Clearly labelled simulated comparison when live API key or local image pairs are unavailable
  const noteHint = (issue.completionNotes || '').toLowerCase();
  const seemsPartial = noteHint.includes('partial') || noteHint.includes('temporary') || noteHint.includes('pending');
  return {
    aiVerdict: seemsPartial ? 'PARTIALLY_RESOLVED' : 'LIKELY_RESOLVED',
    aiConfidence: null, // Explicitly do not invent an AI confidence score in fallback mode
    aiExplanation: seemsPartial
      ? `[Demo Comparison Fallback — ${reasonLabel(fallbackReason)}] Based on contractor notes mentioning temporary/partial work, this repair is flagged PARTIALLY_RESOLVED. Municipal engineer visual review is mandatory.`
      : `[Demo Comparison Fallback — ${reasonLabel(fallbackReason)}] Before/after visual inspection package is prepared for human approval — AI cannot automatically certify repair quality without a live multimodal model and officer sign-off.`,
    aiProvider: `Fallback Advisory Check (${reasonLabel(fallbackReason)})`,
    isDemoMode: true,
  };
}

export interface CopilotResponse {
  answer: string;
  provider: string;
  isDemoMode: boolean;
  dataSources: string[];
  structuredHighlights: Array<{ label: string; value: string; link?: string }>;
}

export async function askMunicipalCopilot(
  question: string,
  context: {
    db: DatabaseSchema;
    wardSummaries: WardHealthSummary[];
    predictions: PredictionItem[];
    contractorScorecards: ContractorScorecard[];
  }
): Promise<CopilotResponse> {
  const { db, wardSummaries, predictions, contractorScorecards } = context;

  // Build exact live snapshot from database
  const unresolved = db.issues.filter((i) => !['RESOLVED', 'VERIFIED'].includes(i.status));
  const resolvedThisMonth = db.issues.filter((i) => {
    const ref = i.verifiedAt || i.resolvedAt;
    if (!ref) return false;
    const d = new Date(ref);
    const now = new Date();
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });
  const top5Critical = [...unresolved].sort((a, b) => b.priorityScore - a.priorityScore).slice(0, 5);
  const repeatPotholes = db.issues.filter(
    (i) => i.repeatFailureInfo?.isRepeatFailure && (i.type === 'Pothole' || i.type === 'Damaged Road')
  );
  const worstWardUnresolved = [...wardSummaries].sort(
    (a, b) => b.pendingCount + b.inProgressCount - (a.pendingCount + a.inProgressCount)
  )[0];
  const topPendingContractor = [...contractorScorecards].sort((a, b) => b.pendingCount - a.pendingCount)[0];
  const monsoonRisks = [...predictions]
    .filter((p) => p.infrastructureType === 'Waterlogging' || p.riskCategory === 'CRITICAL' || p.riskCategory === 'HIGH')
    .slice(0, 5);

  const groundedContext = {
    totalIncidents: db.issues.length,
    unresolvedCount: unresolved.length,
    verifiedCount: db.issues.filter((i) => i.status === 'VERIFIED').length,
    resolvedThisMonthCount: resolvedThisMonth.length,
    weatherState: {
      monsoonMode: db.weatherState.monsoonMode,
      scenario: db.weatherState.scenario,
      rainfallMmPerHour: db.weatherState.rainfallMmPerHour,
    },
    wardUnresolvedRankings: wardSummaries.map((w) => ({
      ward: w.ward.name,
      healthScore: w.healthScore,
      unresolved: w.pendingCount + w.inProgressCount,
      criticalUnresolved: w.criticalUnresolved,
      repeatFailures: w.repeatFailures,
    })),
    top5CriticalIssues: top5Critical.map((i) => ({
      id: i.id,
      type: i.type,
      location: i.locationName,
      ward: i.wardName,
      priorityScore: i.priorityScore,
      severity: i.severity,
      status: i.status,
      reports: i.reports,
    })),
    repeatFailureLocations: db.issues
      .filter((i) => i.repeatFailureInfo?.isRepeatFailure)
      .map((i) => ({
        id: i.id,
        type: i.type,
        location: i.locationName,
        ward: i.wardName,
        repeatCount: i.repeatFailureInfo?.repeatCount,
      })),
    contractorWorkloads: contractorScorecards.map((c) => ({
      name: c.name,
      pending: c.pendingCount,
      completedVerified: c.completedVerified,
      reopened: c.reopenedCount,
      computedScore: c.computedScore,
    })),
    topMonsoonRisks: monsoonRisks.map((p) => ({
      ward: p.wardName,
      location: p.locationName,
      type: p.infrastructureType,
      riskScore: p.riskScore,
      category: p.riskCategory,
    })),
  };

  let copilotFallbackReason: FallbackReason = hasLiveGeminiKey() ? 'NETWORK_ERROR' : 'NO_API_KEY';

  if (hasLiveGeminiKey()) {
    try {
      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
      const model = genAI.getGenerativeModel({ model: getModelName() });

      const prompt = `
You are CivicSense Municipal AI Copilot. Answer the official's question using ONLY the exact JSON application data provided below.
RULES:
- NEVER fabricate statistics, wards, IDs, or names not in the JSON.
- If the asked data is not in the JSON, explicitly state it is unavailable.
- Clearly note that prototype predictions are heuristic estimates, and demo data is labelled.
- Keep your answer crisp, structured, and actionable for a municipal officer.

LIVE DATABASE SNAPSHOT:
${JSON.stringify(groundedContext, null, 2)}

QUESTION: ${question}`;

      const result = await withTimeout(model.generateContent(prompt));
      const text = result.response.text().trim();
      if (!text) throw new Error('Empty Copilot response');
      return {
        answer: text,
        provider: `Gemini (${getModelName()}) · Grounded on Live DB`,
        isDemoMode: false,
        dataSources: ['issues', 'wards', 'contractors', 'predictions', 'weatherState'],
        structuredHighlights: top5Critical.slice(0, 3).map((i) => ({
          label: `${i.id} · ${i.type}`,
          value: `Priority ${i.priorityScore}/100 (${i.status})`,
          link: `/issues/${i.id}`,
        })),
      };
    } catch (error) {
      copilotFallbackReason = classifyGeminiError(error);
      console.warn(`Gemini Copilot fallback (${copilotFallbackReason}):`, error instanceof Error ? error.message : error);
    }
  }

  // Deterministic data-grounded Copilot (zero hallucination, 100% live DB!)
  const q = question.toLowerCase();
  const highlights: Array<{ label: string; value: string; link?: string }> = [];
  let answer = '';
  const dataSources: string[] = [];

  if (q.includes('most unresolved') || (q.includes('ward') && q.includes('most'))) {
    dataSources.push('wards', 'issues');
    const sorted = [...wardSummaries].sort(
      (a, b) => b.pendingCount + b.inProgressCount - (a.pendingCount + a.inProgressCount)
    );
    const top3 = sorted.slice(0, 3);
    answer = `Based on the live database, **${worstWardUnresolved?.ward.name || 'N/A'}** currently has the most unresolved complaints (**${
      worstWardUnresolved ? worstWardUnresolved.pendingCount + worstWardUnresolved.inProgressCount : 0
    } open**, ${worstWardUnresolved?.criticalUnresolved || 0} critical, Health Score ${
      worstWardUnresolved?.healthScore || 0
    }/100).\n\nTop 3 wards by unresolved load:\n${top3
      .map(
        (w, i) =>
          `${i + 1}. **${w.ward.name}** — ${w.pendingCount + w.inProgressCount} unresolved (${w.criticalUnresolved} critical, Health ${w.healthScore}/100)`
      )
      .join('\n')}`;
    top3.forEach((w) =>
      highlights.push({
        label: w.ward.name,
        value: `${w.pendingCount + w.inProgressCount} open · Score ${w.healthScore}`,
        link: '/wards',
      })
    );
  } else if (q.includes('five') || q.includes('5') || q.includes('critical') || q.includes('top')) {
    dataSources.push('issues', 'priority.service');
    answer = `Here are the **5 highest-priority unresolved civic issues** ranked by the Dynamic Public Impact Score:\n\n${top5Critical
      .map(
        (i, idx) =>
          `${idx + 1}. **${i.id} — ${i.type}** (${i.locationName}, ${i.wardName}) · Priority **${i.priorityScore}/100** (${i.severity}) · ${i.reports} report(s) · Status: ${i.status}`
      )
      .join('\n')}`;
    top5Critical.forEach((i) =>
      highlights.push({
        label: `${i.id} · ${i.type}`,
        value: `${i.priorityScore}/100`,
        link: `/issues/${i.id}`,
      })
    );
  } else if (q.includes('repeat') || q.includes('pothole')) {
    dataSources.push('issues', 'repairRecords');
    const items = repeatPotholes.length > 0 ? repeatPotholes : db.issues.filter((i) => i.repeatFailureInfo?.isRepeatFailure);
    if (items.length === 0) {
      answer = 'No repeat infrastructure failure records are currently flagged in the database.';
    } else {
      answer = `Found **${items.length} location(s)** with repeat-failure history linked to prior repairs:\n\n${items
        .map(
          (i) =>
            `• **${i.id} — ${i.type}** at ${i.locationName} (${i.wardName}) · **${i.repeatFailureInfo?.repeatCount} prior record(s)**${
              i.repeatFailureInfo?.avgDaysBetweenFailures
                ? ` · avg recurrence ~${i.repeatFailureInfo.avgDaysBetweenFailures} days`
                : ''
            }\n  Recommended: ${i.repeatFailureInfo?.recommendedInspection}`
        )
        .join('\n')}`;
      items.slice(0, 4).forEach((i) =>
        highlights.push({
          label: `${i.id} · ${i.roadSegment}`,
          value: `${i.repeatFailureInfo?.repeatCount} prior failure(s)`,
          link: `/issues/${i.id}`,
        })
      );
    }
  } else if (q.includes('monsoon') || q.includes('rain') || q.includes('flood') || q.includes('risk')) {
    dataSources.push('predictions', 'weatherState');
    answer = `Current weather scenario (demo): **${db.weatherState.scenario.replace('_', ' ')}** (${
      db.weatherState.rainfallMmPerHour
    } mm/hr · Monsoon Mode **${db.weatherState.monsoonMode ? 'ACTIVE' : 'INACTIVE'}**).\n\nHighest-risk areas *(prototype heuristic estimates, not validated forecasts)*:\n${monsoonRisks
      .map(
        (p, idx) =>
          `${idx + 1}. **${p.wardName}** — ${p.infrastructureType} at ${p.locationName} · Risk **${p.riskScore}/100** (${p.riskCategory})`
      )
      .join('\n')}\n\nAction: Clear catch-pits and deploy dewatering units to top-ranked wards.`;
    monsoonRisks.slice(0, 4).forEach((p) =>
      highlights.push({ label: p.wardName, value: `Risk ${p.riskScore}/100`, link: '/monsoon' })
    );
  } else if (q.includes('contractor') || q.includes('pending repair')) {
    dataSources.push('contractors', 'workOrders', 'issues');
    const sorted = [...contractorScorecards].sort((a, b) => b.pendingCount - a.pendingCount);
    answer = `Contractor pending-repair workload from live assignments:\n\n${sorted
      .map(
        (c, idx) =>
          `${idx + 1}. **${c.name}** — **${c.pendingCount} pending** · ${c.completedVerified} verified · ${c.reopenedCount} reopened · Scorecard **${c.computedScore}/100**`
      )
      .join('\n')}\n\nHighest pending load: **${topPendingContractor?.name || 'N/A'}** (${topPendingContractor?.pendingCount || 0} open).`;
    sorted.forEach((c) =>
      highlights.push({
        label: c.name,
        value: `${c.pendingCount} pending · Score ${c.computedScore}`,
        link: '/contractor',
      })
    );
  } else if (q.includes('resolved this month') || q.includes('how many') && q.includes('resolved')) {
    dataSources.push('issues');
    const totalResolvedOrVerified = db.issues.filter((i) => ['RESOLVED', 'VERIFIED'].includes(i.status)).length;
    answer = `In the current month, **${resolvedThisMonth.length} incident(s)** have been marked Resolved or Verified in the database.\nAcross all tracked records: **${totalResolvedOrVerified}** of **${db.issues.length}** total incidents are Resolved or Verified (**${
      db.issues.filter((i) => i.status === 'VERIFIED').length
    } human-verified**).`;
    highlights.push(
      { label: 'Resolved This Month', value: `${resolvedThisMonth.length}`, link: '/public' },
      { label: 'Total Verified', value: `${db.issues.filter((i) => i.status === 'VERIFIED').length}`, link: '/public' },
      { label: 'Currently Unresolved', value: `${unresolved.length}`, link: '/dashboard' }
    );
  } else if (q.includes('prioriti') || q.includes('maintenance') || q.includes('first')) {
    dataSources.push('issues', 'predictions', 'wards');
    answer = `Recommended maintenance sequence using **Dynamic Public Impact Priority** + **Prototype Risk Engine**:\n\n${top5Critical
      .slice(0, 3)
      .map(
        (i, idx) =>
          `${idx + 1}. **Immediate:** ${i.id} (${i.type} at ${i.locationName}) — Score **${i.priorityScore}/100**. ${i.recommendedAction}`
      )
      .join('\n')}\n\n**Preventive next step:** Focus drainage desilting on **${monsoonRisks[0]?.wardName || 'high-risk wards'}** (prototype risk ${
      monsoonRisks[0]?.riskScore || 0
    }/100) before the next heavy rainfall event.`;
    top5Critical.slice(0, 3).forEach((i) =>
      highlights.push({ label: `${i.id} · ${i.type}`, value: `${i.priorityScore}/100`, link: `/issues/${i.id}` })
    );
  } else if (q.includes('budget') || q.includes('spend') || q.includes('cost')) {
    dataSources.push('budgetRecords');
    const totalAlloc = db.budgetRecords.reduce((s, b) => s + b.allocatedInr, 0);
    const totalUsed = db.budgetRecords.reduce((s, b) => s + b.utilizedInr, 0);
    answer = `Tracked budget records (demo estimates unless marked verified): **₹${(totalUsed / 100000).toFixed(
      1
    )}L utilized** of **₹${(totalAlloc / 100000).toFixed(1)}L allocated** (**${Math.round(
      (totalUsed / Math.max(1, totalAlloc)) * 100
    )}% utilization**). Detailed ward breakdowns are available on the Public Transparency dashboard.`;
    highlights.push({
      label: 'Total Utilization',
      value: `${Math.round((totalUsed / Math.max(1, totalAlloc)) * 100)}%`,
      link: '/public',
    });
  } else {
    dataSources.push('issues', 'wards', 'contractors', 'predictions');
    answer = `I can answer questions strictly using CivicSense's live database (**${db.issues.length} incidents**, **${unresolved.length} unresolved**, **${wardSummaries.length} wards**, **${contractorScorecards.length} contractors**). I could not match a specific metric for that phrasing—try asking:\n• "Which ward has the most unresolved complaints?"\n• "Show the five most critical civic issues."\n• "Which locations have repeated pothole failures?"\n• "What are the highest-risk areas during monsoon?"\n• "Which contractor has the most pending repairs?"\n• "How many complaints were resolved this month?"`;
    highlights.push(
      { label: 'Active Incidents', value: `${unresolved.length}`, link: '/dashboard' },
      { label: 'Worst Ward', value: worstWardUnresolved?.ward.name || 'N/A', link: '/wards' },
      { label: 'Top Priority', value: `${top5Critical[0]?.id || 'N/A'} (${top5Critical[0]?.priorityScore || 0})`, link: top5Critical[0] ? `/issues/${top5Critical[0].id}` : '/dashboard' }
    );
  }

  return {
    answer,
    provider: `Data-Grounded Query Engine (${reasonLabel(copilotFallbackReason)})`,
    isDemoMode: true,
    dataSources,
    structuredHighlights: highlights,
  };
}

export function getSuggestedDepartment(issueType: IssueType): string {
  return getDepartmentForType(issueType);
}

export function normalizeSeverity(sev?: string): IssueSeverity {
  const s = (sev || 'MEDIUM').toUpperCase();
  if (s === 'CRITICAL' || s === 'HIGH' || s === 'MEDIUM' || s === 'LOW') return s;
  return 'MEDIUM';
}
