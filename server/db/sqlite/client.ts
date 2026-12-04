import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import { serverConfig } from '../../config';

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
  db.exec('PRAGMA busy_timeout = 5000;');

  initializeSchema(db);
  ensureSchemaMigrations(db);
  seedInitialData(db);
  ensureApprovedKnowledgeItems(db);
  ensureCommunityModulesSeeded(db);
  ensureOperationsModulesSeeded(db);

  dbInstance = db;
  return db;
}

export function createDatabaseBackup(): {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  mode: 'sqlite_file' | 'in_memory';
} {
  const createdAt = new Date().toISOString();
  const dbPath = serverConfig.sqliteDbPath;
  if (dbPath === ':memory:') {
    return {
      filename: 'in-memory-snapshot',
      sizeBytes: 0,
      createdAt,
      mode: 'in_memory',
    };
  }
  const db = getDb();
  const backupDir = path.resolve(path.dirname(path.resolve(dbPath)), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = createdAt.replace(/[:.]/g, '-');
  const filename = `manobshetu-backup-${stamp}.db`;
  const targetPath = path.resolve(backupDir, filename);
  if (!targetPath.startsWith(backupDir + path.sep)) {
    throw new Error('Invalid backup path.');
  }
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  const stat = fs.statSync(targetPath);
  return {
    filename,
    sizeBytes: stat.size,
    createdAt,
    mode: 'sqlite_file',
  };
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

    -- Shared RBAC & Notifications
    CREATE TABLE IF NOT EXISTS user_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_name TEXT NOT NULL,
      granted_by INTEGER,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, role_name)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL DEFAULT 'system',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link_path TEXT,
      channel TEXT NOT NULL DEFAULT 'in_app',
      status TEXT NOT NULL DEFAULT 'unread',
      read_at TEXT,
      created_at TEXT NOT NULL
    );

    -- Part A: Volunteer Management System
    CREATE TABLE IF NOT EXISTS volunteer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      volunteer_code TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      district TEXT NOT NULL,
      working_area TEXT NOT NULL,
      skills TEXT NOT NULL DEFAULT '',
      interests TEXT NOT NULL DEFAULT '',
      available_days TEXT NOT NULL DEFAULT '',
      available_times TEXT NOT NULL DEFAULT '',
      emergency_contact TEXT NOT NULL DEFAULT '',
      intro TEXT NOT NULL DEFAULT '',
      profile_picture_url TEXT,
      status TEXT NOT NULL DEFAULT 'pending_verification',
      verified_by INTEGER REFERENCES users(id),
      verified_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_opportunities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      location TEXT NOT NULL,
      district TEXT NOT NULL,
      area TEXT NOT NULL DEFAULT '',
      event_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      required_volunteers INTEGER NOT NULL DEFAULT 10,
      required_skills TEXT NOT NULL DEFAULT '',
      eligibility TEXT NOT NULL DEFAULT '',
      application_deadline TEXT NOT NULL,
      responsibilities TEXT NOT NULL DEFAULT '',
      coordinator_name TEXT NOT NULL,
      coordinator_phone TEXT NOT NULL,
      coordinator_email TEXT NOT NULL DEFAULT '',
      shifts_json TEXT NOT NULL DEFAULT '[]',
      teams_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'published',
      related_blood_camp INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opportunity_id INTEGER NOT NULL REFERENCES volunteer_opportunities(id) ON DELETE CASCADE,
      volunteer_id INTEGER NOT NULL REFERENCES volunteer_profiles(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message TEXT NOT NULL DEFAULT '',
      selected_shift TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opportunity_id INTEGER NOT NULL REFERENCES volunteer_opportunities(id) ON DELETE CASCADE,
      application_id INTEGER UNIQUE NOT NULL REFERENCES volunteer_applications(id) ON DELETE CASCADE,
      volunteer_id INTEGER NOT NULL REFERENCES volunteer_profiles(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      team_name TEXT NOT NULL DEFAULT 'General Support Team',
      role_notes TEXT NOT NULL DEFAULT '',
      assigned_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER UNIQUE NOT NULL REFERENCES volunteer_assignments(id) ON DELETE CASCADE,
      opportunity_id INTEGER NOT NULL REFERENCES volunteer_opportunities(id) ON DELETE CASCADE,
      volunteer_id INTEGER NOT NULL REFERENCES volunteer_profiles(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      check_in_at TEXT,
      check_out_at TEXT,
      submitted_hours REAL NOT NULL DEFAULT 0,
      approved_hours REAL NOT NULL DEFAULT 0,
      completion_report TEXT NOT NULL DEFAULT '',
      attendance_status TEXT NOT NULL DEFAULT 'scheduled',
      review_status TEXT NOT NULL DEFAULT 'not_submitted',
      reviewed_by INTEGER REFERENCES users(id),
      review_note TEXT,
      reviewed_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_hour_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attendance_id INTEGER NOT NULL REFERENCES volunteer_attendance(id) ON DELETE CASCADE,
      reviewer_user_id INTEGER NOT NULL REFERENCES users(id),
      decision TEXT NOT NULL,
      approved_hours REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    -- Part B: Blood Donation Management System
    CREATE TABLE IF NOT EXISTS donor_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      donor_code TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      blood_group TEXT NOT NULL,
      division TEXT NOT NULL,
      district TEXT NOT NULL,
      upazila TEXT NOT NULL DEFAULT '',
      area TEXT NOT NULL DEFAULT '',
      last_donation_date TEXT,
      availability_status TEXT NOT NULL DEFAULT 'available',
      verification_status TEXT NOT NULL DEFAULT 'pending_verification',
      allow_requests INTEGER NOT NULL DEFAULT 1,
      notify_in_app INTEGER NOT NULL DEFAULT 1,
      emergency_contact TEXT,
      verified_by INTEGER REFERENCES users(id),
      verified_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blood_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_code TEXT UNIQUE NOT NULL,
      requester_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blood_group TEXT NOT NULL,
      units_needed INTEGER NOT NULL DEFAULT 1,
      units_confirmed INTEGER NOT NULL DEFAULT 0,
      patient_name TEXT,
      hospital_name TEXT NOT NULL,
      hospital_address TEXT NOT NULL,
      district TEXT NOT NULL,
      required_date TEXT NOT NULL,
      required_time TEXT NOT NULL,
      contact_name TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      urgency TEXT NOT NULL DEFAULT 'normal',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending_review',
      is_flagged INTEGER NOT NULL DEFAULT 0,
      flag_reason TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS donor_contact_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blood_request_id INTEGER NOT NULL REFERENCES blood_requests(id) ON DELETE CASCADE,
      donor_id INTEGER NOT NULL REFERENCES donor_profiles(id) ON DELETE CASCADE,
      requested_by_user_id INTEGER NOT NULL REFERENCES users(id),
      requester_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      consent_granted INTEGER NOT NULL DEFAULT 0,
      consent_at TEXT,
      donor_response_note TEXT,
      responded_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(blood_request_id, donor_id)
    );

    CREATE TABLE IF NOT EXISTS donor_responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contact_request_id INTEGER NOT NULL REFERENCES donor_contact_requests(id) ON DELETE CASCADE,
      donor_id INTEGER NOT NULL REFERENCES donor_profiles(id) ON DELETE CASCADE,
      response TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS donor_consents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      donor_id INTEGER NOT NULL REFERENCES donor_profiles(id) ON DELETE CASCADE,
      blood_request_id INTEGER NOT NULL REFERENCES blood_requests(id) ON DELETE CASCADE,
      contact_request_id INTEGER NOT NULL REFERENCES donor_contact_requests(id) ON DELETE CASCADE,
      consent_given INTEGER NOT NULL DEFAULT 1,
      granted_at TEXT NOT NULL,
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS donation_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      donor_id INTEGER NOT NULL REFERENCES donor_profiles(id) ON DELETE CASCADE,
      blood_request_id INTEGER REFERENCES blood_requests(id) ON DELETE SET NULL,
      donation_date TEXT NOT NULL,
      blood_group TEXT NOT NULL,
      hospital_location TEXT NOT NULL,
      units INTEGER NOT NULL DEFAULT 1,
      verified_status TEXT NOT NULL DEFAULT 'verified',
      verified_by INTEGER NOT NULL REFERENCES users(id),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Operational Extensions: Volunteer Categories, Teams, QR Attendance & Verified Certificates
    CREATE TABLE IF NOT EXISTS volunteer_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      name_bn TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_teams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      objective TEXT NOT NULL DEFAULT '',
      leader_volunteer_id INTEGER REFERENCES volunteer_profiles(id) ON DELETE SET NULL,
      coordinator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_team_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      team_id INTEGER NOT NULL REFERENCES volunteer_teams(id) ON DELETE CASCADE,
      volunteer_id INTEGER NOT NULL REFERENCES volunteer_profiles(id) ON DELETE CASCADE,
      role_title TEXT NOT NULL DEFAULT 'Member',
      joined_at TEXT NOT NULL,
      UNIQUE(team_id, volunteer_id)
    );

    CREATE TABLE IF NOT EXISTS volunteer_attendance_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opportunity_id INTEGER NOT NULL REFERENCES volunteer_opportunities(id) ON DELETE CASCADE,
      token_code TEXT UNIQUE NOT NULL,
      action_type TEXT NOT NULL DEFAULT 'check_in',
      expires_at TEXT NOT NULL,
      created_by INTEGER NOT NULL REFERENCES users(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      certificate_code TEXT UNIQUE NOT NULL,
      volunteer_id INTEGER NOT NULL REFERENCES volunteer_profiles(id) ON DELETE CASCADE,
      opportunity_id INTEGER REFERENCES volunteer_opportunities(id) ON DELETE SET NULL,
      certificate_type TEXT NOT NULL DEFAULT 'Volunteer Participation Certificate',
      title TEXT NOT NULL,
      verified_hours REAL NOT NULL DEFAULT 0,
      issued_by INTEGER NOT NULL REFERENCES users(id),
      issued_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active'
    );

    -- Operational Extensions: Verified Hospital & Blood Bank Directory + Blood Donation Camps
    CREATE TABLE IF NOT EXISTS hospitals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      division TEXT NOT NULL,
      district TEXT NOT NULL,
      upazila TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      website TEXT NOT NULL DEFAULT '',
      has_blood_bank INTEGER NOT NULL DEFAULT 1,
      blood_bank_notes TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL DEFAULT 'verified',
      last_verified_at TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blood_donation_camps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camp_code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      organizer TEXT NOT NULL,
      venue TEXT NOT NULL,
      district TEXT NOT NULL,
      division TEXT NOT NULL DEFAULT 'Dhaka',
      camp_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      registration_deadline TEXT NOT NULL,
      available_slots INTEGER NOT NULL DEFAULT 50,
      contact_phone TEXT NOT NULL,
      eligibility_guidance TEXT NOT NULL DEFAULT 'Final screening and medical eligibility are determined on-site by licensed medical staff.',
      status TEXT NOT NULL DEFAULT 'published',
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blood_camp_registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camp_id INTEGER NOT NULL REFERENCES blood_donation_camps(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      blood_group TEXT NOT NULL,
      phone TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed',
      created_at TEXT NOT NULL,
      UNIQUE(camp_id, user_id)
    );

    -- Persistent Rate Limiting Store (survives server restarts)
    CREATE TABLE IF NOT EXISTS rate_limit_buckets (
      bucket_key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      reset_at INTEGER NOT NULL
    );

    -- Performance & Integrity Indexes
    CREATE INDEX IF NOT EXISTS idx_sessions_user_expires ON sessions(user_id, expires_at);
    CREATE INDEX IF NOT EXISTS idx_otp_contact_purpose ON otp_codes(contact, purpose, used);
    CREATE INDEX IF NOT EXISTS idx_donations_user_status_date ON donations(user_id, status, date);
    CREATE INDEX IF NOT EXISTS idx_donations_status_date ON donations(status, date);
    CREATE INDEX IF NOT EXISTS idx_allocations_donation ON allocations(donation_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_rate_limit_reset ON rate_limit_buckets(reset_at);
  `);
}

function ensureColumnExists(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function ensureSchemaMigrations(db: DatabaseSync): void {
  ensureColumnExists(db, 'donations', 'refunded_at', 'TEXT');
  ensureColumnExists(db, 'donations', 'refund_reason', 'TEXT');
  ensureColumnExists(db, 'donations', 'reconciled_at', 'TEXT');
  ensureColumnExists(db, 'donations', 'reconciled_by', 'INTEGER');
  ensureColumnExists(db, 'zakat_calculations', 'business_assets', 'INTEGER NOT NULL DEFAULT 0');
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

function ensureCommunityModulesSeeded(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // Ensure Super Admin role & coordinator demo accounts exist idempotently
  const adminUser = db
    .prepare(`SELECT id FROM users WHERE email = 'admin@smartzakat.org' LIMIT 1`)
    .get() as { id: number } | undefined;

  if (adminUser) {
    for (const r of ['super_admin', 'volunteer_coordinator', 'blood_coordinator']) {
      db.prepare(
        `INSERT OR IGNORE INTO user_roles (user_id, role_name, granted_by, created_at) VALUES (?, ?, ?, ?)`,
      ).run(adminUser.id, r, adminUser.id, now);
    }
  }

  const ensureDemoUser = (
    name: string,
    email: string,
    phone: string,
    password: string,
    role: string,
    extraRoles: string[],
  ): number => {
    const existing = db.prepare(`SELECT id FROM users WHERE email = ? LIMIT 1`).get(email) as
      | { id: number }
      | undefined;
    let uid: number;
    if (existing) {
      uid = Number(existing.id);
    } else {
      const hash = bcrypt.hashSync(password, 10);
      const res = db
        .prepare(
          `INSERT INTO users (name, email, phone, password_hash, role, status, preferred_language, created_at)
           VALUES (?, ?, ?, ?, ?, 'active', 'en', ?)`,
        )
        .run(name, email, phone, hash, role, now);
      uid = Number(res.lastInsertRowid);
    }
    for (const r of extraRoles) {
      db.prepare(
        `INSERT OR IGNORE INTO user_roles (user_id, role_name, granted_by, created_at) VALUES (?, ?, ?, ?)`,
      ).run(uid, r, adminUser?.id ?? uid, now);
    }
    return uid;
  };

  // Seed Volunteer Coordinator & Blood Coordinator demo accounts
  const vCoordId = ensureDemoUser(
    'Tanvir Hasan (Volunteer Coordinator)',
    'vcoord@smartzakat.org',
    '+8801711000010',
    'CoordPass123!',
    'volunteer_coordinator',
    ['volunteer_coordinator'],
  );
  const bCoordId = ensureDemoUser(
    'Dr. Farhana Rahman (Blood Coordinator)',
    'bcoord@smartzakat.org',
    '+8801711000011',
    'CoordPass123!',
    'blood_coordinator',
    ['blood_coordinator'],
  );

  // Seed two community member accounts so Donor Search & Volunteer directory have realistic records
  const member1Id = ensureDemoUser(
    'Mahmudul Islam',
    'mahmud@example.com',
    '+8801711000021',
    'DonorPass123!',
    'donor',
    ['volunteer', 'blood_donor'],
  );
  const member2Id = ensureDemoUser(
    'Sadia Afrin',
    'sadia@example.com',
    '+8801711000022',
    'DonorPass123!',
    'donor',
    ['blood_donor'],
  );

  const rahim = db
    .prepare(`SELECT id FROM users WHERE email = 'rahim@example.com' LIMIT 1`)
    .get() as { id: number } | undefined;

  // Seed initial Volunteer Profiles & Opportunities only if empty
  const oppCount = db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_opportunities`).get() as {
    cnt: number;
  };
  if (oppCount.cnt === 0) {
    const creatorId = adminUser?.id ?? vCoordId;

    // Seed verified volunteer profile for Rahim (can also participate right away) & Mahmudul
    if (rahim) {
      db.prepare(
        `INSERT OR IGNORE INTO volunteer_profiles (
          user_id, volunteer_code, full_name, phone, email, district, working_area,
          skills, interests, available_days, available_times, emergency_contact, intro,
          status, verified_by, verified_at, created_at, updated_at
        ) VALUES (?, 'VOL-1001', 'Rahim Ahmed', '+8801711000001', 'rahim@example.com', 'Dhaka', 'Mirpur & Dhanmondi',
          'Logistics, First Aid, Community Outreach', 'Food Distribution, Medical Camp, Blood Donation Campaign',
          'Friday, Saturday', '09:00 AM - 05:00 PM', '+8801711999001 (Brother)',
          'Active community volunteer helping coordinate local food and medical drives in Dhaka.',
          'approved', ?, ?, ?, ?)`,
      ).run(rahim.id, creatorId, now, now, now);
      db.prepare(
        `INSERT OR IGNORE INTO user_roles (user_id, role_name, granted_by, created_at) VALUES (?, 'volunteer', ?, ?)`,
      ).run(rahim.id, creatorId, now);
    }

    db.prepare(
      `INSERT OR IGNORE INTO volunteer_profiles (
        user_id, volunteer_code, full_name, phone, email, district, working_area,
        skills, interests, available_days, available_times, emergency_contact, intro,
        status, verified_by, verified_at, created_at, updated_at
      ) VALUES (?, 'VOL-1002', 'Mahmudul Islam', '+8801711000021', 'mahmud@example.com', 'Dhaka', 'Uttara & Mirpur',
        'Event Registration, Data Entry, Crowd Coordination', 'Blood Donation Campaign, Disaster Relief',
        'Friday, Saturday, Wednesday', '10:00 AM - 06:00 PM', '+8801711999021',
        'Experienced university blood club coordinator.',
        'pending_verification', NULL, NULL, ?, ?)`,
    ).run(member1Id, now, now);

    // Seed 3 realistic Volunteer Opportunities including an integrated Blood Donation Camp
    const insertOpp = db.prepare(
      `INSERT INTO volunteer_opportunities (
        title, description, category, location, district, area,
        event_date, start_time, end_time, required_volunteers,
        required_skills, eligibility, application_deadline, responsibilities,
        coordinator_name, coordinator_phone, coordinator_email,
        shifts_json, teams_json, status, related_blood_camp, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const opp1 = insertOpp.run(
      'Dhaka Community Food Distribution Program',
      'Pack and distribute monthly nutrition kits to 250 low-income families across Mirpur and Mohammadpur with structured team coordination.',
      'Food Distribution',
      'Mirpur 10 Community Ground',
      'Dhaka',
      'Mirpur 10',
      '2026-12-18',
      '08:30',
      '14:30',
      20,
      'Teamwork, Packaging, Registration',
      'Verified volunteers aged 18+ able to assist on-site.',
      '2026-12-15',
      'Check in beneficiaries, pack dry food kits, guide distribution queues, and maintain kit inventory.',
      'Tanvir Hasan',
      '+8801711000010',
      'vcoord@smartzakat.org',
      JSON.stringify(['Morning Shift (08:30 - 11:30)', 'Midday Shift (11:30 - 14:30)']),
      JSON.stringify([
        { teamName: 'Registration Team', requiredCount: 4 },
        { teamName: 'Food Packaging Team', requiredCount: 6 },
        { teamName: 'Distribution Team', requiredCount: 8 },
        { teamName: 'Coordination Team', requiredCount: 2 },
      ]),
      'published',
      0,
      creatorId,
      now,
      now,
    );

    insertOpp.run(
      'City Hospital Annual Blood Donation Camp',
      'Integrated blood donation drive supporting hospital thalassemia and emergency surgery wards. Volunteers manage donor welcome desks while donors donate safely.',
      'Blood Donation Campaign',
      'City Hospital Courtyard, Dhanmondi',
      'Dhaka',
      'Dhanmondi',
      '2026-12-22',
      '09:00',
      '16:00',
      15,
      'Hospitality, First Aid, Registration',
      'Approved volunteers with communication or medical support interest.',
      '2026-12-20',
      'Guide blood donors through check-in, refreshment station, and hospital screening desk.',
      'Dr. Farhana Rahman',
      '+8801711000011',
      'bcoord@smartzakat.org',
      JSON.stringify(['Shift A (09:00 - 12:30)', 'Shift B (12:30 - 16:00)']),
      JSON.stringify([
        { teamName: 'Donor Welcome Desk', requiredCount: 5 },
        { teamName: 'Refreshment & Care Team', requiredCount: 5 },
        { teamName: 'Screening Queue Support', requiredCount: 5 },
      ]),
      'published',
      1,
      creatorId,
      now,
      now,
    );

    insertOpp.run(
      'Sylhet Mobile Medical & Eye Checkup Camp',
      'Support partner doctors providing free primary consultations, blood pressure screening, and essential medicines.',
      'Medical Camp',
      'Zindabazar Community School',
      'Sylhet',
      'Zindabazar',
      '2026-12-28',
      '09:00',
      '15:00',
      12,
      'Patient Queue Management, Pharmacy Assist',
      'Approved volunteers in Sylhet division.',
      '2026-12-24',
      'Organize patient tokens, assist elderly visitors, and help log prescription handouts.',
      'Tanvir Hasan',
      '+8801711000010',
      'vcoord@smartzakat.org',
      JSON.stringify(['Full Day (09:00 - 15:00)']),
      JSON.stringify([
        { teamName: 'Token & Intake Desk', requiredCount: 4 },
        { teamName: 'Medicine Counter Support', requiredCount: 4 },
        { teamName: 'Field Logistics', requiredCount: 4 },
      ]),
      'published',
      0,
      creatorId,
      now,
      now,
    );

    // Seed one active assignment for Rahim on Opp 1 so My Assignments & Attendance are immediately visible
    if (rahim) {
      const vol = db
        .prepare(`SELECT id FROM volunteer_profiles WHERE user_id = ? LIMIT 1`)
        .get(rahim.id) as { id: number } | undefined;
      if (vol) {
        const appRes = db
          .prepare(
            `INSERT INTO volunteer_applications (
              opportunity_id, volunteer_id, user_id, message, selected_shift, status, reviewed_by, reviewed_at, created_at, updated_at
            ) VALUES (?, ?, ?, 'Happy to support the morning registration desk.', 'Morning Shift (08:30 - 11:30)', 'assigned', ?, ?, ?, ?)`,
          )
          .run(opp1.lastInsertRowid, vol.id, rahim.id, creatorId, now, now, now);

        const assignRes = db
          .prepare(
            `INSERT INTO volunteer_assignments (
              opportunity_id, application_id, volunteer_id, user_id, team_name, role_notes, assigned_by, created_at
            ) VALUES (?, ?, ?, ?, 'Registration Team', 'Lead beneficiary check-in counter A.', ?, ?)`,
          )
          .run(opp1.lastInsertRowid, appRes.lastInsertRowid, vol.id, rahim.id, creatorId, now);

        db.prepare(
          `INSERT INTO volunteer_attendance (
            assignment_id, opportunity_id, volunteer_id, user_id, attendance_status, review_status, updated_at
          ) VALUES (?, ?, ?, ?, 'scheduled', 'not_submitted', ?)`,
        ).run(assignRes.lastInsertRowid, opp1.lastInsertRowid, vol.id, rahim.id, now);
      }
    }
  }

  // Seed initial Blood Donors & Blood Requests only if empty
  const donorCount = db.prepare(`SELECT COUNT(*) as cnt FROM donor_profiles`).get() as {
    cnt: number;
  };
  if (donorCount.cnt === 0) {
    const verifierId = adminUser?.id ?? bCoordId;

    const d1 = db
      .prepare(
        `INSERT INTO donor_profiles (
          user_id, donor_code, full_name, phone, email, blood_group, division, district, upazila, area,
          last_donation_date, availability_status, verification_status, allow_requests, notify_in_app,
          emergency_contact, verified_by, verified_at, created_at, updated_at
        ) VALUES (?, 'BDN-1001', 'Mahmudul Islam', '+8801711000021', 'mahmud@example.com', 'B+', 'Dhaka', 'Dhaka', 'Mirpur', 'Mirpur 10',
          '2026-06-15', 'available', 'verified', 1, 1, '+8801711999021', ?, ?, ?, ?)`,
      )
      .run(member1Id, verifierId, now, now, now);

    db.prepare(
      `INSERT INTO donor_profiles (
        user_id, donor_code, full_name, phone, email, blood_group, division, district, upazila, area,
        last_donation_date, availability_status, verification_status, allow_requests, notify_in_app,
        emergency_contact, verified_by, verified_at, created_at, updated_at
      ) VALUES (?, 'BDN-1002', 'Sadia Afrin', '+8801711000022', 'sadia@example.com', 'O+', 'Dhaka', 'Dhaka', 'Dhanmondi', 'Dhanmondi 27',
        '2026-05-10', 'available', 'verified', 1, 1, '+8801711999022', ?, ?, ?, ?)`,
    ).run(member2Id, verifierId, now, now, now);

    if (rahim) {
      const dRahim = db
        .prepare(
          `INSERT INTO donor_profiles (
            user_id, donor_code, full_name, phone, email, blood_group, division, district, upazila, area,
            last_donation_date, availability_status, verification_status, allow_requests, notify_in_app,
            emergency_contact, verified_by, verified_at, created_at, updated_at
          ) VALUES (?, 'BDN-1003', 'Rahim Ahmed', '+8801711000001', 'rahim@example.com', 'B+', 'Dhaka', 'Dhaka', 'Mirpur', 'Mirpur 12',
            '2026-04-20', 'available', 'verified', 1, 1, '+8801711999001', ?, ?, ?, ?)`,
        )
        .run(rahim.id, verifierId, now, now, now);

      db.prepare(
        `INSERT OR IGNORE INTO user_roles (user_id, role_name, granted_by, created_at) VALUES (?, 'blood_donor', ?, ?)`,
      ).run(rahim.id, verifierId, now);

      // Seed 1 historical verified donation for Rahim
      db.prepare(
        `INSERT INTO donation_records (
          donor_id, blood_request_id, donation_date, blood_group, hospital_location, units,
          verified_status, verified_by, notes, created_at, updated_at
        ) VALUES (?, NULL, '2026-04-20', 'B+', 'Dhaka Medical College Hospital', 1, 'verified', ?, 'Verified whole blood donation.', ?, ?)`,
      ).run(dRahim.lastInsertRowid, verifierId, now, now);

      // Seed 1 active approved Blood Request (BR-1001) & 1 pending review request
      const req1 = db
        .prepare(
          `INSERT INTO blood_requests (
            request_code, requester_user_id, blood_group, units_needed, units_confirmed,
            patient_name, hospital_name, hospital_address, district, required_date, required_time,
            contact_name, contact_phone, urgency, notes, status, reviewed_by, reviewed_at, created_at, updated_at
          ) VALUES ('BR-1001', ?, 'B+', 3, 1, 'Anwar Hossain', 'Dhaka Medical College Hospital',
            'Secretariat Road, Ramna, Dhaka', 'Dhaka', '2026-11-25', '11:00',
            'Kamrul Hasan', '+8801812000101', 'emergency', 'Scheduled cardiac surgery — please bring NID for hospital blood bank screening.',
            'partially_fulfilled', ?, ?, ?, ?)`,
        )
        .run(member2Id, verifierId, now, now, now);

      // Contact Rahim & Mahmudul for BR-1001 so Rahim sees a real incoming request in Donor Dashboard!
      db.prepare(
        `INSERT INTO donor_contact_requests (
          blood_request_id, donor_id, requested_by_user_id, requester_note, status, consent_granted, created_at
        ) VALUES (?, ?, ?, 'Urgent B+ match needed at DMCH Blood Bank.', 'pending', 0, ?)`,
      ).run(req1.lastInsertRowid, dRahim.lastInsertRowid, verifierId, now);

      const cr2 = db
        .prepare(
          `INSERT INTO donor_contact_requests (
            blood_request_id, donor_id, requested_by_user_id, requester_note, status, consent_granted, consent_at, donor_response_note, responded_at, created_at
          ) VALUES (?, ?, ?, 'Urgent B+ match needed at DMCH Blood Bank.', 'accepted', 1, ?, 'I can reach DMCH by 10:30 AM.', ?, ?)`,
        )
        .run(req1.lastInsertRowid, d1.lastInsertRowid, verifierId, now, now, now);

      db.prepare(
        `INSERT INTO donor_consents (donor_id, blood_request_id, contact_request_id, consent_given, granted_at)
         VALUES (?, ?, ?, 1, ?)`,
      ).run(d1.lastInsertRowid, req1.lastInsertRowid, cr2.lastInsertRowid, now);

      db.prepare(
        `INSERT INTO notifications (user_id, category, title, message, link_path, channel, status, created_at)
         VALUES (?, 'blood', 'New matching blood request (BR-1001)', 'Urgent B+ blood needed (3 units) at Dhaka Medical College Hospital. Review and respond in your Donor Dashboard.', '/blood?tab=donor', 'in_app', 'unread', ?)`,
      ).run(rahim.id, now);

      db.prepare(
        `INSERT INTO notifications (user_id, category, title, message, link_path, channel, status, created_at)
         VALUES (?, 'volunteer', 'Volunteer assignment confirmed', 'You are assigned to the Registration Team for Dhaka Community Food Distribution Program on 2026-12-18.', '/volunteers?tab=dashboard', 'in_app', 'unread', ?)`,
      ).run(rahim.id, now);
    }
  }
}

function ensureOperationsModulesSeeded(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const admin = db.prepare(`SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1`).get() as
    | { id: number }
    | undefined;
  const adminId = admin?.id ?? 1;

  // 1. Seed 14 official Volunteer Categories
  const existingCats = db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_categories`).get() as { cnt: number };
  if (existingCats.cnt === 0) {
    const categories: [string, string, string][] = [
      ['Event Management', 'ইভেন্ট ম্যানেজমেন্ট', 'Coordinate on-site logistics, registration desks, and community drives.'],
      ['Community Outreach', 'কমিউনিটি আউটরিচ', 'Connect families, local leaders, and beneficiaries across districts.'],
      ['Fundraising', 'তহবিল সংগ্রহ', 'Support transparent humanitarian campaigns and donor awareness.'],
      ['Medical Assistance', 'চিকিৎসা সহায়তা', 'Assist patients, hospital navigation, and verified clinic camps.'],
      ['Blood Donation Coordination', 'রক্তদান সমন্বয়', 'Coordinate urgent donor matching, camps, and hospital follow-ups.'],
      ['Food Distribution', 'খাদ্য বিতরণ', 'Pack and deliver essential nutrition parcels to vulnerable households.'],
      ['Education Support', 'শিক্ষা সহায়তা', 'Mentor students and organize learning materials for underserved schools.'],
      ['Digital Marketing', 'ডিজিটাল মার্কেটিং', 'Promote verified relief appeals and volunteer opportunities responsibly.'],
      ['Photography and Videography', 'ফটোগ্রাফি ও ভিডিওগ্রাফি', 'Document verified impact respectfully while preserving dignity.'],
      ['Research and Documentation', 'গবেষণা ও ডকুমেন্টেশন', 'Compile district needs assessments and transparent field reports.'],
      ['Technical Support', 'কারিগরি সহায়তা', 'Assist digital check-in desks, data entry, and platform operations.'],
      ['Public Relations', 'জনসংযোগ', 'Coordinate partner institutions, hospitals, and community media.'],
      ['Administrative Support', 'প্রশাসনিক সহায়তা', 'Maintain beneficiary checklists, schedules, and verification logs.'],
      ['Logistics and Operations', 'লজিস্টিকস ও অপারেশনস', 'Manage supply transport, warehouse inventory, and rapid dispatch.'],
    ];
    const insertCat = db.prepare(
      `INSERT OR IGNORE INTO volunteer_categories (name, name_bn, description, is_active, sort_order, created_at)
       VALUES (?, ?, ?, 1, ?, ?)`,
    );
    categories.forEach(([name, nameBn, desc], idx) => {
      insertCat.run(name, nameBn, desc, idx + 1, now);
    });
  }

  // 2. Seed initial Volunteer Teams & assign approved volunteers
  const existingTeams = db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_teams`).get() as { cnt: number };
  if (existingTeams.cnt === 0) {
    const rahimVol = db
      .prepare(`SELECT id FROM volunteer_profiles WHERE status = 'approved' ORDER BY id ASC LIMIT 1`)
      .get() as { id: number } | undefined;

    const t1 = db
      .prepare(
        `INSERT INTO volunteer_teams (name, description, objective, leader_volunteer_id, coordinator_user_id, is_active, created_at, updated_at)
         VALUES ('Dhaka Relief & Food Logistics Team', 'Rapid field distribution and household parcel packing across Dhaka North and South.', 'Deliver verified monthly food and Zakat parcels with dignified beneficiary check-in.', ?, ?, 1, ?, ?)`,
      )
      .run(rahimVol?.id ?? null, adminId, now, now);

    db.prepare(
      `INSERT INTO volunteer_teams (name, description, objective, leader_volunteer_id, coordinator_user_id, is_active, created_at, updated_at)
       VALUES ('Emergency Blood & Hospital Desk Team', 'Supports verified hospital blood camps, donor reception, and emergency logistics.', 'Assist hospital coordinators during scheduled camps and urgent blood requests.', NULL, ?, 1, ?, ?)`,
    ).run(adminId, now, now);

    if (rahimVol) {
      db.prepare(
        `INSERT OR IGNORE INTO volunteer_team_members (team_id, volunteer_id, role_title, joined_at)
         VALUES (?, ?, 'Team Leader', ?)`,
      ).run(t1.lastInsertRowid, rahimVol.id, now);
    }
  }

  // 3. Seed Verified Hospital & Blood Bank Directory (real Bangladesh reference hospitals — no fabricated live inventory)
  const existingHospitals = db.prepare(`SELECT COUNT(*) as cnt FROM hospitals`).get() as { cnt: number };
  if (existingHospitals.cnt === 0) {
    const hospitals = [
      ['Dhaka Medical College Hospital (DMCH)', 'Dhaka', 'Dhaka', 'Ramna', 'Secretariat Road, Ramna, Dhaka 1000', '+8802-55165088', 'https://dmch.gov.bd', 1, '24/7 Transfusion Medicine Department & Blood Bank — crossmatch required on-site.'],
      ['Bangabandhu Sheikh Mujib Medical University (BSMMU)', 'Dhaka', 'Dhaka', 'Shahbagh', 'Shahbagh, Dhaka 1000', '+8802-55165760', 'https://bsmmu.ac.bd', 1, 'Department of Transfusion Medicine — hospital blood bank screening required.'],
      ['Bangladesh Red Crescent Blood Centre', 'Dhaka', 'Dhaka', 'Mohammadpur', '7/5 Aurongzeb Road, Mohammadpur, Dhaka 1207', '+8802-9116563', 'https://bdrcs.org', 1, 'Licensed voluntary blood transfusion centre — verify stock directly by phone.'],
      ['Chattogram Medical College Hospital (CMCH)', 'Chattogram', 'Chattogram', 'Panchlaish', 'K.B. Fazlul Kader Road, Panchlaish, Chattogram', '+88031-619400', '', 1, 'Public teaching hospital blood bank — contact hospital desk for eligibility & stock.'],
      ['Sylhet MAG Osmani Medical College Hospital', 'Sylhet', 'Sylhet', 'Sylhet Sadar', 'Medical Road, Kajolshah, Sylhet 3100', '+880821-713667', '', 1, 'Regional referral transfusion department — in-person screening required.'],
      ['Rajshahi Medical College Hospital (RMCH)', 'Rajshahi', 'Rajshahi', 'Rajpara', 'Laxmipur, Rajshahi 6100', '+880721-772150', '', 1, 'Regional hospital blood bank — direct hospital verification required.'],
    ] as const;

    const insHosp = db.prepare(
      `INSERT OR IGNORE INTO hospitals (
        name, division, district, upazila, address, contact_phone, website,
        has_blood_bank, blood_bank_notes, verification_status, last_verified_at, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', ?, 1, ?, ?)`,
    );
    for (const h of hospitals) {
      insHosp.run(h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], h[8], now, now, now);
    }
  }

  // 4. Seed Upcoming Blood Donation Camps
  const existingCamps = db.prepare(`SELECT COUNT(*) as cnt FROM blood_donation_camps`).get() as { cnt: number };
  if (existingCamps.cnt === 0) {
    db.prepare(
      `INSERT INTO blood_donation_camps (
        camp_code, title, description, organizer, venue, district, division,
        camp_date, start_time, end_time, registration_deadline, available_slots,
        contact_phone, eligibility_guidance, status, created_by, created_at, updated_at
      ) VALUES
        ('CMP-1001', 'Dhaka Winter Voluntary Blood Donation Camp', 'Organized voluntary blood donation drive in partnership with licensed hospital transfusion staff. Light refreshments and medical screening provided on-site.', 'Manobshetu Blood Network', 'Dhanmondi Community Hall, Road 27, Dhaka', 'Dhaka', 'Dhaka', '2026-12-12', '09:30', '16:00', '2026-12-11', 60, '+8801711000012', 'Must be 18–60 years old, weight ≥ 50kg, and cleared by on-site medical staff.', 'published', ?, ?, ?),
        ('CMP-1002', 'Chattogram University & Community Blood Drive', 'Campus and neighborhood voluntary donor camp supporting regional thalassemia and emergency trauma wards.', 'Manobshetu Chattogram Volunteers', 'Panchlaish Community Centre, Chattogram', 'Chattogram', 'Chattogram', '2026-12-22', '10:00', '16:30', '2026-12-21', 45, '+8801711000012', 'Final donor screening, hemoglobin check, and interval clearance performed by clinical team.', 'published', ?, ?, ?)`,
    ).run(adminId, now, now, adminId, now, now);
  }

  // 5. Ensure at least 1 verified attendance record + verified certificate for VOL-1001 (only if none exist)
  const existingCerts = db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_certificates`).get() as { cnt: number };
  if (existingCerts.cnt === 0) {
    const rahimVol = db
      .prepare(`SELECT id, user_id FROM volunteer_profiles WHERE volunteer_code = 'VOL-1001' LIMIT 1`)
      .get() as { id: number; user_id: number } | undefined;
    const firstOpp = db
      .prepare(`SELECT id, title FROM volunteer_opportunities ORDER BY id ASC LIMIT 1`)
      .get() as { id: number; title: string } | undefined;

    if (rahimVol && firstOpp) {
      // Check if an attendance row for Rahim already exists with approved hours
      const approvedRow = db
        .prepare(
          `SELECT COALESCE(SUM(approved_hours), 0) as hrs FROM volunteer_attendance WHERE volunteer_id = ? AND review_status = 'approved'`,
        )
        .get(rahimVol.id) as { hrs: number };

      let verifiedHrs = Number(approvedRow.hrs || 0);
      if (verifiedHrs <= 0) {
        // Check if Rahim has an assignment we can leave upcoming, and create a completed historical verified opportunity/record if needed
        const histOpp = db
          .prepare(`SELECT id FROM volunteer_opportunities WHERE title = 'Mirpur Emergency Relief Distribution' LIMIT 1`)
          .get() as { id: number } | undefined;

        let histOppId = histOpp?.id;
        if (!histOppId) {
          const insOpp = db
            .prepare(
              `INSERT INTO volunteer_opportunities (
                title, description, category, location, district, area, event_date, start_time, end_time,
                required_volunteers, required_skills, eligibility, application_deadline, responsibilities,
                coordinator_name, coordinator_phone, coordinator_email, shifts_json, teams_json,
                status, related_blood_camp, created_by, created_at, updated_at
              ) VALUES (
                'Mirpur Emergency Relief Distribution',
                'Completed family food parcel and medical voucher distribution across Mirpur Section 10 & 12.',
                'Food Distribution', 'Mirpur 10 Community Ground', 'Dhaka', 'Mirpur',
                '2026-10-15', '09:00', '14:00', 12, 'Team coordination, Crowd management',
                'Approved volunteers', '2026-10-12', 'Beneficiary verification and food parcel distribution',
                'Tariqul Hasan', '+8801711000011', 'vol.coord@manobshetu.org',
                '["09:00-14:00 Full Shift"]', '["Distribution Desk", "Registration Team"]',
                'completed', 0, ?, ?, ?
              )`,
            )
            .run(adminId, now, now);
          histOppId = Number(insOpp.lastInsertRowid);
        }

        const appRes = db
          .prepare(
            `INSERT INTO volunteer_applications (opportunity_id, volunteer_id, user_id, message, selected_shift, status, reviewed_by, reviewed_at, created_at, updated_at)
             VALUES (?, ?, ?, 'Ready to assist with distribution desk.', '09:00-14:00 Full Shift', 'approved', ?, ?, ?, ?)`,
          )
          .run(histOppId, rahimVol.id, rahimVol.user_id, adminId, now, now, now);

        const asgRes = db
          .prepare(
            `INSERT INTO volunteer_assignments (opportunity_id, application_id, volunteer_id, user_id, team_name, role_notes, assigned_by, created_at)
             VALUES (?, ?, ?, ?, 'Distribution Desk', 'Led beneficiary voucher verification desk.', ?, ?)`,
          )
          .run(histOppId, appRes.lastInsertRowid, rahimVol.id, rahimVol.user_id, adminId, now);

        db.prepare(
          `INSERT INTO volunteer_attendance (
            assignment_id, opportunity_id, volunteer_id, user_id, check_in_at, check_out_at,
            submitted_hours, approved_hours, completion_report, attendance_status, review_status,
            reviewed_by, review_note, reviewed_at, updated_at
          ) VALUES (?, ?, ?, ?, '2026-10-15T09:00:00.000Z', '2026-10-15T14:00:00.000Z', 5.0, 5.0,
            'Distributed 140 verified family nutrition parcels smoothly.', 'completed', 'approved', ?, 'Verified by field coordinator.', ?, ?)`,
        ).run(asgRes.lastInsertRowid, histOppId, rahimVol.id, rahimVol.user_id, adminId, now, now);

        verifiedHrs = 5.0;

        db.prepare(
          `INSERT INTO volunteer_certificates (
            certificate_code, volunteer_id, opportunity_id, certificate_type, title, verified_hours, issued_by, issued_at, status
          ) VALUES ('CERT-2026-1001', ?, ?, 'Event Participation Certificate', 'Mirpur Emergency Relief Distribution', ?, ?, ?, 'active')`,
        ).run(rahimVol.id, histOppId, verifiedHrs, adminId, now);
      }
    }
  }
}
