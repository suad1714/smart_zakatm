import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import { serverConfig } from '../../config';
import { validatePasswordStrength } from '../../lib/validation';

let dbInstance: DatabaseSync | null = null;
let initializedDbPath: string | null = null;

export function getDb(): DatabaseSync {
  const dbPath = serverConfig.sqliteDbPath;
  if (dbInstance && initializedDbPath === dbPath) return dbInstance;
  if (dbInstance && initializedDbPath !== dbPath) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close error on stale handle
    }
    dbInstance = null;
    initializedDbPath = null;
  }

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
  cleanupLegacyDemoAndEnsureAdmin(db);

  dbInstance = db;
  initializedDbPath = dbPath;
  return db;
}

const DEV_FALLBACK_ADMIN_EMAIL = 'manobshetuadmin@gmail.com';
export const ADMIN_CLAIM_SENTINEL = '!UNCLAIMED!';
const MAX_RETAINED_BACKUPS = 14;
let backupSchedulerTimer: NodeJS.Timeout | null = null;

function resolveConfiguredAdminEmail(db?: DatabaseSync): string {
  const envEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (envEmail) {
    if (envEmail.length > 180 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(envEmail)) {
      throw new Error('[CONFIG] ADMIN_EMAIL must be a valid email address.');
    }
    return envEmail;
  }

  if (serverConfig.nodeEnv === 'production') {
    if (db) {
      const existing = db
        .prepare(`SELECT email FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1`)
        .get() as { email: string } | undefined;
      if (existing?.email) return String(existing.email).trim().toLowerCase();
    }
    return '';
  }

  return DEV_FALLBACK_ADMIN_EMAIL;
}

function resolveInitialAdminPasswordHash(): string | null {
  const envPass = process.env.ADMIN_INITIAL_PASSWORD;
  if (envPass === undefined || envPass === '') {
    return null;
  }
  const strongPassword = validatePasswordStrength(envPass, 'ADMIN_INITIAL_PASSWORD');
  return bcrypt.hashSync(strongPassword, 10);
}

export function getAdminEmail(): string {
  return resolveConfiguredAdminEmail(dbInstance ?? undefined);
}

export function isAdminSetupPending(): boolean {
  const db = getDb();
  const adminEmail = resolveConfiguredAdminEmail(db);
  if (!adminEmail) return false;
  const row = db
    .prepare(`SELECT password_hash FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`)
    .get(adminEmail) as { password_hash: string } | undefined;
  return !row || row.password_hash === ADMIN_CLAIM_SENTINEL;
}

export function getAdminStatusSummary(): {
  adminConfigured: boolean;
  adminSetupPending: boolean;
  adminMustChangePassword: boolean;
} {
  const db = getDb();
  const adminEmail = resolveConfiguredAdminEmail(db);
  if (!adminEmail) {
    return {
      adminConfigured: false,
      adminSetupPending: false,
      adminMustChangePassword: false,
    };
  }
  const row = db
    .prepare(`SELECT password_hash, must_change_password FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`)
    .get(adminEmail) as { password_hash: string; must_change_password?: number } | undefined;
  if (!row || row.password_hash === ADMIN_CLAIM_SENTINEL) {
    return {
      adminConfigured: false,
      adminSetupPending: true,
      adminMustChangePassword: false,
    };
  }
  return {
    adminConfigured: true,
    adminSetupPending: false,
    adminMustChangePassword: Boolean(row.must_change_password),
  };
}

function getBackupDirectory(): string {
  const dbPath = serverConfig.sqliteDbPath;
  const baseDir = dbPath === ':memory:' ? process.cwd() : path.dirname(path.resolve(dbPath));
  return path.resolve(baseDir, 'backups');
}

function enforceBackupPermissions(dir: string, filePath?: string): void {
  try {
    fs.chmodSync(dir, 0o700);
    if (filePath) {
      fs.chmodSync(filePath, 0o600);
    }
  } catch {
    // Ignore chmod failures on filesystems that do not support POSIX modes
  }
}

