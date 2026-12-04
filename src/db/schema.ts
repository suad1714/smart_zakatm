import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  phone: text('phone'),
  role: text('role').notNull().default('donor'),
  preferredLanguage: text('preferred_language').notNull().default('en'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const zakatCalculations = pgTable('zakat_calculations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  cashBdt: doublePrecision('cash_bdt').notNull().default(0),
  goldGrams: doublePrecision('gold_grams').notNull().default(0),
  silverGrams: doublePrecision('silver_grams').notNull().default(0),
  investmentsBdt: doublePrecision('investments_bdt').notNull().default(0),
  businessAssetsBdt: doublePrecision('business_assets_bdt').notNull().default(0),
  debtsBdt: doublePrecision('debts_bdt').notNull().default(0),
  netWealthBdt: doublePrecision('net_wealth_bdt').notNull().default(0),
  zakatDueBdt: doublePrecision('zakat_due_bdt').notNull().default(0),
  nisabBasis: text('nisab_basis').notNull().default('silver'),
  nisabThresholdBdt: doublePrecision('nisab_threshold_bdt').notNull().default(0),
  heldFullLunarYear: boolean('held_full_lunar_year').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const donations = pgTable('donations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull().default('zakat'),
  amountBdt: doublePrecision('amount_bdt').notNull(),
  paymentMethod: text('payment_method').notNull().default('bkash'),
  status: text('status').notNull().default('pending'),
  receiptRef: text('receipt_ref'),
  summaryLabel: text('summary_label').notNull().default('Verified Allocation'),
  anonymous: boolean('anonymous').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const volunteerProfiles = pgTable('volunteer_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  volunteerCode: text('volunteer_code').notNull().unique(),
  district: text('district').notNull(),
  skills: text('skills').notNull().default(''),
  availability: text('availability').notNull().default('weekends'),
  status: text('status').notNull().default('pending'),
  approvedHours: doublePrecision('approved_hours').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const bloodDonorProfiles = pgTable('blood_donor_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  bloodGroup: text('blood_group').notNull(),
  district: text('district').notNull(),
  isAvailable: boolean('is_available').notNull().default(true),
  lastDonationDate: text('last_donation_date'),
  verifiedDonationsCount: integer('verified_donations_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  zakatCalculations: many(zakatCalculations),
  donations: many(donations),
  volunteerProfile: one(volunteerProfiles, {
    fields: [users.id],
    references: [volunteerProfiles.userId],
  }),
  bloodDonorProfile: one(bloodDonorProfiles, {
    fields: [users.id],
    references: [bloodDonorProfiles.userId],
  }),
}));

export const zakatCalculationsRelations = relations(zakatCalculations, ({ one }) => ({
  user: one(users, {
    fields: [zakatCalculations.userId],
    references: [users.id],
  }),
}));

export const donationsRelations = relations(donations, ({ one }) => ({
  user: one(users, {
    fields: [donations.userId],
    references: [users.id],
  }),
}));

export const volunteerProfilesRelations = relations(volunteerProfiles, ({ one }) => ({
  user: one(users, {
    fields: [volunteerProfiles.userId],
    references: [users.id],
  }),
}));

export const bloodDonorProfilesRelations = relations(bloodDonorProfiles, ({ one }) => ({
  user: one(users, {
    fields: [bloodDonorProfiles.userId],
    references: [users.id],
  }),
}));
