import { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import { awaitDurableCommit, persistUploadedImage } from '../data/persistentStorage.js';

// Lightweight security headers (no extra dependency required)
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self)');
  next();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

// Simple in-memory fixed-window rate limiter suitable for single-node deployments
export function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string }) {
  const buckets = new Map<string, RateBucket>();

  // Periodic cleanup to avoid unbounded memory growth
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets.entries()) {
      if (b.resetAt <= now) buckets.delete(k);
    }
  }, Math.max(options.windowMs, 60_000));
  if (cleanupTimer.unref) cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      return next();
    }

    existing.count += 1;
    if (existing.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        message: `Rate limit exceeded. Please retry in ${retryAfterSec}s.`,
      });
    }
    return next();
  };
}

// Magic-byte signature check for JPEG, PNG, and WebP images
export function isValidImageSignature(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;

    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng =
      bytesRead >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a;
    const isWebp =
      bytesRead >= 12 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP';

    return isJpeg || isPng || isWebp;
  } catch {
    return false;
  }
}

// Express middleware validating uploaded file signature, deleting spoofed files immediately,
// and mirroring valid uploads into durable storage (SQLite BLOB + PostgreSQL BYTEA when configured).
export async function verifyUploadedImage(req: Request, res: Response, next: NextFunction) {
  const file = req.file;
  if (!file) return next();

  if (!isValidImageSignature(file.path)) {
    fs.unlink(file.path, () => {});
    return res.status(400).json({
      success: false,
      message: 'Uploaded file is not a valid JPEG, PNG, or WebP image.',
    });
  }

  try {
    await persistUploadedImage(file.path, file.filename, file.mimetype);
  } catch (err) {
    console.error('[Storage] Durable image commit failed:', err instanceof Error ? err.message : err);
    return res.status(503).json({
      success: false,
      message: 'Image could not be durably committed to persistent storage. Please retry.',
    });
  }
  return next();
}

// Ensures every mutating API response (POST/PUT/PATCH/DELETE) waits for the atomic
// PostgreSQL BEGIN...COMMIT transaction to complete BEFORE returning HTTP 2xx to the client.
// If the commit fails, returns HTTP 503 instead of falsely reporting success.
export function requireDurableCommit(req: Request, res: Response, next: NextFunction) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    return next();
  }
  const origJson = res.json.bind(res);
  res.json = ((body?: unknown) => {
    if (res.statusCode >= 400) {
      return origJson(body);
    }
    awaitDurableCommit()
      .then(() => origJson(body))
      .catch((err: unknown) => {
        console.error('[Storage] Durable commit failed before response:', err instanceof Error ? err.message : err);
        if (!res.headersSent) {
          res.status(503);
          origJson({
            success: false,
            message: 'Database commit failed; change was not durably saved. Please retry.',
          });
        }
      });
    return res;
  }) as Response['json'];
  return next();
}
