import { createPool, db } from './index.ts';
import {
  driverLocations,
  driverProfiles,
  users,
  vehicles,
} from './schema.ts';
import { eq } from 'drizzle-orm';
import { hashPassword } from '../server/authHelper.ts';

export async function seedDatabaseIfEmpty() {
  try {
    const existingUsers = await db.select().from(users);
    if (existingUsers.length > 0) {
      console.log('Database already initialized. Ensuring drivers have passwords...');
      // Update any driver without password hash
      const driversWithoutPass = await db.select().from(users).where(eq(users.role, 'driver'));
      for (const d of driversWithoutPass) {
        if (!d.passwordHash) {
          await db
            .update(users)
            .set({ passwordHash: hashPassword('driver123') })
            .where(eq(users.id, d.id));
        }
      }
      return;
    }

    console.log('Seeding UniRide core driver and administrator accounts (no dummy students)...');

    // 1. Insert Admin
    await db.insert(users).values({
      uid: 'admin-uniride-001',
      email: 'admin@uniride.edu',
      fullName: 'Transport Admin Office',
      phone: '+92 51 9049500',
      role: 'admin',
      passwordHash: hashPassword('admin123'),
    });

    // 2. Insert 4 University Drivers (Each owns and operates their dedicated van)
    const driverSeedData = [
      {
        uid: 'driver-tariq-001',
        email: 'tariq.driver@uniride.edu',
        password: 'driver123',
        fullName: 'Tariq Mahmood',
        phone: '+92 300 5123456',
        license: 'ISB-DL-88219',
        reg: 'ICT-782',
        model: 'Toyota HiAce Grand Cabin (14-Seater)',
        color: 'Pearl White',
        capacity: 14,
        lat: 33.7050,
        lng: 73.0420,
        isSharing: true,
      },
      {
        uid: 'driver-rashid-002',
        email: 'rashid.driver@uniride.edu',
        password: 'driver123',
        fullName: 'Rashid Ahmed',
        phone: '+92 333 4987654',
        license: 'RWP-DL-64210',
        reg: 'LEA-419',
        model: 'Nissan Urvan NV350 (14-Seater)',
        color: 'Metallic Silver',
        capacity: 14,
        lat: 33.6050,
        lng: 73.0380,
        isSharing: false,
      },
      {
        uid: 'driver-kamran-003',
        email: 'kamran.driver@uniride.edu',
        password: 'driver123',
        fullName: 'Kamran Ali',
        phone: '+92 312 9876543',
        license: 'ISB-DL-91823',
        reg: 'RWP-605',
        model: 'Toyota HiAce Commuter (14-Seater)',
        color: 'White',
        capacity: 14,
        lat: 33.6620,
        lng: 73.0710,
        isSharing: false,
      },
      {
        uid: 'driver-naveed-004',
        email: 'naveed.driver@uniride.edu',
        password: 'driver123',
        fullName: 'Naveed Iqbal',
        phone: '+92 345 1122334',
        license: 'ISB-DL-43219',
        reg: 'ISB-912',
        model: 'Hyundai H-1 Van (12-Seater)',
        color: 'Charcoal Grey',
        capacity: 12,
        lat: 33.5650,
        lng: 73.1150,
        isSharing: false,
      },
    ];

    for (const d of driverSeedData) {
      const [u] = await db
        .insert(users)
        .values({
          uid: d.uid,
          email: d.email,
          fullName: d.fullName,
          phone: d.phone,
          role: 'driver',
          passwordHash: hashPassword(d.password),
        })
        .returning();

      const [dp] = await db
        .insert(driverProfiles)
        .values({
          userId: u.id,
          licenseNumber: d.license,
          phone: d.phone,
          emergencyContact: '+92 51 9049599',
          status: 'active',
          isAvailable: true,
        })
        .returning();

      await db.insert(vehicles).values({
        driverId: dp.id,
        registrationNumber: d.reg,
        model: d.model,
        color: d.color,
        capacity: d.capacity,
      });

      await db.insert(driverLocations).values({
        driverId: dp.id,
        latitude: d.lat,
        longitude: d.lng,
        heading: 45,
        speed: d.isSharing ? 35 : 0,
        isSharing: d.isSharing,
        lastAddress: d.isSharing ? 'Approaching Sector F-8 Markaz' : 'Base Parking',
      });
    }

    console.log('UniRide drivers and vehicles initialized cleanly. No dummy students present.');
  } catch (err) {
    console.error('Failed to seed database:', err);
  }
}