function pruneOldBackups(backupDir: string): void {
  try {
    const files = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith('manobshetu-backup-') && f.endsWith('.db'))
      .sort()
      .reverse();
    for (const stale of files.slice(MAX_RETAINED_BACKUPS)) {
      const target = path.resolve(backupDir, stale);
      if (target.startsWith(backupDir + path.sep)) {
        fs.rmSync(target, { force: true });
      }
    }
  } catch {
    // Best-effort pruning
  }
}

export function listDatabaseBackups(): Array<{
  filename: string;
  sizeBytes: number;
  createdAt: string;
}> {
  if (serverConfig.sqliteDbPath === ':memory:') return [];
  const backupDir = getBackupDirectory();
  if (!fs.existsSync(backupDir)) return [];

  return fs
    .readdirSync(backupDir)
    .filter((f) => f.startsWith('manobshetu-backup-') && f.endsWith('.db'))
    .sort()
    .reverse()
    .map((filename) => {
      const fullPath = path.resolve(backupDir, filename);
      const stat = fs.statSync(fullPath);
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    });
}

export function verifyDatabaseBackupFile(filename: string): {
  valid: boolean;
  filename: string;
  sizeBytes: number;
} {
  if (serverConfig.sqliteDbPath === ':memory:') {
    return { valid: true, filename: 'in-memory-snapshot', sizeBytes: 0 };
  }
  const cleanName = path.basename(filename);
  const backupDir = getBackupDirectory();
  const targetPath = path.resolve(backupDir, cleanName);
  if (!targetPath.startsWith(backupDir + path.sep) || !fs.existsSync(targetPath)) {
    throw new Error('Backup file not found.');
  }
  const stat = fs.statSync(targetPath);
  const fd = fs.openSync(targetPath, 'r');
  try {
    const header = Buffer.alloc(16);
    fs.readSync(fd, header, 0, 16, 0);
    const valid = header.toString('utf8') === 'SQLite format 3\0' && stat.size > 0;
    return { valid, filename: cleanName, sizeBytes: stat.size };
  } finally {
    fs.closeSync(fd);
  }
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
  const backupDir = getBackupDirectory();
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const stamp = createdAt.replace(/[:.]/g, '-');
  const filename = `manobshetu-backup-${stamp}.db`;
  const targetPath = path.resolve(backupDir, filename);
  if (!targetPath.startsWith(backupDir + path.sep)) {
    throw new Error('Invalid backup path.');
  }
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  enforceBackupPermissions(backupDir, targetPath);
  pruneOldBackups(backupDir);
  const stat = fs.statSync(targetPath);
  return {
    filename,
    sizeBytes: stat.size,
    createdAt,
    mode: 'sqlite_file',
  };
}

export function ensureDailyDatabaseBackup(): boolean {
  if (serverConfig.sqliteDbPath === ':memory:') return false;
  try {
    const todayPrefix = `manobshetu-backup-${new Date().toISOString().slice(0, 10)}`;
    const existing = listDatabaseBackups();
    if (existing.some((b) => b.filename.startsWith(todayPrefix))) {
      return false;
    }
    createDatabaseBackup();
    return true;
  } catch {
    return false;
  }
}

export function startAutomatedBackupScheduler(): void {
  if (serverConfig.sqliteDbPath === ':memory:') return;
  ensureDailyDatabaseBackup();
  if (backupSchedulerTimer) return;
  backupSchedulerTimer = setInterval(() => {
    ensureDailyDatabaseBackup();
  }, 6 * 60 * 60 * 1000);
  backupSchedulerTimer.unref();
}

