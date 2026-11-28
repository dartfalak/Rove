import { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { approvedDriverEmails, driverProfiles, studentProfiles, users } from '../db/schema.ts';
import { and, eq, ne, sql } from 'drizzle-orm';
import { verifyToken } from '../server/authHelper.ts';

export interface AppUser {
  id: number;
  uid: string;
  email: string | null;
  fullName: string;
  phone: string;
  role: 'student' | 'driver' | 'admin';
  avatarUrl?: string | null;
}

export interface AuthRequest extends Request {
  user?: AppUser;
}

/**
 * Authenticates requests strictly via a cryptographically signed Bearer token
 * and loads the authoritative user record and role from the database.
 */
export const authenticateUser = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;

  try {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required' });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required' });
    }

    let resolvedUid: string | null = null;
    let resolvedId: number | null = null;

    // Verify internal HMAC-signed session token
    const verified = verifyToken(token);
    if (verified && verified.uid) {
      resolvedUid = verified.uid;
      if (typeof verified.id === 'number') {
        resolvedId = verified.id;
      }
    } else {
      // Fallback: Firebase ID token verification
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        resolvedUid = decoded.uid;
      } catch {
        return res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
      }
    }

    if (!resolvedUid) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required' });
    }

    // Always resolve authoritative user & role directly from PostgreSQL (never trust client/token role)
    const existingUsers = await db
      .select()
      .from(users)
      .where(eq(users.uid, resolvedUid))
      .limit(1);

    if (existingUsers.length === 0) {
      return res.status(401).json({ error: 'Unauthorized: User not found in system' });
    }

    const found = existingUsers[0];
    if (resolvedId !== null && found.id !== resolvedId) {
      return res.status(401).json({ error: 'Unauthorized: Token identity mismatch' });
    }

    if (found.role !== 'student' && found.role !== 'driver' && found.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied: Invalid account role' });
    }

    req.user = found as AppUser;
    return next();
  } catch (err) {
    console.error('Authentication error:', err);
    return res.status(500).json({ error: 'Internal authentication error' });
  }
};

export const requireStudent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user || req.user.role !== 'student') {
    return res.status(403).json({ error: 'Access denied: Student access only' });
  }

  try {
    // Reject if user holds a conflicting driver profile in the database
    const conflictingDriver = await db
      .select({ id: driverProfiles.id })
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, req.user.id))
      .limit(1);

    if (conflictingDriver.length > 0) {
      return res.status(403).json({ error: 'Access denied: Conflicting account role detected' });
    }

    const studentRecord = await db
      .select({ id: studentProfiles.id })
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, req.user.id))
      .limit(1);

    if (studentRecord.length === 0) {
      return res.status(403).json({ error: 'Access denied: Valid student profile required' });
    }

    return next();
  } catch (err) {
    console.error('Error verifying student authorization:', err);
    return res.status(500).json({ error: 'Authorization check failed' });
  }
};

export const requireDriver = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user || req.user.role !== 'driver') {
    return res.status(403).json({ error: 'Access denied: Driver access only' });
  }

  try {
    // Reject if user holds a conflicting student profile in the database
    const conflictingStudent = await db
      .select({ id: studentProfiles.id })
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, req.user.id))
      .limit(1);

    if (conflictingStudent.length > 0) {
      return res.status(403).json({ error: 'Access denied: Conflicting account role detected' });
    }

    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, req.user.id))
      .limit(1);

    if (driverRecord.length === 0) {
      return res.status(403).json({
        error: 'Access denied: Driver profile not found.',
      });
    }

    const driverStatus = driverRecord[0].status;
    if (driverStatus === 'pending_approval') {
      return res.status(403).json({
        error:
          'Your registration is pending admin approval. You’ll be able to access the Driver Portal once your account is approved.',
      });
    }
    if (driverStatus === 'rejected') {
      return res.status(403).json({
        error: 'Your driver registration was rejected by the administrator. You cannot access the Driver Portal.',
      });
    }
    if (driverStatus !== 'approved') {
      return res.status(403).json({
        error: 'Access denied: Driver account is not approved.',
      });
    }

    // If driver has an email, ensure it has not been explicitly revoked by administrator
    const cleanEmail = (req.user.email || '').toLowerCase().trim();
    if (cleanEmail) {
      const whitelist = await db
        .select()
        .from(approvedDriverEmails)
        .where(sql`lower(trim(${approvedDriverEmails.email})) = ${cleanEmail}`)
        .limit(1);

      if (whitelist.length > 0 && whitelist[0].status === 'revoked') {
        return res.status(403).json({
          error: 'Access denied: Driver authorization has been revoked by the administrator.',
        });
      }
    }

    return next();
  } catch (err) {
    console.error('Error verifying driver approval status:', err);
    return res.status(500).json({ error: 'Authorization check failed' });
  }
};

export const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied: Admin access only' });
  }

  try {
    const conflictingStudent = await db
      .select({ id: studentProfiles.id })
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, req.user.id))
      .limit(1);

    if (conflictingStudent.length > 0) {
      return res.status(403).json({ error: 'Access denied: Conflicting account role detected' });
    }

    const activeDriverProfile = await db
      .select({ id: driverProfiles.id })
      .from(driverProfiles)
      .where(and(eq(driverProfiles.userId, req.user.id), ne(driverProfiles.status, 'inactive')))
      .limit(1);

    if (activeDriverProfile.length > 0) {
      return res.status(403).json({ error: 'Access denied: Conflicting driver role detected' });
    }

    return next();
  } catch (err) {
    console.error('Error verifying admin authorization:', err);
    return res.status(500).json({ error: 'Authorization check failed' });
  }
};
