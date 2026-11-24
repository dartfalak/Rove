import { db } from './index.ts';
import { users } from './schema.ts';

export async function seedDatabaseIfEmpty() {
  try {
    const existingUsers = await db.select().from(users);
    if (existingUsers.length > 0) {
      return;
    }

    console.log('Initializing Rove core administrator account (no dummy students or demo drivers)...');

    await db.insert(users).values({
      uid: 'admin-uniride-001',
      email: 'admin@uniride.edu',
      fullName: 'Transport Admin Office',
      phone: '',
      role: 'admin',
      emailVerified: true,
      emailVerifiedAt: new Date(),
      phoneVerified: true,
      phoneVerifiedAt: new Date(),
    });

    console.log('Rove core administrator initialized cleanly.');
  } catch (err) {
    console.error('Failed to initialize database:', err);
  }
}