export function resetDbForTests(db: DatabaseSync): void {
  dbInstance = db;
  initializedDbPath = db ? serverConfig.sqliteDbPath : null;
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

const LEGACY_DEMO_EMAILS = [
  'rahim@example.com',
  'admin@smartzakat.org',
  'vcoord@smartzakat.org',
  'bcoord@smartzakat.org',
  'mahmud@example.com',
  'sadia@example.com',
];

function ensureSchemaMigrations(db: DatabaseSync): void {
  ensureColumnExists(db, 'users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumnExists(db, 'donations', 'refunded_at', 'TEXT');
  ensureColumnExists(db, 'donations', 'refund_reason', 'TEXT');
  ensureColumnExists(db, 'donations', 'reconciled_at', 'TEXT');
  ensureColumnExists(db, 'donations', 'reconciled_by', 'INTEGER');
  ensureColumnExists(db, 'donations', 'transaction_mode', "TEXT NOT NULL DEFAULT 'mock'");
  ensureColumnExists(db, 'donations', 'expires_at', 'TEXT');
  ensureColumnExists(db, 'zakat_calculations', 'business_assets', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumnExists(db, 'otp_codes', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
}

function ensureSoleAdminAccount(db: DatabaseSync): number | null {
  const now = new Date().toISOString();
  const adminEmail = resolveConfiguredAdminEmail(db);
  if (!adminEmail) {
    console.warn(
      '[Manobshetu Config] Admin auto-initialization skipped in production because ADMIN_EMAIL is not configured.',
    );
    return null;
  }

  const envHash = resolveInitialAdminPasswordHash();
  const existing = db
    .prepare(`SELECT id, password_hash FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`)
    .get(adminEmail) as { id: number; password_hash: string } | undefined;

  let adminId: number;
  if (existing) {
    adminId = Number(existing.id);
    // Preserve existing password hash, lockouts, and status across restarts unless still unclaimed and env hash is provided
    if (existing.password_hash === ADMIN_CLAIM_SENTINEL && envHash) {
      db.prepare(
        `UPDATE users
         SET name = 'Manobshetu Admin',
             role = 'admin',
             status = 'active',
             password_hash = ?,
             must_change_password = 1,
             failed_login_attempts = 0,
             locked_until = NULL
         WHERE id = ?`,
      ).run(envHash, adminId);
    } else {
      db.prepare(`UPDATE users SET name = 'Manobshetu Admin', role = 'admin' WHERE id = ?`).run(
        adminId,
      );
    }
  } else {
    const initialHash = envHash || ADMIN_CLAIM_SENTINEL;
    const mustChange = envHash ? 1 : 0;
    const res = db
      .prepare(
        `INSERT INTO users (name, email, phone, password_hash, role, status, must_change_password, preferred_language, created_at)
         VALUES ('Manobshetu Admin', ?, NULL, ?, 'admin', 'active', ?, 'en', ?)`,
      )
      .run(adminEmail, initialHash, mustChange, now);
    adminId = Number(res.lastInsertRowid);
  }

  for (const r of ['super_admin', 'volunteer_coordinator', 'blood_coordinator']) {
    db.prepare(
      `INSERT OR IGNORE INTO user_roles (user_id, role_name, granted_by, created_at) VALUES (?, ?, ?, ?)`,
    ).run(adminId, r, adminId, now);
  }

  return adminId;
}

function seedInitialData(db: DatabaseSync): void {
  const existingUsers = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (existingUsers.cnt > 0) return;

  const now = new Date().toISOString();
  ensureSoleAdminAccount(db);

  // Seed System Config (Gold/Silver prices, Nisab basis, Ramadan calendar dates)
  db.prepare(
    `INSERT OR IGNORE INTO system_config (key, value, updated_at) VALUES (?, ?, ?)`,
  ).run('zakat_config', JSON.stringify(serverConfig.defaultZakatConfig), now);

  // Seed 4 Verified Recipients (SRS A-3: default 40%, 35%, 25%, 0%)
  const existingRecipients = db.prepare('SELECT COUNT(*) as cnt FROM recipients').get() as { cnt: number };
  if (existingRecipients.cnt === 0) {
    const insertRecipient = db.prepare(
      `INSERT INTO recipients (name, name_bn, type, category, category_bn, default_percent, scholar_approved, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    );
    insertRecipient.run('City Hospital', 'সিটি হাসপাতাল', 'hospital', 'Patient bills', 'রোগীর বিল', 40, 1);
    insertRecipient.run('Mercy Medical Centre', 'মার্সি মেডিকেল সেন্টার', 'hospital', 'Surgeries', 'অস্ত্রোপচার', 35, 1);
    insertRecipient.run('Care Foundation', 'কেয়ার ফাউন্ডেশন', 'charity', 'Charity - medicine', 'দাতব্য - ওষুধ', 25, 1);
    insertRecipient.run('Orphan Aid Trust', 'অরফান এইড ট্রাস্ট', 'charity', 'Charity - food', 'দাতব্য - খাদ্য', 0, 1);
  }

  // Seed Verified Humanitarian Campaigns (starting at 0 raised for live launch)
  const existingCampaigns = db.prepare('SELECT COUNT(*) as cnt FROM campaigns').get() as { cnt: number };
  if (existingCampaigns.cnt === 0) {
    const insertCampaign = db.prepare(
      `INSERT INTO campaigns (recipient_id, title, title_bn, category, goal_bdt, raised_bdt, verified_partner, is_active, is_demo, image_url)
       VALUES (?, ?, ?, ?, ?, 0, 1, 1, 0, ?)`,
    );
    insertCampaign.run(
      2,
      'Emergency Surgery Fund',
      'জরুরি সার্জারি তহবিল',
      'surgery',
      100000,
      '/src/assets/images/case_hospital_care_1794931514065.jpg',
    );
    insertCampaign.run(
      1,
      'Free Dialysis Centre',
      'বিনামূল্যে ডায়ালাইসিস কেন্দ্র',
      'dialysis',
      100000,
      '/src/assets/images/case_hospital_care_1794931514065.jpg',
    );
    insertCampaign.run(
      3,
      'Child Medicine Pack',
      'শিশু চিকিৎসা ওষুধ প্যাক',
      'medicine',
      100000,
      '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
    );
  }

  // Seed Verified Active Hospital Patient Cases (starting at 0 raised for live launch)
  const existingCases = db.prepare('SELECT COUNT(*) as cnt FROM patient_cases').get() as { cnt: number };
  if (existingCases.cnt === 0) {
    const insertCase = db.prepare(
      `INSERT INTO patient_cases (
         recipient_id, case_ref, title, title_bn, category, amount_needed_bdt, raised_bdt,
         hospital_verified, anonymised_patient_id, bill_ref, summary, summary_bn,
         verification_status, submitted_date_label, is_demo, image_url
       ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, ?, 'verified', ?, 0, ?)`,
    );
    insertCase.run(
      1,
      '#A-2291',
      'Heart surgery',
      'হৃদরোগের অস্ত্রোপচার',
      'surgery',
      90000,
      'P-***41',
      'Bill #A-2291',
      'Hospital-confirmed cardiac valve procedure for an eligible low-income patient.',
      'অসহায় ও যোগ্য রোগীর জন্য হাসপাতাল কর্তৃক নিশ্চিতকৃত হৃদরোগের অস্ত্রোপচার।',
      'Verified Case',
      '/src/assets/images/case_hospital_care_1794931514065.jpg',
    );
    insertCase.run(
      2,
      '#B-1180',
      'Dialysis, 3 months',
      'ডায়ালাইসিস, ৩ মাস',
      'dialysis',
      36000,
      'P-***17',
      'Bill #M-5530',
      'Three-month renal dialysis cycle verified by Mercy Medical billing office.',
      'মার্সি মেডিকেল বিলিং অফিস কর্তৃক যাচাইকৃত তিন মাসের ডায়ালাইসিস চিকিৎসা।',
      'Verified Case',
      '/src/assets/images/case_hospital_care_1794931514065.jpg',
    );
    insertCase.run(
      3,
      '#C-0742',
      'Child cancer care',
      'শিশু ক্যান্সার চিকিৎসা',
      'medicine',
      150000,
      'P-***88',
      'Bill #C-0742',
      'Essential pediatric oncology medication cycle verified by partner hospital.',
      'অংশীদার হাসপাতাল কর্তৃক যাচাইকৃত শিশু ক্যান্সার চিকিৎসার প্রয়োজনীয় ওষুধ।',
      'Verified Case',
      '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
    );
  }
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
  const adminId = ensureSoleAdminAccount(db);
  const adminEmail = resolveConfiguredAdminEmail(db) || 'admin@manobshetu.local';

  // Seed upcoming public Volunteer Opportunities only if empty (no pre-seeded demo volunteers or blood donors)
  const oppCount = db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_opportunities`).get() as {
    cnt: number;
  };
  if (oppCount.cnt === 0 && adminId !== null) {
    const insertOpp = db.prepare(
      `INSERT INTO volunteer_opportunities (
        title, description, category, location, district, area,
        event_date, start_time, end_time, required_volunteers,
        required_skills, eligibility, application_deadline, responsibilities,
        coordinator_name, coordinator_phone, coordinator_email,
        shifts_json, teams_json, status, related_blood_camp, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    insertOpp.run(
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
      'Manobshetu Coordinator',
      '+8801700000000',
      adminEmail,
      JSON.stringify(['Morning Shift (08:30 - 11:30)', 'Midday Shift (11:30 - 14:30)']),
      JSON.stringify([
        { teamName: 'Registration Team', requiredCount: 4 },
        { teamName: 'Food Packaging Team', requiredCount: 6 },
        { teamName: 'Distribution Team', requiredCount: 8 },
        { teamName: 'Coordination Team', requiredCount: 2 },
      ]),
      'published',
      0,
      adminId,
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
      'Manobshetu Coordinator',
      '+8801700000000',
      adminEmail,
      JSON.stringify(['Shift A (09:00 - 12:30)', 'Shift B (12:30 - 16:00)']),
      JSON.stringify([
        { teamName: 'Donor Welcome Desk', requiredCount: 5 },
        { teamName: 'Refreshment & Care Team', requiredCount: 5 },
        { teamName: 'Screening Queue Support', requiredCount: 5 },
      ]),
      'published',
      1,
      adminId,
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
      'Manobshetu Coordinator',
      '+8801700000000',
      adminEmail,
      JSON.stringify(['Full Day (09:00 - 15:00)']),
      JSON.stringify([
        { teamName: 'Token & Intake Desk', requiredCount: 4 },
        { teamName: 'Medicine Counter Support', requiredCount: 4 },
        { teamName: 'Field Logistics', requiredCount: 4 },
      ]),
      'published',
      0,
      adminId,
      now,
      now,
    );
  }
}

function ensureOperationsModulesSeeded(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const adminId = ensureSoleAdminAccount(db);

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

  // 2. Seed initial Volunteer Teams (unassigned until real volunteers join)
  const existingTeams = db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_teams`).get() as { cnt: number };
  if (existingTeams.cnt === 0) {
    db.prepare(
      `INSERT INTO volunteer_teams (name, description, objective, leader_volunteer_id, coordinator_user_id, is_active, created_at, updated_at)
       VALUES ('Dhaka Relief & Food Logistics Team', 'Rapid field distribution and household parcel packing across Dhaka North and South.', 'Deliver verified monthly food and Zakat parcels with dignified beneficiary check-in.', NULL, ?, 1, ?, ?)`,
    ).run(adminId, now, now);

    db.prepare(
      `INSERT INTO volunteer_teams (name, description, objective, leader_volunteer_id, coordinator_user_id, is_active, created_at, updated_at)
       VALUES ('Emergency Blood & Hospital Desk Team', 'Supports verified hospital blood camps, donor reception, and emergency logistics.', 'Assist hospital coordinators during scheduled camps and urgent blood requests.', NULL, ?, 1, ?, ?)`,
    ).run(adminId, now, now);
  }

  // 3. Seed Verified Hospital & Blood Bank Directory (real Bangladesh reference hospitals)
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
  if (existingCamps.cnt === 0 && adminId !== null) {
    db.prepare(
      `INSERT INTO blood_donation_camps (
        camp_code, title, description, organizer, venue, district, division,
        camp_date, start_time, end_time, registration_deadline, available_slots,
        contact_phone, eligibility_guidance, status, created_by, created_at, updated_at
      ) VALUES
        ('CMP-1001', 'Dhaka Winter Voluntary Blood Donation Camp', 'Organized voluntary blood donation drive in partnership with licensed hospital transfusion staff. Light refreshments and medical screening provided on-site.', 'Manobshetu Blood Network', 'Dhanmondi Community Hall, Road 27, Dhaka', 'Dhaka', 'Dhaka', '2026-12-12', '09:30', '16:00', '2026-12-11', 60, '+8801700000000', 'Must be 18–60 years old, weight ≥ 50kg, and cleared by on-site medical staff.', 'published', ?, ?, ?),
        ('CMP-1002', 'Chattogram University & Community Blood Drive', 'Campus and neighborhood voluntary donor camp supporting regional thalassemia and emergency trauma wards.', 'Manobshetu Chattogram Volunteers', 'Panchlaish Community Centre, Chattogram', 'Chattogram', 'Chattogram', '2026-12-22', '10:00', '16:30', '2026-12-21', 45, '+8801700000000', 'Final donor screening, hemoglobin check, and interval clearance performed by clinical team.', 'published', ?, ?, ?)`,
    ).run(adminId, now, now, adminId, now, now);
  }
}

function cleanupLegacyDemoAndEnsureAdmin(db: DatabaseSync): void {
  const adminId = ensureSoleAdminAccount(db);
  const adminEmail = resolveConfiguredAdminEmail(db);

  // Identify legacy demo accounts and any legacy non-donor staff accounts other than configured admin
  const placeholders = LEGACY_DEMO_EMAILS.map(() => '?').join(', ');
  const legacyRows = db
    .prepare(
      `SELECT id FROM users
       WHERE LOWER(email) IN (${placeholders})
          OR (role != 'donor' AND (? = '' OR LOWER(email) != LOWER(?)))`,
    )
    .all(...LEGACY_DEMO_EMAILS, adminEmail, adminEmail) as { id: number }[];
  const legacyUserIds = legacyRows.map((r) => Number(r.id)).filter((id) => id !== adminId);

  const tx = () => {
    // 1. Clean up demo certificates, attendance, applications, teams, and historical demo opportunity
    db.prepare(
      `DELETE FROM volunteer_certificates
       WHERE certificate_code = 'CERT-2026-1001'
          OR volunteer_id IN (SELECT id FROM volunteer_profiles WHERE volunteer_code IN ('VOL-1001', 'VOL-1002'))`,
    ).run();

    db.prepare(
      `DELETE FROM volunteer_hour_reviews
       WHERE attendance_id IN (
         SELECT id FROM volunteer_attendance
         WHERE volunteer_id IN (SELECT id FROM volunteer_profiles WHERE volunteer_code IN ('VOL-1001', 'VOL-1002'))
            OR opportunity_id IN (SELECT id FROM volunteer_opportunities WHERE title = 'Mirpur Emergency Relief Distribution')
       )`,
    ).run();

    db.prepare(
      `DELETE FROM volunteer_attendance
       WHERE volunteer_id IN (SELECT id FROM volunteer_profiles WHERE volunteer_code IN ('VOL-1001', 'VOL-1002'))
          OR opportunity_id IN (SELECT id FROM volunteer_opportunities WHERE title = 'Mirpur Emergency Relief Distribution')`,
    ).run();

    db.prepare(
      `DELETE FROM volunteer_assignments
       WHERE volunteer_id IN (SELECT id FROM volunteer_profiles WHERE volunteer_code IN ('VOL-1001', 'VOL-1002'))
          OR opportunity_id IN (SELECT id FROM volunteer_opportunities WHERE title = 'Mirpur Emergency Relief Distribution')`,
    ).run();

    db.prepare(
      `DELETE FROM volunteer_applications
       WHERE volunteer_id IN (SELECT id FROM volunteer_profiles WHERE volunteer_code IN ('VOL-1001', 'VOL-1002'))
          OR opportunity_id IN (SELECT id FROM volunteer_opportunities WHERE title = 'Mirpur Emergency Relief Distribution')`,
    ).run();

    db.prepare(
      `DELETE FROM volunteer_team_members
       WHERE volunteer_id IN (SELECT id FROM volunteer_profiles WHERE volunteer_code IN ('VOL-1001', 'VOL-1002'))`,
    ).run();

    db.prepare(
      `UPDATE volunteer_teams
       SET leader_volunteer_id = NULL
       WHERE leader_volunteer_id IN (SELECT id FROM volunteer_profiles WHERE volunteer_code IN ('VOL-1001', 'VOL-1002'))`,
    ).run();

    db.prepare(
      `DELETE FROM volunteer_attendance_tokens
       WHERE opportunity_id IN (SELECT id FROM volunteer_opportunities WHERE title = 'Mirpur Emergency Relief Distribution')`,
    ).run();

    db.prepare(
      `DELETE FROM volunteer_opportunities
       WHERE title = 'Mirpur Emergency Relief Distribution'`,
    ).run();

    if (adminId !== null) {
      db.prepare(
        `UPDATE volunteer_opportunities
         SET coordinator_name = 'Manobshetu Coordinator',
             coordinator_phone = '+8801700000000',
             coordinator_email = ?,
             created_by = ?
         WHERE LOWER(coordinator_email) IN ('vcoord@smartzakat.org', 'bcoord@smartzakat.org', 'vol.coord@manobshetu.org')`,
      ).run(adminEmail, adminId);
    }

    db.prepare(
      `DELETE FROM volunteer_profiles WHERE volunteer_code IN ('VOL-1001', 'VOL-1002')`,
    ).run();

    // 2. Clean up demo blood donor profiles and requests
    db.prepare(
      `DELETE FROM donor_consents
       WHERE donor_id IN (SELECT id FROM donor_profiles WHERE donor_code IN ('BDN-1001', 'BDN-1002', 'BDN-1003'))
          OR blood_request_id IN (SELECT id FROM blood_requests WHERE request_code = 'BR-1001')`,
    ).run();

    db.prepare(
      `DELETE FROM donor_responses
       WHERE donor_id IN (SELECT id FROM donor_profiles WHERE donor_code IN ('BDN-1001', 'BDN-1002', 'BDN-1003'))`,
    ).run();

    db.prepare(
      `DELETE FROM donor_contact_requests
       WHERE donor_id IN (SELECT id FROM donor_profiles WHERE donor_code IN ('BDN-1001', 'BDN-1002', 'BDN-1003'))
          OR blood_request_id IN (SELECT id FROM blood_requests WHERE request_code = 'BR-1001')`,
    ).run();

    db.prepare(
      `DELETE FROM donation_records
       WHERE donor_id IN (SELECT id FROM donor_profiles WHERE donor_code IN ('BDN-1001', 'BDN-1002', 'BDN-1003'))
          OR blood_request_id IN (SELECT id FROM blood_requests WHERE request_code = 'BR-1001')`,
    ).run();

    db.prepare(
      `DELETE FROM blood_requests WHERE request_code = 'BR-1001'`,
    ).run();

    db.prepare(
      `DELETE FROM donor_profiles WHERE donor_code IN ('BDN-1001', 'BDN-1002', 'BDN-1003')`,
    ).run();

    db.prepare(
      `UPDATE blood_donation_camps
       SET contact_phone = '+8801700000000'
       WHERE contact_phone = '+8801711000012'`,
    ).run();

    // 3. Clean up demo Zakat/Sadaqah donations, allocations, receipts, campaigns & patient_cases
    db.prepare(`DELETE FROM receipts WHERE donation_id IN (SELECT id FROM donations WHERE is_demo = 1)`).run();
    db.prepare(`DELETE FROM allocations WHERE donation_id IN (SELECT id FROM donations WHERE is_demo = 1)`).run();
    db.prepare(`DELETE FROM donations WHERE is_demo = 1`).run();

    db.prepare(`UPDATE campaigns SET raised_bdt = 0, is_demo = 0 WHERE is_demo = 1`).run();
    db.prepare(
      `DELETE FROM patient_cases WHERE case_ref IN ('#D-3012', '#E-4109', '#F-5281') AND is_demo = 1`,
    ).run();
    db.prepare(
      `UPDATE patient_cases SET raised_bdt = 0, is_demo = 0, submitted_date_label = 'Verified Case' WHERE is_demo = 1`,
    ).run();
    db.prepare(`DELETE FROM audit_logs WHERE entity_type = 'platform' AND action = 'SYSTEM_SEEDED'`).run();

    // 4. Clean up all foreign-key references to legacy/removed user IDs, then delete those users
    if (legacyUserIds.length > 0 && adminId !== null) {
      const idMarks = legacyUserIds.map(() => '?').join(', ');

      // Reassign administrative/coordinator ownership references to sole admin
      db.prepare(`UPDATE volunteer_teams SET coordinator_user_id = ? WHERE coordinator_user_id IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE volunteer_opportunities SET created_by = ? WHERE created_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE volunteer_profiles SET verified_by = ? WHERE verified_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE volunteer_applications SET reviewed_by = ? WHERE reviewed_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE volunteer_assignments SET assigned_by = ? WHERE assigned_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE volunteer_attendance SET reviewed_by = ? WHERE reviewed_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE volunteer_hour_reviews SET reviewer_user_id = ? WHERE reviewer_user_id IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE volunteer_attendance_tokens SET created_by = ? WHERE created_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE volunteer_certificates SET issued_by = ? WHERE issued_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE donor_profiles SET verified_by = ? WHERE verified_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE blood_requests SET reviewed_by = ? WHERE reviewed_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE donor_contact_requests SET requested_by_user_id = ? WHERE requested_by_user_id IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE donation_records SET verified_by = ? WHERE verified_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE blood_donation_camps SET created_by = ? WHERE created_by IN (${idMarks})`).run(adminId, ...legacyUserIds);
      db.prepare(`UPDATE donations SET reconciled_by = NULL WHERE reconciled_by IN (${idMarks})`).run(...legacyUserIds);

      // Delete user-owned records in strict child -> parent order
      db.prepare(`DELETE FROM receipts WHERE donation_id IN (SELECT id FROM donations WHERE user_id IN (${idMarks}))`).run(...legacyUserIds);
      db.prepare(`DELETE FROM allocations WHERE donation_id IN (SELECT id FROM donations WHERE user_id IN (${idMarks}))`).run(...legacyUserIds);
      db.prepare(`DELETE FROM donations WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM reminders WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM ramadan_plans WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM auto_pay_plans WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM zakat_calculations WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM blood_camp_registrations WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM blood_requests WHERE requester_user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM donor_profiles WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM volunteer_profiles WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM notifications WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM user_roles WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM sessions WHERE user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM audit_logs WHERE actor_user_id IN (${idMarks})`).run(...legacyUserIds);
      db.prepare(`DELETE FROM users WHERE id IN (${idMarks})`).run(...legacyUserIds);
    }
  };

  db.exec('BEGIN IMMEDIATE');
  try {
    tx();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
