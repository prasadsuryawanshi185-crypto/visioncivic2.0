# CivicSense — AI-Powered Smart Civic Infrastructure Monitoring & Predictive Management Platform

CivicSense transforms and extends the original `CivicAI` repository into a cohesive, role-based, predictive smart-city governance platform:

**REPORT → DETECT → PRIORITIZE → PREDICT → ASSIGN → REPAIR → VERIFY**

> **Transparency Notice:** Seeded Bengaluru municipal data, weather scenarios, prototype risk scores, seasonal forecasts, and vehicle-camera/social/news signals are explicitly labelled as demo/simulated data. Live Gemini Vision & AI Copilot activate automatically when `GEMINI_API_KEY` is configured in `server/.env`.

---

## 1. Quick Start

```bash
npm install
npm install --prefix server
npm install --prefix client
```

Copy `server/.env.example` to `server/.env`:
```env
PORT=5000
GEMINI_API_KEY=your_gemini_api_key_here
JWT_SECRET=replace_with_a_long_random_secret_in_production
CLIENT_ORIGIN=http://localhost:5173
NODE_ENV=development
```

Start locally (use `PORT=5055` if port `5000` is occupied on your machine):
```powershell
$env:PORT="5055"; npm.cmd run dev:server
# Second terminal:
$env:VITE_PROXY_TARGET="http://localhost:5055"; npm.cmd run dev:client
```

Production build:
```bash
npm run build
NODE_ENV=production JWT_SECRET="<32+-char-random-secret>" npm run start --prefix server
```

---

## 2. Demo Role Accounts (Password: `demo123`)

| Role | Email | Key Capabilities |
| :--- | :--- | :--- |
| **Authority** | `authority@civicsense.demo` | Command center, assign contractors, root-cause tagging, Monsoon Mode, escalation sweep, AI repair check, human Approve/Reopen gate, AI Copilot, calendar & budget updates, signal promotion, reset demo DB |
| **Contractor** | `contractor@civicsense.demo` | View assigned work orders with live SLA countdown, update progress, upload completion photos, view scorecards & warranties |
| **Citizen** | `citizen@civicsense.demo` | Submit reports, override AI output, link duplicates, track status, earn Civic Credit Points, flag unresolved repairs to reopen |
| **Public** | *(No login required)* | Open zero-PII `/public` transparency portal |

---

## 3. Reliable 3-Minute Hackathon Judge Demo Sequence

1. **Public View (`/public`):** Show zero-PII live KPIs, ward health chart, budget utilization, and anonymized public map.
2. **Citizen AI Reporting (`/report`):** Click **Sample: Pothole (Hospital Rd)** → **Run AI Issue Classification** (note explicit live/fallback badge) → correct a field if desired → observe **Live Duplicate Detection** flagging `CIV-1042` (`86%` match). Either link into `CIV-1042` or submit a new ticket nearby.
3. **Authority Login (`/login`):** One-click sign in as **Municipal Authority Officer**.
4. **Incident Deep Dive (`/issues/CIV-1042`):** Show 6-step lifecycle stepper, **6-factor Priority Score breakdown**, **Repeat-Failure Alert** (`REP-2026-01`, `REP-2026-02`), and **Root-Cause Dependency Graph** (`CIV-1043` drain blockage). Add a `VERIFIED` root-cause tag and watch the graph update live.
5. **Monsoon Mode (`/monsoon`):** Activate `MONSOON_ALERT` (`58 mm/hr` demo scenario) → watch priority scores & linked work-order scores recalculate dynamically.
6. **Intelligence Hub (`/intelligence`):** Walk through **Predictive Risk** (with confidence indicators), **Seasonal Forecast** chart, **Geospatial Clusters** (`250m`/`450m`/`800m`), and **Signals (Sim)** promotion button.
7. **Emergency Routes (`/emergency`):** Show Haversine proximity alerts near hospitals/fire stations (no invented alternate routing).
8. **AI Copilot (`/copilot`):** Click *"Which ward has the most unresolved complaints?"* and *"Show the five most critical civic issues."* — confirm live-DB grounding.
9. **Repair Accountability (`/contractor` → `/issues/CIV-331`):** Upload/submit a completion photo, run **AI Comparison**, then click **Approve & Verify** → warranty activated, ward budget updated, 30-day warranty inspection auto-scheduled on Maintenance Calendar, and `+50` Civic Credit Points awarded.
10. **Clean Reset:** Click **Reset Demo** in `/dashboard` before the next judge group.

---

## 4. Deployment Guide

- **Backend (`server/`):** Deploy to Render, Railway, or Fly.io.
  - Build command: `npm install && npm run build`
  - Start command: `node dist/server.js`
  - Required env vars: `NODE_ENV=production`, `JWT_SECRET` (≥16 chars; server refuses to boot in production without it), `CLIENT_ORIGIN` (exact frontend URL), optional `GEMINI_API_KEY`.
- **Storage, Persistent Disk & Backup Procedures:**
  - Note: CivicSense uses an atomic **JSON file store** at `server/data/civicsense-db.json` (not SQLite) and stores uploaded photos locally in `server/uploads/`.
  - **Mount a persistent disk** covering `server/data` and `server/uploads` on Render/Railway/Fly.io — ephemeral container filesystems wipe both records and photos on every deploy/restart.
  - **Backup:** Schedule periodic copies of `server/data/civicsense-db.json` and `server/uploads/` to object storage (e.g. GCS/S3) or off-host snapshots.
  - **File Storage Limits:** Local disk uploads do not scale across multiple horizontal backend replicas; migrate to S3/GCS + PostgreSQL before multi-instance production use.
  - **Quick Reset (Demo):** Authority users can reset the database via `POST /api/admin/demo/reset` or **Reset Demo** on `/dashboard`.
- **Frontend (`client/`):** Deploy to Vercel or Netlify.
  - Build command: `npm install && npm run build`
  - Output directory: `dist`
  - Env var: `VITE_API_URL=https://<your-backend-host>/api`

---

## 5. Honest Limitations & Current Boundaries

- **Live Gemini API untested in this environment:** `GEMINI_API_KEY` is not set locally; live image classification, before/after visual diffing, and LLM Copilot prose are implemented and guarded with fallbacks, but require verification with a real key.
- **Prototype heuristics (not validated ML):** Predictive Risk scores and Seasonal Forecasts are transparent heuristic models over demo/historical records (`isPrototypeEstimate: true`), not statistically trained forecasts.
- **Simulated external feeds:** Weather scenarios (Monsoon Mode), vehicle-camera detections, social media mentions, and news signals are clearly labelled demo prototypes.
- **No turn-by-turn routing engine:** Emergency Route Protection computes exact Haversine obstruction distances and issues warnings without inventing alternate routes.
- **Persistence layer:** Single-file atomic JSON store (`server/data/civicsense-db.json`) is ideal for hackathon demos/single-node deployments, not high-concurrency multi-replica production.
- **i18n coverage:** The `EN / HI / KN` switcher actively translates the navigation shell and header; body copy inside individual pages remains English.
- **Interactive browser visual QA:** Backend builds, frontend production bundle compilation, APIs, RBAC, PII stripping, calculations, and the 16-step end-to-end pothole workflow were verified programmatically; interactive headless-browser visual/mobile viewport checks were not run in this environment (no browser automation tool attached).
- **Dependency advisory:** `multer@1.4.5-lts.2` remains at 1.x (inherited from the original repo) for `@types/multer` compatibility; upgrade to `multer@2.x` before public internet deployment.
