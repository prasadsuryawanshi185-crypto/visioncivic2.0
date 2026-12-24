# CivicSense 2.0 — Production Backup, Migration & Storage Guide

## 1. Zero-Debounce Transactional Durability
- **All mutating API routes** (`POST`, `PUT`, `PATCH`, `DELETE`) pass through `requireDurableCommit` in `server/src/middleware/security.middleware.ts`.
- Before any HTTP `2xx` response is returned to the client, `awaitDurableCommit()` commits dirty `core_db_json` and `accountability_sqlite` snapshots to PostgreSQL inside a serialized **`BEGIN ... COMMIT`** transaction (no `400ms` or `1000ms` debounce).
- If PostgreSQL fails to commit, the transaction rolls back and the API returns **HTTP `503`** instead of falsely reporting success.
- Uploaded images pass through `verifyUploadedImage` → `persistUploadedImage()`, which validates magic bytes, writes to SQLite `uploaded_media`, and commits the binary into PostgreSQL `civicsense_media` (`BYTEA`) inside a transaction before responding.

---

## 2. Exporting Existing Live Render Production Data (BEFORE Deploying `main`)
Because Render Free uses an ephemeral disk, export any live records before redeploying:

1. **Authenticate as Authority** on the live backend (`https://visioncivic2-0.onrender.com`):
   ```bash
   curl -sS -X POST https://visioncivic2-0.onrender.com/api/auth/login \
     -H "Content-Type: application/json" \
     -d '{"email":"authority@civicsense.demo","password":"<PASSWORD>"}'
   ```
   Copy the returned JWT `data.token` into `$TOKEN`.
2. **Export current records** (for old `main`, which predates `/api/admin/storage/backup`):
   ```bash
   curl -sS https://visioncivic2-0.onrender.com/api/issues -H "Authorization: Bearer $TOKEN" > live-issues.json
   curl -sS https://visioncivic2-0.onrender.com/api/wards > live-wards.json
   curl -sS https://visioncivic2-0.onrender.com/api/work-orders -H "Authorization: Bearer $TOKEN" > live-workorders.json
   curl -sS https://visioncivic2-0.onrender.com/api/warranties > live-warranties.json
   ```
3. *(After the new branch is deployed)*, Authority officers can export a full checksummed bundle anytime via:
   ```bash
   curl -sS https://visioncivic2-0.onrender.com/api/admin/storage/backup \
     -H "Authorization: Bearer $TOKEN" -o civicsense-backup.json
   ```

---

## 3. Safe Non-Destructive Migration to Neon PostgreSQL
Use `server/scripts/migrate-to-postgres.mjs` (dry-run by default — **never** overwrites existing Postgres records without review):

```bash
cd server

# Step 1: Dry-run (zero writes) — verifies source counts, checksum, and orphan references
DATABASE_URL="<NEON_PRODUCTION_URL>" node scripts/migrate-to-postgres.mjs --input data/civicsense-db.json

# Step 2: Apply idempotent merge (merges users by email, issues/workOrders/warranties by ID; skips duplicates)
DATABASE_URL="<NEON_PRODUCTION_URL>" node scripts/migrate-to-postgres.mjs --apply --input data/civicsense-db.json
```

The script automatically:
- Creates a timestamped `.bak.json` safety copy before writing.
- Skips duplicate `users` (by lowercase email), `issues`, `wards`, `workOrders`, `repairRecords`, and `warranties` (by ID).
- Verifies referential integrity (`orphanIssues`, `orphanWorkOrders`, `orphanWarranties`).
- Reads back the committed row and validates the SHA-256 checksum.

---

## 4. PostgreSQL `BYTEA` Image Storage — Limitations & Object Storage Roadmap
Currently, uploaded JPEG/PNG/WebP images are stored persistently in `civicsense_media` (`BYTEA`) inside PostgreSQL so only **one** free env var (`DATABASE_URL`) is required and zero photos depend on Render's local disk.

### Known Limitations
- **Free-tier quota:** Neon Free provides **0.5 GB** total storage (DB + images). At ~250–500 KB per compressed photo, comfortably holds ~800–1,500 images (or ~100–250 raw smartphone photos).
- **Backup/snapshot bloat:** Binary blobs inside Postgres increase backup sizes and memory usage during large reads/migrations.
- **No CDN edge caching:** Images stream through the Express server rather than an edge CDN with presigned URLs.

### Recommended Future Migration Path (Zero Downtime)
1. Provision **Cloudflare R2** (10 GB/mo free, zero egress) or **Supabase Storage** (1 GB free) / **AWS S3**.
2. Add an optional `MEDIA_STORAGE_PROVIDER=s3` adapter behind `persistUploadedImage()` / `readUploadedMedia()` in `server/src/data/persistentStorage.ts` (keep `filename`, `mime_type`, `sha256`, `byte_size` metadata + add `object_key` / `remote_url` column).
3. Run a one-shot backfill script uploading existing rows from `civicsense_media` to the bucket, verify SHA-256, update `storage_backend='OBJECT_STORAGE'`, and redirect `/uploads/:filename` or proxy from R2/S3.

---

## 5. Neon API Key Security Review
`neon init` minted an **account-wide** MCP API key:
- **ID:** `3678546`
- **Name:** `neon-cli-mcp-20261224T173412Z-0d08`
- **Scope:** Full account access across all organizations (used **only** by the optional Antigravity Neon MCP server).

**Is it required by the CivicSense app?** **No.** The runtime backend only uses `DATABASE_URL` (standard Postgres credential scoped to the database).

**Recommendation:** Once Neon MCP setup/inspection is finished, revoke the account-level key:
```bash
neon api-keys revoke 3678546
```
And for future `pg` v9 compatibility, prefer `sslmode=verify-full` instead of `sslmode=require` on `DATABASE_URL`.
