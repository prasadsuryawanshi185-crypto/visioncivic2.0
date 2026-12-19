import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { PublicUser, User, UserRole } from '../types/index.js';

let cachedSecret: string | null = null;

function getTokenSecret(): string {
  if (cachedSecret) return cachedSecret;
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
    cachedSecret = process.env.JWT_SECRET.trim();
    return cachedSecret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET (>=16 chars) must be set in production.');
  }
  console.warn('[Security] JWT_SECRET not set — using ephemeral CSPRNG dev secret (sessions reset on restart).');
  cachedSecret = crypto.randomBytes(32).toString('hex');
  return cachedSecret;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, user: User): boolean {
  const { hash } = hashPassword(password, user.passwordSalt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.passwordHash, 'hex'));
}

export interface TokenPayload {
  userId: string;
  role: Exclude<UserRole, 'PUBLIC'>;
  email: string;
  name: string;
  contractorId?: string;
  wardId?: string;
  exp: number;
}

export function signToken(user: User): string {
  const payload: TokenPayload = {
    userId: user.id,
    role: user.role,
    email: user.email,
    name: user.name,
    contractorId: user.contractorId,
    wardId: user.wardId,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getTokenSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, signature] = parts;
    const expected = crypto
      .createHmac('sha256', getTokenSecret())
      .update(`${header}.${body}`)
      .digest('base64url');
    if (signature.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sanitizeUser(user: User): PublicUser {
  const { passwordHash: _ph, passwordSalt: _ps, ...pub } = user;
  return pub;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: TokenPayload;
    }
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    const payload = verifyToken(token);
    if (payload) req.authUser = payload;
  }
  next();
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Authentication required. Please sign in.' });
  }
  const token = header.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ success: false, message: 'Invalid or expired session token.' });
  }
  req.authUser = payload;
  next();
}

export function requireRole(...roles: Array<Exclude<UserRole, 'PUBLIC'>>) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (!roles.includes(req.authUser.role)) {
      return res.status(403).json({
        success: false,
        message: `Access denied. Required role: ${roles.join(' or ')}.`,
      });
    }
    next();
  };
}
