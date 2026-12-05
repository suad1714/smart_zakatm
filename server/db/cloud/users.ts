import { eq } from 'drizzle-orm';
import { db } from './client.ts';
import { users } from '../../../src/db/schema.ts';

export async function getOrCreateUser(
  uid: string,
  email: string,
  name?: string | null,
) {
  try {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = (name || '').trim() || cleanEmail.split('@')[0] || 'Manobshetu Member';

    if (!uid.startsWith('user:')) {
      const existingByUid = await db
        .select()
        .from(users)
        .where(eq(users.uid, uid))
        .limit(1);

      if (!existingByUid[0]) {
        const fallbackUid = `user:${cleanEmail}`;
        const existingFallback = await db
          .select()
          .from(users)
          .where(eq(users.uid, fallbackUid))
          .limit(1);

        if (existingFallback[0]) {
          const upgraded = await db
            .update(users)
            .set({
              uid,
              email: cleanEmail,
              name: cleanName,
              updatedAt: new Date(),
            })
            .where(eq(users.id, existingFallback[0].id))
            .returning();
          if (upgraded[0]) {
            return upgraded[0];
          }
        }
      }
    }

    const result = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        name: cleanName,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          name: cleanName,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}

export async function resolveCloudSqlUserByEmail(
  email: string,
  name?: string | null,
) {
  try {
    const cleanEmail = email.trim().toLowerCase();
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, cleanEmail));

    const firebaseRow = rows.find((r) => !r.uid.startsWith('user:'));
    if (firebaseRow) {
      return firebaseRow;
    }
    if (rows[0]) {
      return rows[0];
    }
    return await getOrCreateUser(`user:${cleanEmail}`, cleanEmail, name);
  } catch (error) {
    console.error('Database query failed in resolveCloudSqlUserByEmail:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}

export async function getUserByUid(uid: string) {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in getUserByUid:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}

export async function updateUserProfileInCloudSql(
  uid: string,
  updates: { name?: string; phone?: string | null; preferredLanguage?: 'en' | 'bn' },
) {
  try {
    const patch: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (updates.name !== undefined) patch.name = updates.name.trim();
    if (updates.phone !== undefined) patch.phone = updates.phone ? updates.phone.trim() : null;
    if (updates.preferredLanguage !== undefined) {
      patch.preferredLanguage = updates.preferredLanguage;
    }

    const result = await db
      .update(users)
      .set(patch)
      .where(eq(users.uid, uid))
      .returning();

    return result[0] ?? null;
  } catch (error) {
    console.error('Database query failed in updateUserProfileInCloudSql:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}
