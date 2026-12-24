import { Request, Response } from 'express';
import crypto from 'crypto';
import { loadDb, saveDb } from '../data/database.js';
import { awaitDurableCommit } from '../data/persistentStorage.js';
import { hashPassword, sanitizeUser, signToken, verifyPassword } from '../middleware/auth.middleware.js';
import { User } from '../types/index.js';
import { cleanText, isValidEmail } from '../utils/validation.js';

export const login = (req: Request, res: Response) => {
  const { email, password } = req.body || {};
  if (!isValidEmail(email) || !password) {
    return res.status(400).json({ success: false, message: 'A valid email and password are required.' });
  }

  const db = loadDb();
  const user = db.users.find((u) => u.email.toLowerCase() === String(email).trim().toLowerCase());
  if (!user || !verifyPassword(String(password), user)) {
    return res.status(401).json({ success: false, message: 'Invalid email or password.' });
  }

  const token = signToken(user);
  res.json({
    success: true,
    data: {
      token,
      user: sanitizeUser(user),
    },
  });
};

export const register = async (req: Request, res: Response) => {
  const { name, email, password, wardId } = req.body || {};
  if (!cleanText(name) || !isValidEmail(email) || !password) {
    return res.status(400).json({ success: false, message: 'Name, valid email, and password are required.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
  }

  const db = loadDb();
  const exists = db.users.some((u) => u.email.toLowerCase() === String(email).trim().toLowerCase());
  if (exists) {
    return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
  }

  const { hash, salt } = hashPassword(String(password));
  const newUser: User = {
    id: `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    name: String(name).trim(),
    email: String(email).trim().toLowerCase(),
    passwordHash: hash,
    passwordSalt: salt,
    role: 'CITIZEN', // Self-registration always defaults to CITIZEN for security
    wardId: wardId || db.wards[0]?.id,
    civicPoints: 10,
    createdAt: new Date().toISOString(),
    isDemoData: false,
  };

  db.users.push(newUser);
  saveDb(db);
  try {
    await awaitDurableCommit({ includeCore: true });
  } catch (err) {
    return res.status(503).json({
      success: false,
      message: err instanceof Error ? err.message : 'Account could not be durably committed.',
    });
  }

  const token = signToken(newUser);
  res.status(201).json({
    success: true,
    data: {
      token,
      user: sanitizeUser(newUser),
    },
  });
};

export const getMe = (req: Request, res: Response) => {
  if (!req.authUser) {
    return res.status(401).json({ success: false, message: 'Not authenticated.' });
  }
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser!.userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }
  res.json({ success: true, data: sanitizeUser(user) });
};
