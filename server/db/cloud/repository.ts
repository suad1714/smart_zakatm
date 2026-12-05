import { desc, eq } from 'drizzle-orm';
import { db } from './client.ts';
import {
  bloodDonorProfiles,
  donations,
  users,
  volunteerProfiles,
  zakatCalculations,
} from '../../../src/db/schema.ts';
import { getOrCreateUser, resolveCloudSqlUserByEmail } from './users.ts';

export interface SaveZakatCalcInput {
  cashBdt: number;
  goldGrams: number;
  silverGrams: number;
  investmentsBdt: number;
  businessAssetsBdt: number;
  debtsBdt: number;
  netWealthBdt: number;
  zakatDueBdt: number;
  nisabBasis: string;
  nisabThresholdBdt: number;
  heldFullLunarYear: boolean;
}

export interface SaveDonationInput {
  type: 'zakat' | 'donation';
  amountBdt: number;
  paymentMethod: string;
  status: string;
  receiptRef?: string | null;
  summaryLabel: string;
  anonymous?: boolean;
}

export async function saveZakatCalculationToCloudSql(
  uid: string,
  email: string,
  name: string,
  input: SaveZakatCalcInput,
) {
  try {
    const userRow = uid.startsWith('user:')
      ? await resolveCloudSqlUserByEmail(email, name)
      : await getOrCreateUser(uid, email, name);
    const inserted = await db
      .insert(zakatCalculations)
      .values({
        userId: userRow.id,
        cashBdt: input.cashBdt,
        goldGrams: input.goldGrams,
        silverGrams: input.silverGrams,
        investmentsBdt: input.investmentsBdt,
        businessAssetsBdt: input.businessAssetsBdt,
        debtsBdt: input.debtsBdt,
        netWealthBdt: input.netWealthBdt,
        zakatDueBdt: input.zakatDueBdt,
        nisabBasis: input.nisabBasis,
        nisabThresholdBdt: input.nisabThresholdBdt,
        heldFullLunarYear: input.heldFullLunarYear,
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database query failed in saveZakatCalculationToCloudSql:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}

export async function listUserZakatCalculationsFromCloudSql(uid: string) {
  try {
    return await db
      .select({
        id: zakatCalculations.id,
        userId: zakatCalculations.userId,
        cashBdt: zakatCalculations.cashBdt,
        goldGrams: zakatCalculations.goldGrams,
        silverGrams: zakatCalculations.silverGrams,
        investmentsBdt: zakatCalculations.investmentsBdt,
        businessAssetsBdt: zakatCalculations.businessAssetsBdt,
        debtsBdt: zakatCalculations.debtsBdt,
        netWealthBdt: zakatCalculations.netWealthBdt,
        zakatDueBdt: zakatCalculations.zakatDueBdt,
        nisabBasis: zakatCalculations.nisabBasis,
        nisabThresholdBdt: zakatCalculations.nisabThresholdBdt,
        heldFullLunarYear: zakatCalculations.heldFullLunarYear,
        createdAt: zakatCalculations.createdAt,
      })
      .from(zakatCalculations)
      .innerJoin(users, eq(zakatCalculations.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(zakatCalculations.createdAt), desc(zakatCalculations.id))
      .limit(50);
  } catch (error) {
    console.error('Database query failed in listUserZakatCalculationsFromCloudSql:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}

export async function recordDonationToCloudSql(
  uid: string,
  email: string,
  name: string,
  input: SaveDonationInput,
) {
  try {
    const userRow = uid.startsWith('user:')
      ? await resolveCloudSqlUserByEmail(email, name)
      : await getOrCreateUser(uid, email, name);
    const inserted = await db
      .insert(donations)
      .values({
        userId: userRow.id,
        type: input.type,
        amountBdt: input.amountBdt,
        paymentMethod: input.paymentMethod,
        status: input.status,
        receiptRef: input.receiptRef ?? null,
        summaryLabel: input.summaryLabel,
        anonymous: Boolean(input.anonymous),
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database query failed in recordDonationToCloudSql:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}

export async function listUserDonationsFromCloudSql(uid: string) {
  try {
    return await db
      .select({
        id: donations.id,
        userId: donations.userId,
        type: donations.type,
        amountBdt: donations.amountBdt,
        paymentMethod: donations.paymentMethod,
        status: donations.status,
        receiptRef: donations.receiptRef,
        summaryLabel: donations.summaryLabel,
        anonymous: donations.anonymous,
        createdAt: donations.createdAt,
      })
      .from(donations)
      .innerJoin(users, eq(donations.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(donations.createdAt), desc(donations.id))
      .limit(100);
  } catch (error) {
    console.error('Database query failed in listUserDonationsFromCloudSql:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}

export async function getUserCloudProfileBundle(uid: string) {
  try {
    const [userRows, calcRows, donationRows, volRows, bloodRows] = await Promise.all([
      db.select().from(users).where(eq(users.uid, uid)).limit(1),
      listUserZakatCalculationsFromCloudSql(uid),
      listUserDonationsFromCloudSql(uid),
      db
        .select({
          id: volunteerProfiles.id,
          volunteerCode: volunteerProfiles.volunteerCode,
          district: volunteerProfiles.district,
          skills: volunteerProfiles.skills,
          availability: volunteerProfiles.availability,
          status: volunteerProfiles.status,
          approvedHours: volunteerProfiles.approvedHours,
        })
        .from(volunteerProfiles)
        .innerJoin(users, eq(volunteerProfiles.userId, users.id))
        .where(eq(users.uid, uid))
        .limit(1),
      db
        .select({
          id: bloodDonorProfiles.id,
          bloodGroup: bloodDonorProfiles.bloodGroup,
          district: bloodDonorProfiles.district,
          isAvailable: bloodDonorProfiles.isAvailable,
          lastDonationDate: bloodDonorProfiles.lastDonationDate,
          verifiedDonationsCount: bloodDonorProfiles.verifiedDonationsCount,
        })
        .from(bloodDonorProfiles)
        .innerJoin(users, eq(bloodDonorProfiles.userId, users.id))
        .where(eq(users.uid, uid))
        .limit(1),
    ]);

    return {
      user: userRows[0] ?? null,
      zakatCalculations: calcRows,
      donations: donationRows,
      volunteerProfile: volRows[0] ?? null,
      bloodDonorProfile: bloodRows[0] ?? null,
    };
  } catch (error) {
    console.error('Database query failed in getUserCloudProfileBundle:', error instanceof Error ? error.message : 'Unknown error');
    throw new Error('Database query failed. Please try again later.');
  }
}
