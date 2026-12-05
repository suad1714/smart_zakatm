import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebaseAdmin.ts';
import { getOrCreateUser } from '../db/cloud/users.ts';

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  cloudUserId?: number;
}

export const requireFirebaseAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Unauthorized: Missing token.' },
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decodedToken;

    const synced = await getOrCreateUser(
      decodedToken.uid,
      decodedToken.email || `${decodedToken.uid}@users.manobshetu.local`,
      decodedToken.name || null,
    );
    req.cloudUserId = synced.id;
    next();
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Invalid token';
    console.warn('Firebase ID token verification failed:', msg);
    res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Unauthorized: Invalid token.' },
    });
  }
};
