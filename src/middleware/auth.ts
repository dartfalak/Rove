import { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { driverProfiles, users } from '../db/schema.ts';
import { eq } from 'drizzle-orm';
import { verifyToken } from '../server/authHelper.ts';

export interface AppUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  role: 'student' | 'driver' | 'admin';
  avatarUrl?: string | null;
}

export interface AuthRequest extends Request {
  user?: AppUser;
}

export const authenticateUser = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  const devUid = (req.headers['x-rove-user'] || req.headers['x-uniride-user']) as string | undefined;

  try {
    let resolvedUid: string | null = null;
    let resolvedEmail: string | null = null;
    let resolvedName: string | null = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split('Bearer ')[1].trim();

      // Check our internal signed token first
      const verified = verifyToken(token);
      if (verified) {
        resolvedUid = verified.uid;
        resolvedEmail = verified.email;
      } else {
        // Try Firebase ID token verification
        try {
          const decoded = await adminAuth.verifyIdToken(token);
          resolvedUid = decoded.uid;
          resolvedEmail = decoded.email || `${decoded.uid}@student.university.edu`;
          resolvedName = decoded.name || 'University Member';
        } catch (tokenErr) {
          if (devUid) {
            resolvedUid = devUid;
          } else {
            return res.status(401).json({ error: 'Unauthorized: Invalid token' });
          }
        }
      }
    } else if (devUid) {
      resolvedUid = devUid;
    }

    if (!resolvedUid) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required' });
    }

    // Look up user in database
    const existingUsers = await db.select().from(users).where(eq(users.uid, resolvedUid));
    if (existingUsers.length > 0) {
      const found = existingUsers[0];
      if (!found.phoneVerified && found.role !== 'admin') {
        return res.status(403).json({
          error: 'Please verify your phone number via SMS OTP before accessing your Rove account.',
          requiresPhoneVerification: true,
        });
      }
      req.user = found as AppUser;
      return next();
    }

    return res.status(401).json({ error: 'Unauthorized: User not found in system' });
  } catch (err: any) {
    console.error('Authentication error:', err);
    return res.status(500).json({ error: 'Internal authentication error' });
  }
};

export const requireStudent = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user || req.user.role !== 'student') {
    return res.status(403).json({ error: 'Access denied: Student access only' });
  }
  next();
};

export const requireDriver = async (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user || req.user.role !== 'driver') {
    return res.status(403).json({ error: 'Access denied: Driver access only' });
  }

  try {
    const driverRecord = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, req.user.id));

    if (driverRecord.length > 0) {
      if (driverRecord[0].status === 'pending_approval') {
        return res.status(403).json({
          error: 'Your driver account is pending approval by the administrator. Please contact Rove transport office.',
        });
      }
      if (driverRecord[0].status === 'rejected') {
        return res.status(403).json({
          error: 'Your driver account registration has been rejected by the administrator.',
        });
      }
    }
  } catch (err) {
    console.warn('Error verifying driver approval status:', err);
  }

  next();
};

export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied: Admin access only' });
  }
  next();
};
