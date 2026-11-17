import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import { serverConfig } from '../config';

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath = serverConfig.sqliteDbPath;
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  initializeSchema(db);
  seedInitialData(db);
  ensureApprovedKnowledgeItems(db);

  dbInstance = db;
  return db;
}

export function resetDbForTests(db: DatabaseSync): void {
  dbInstance = db;
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'donor',
      status TEXT NOT NULL DEFAULT 'active',
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      preferred_language TEXT NOT NULL DEFAULT 'en',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      last_active_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contact TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'login',
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS zakat_calculations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cash INTEGER NOT NULL,
      gold_g REAL NOT NULL,
      silver_g REAL NOT NULL,
      investments INTEGER NOT NULL,
      debts INTEGER NOT NULL,
      zakatable_wealth INTEGER NOT NULL,
      net_wealth INTEGER NOT NULL,
      zakat_due INTEGER NOT NULL,
      nisab_basis TEXT NOT NULL,
      nisab_threshold INTEGER NOT NULL,
      held_full_lunar_year INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recipients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      name_bn TEXT NOT NULL,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      category_bn TEXT NOT NULL,
      default_percent INTEGER NOT NULL DEFAULT 0,
      scholar_approved INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_id INTEGER NOT NULL REFERENCES recipients(id),
      title TEXT NOT NULL,
      title_bn TEXT NOT NULL,
      category TEXT NOT NULL,
      goal_bdt INTEGER NOT NULL,
      raised_bdt INTEGER NOT NULL DEFAULT 0,
      verified_partner INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patient_cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_id INTEGER NOT NULL REFERENCES recipients(id),
      case_ref TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      title_bn TEXT NOT NULL,
      category TEXT NOT NULL,
      amount_needed_bdt INTEGER NOT NULL,
      raised_bdt INTEGER NOT NULL DEFAULT 0,
      hospital_verified INTEGER NOT NULL DEFAULT 1,
      anonymised_patient_id TEXT NOT NULL,
      bill_ref TEXT NOT NULL,
      summary TEXT NOT NULL,
      summary_bn TEXT NOT NULL,
      verification_status TEXT NOT NULL DEFAULT 'verified',
      submitted_date_label TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS donations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      date TEXT NOT NULL,
      type TEXT NOT NULL,
      amount_bdt INTEGER NOT NULL,
      anonymous INTEGER NOT NULL DEFAULT 0,
      recurring INTEGER NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      provider_reference TEXT,
      idempotency_key TEXT UNIQUE,
      is_sandbox INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      plan_id INTEGER,
      summary_label TEXT NOT NULL,
      people_helped_estimate INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      donation_id INTEGER NOT NULL REFERENCES donations(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES recipients(id),
      case_id INTEGER REFERENCES patient_cases(id),
      campaign_id INTEGER REFERENCES campaigns(id),
      bill_or_campaign_ref TEXT NOT NULL,
      anonymised_patient_id TEXT,
      amount_bdt INTEGER NOT NULL,
      percent REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      donation_id INTEGER UNIQUE NOT NULL REFERENCES donations(id) ON DELETE CASCADE,
      receipt_ref TEXT UNIQUE NOT NULL,
      issued_at TEXT NOT NULL,
      verification_token TEXT NOT NULL,
      scholar_eligibility_note TEXT
    );

    CREATE TABLE IF NOT EXISTS auto_pay_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      amount_bdt INTEGER NOT NULL,
      schedule TEXT NOT NULL,
      method TEXT NOT NULL,
      next_run_at TEXT NOT NULL,
      notice_sent_at TEXT,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      status TEXT NOT NULL DEFAULT 'active',
      allocations_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS language_preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_or_session TEXT UNIQUE NOT NULL,
      language_code TEXT NOT NULL DEFAULT 'en',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ramadan_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      year INTEGER NOT NULL,
      target_amount_bdt INTEGER NOT NULL,
      planned_amount_bdt INTEGER NOT NULL,
      saved_zakat_calculation_id INTEGER REFERENCES zakat_calculations(id),
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id INTEGER NOT NULL REFERENCES ramadan_plans(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      channel TEXT NOT NULL,
      scheduled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      consent INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_or_session TEXT NOT NULL,
      language_code TEXT NOT NULL DEFAULT 'en',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      message_text TEXT NOT NULL,
      safety_flag TEXT,
      citations_json TEXT,
      escalate_to_scholar INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approved_knowledge_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic TEXT NOT NULL,
      language TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      source TEXT NOT NULL,
      scholar_approval_status TEXT NOT NULL DEFAULT 'approved',
      version TEXT NOT NULL DEFAULT '1.0'
    );

    CREATE TABLE IF NOT EXISTS system_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

function seedInitialData(db: DatabaseSync): void {
  const existingUsers = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (existingUsers.cnt > 0) return;

  const now = new Date().toISOString();
  const donorHash = bcrypt.hashSync('DonorPass123!', 10);
  const adminHash = bcrypt.hashSync('AdminPass123!', 10);

  db.prepare(
    `INSERT INTO users (name, email, phone, password_hash, role, status, preferred_language, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', 'en', ?)`,
  ).run('Rahim Ahmed', 'rahim@example.com', '+8801711000001', donorHash, 'donor', now);

  db.prepare(
    `INSERT INTO users (name, email, phone, password_hash, role, status, preferred_language, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', 'en', ?)`,
  ).run('Nadia Karim (Admin)', 'admin@smartzakat.org', '+8801711000002', adminHash, 'admin', now);

  // Seed System Config (Gold/Silver prices, Nisab basis, Ramadan 2027 dates)
  db.prepare(
    `INSERT INTO system_config (key, value, updated_at) VALUES (?, ?, ?)`,
  ).run('zakat_config', JSON.stringify(serverConfig.defaultZakatConfig), now);

  // Seed 4 Recipients (SRS A-3: default 40%, 35%, 25%, 0%)
  const insertRecipient = db.prepare(
    `INSERT INTO recipients (name, name_bn, type, category, category_bn, default_percent, scholar_approved, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
  );
  insertRecipient.run('City Hospital', 'সিটি হাসপাতাল', 'hospital', 'Patient bills', 'রোগীর বিল', 40, 1);
  insertRecipient.run('Mercy Medical Centre', 'মার্সি মেডিকেল সেন্টার', 'hospital', 'Surgeries', 'অস্ত্রোপচার', 35, 1);
  insertRecipient.run('Care Foundation', 'কেয়ার ফাউন্ডেশন', 'charity', 'Charity - medicine', 'দাতব্য - ওষুধ', 25, 1);
  insertRecipient.run('Orphan Aid Trust', 'অরফান এইড ট্রাস্ট', 'charity', 'Charity - food', 'দাতব্য - খাদ্য', 0, 1);

  // Seed Verified Campaigns
  const insertCampaign = db.prepare(
    `INSERT INTO campaigns (recipient_id, title, title_bn, category, goal_bdt, raised_bdt, verified_partner, is_active, is_demo, image_url)
     VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1, ?)`,
  );
  insertCampaign.run(
    2,
    'Emergency Surgery Fund',
    'জরুরি সার্জারি তহবিল',
    'surgery',
    100000,
    72000,
    '/src/assets/images/case_hospital_care_1794931514065.jpg',
  );
  insertCampaign.run(
    1,
    'Free Dialysis Centre',
    'বিনামূল্যে ডায়ালাইসিস কেন্দ্র',
    'dialysis',
    100000,
    45000,
    '/src/assets/images/case_hospital_care_1794931514065.jpg',
  );
  insertCampaign.run(
    3,
    'Child Medicine Pack',
    'শিশু চিকিৎসা ওষুধ প্যাক',
    'medicine',
    100000,
    60000,
    '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
  );

  // Seed Hospital-Verified Patient Cases (3 active verified + 3 pending review for Admin Queue)
  const insertCase = db.prepare(
    `INSERT INTO patient_cases (
       recipient_id, case_ref, title, title_bn, category, amount_needed_bdt, raised_bdt,
       hospital_verified, anonymised_patient_id, bill_ref, summary, summary_bn,
       verification_status, submitted_date_label, is_demo, image_url
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  );
  insertCase.run(
    1,
    '#A-2291',
    'Heart surgery',
    'হৃদরোগের অস্ত্রোপচার',
    'surgery',
    90000,
    58500,
    1,
    'P-***41',
    'Bill #A-2291',
    'Hospital-confirmed cardiac valve procedure for an eligible low-income patient.',
    'অসহায় ও যোগ্য রোগীর জন্য হাসপাতাল কর্তৃক নিশ্চিতকৃত হৃদরোগের অস্ত্রোপচার।',
    'verified',
    '10 Nov 2026',
    '/src/assets/images/case_hospital_care_1794931514065.jpg',
  );
  insertCase.run(
    2,
    '#B-1180',
    'Dialysis, 3 months',
    'ডায়ালাইসিস, ৩ মাস',
    'dialysis',
    36000,
    10800,
    1,
    'P-***17',
    'Bill #M-5530',
    'Three-month renal dialysis cycle verified by Mercy Medical billing office.',
    'মার্সি মেডিকেল বিলিং অফিস কর্তৃক যাচাইকৃত তিন মাসের ডায়ালাইসিস চিকিৎসা।',
    'verified',
    '12 Nov 2026',
    '/src/assets/images/case_hospital_care_1794931514065.jpg',
  );
  insertCase.run(
    3,
    '#C-0742',
    'Child cancer care',
    'শিশু ক্যান্সার চিকিৎসা',
    'medicine',
    150000,
    120000,
    1,
    'P-***88',
    'Bill #C-0742',
    'Essential pediatric oncology medication cycle verified by partner hospital.',
    'অংশীদার হাসপাতাল কর্তৃক যাচাইকৃত শিশু ক্যান্সার চিকিৎসার প্রয়োজনীয় ওষুধ।',
    'verified',
    '14 Nov 2026',
    '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
  );
  insertCase.run(
    1,
    '#D-3012',
    'Orthopedic trauma care',
    'অর্থোপেডিক ট্রমা চিকিৎসা',
    'surgery',
    65000,
    0,
    0,
    'P-***62',
    'Bill #D-3012',
    'Awaiting final hospital billing signature.',
    'হাসপাতালের চূড়ান্ত স্বাক্ষরের অপেক্ষায়।',
    'pending_review',
    'Today',
    '/src/assets/images/case_hospital_care_1794931514065.jpg',
  );
  insertCase.run(
    2,
    '#E-4109',
    'Kidney dialysis support',
    'কিডনি ডায়ালাইসিস সহায়তা',
    'dialysis',
    42000,
    0,
    0,
    'P-***29',
    'Bill #E-4109',
    'Pending medical eligibility review.',
    'চিকিৎসা যোগ্যতা পর্যালোচনার অপেক্ষায়।',
    'pending_review',
    'Yesterday',
    '/src/assets/images/case_hospital_care_1794931514065.jpg',
  );
  insertCase.run(
    3,
    '#F-5281',
    'Pediatric respiratory meds',
    'শিশু শ্বাসযন্ত্রের ওষুধ',
    'medicine',
    28000,
    0,
    0,
    'P-***93',
    'Bill #F-5281',
    'Awaiting partner clinic invoice check.',
    'ক্লিনিক ইনভয়েস যাচাইয়ের অপেক্ষায়।',
    'pending_review',
    '15 Nov',
    '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
  );

  // Seed Rahim's saved calculation (BDT 530,000 zakatable - BDT 30,000 debts = BDT 500,000 net -> BDT 12,500 due)
  const calcRes = db
    .prepare(
      `INSERT INTO zakat_calculations (
        user_id, cash, gold_g, silver_g, investments, debts,
        zakatable_wealth, net_wealth, zakat_due, nisab_basis, nisab_threshold,
        held_full_lunar_year, created_at
      ) VALUES (1, 410000, 0, 0, 120000, 30000, 530000, 500000, 12500, 'silver', 88792, 1, ?)`,
    )
    .run('2026-10-01T09:00:00Z');

  // Seed Ramadan 2027 Plan for Rahim
  const planRes = db
    .prepare(
      `INSERT INTO ramadan_plans (user_id, year, target_amount_bdt, planned_amount_bdt, saved_zakat_calculation_id, status, notes, updated_at)
       VALUES (1, 2027, 50000, 22500, ?, 'active', 'Split across pre-Ramadan, mid-month, and final 10 nights.', ?)`,
    )
    .run(calcRes.lastInsertRowid, now);

  db.prepare(
    `INSERT INTO reminders (user_id, plan_id, label, channel, scheduled_at, status, consent, created_at)
     VALUES (1, ?, 'Pre-Ramadan asset review reminder', 'email', '2027-02-01T09:00:00Z', 'active', 1, ?)`,
  ).run(planRes.lastInsertRowid, now);

  // Seed Rahim's 4 consistent historical demo donations totalling BDT 87,500 (resolving SRS D-2!)
  // 12,500 (Zakat, 04 Oct 2026) + 25,000 (Donation, 12 Mar 2026) + 45,000 (Zakat, 10 Mar 2025) + 5,000 (Zakat, 02 Mar 2024) = 87,500
  const insertDonation = db.prepare(
    `INSERT INTO donations (
       user_id, date, type, amount_bdt, anonymous, recurring, payment_method, status,
       provider_reference, idempotency_key, is_sandbox, is_demo, plan_id, summary_label,
       people_helped_estimate, created_at
     ) VALUES (1, ?, ?, ?, 0, 0, ?, 'succeeded', ?, ?, 1, 1, ?, ?, ?, ?)`,
  );

  const d1 = insertDonation.run(
    '2026-10-04T10:30:00Z',
    'zakat',
    12500,
    'bkash',
    'BK-DEMO-10482',
    'seed-zk-10482',
    null,
    '3 recipients',
    14,
    '2026-10-04T10:30:00Z',
  );
  db.prepare(
    `INSERT INTO allocations (donation_id, recipient_id, case_id, campaign_id, bill_or_campaign_ref, anonymised_patient_id, amount_bdt, percent)
     VALUES (?, 1, 1, NULL, 'City Hospital - Bill #A-2291 (Heart surgery)', 'P-***41', 5000, 40)`,
  ).run(d1.lastInsertRowid);
  db.prepare(
    `INSERT INTO allocations (donation_id, recipient_id, case_id, campaign_id, bill_or_campaign_ref, anonymised_patient_id, amount_bdt, percent)
     VALUES (?, 2, 2, NULL, 'Mercy Medical - Bill #M-5530 (Dialysis)', 'P-***17', 4375, 35)`,
  ).run(d1.lastInsertRowid);
  db.prepare(
    `INSERT INTO allocations (donation_id, recipient_id, case_id, campaign_id, bill_or_campaign_ref, anonymised_patient_id, amount_bdt, percent)
     VALUES (?, 3, NULL, 3, 'Care Foundation - Medicine pack (12 patients)', NULL, 3125, 25)`,
  ).run(d1.lastInsertRowid);
  db.prepare(
    `INSERT INTO receipts (donation_id, receipt_ref, issued_at, verification_token, scholar_eligibility_note)
     VALUES (?, 'ZK-10482', '2026-10-04T10:30:05Z', 'verify-zk-10482-demo', 'Scholar-reviewed Zakat distribution paid directly to verified providers.')`,
  ).run(d1.lastInsertRowid);

  const d2 = insertDonation.run(
    '2026-03-12T14:15:00Z',
    'donation',
    25000,
    'card',
    'CD-DEMO-10319',
    'seed-dn-10319',
    null,
    'Free Dialysis Centre',
    10,
    '2026-03-12T14:15:00Z',
  );
  db.prepare(
    `INSERT INTO allocations (donation_id, recipient_id, case_id, campaign_id, bill_or_campaign_ref, anonymised_patient_id, amount_bdt, percent)
     VALUES (?, 1, NULL, 2, 'Free Dialysis Centre (Campaign)', NULL, 25000, 100)`,
  ).run(d2.lastInsertRowid);
  db.prepare(
    `INSERT INTO receipts (donation_id, receipt_ref, issued_at, verification_token, scholar_eligibility_note)
     VALUES (?, 'DN-10319', '2026-03-12T14:15:05Z', 'verify-dn-10319-demo', NULL)`,
  ).run(d2.lastInsertRowid);

  const d3 = insertDonation.run(
    '2025-03-10T11:00:00Z',
    'zakat',
    45000,
    'bank_transfer',
    'BT-DEMO-09114',
    'seed-zk-09114',
    null,
    'Care Foundation',
    16,
    '2025-03-10T11:00:00Z',
  );
  db.prepare(
    `INSERT INTO allocations (donation_id, recipient_id, case_id, campaign_id, bill_or_campaign_ref, anonymised_patient_id, amount_bdt, percent)
     VALUES (?, 3, NULL, 3, 'Care Foundation - Pediatric Oncology Medicine', NULL, 45000, 100)`,
  ).run(d3.lastInsertRowid);
  db.prepare(
    `INSERT INTO receipts (donation_id, receipt_ref, issued_at, verification_token, scholar_eligibility_note)
     VALUES (?, 'ZK-09114', '2025-03-10T11:00:05Z', 'verify-zk-09114-demo', 'Scholar-reviewed Zakat distribution paid directly to verified providers.')`,
  ).run(d3.lastInsertRowid);

  const d4 = insertDonation.run(
    '2024-03-02T09:45:00Z',
    'zakat',
    5000,
    'nagad',
    'NG-DEMO-07801',
    'seed-zk-07801',
    null,
    'City Hospital',
    3,
    '2024-03-02T09:45:00Z',
  );
  db.prepare(
    `INSERT INTO allocations (donation_id, recipient_id, case_id, campaign_id, bill_or_campaign_ref, anonymised_patient_id, amount_bdt, percent)
     VALUES (?, 1, 1, NULL, 'City Hospital - Cardiac Care Support', 'P-***12', 5000, 100)`,
  ).run(d4.lastInsertRowid);
  db.prepare(
    `INSERT INTO receipts (donation_id, receipt_ref, issued_at, verification_token, scholar_eligibility_note)
     VALUES (?, 'ZK-07801', '2024-03-02T09:45:05Z', 'verify-zk-07801-demo', 'Scholar-reviewed Zakat distribution paid directly to verified providers.')`,
  ).run(d4.lastInsertRowid);

  // Seed Auto-Pay Plan for Rahim (Ramadan 2027)
  db.prepare(
    `INSERT INTO auto_pay_plans (
       user_id, title, amount_bdt, schedule, method, next_run_at, notice_sent_at,
       failed_attempts, max_retries, status, allocations_json, created_at
     ) VALUES (1, 'Ramadan 2027', 12500, 'ramadan_yearly', 'bkash', '2027-02-08T09:00:00Z', NULL, 0, 3, 'active', ?, ?)`,
  ).run(
    JSON.stringify([
      { recipientId: 1, percent: 40 },
      { recipientId: 2, percent: 35 },
      { recipientId: 3, percent: 25 },
    ]),
    now,
  );

  // Scholar-approved AI knowledge items are seeded via ensureApprovedKnowledgeItems(db)
}

const APPROVED_KB_SEEDS: Array<{
  topic: string;
  language: 'en' | 'bn';
  title: string;
  content: string;
  source: string;
}> = [
  {
    topic: 'savings',
    language: 'en',
    title: 'What Counts as Zakatable Wealth',
    content:
      'Zakatable wealth includes cash in hand, bank savings and current accounts, fixed deposits, gold and silver held, tradable business inventory, and zakatable investment assets that have remained above Nisab for one full lunar year (Hawl). Non-tradable personal residence and everyday household items are generally excluded.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
  },
  {
    topic: 'gold',
    language: 'en',
    title: 'How to Value Gold & Silver',
    content:
      'Enter the total weight of your gold and silver in grams (separately by carat or purity where applicable) using current local market resale rates per gram in BDT. In Smart Zakat, configurable benchmark rates (for example BDT 9,500/g for gold and BDT 145/g for silver) convert your holdings into BDT so 2.5% applies once net wealth meets Nisab.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
  },
  {
    topic: 'debts',
    language: 'en',
    title: 'Deducting Debts & Liabilities',
    content:
      'Immediate short-term debts and personal or business liabilities currently due within the lunar year—such as unpaid utility bills, rent, short-term loans, or immediate installments—may be deducted from gross zakatable wealth before applying 2.5%. Multi-year long-term mortgage principal treatment can vary by scholarly school; consult a qualified scholar for complex debt structures.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
  },
  {
    topic: 'recipients',
    language: 'en',
    title: 'Who Can Receive Zakat',
    content:
      'Zakat may only be distributed to the eight Quranic categories of eligible recipients, including the poor (Al-Fuqara), the needy (Al-Masakin), and verified indigent patients unable to afford essential medical bills. On Smart Zakat, only scholar-approved hospital and charity programmes receive Zakat. Voluntary Sadaqah (general donations) is tracked separately and never counted as Zakat.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
  },
  {
    topic: 'nisab',
    language: 'en',
    title: 'Nisab Threshold & Lunar Year (Hawl)',
    content:
      'Zakat becomes obligatory when net zakatable wealth equals or exceeds the Nisab threshold (traditionally 87.48g of gold or 612.36g of silver) and remains above Nisab for one full lunar year (Hawl). Silver Nisab is often used in Bangladesh to maximise benefit for eligible recipients, though scholars may advise either standard.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
  },
  {
    topic: 'platform',
    language: 'en',
    title: 'How to Use Smart Zakat',
    content:
      'Use the Zakat Calculator to compute 2.5% of net wealth, choose scholar-approved recipients or hospital-verified patient bills on Distribute & Pay, complete payment through a verified method, and download your PDF receipt or yearly Zakat statement from History.',
    source: 'Smart Zakat User Guide v3.0',
  },
  {
    topic: 'savings',
    language: 'bn',
    title: 'নগদ অর্থ, সঞ্চয় ও যাকাতযোগ্য সম্পদ',
    content:
      'হাতে থাকা নগদ অর্থ, ব্যাংক সঞ্চয়ী ও চলতি হিসাব, এফডিআর, স্বর্ণ-রূপা, বিক্রয়যোগ্য ব্যবসায়িক পণ্য এবং বিনিয়োগকৃত মূলধন যাকাতযোগ্য সম্পদের অন্তর্ভুক্ত। ব্যক্তিগত বসবাসের বাড়ি ও নিত্যপ্রয়োজনীয় ব্যবহার্য সামগ্রী সাধারণত যাকাতের হিসাবের বাইরে থাকে।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
  },
  {
    topic: 'gold',
    language: 'bn',
    title: 'স্বর্ণ ও রূপার মূল্য নির্ধারণ',
    content:
      'আপনার মালিকানাধীন স্বর্ণ ও রূপার মোট ওজন গ্রামে হিসাব করে স্থানীয় বাজারের বর্তমান বিক্রয়মূল্য (প্রতি গ্রাম টাকায়) অনুযায়ী মূল্যায়ন করুন। স্মার্ট যাকাত ক্যালকুলেটরে নির্ধারিত বেঞ্চমার্ক মূল্য (যেমন স্বর্ণ প্রতি গ্রাম ৯,৫০০ টাকা এবং রূপা প্রতি গ্রাম ১৪৫ টাকা) স্বয়ংক্রিয়ভাবে টাকায় রূপান্তর করে ২.৫% যাকাত গণনা করে।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
  },
  {
    topic: 'debts',
    language: 'bn',
    title: 'স্বল্পমেয়াদি ঋণ ও দায় বাদ দেওয়া',
    content:
      'চলতি বছরে তাৎক্ষণিকভাবে পরিশোধযোগ্য স্বল্পমেয়াদি ঋণ ও বকেয়া দায় (যেমন বকেয়া ভাড়া, বিল, বা স্বল্পমেয়াদি ঋণের কিস্তি) মোট যাকাতযোগ্য সম্পদ থেকে বাদ দিয়ে নিট সম্পদের ওপর ২.৫% যাকাত হিসাব করা যায়। দীর্ঘমেয়াদি ঋণ বা জটিল মাসআলার ক্ষেত্রে যোগ্য আলেমের পরামর্শ নেওয়া উত্তম।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
  },
  {
    topic: 'recipients',
    language: 'bn',
    title: 'যাকাত পাওয়ার যোগ্য কারা',
    content:
      'যাকাত কেবল কুরআনে বর্ণিত আটটি নির্ধারিত খাতেই ব্যয় করা যায়, যেমন দরিদ্র, মিসকিন ও চিকিৎসার ব্যয় বহনে অক্ষম অভাবগ্রস্ত রোগী। স্মার্ট যাকাতে কেবল আলেম-অনুমোদিত প্রতিষ্ঠান যাকাত গ্রহণ করে। সাধারণ দান (সদকা) আলাদাভাবে হিসাব করা হয় এবং যাকাত হিসেবে গণ্য হয় না।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
  },
  {
    topic: 'nisab',
    language: 'bn',
    title: 'নিসাব সীমা ও পূর্ণ চন্দ্রবছর (হাওল)',
    content:
      'নিট যাকাতযোগ্য সম্পদ নিসাব পরিমাণ (৮৭.৪৮ গ্রাম স্বর্ণ বা ৬১২.৩৬ গ্রাম রূপার মূল্য) সমান বা তার বেশি হলে এবং পূর্ণ এক চন্দ্রবছর (হাওল) স্থায়ী থাকলে ২.৫% হারে যাকাত ফরজ হয়। বাংলাদেশে দরিদ্র ও রোগীদের উপকারের জন্য সাধারণত রূপার নিসাব ব্যবহৃত হয়।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
  },
  {
    topic: 'platform',
    language: 'bn',
    title: 'স্মার্ট যাকাত ব্যবহার নির্দেশিকা',
    content:
      'যাকাত ক্যালকুলেটরের মাধ্যমে নিট সম্পদের ২.৫% হিসাব করুন, বণ্টন ও পেমেন্ট পাতায় আলেম-অনুমোদিত গ্রহীতা বা হাসপাতাল-যাচাইকৃত রোগীর বিল নির্বাচন করুন এবং পেমেন্ট শেষে ইতিহাস পাতা থেকে PDF রসিদ বা বাৎসরিক যাকাত বিবরণী ডাউনলোড করুন।',
    source: 'স্মার্ট যাকাত ব্যবহার নির্দেশিকা ৩.০',
  },
];

function ensureApprovedKnowledgeItems(db: DatabaseSync): void {
  const selectExisting = db.prepare(
    `SELECT id FROM approved_knowledge_items WHERE topic = ? AND language = ? LIMIT 1`,
  );
  const insertKb = db.prepare(
    `INSERT INTO approved_knowledge_items (topic, language, title, content, source, scholar_approval_status, version)
     VALUES (?, ?, ?, ?, ?, 'approved', '1.0')`,
  );
  const updateKb = db.prepare(
    `UPDATE approved_knowledge_items SET title = ?, content = ?, source = ? WHERE id = ?`,
  );

  for (const item of APPROVED_KB_SEEDS) {
    const existing = selectExisting.get(item.topic, item.language) as { id: number } | undefined;
    if (!existing) {
      insertKb.run(item.topic, item.language, item.title, item.content, item.source);
    } else {
      updateKb.run(item.title, item.content, item.source, existing.id);
    }
  }
}
