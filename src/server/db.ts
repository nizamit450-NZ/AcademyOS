import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const isVercel = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

export const dbPath =
  process.env.DATABASE_PATH ||
  (isVercel ? path.join('/tmp', 'ACADEX.db') : path.resolve(process.cwd(), 'data', 'ACADEX.db'));

const backupDir = isVercel ? path.join('/tmp', 'backups') : path.resolve(path.dirname(dbPath), 'backups');

try {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  if (isVercel && !fs.existsSync(dbPath)) {
    const seedSource = path.resolve(process.cwd(), 'data', 'ACADEX.db');
    if (fs.existsSync(seedSource)) {
      fs.copyFileSync(seedSource, dbPath);
      console.log('[Database] Seeded Vercel serverless storage from bundled SQLite template.');
    }
  }
} catch (fsErr) {
  console.warn('[Database] Filesystem initialization warning:', fsErr);
}

export const db = new Database(dbPath);
try {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
} catch (pragmaErr) {
  console.warn('[Database] Pragma warning:', pragmaErr);
}

export function uid(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function generateSecureToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface SignedInvitePayload {
  iid: string;
  tid: string;
  uid: string;
  an: string;
  sd: string;
  em: string;
  exp: string;
}

function getInviteSigningSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.SMTP_PASS ||
    process.env.ADMIN_EMAIL ||
    'acadex-digital-studio-invite-secret-v1'
  );
}

export interface SignedApprovalPayload {
  iid: string;
  tid: string;
  uid: string;
  an: string;
  sd: string;
  em: string;
  fn: string;
  un: string;
  ph: string;
  sa: string;
  exp: string;
}

export function signTokenPayload(prefix: string, payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getInviteSigningSecret()).update(encoded).digest('base64url');
  return `${prefix}.${encoded}.${sig}`;
}

export function verifyTokenPayload<T>(prefix: string, token: string): T | null {
  if (!token.startsWith(`${prefix}.`)) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', getInviteSigningSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function createSignedInviteToken(payload: SignedInvitePayload): string {
  return signTokenPayload('inv1', payload);
}

export function verifySignedInviteToken(token: string): SignedInvitePayload | null {
  const parsed = verifyTokenPayload<SignedInvitePayload>('inv1', token);
  if (!parsed?.iid || !parsed?.tid || !parsed?.uid || !parsed?.an || !parsed?.sd || !parsed?.em || !parsed?.exp) {
    return null;
  }
  return parsed;
}

export function createSignedApprovalToken(payload: SignedApprovalPayload): string {
  return signTokenPayload('apr1', payload);
}

export function verifySignedApprovalToken(token: string): SignedApprovalPayload | null {
  const parsed = verifyTokenPayload<SignedApprovalPayload>('apr1', token);
  if (!parsed?.iid || !parsed?.tid || !parsed?.uid || !parsed?.an || !parsed?.sd || !parsed?.em || !parsed?.fn || !parsed?.un || !parsed?.ph) {
    return null;
  }
  return parsed;
}

export interface SignedActivationPayload {
  tid: string;
  uid: string;
  an: string;
  sd: string;
  em: string;
  fn: string;
  un: string;
  ph: string;
}

export function createSignedActivationToken(payload: SignedActivationPayload): string {
  return signTokenPayload('act1', payload);
}

export function verifySignedActivationToken(token: string): SignedActivationPayload | null {
  const parsed = verifyTokenPayload<SignedActivationPayload>('act1', token);
  if (!parsed?.tid || !parsed?.uid || !parsed?.an || !parsed?.sd || !parsed?.em || !parsed?.un || !parsed?.ph) {
    return null;
  }
  return parsed;
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_settings (
      id TEXT PRIMARY KEY,
      platform_name TEXT NOT NULL DEFAULT 'ACADEX — Institution Management System',
      support_email TEXT NOT NULL DEFAULT 'support@thedigitalstudio.io',
      allow_self_signup INTEGER NOT NULL DEFAULT 0,
      allow_google_login INTEGER NOT NULL DEFAULT 1,
      default_plan_id TEXT,
      smtp_host TEXT NOT NULL DEFAULT '',
      smtp_port INTEGER NOT NULL DEFAULT 465,
      smtp_user TEXT NOT NULL DEFAULT '',
      smtp_pass TEXT NOT NULL DEFAULT '',
      smtp_from TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscription_plans (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      max_students INTEGER NOT NULL,
      max_teachers INTEGER NOT NULL,
      price_monthly REAL NOT NULL,
      features_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      whatsapp TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      about_text TEXT NOT NULL DEFAULT '',
      currency TEXT NOT NULL DEFAULT 'USD',
      timezone TEXT NOT NULL DEFAULT 'UTC',
      date_format TEXT NOT NULL DEFAULT 'YYYY-MM-DD',
      status TEXT NOT NULL DEFAULT 'pending_setup'
        CHECK(status IN ('pending_setup','pending_approval','active','suspended','deactivated')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenant_subscriptions (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('trial','active','past_due','expired','cancelled')),
      started_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenant_branding (
      tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      display_name TEXT NOT NULL,
      logo_light_data TEXT,
      logo_dark_data TEXT,
      logo_fit TEXT NOT NULL DEFAULT 'contain' CHECK(logo_fit IN ('contain','cover')),
      favicon_data TEXT,
      login_tagline TEXT NOT NULL DEFAULT 'Academy Management Portal',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenant_theme_settings (
      tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      preset TEXT NOT NULL DEFAULT 'ocean-blue'
        CHECK(preset IN ('ocean-blue','emerald','violet','slate','warm-sand','custom')),
      primary_color TEXT NOT NULL DEFAULT '#1D4ED8',
      accent_color TEXT NOT NULL DEFAULT '#0284C7',
      secondary_color TEXT NOT NULL DEFAULT '#334155',
      neutral_bg TEXT NOT NULL DEFAULT '#F8FAFC',
      sidebar_style TEXT NOT NULL DEFAULT 'light' CHECK(sidebar_style IN ('light','dark','tinted')),
      color_mode TEXT NOT NULL DEFAULT 'light' CHECK(color_mode IN ('light','dark','system')),
      table_density TEXT NOT NULL DEFAULT 'comfortable' CHECK(table_density IN ('comfortable','compact')),
      default_dashboard_view TEXT NOT NULL DEFAULT 'overview',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenant_settings (
      tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      student_id_prefix TEXT NOT NULL DEFAULT 'STU',
      receipt_prefix TEXT NOT NULL DEFAULT 'RCPT',
      next_receipt_seq INTEGER NOT NULL DEFAULT 1001,
      batch_prefix TEXT NOT NULL DEFAULT 'BATCH',
      default_fee_frequency TEXT NOT NULL DEFAULT 'monthly',
      late_fee_enabled INTEGER NOT NULL DEFAULT 0,
      attendance_auto_lock_days INTEGER NOT NULL DEFAULT 30,
      onboarding_dismissed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      username TEXT UNIQUE COLLATE NOCASE,
      password_hash TEXT,
      full_name TEXT NOT NULL,
      platform_role TEXT NOT NULL DEFAULT 'tenant_user' CHECK(platform_role IN ('super_admin','tenant_user')),
      is_active INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenant_memberships (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('owner','admin','staff')),
      permissions_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','pending_approval','active','disabled')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS tenant_invitations (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      invited_email TEXT NOT NULL COLLATE NOCASE,
      token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending','submitted','approved','rejected','expired','revoked')),
      expires_at TEXT NOT NULL,
      used_at TEXT,
      submitted_username TEXT,
      submitted_password_hash TEXT,
      submitted_full_name TEXT,
      submitted_at TEXT,
      reviewed_by_user_id TEXT REFERENCES users(id),
      reviewed_at TEXT,
      review_notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
      active_subdomain TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teachers (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      teacher_code TEXT NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      joining_date TEXT NOT NULL,
      subjects TEXT NOT NULL DEFAULT '',
      availability TEXT NOT NULL DEFAULT '',
      salary_arrangement TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','on_leave','archived')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, teacher_code)
    );

    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      description TEXT NOT NULL DEFAULT '',
      duration TEXT NOT NULL DEFAULT '',
      total_sessions INTEGER,
      fee_amount REAL NOT NULL DEFAULT 0,
      fee_type TEXT NOT NULL DEFAULT 'monthly' CHECK(fee_type IN ('monthly','one_time','per_course','custom')),
      assigned_teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive','archived')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, code)
    );

    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      course_id TEXT NOT NULL REFERENCES courses(id),
      teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
      start_date TEXT NOT NULL,
      end_date TEXT,
      days_of_week_json TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      capacity INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','archived')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admissions (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      application_code TEXT NOT NULL,
      applicant_name TEXT NOT NULL,
      guardian_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      dob_or_age TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
      course_interest_text TEXT NOT NULL DEFAULT '',
      preferred_timing TEXT NOT NULL DEFAULT '',
      learning_preference TEXT NOT NULL DEFAULT 'online',
      message TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      application_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new'
        CHECK(status IN ('new','contacted','follow_up','trial_scheduled','trial_completed','approved','enrolled','rejected','cancelled')),
      assigned_staff_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      follow_up_date TEXT,
      internal_remarks TEXT NOT NULL DEFAULT '',
      converted_student_id TEXT,
      status_history_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, application_code)
    );

    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      student_code TEXT NOT NULL,
      full_name TEXT NOT NULL,
      guardian_name TEXT NOT NULL DEFAULT '',
      primary_phone TEXT NOT NULL,
      alternate_phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      dob TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      enrollment_date TEXT NOT NULL,
      course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
      batch_id TEXT REFERENCES batches(id) ON DELETE SET NULL,
      teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','on_hold','completed','withdrawn','archived')),
      fee_plan TEXT NOT NULL DEFAULT 'monthly',
      monthly_fee REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      source_admission_id TEXT UNIQUE REFERENCES admissions(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, student_code)
    );

    CREATE TABLE IF NOT EXISTS batch_students (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      enrolled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','transferred','removed')),
      UNIQUE(batch_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
      session_date TEXT NOT NULL,
      recorded_by_user_id TEXT REFERENCES users(id),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, batch_id, session_date)
    );

    CREATE TABLE IF NOT EXISTS attendance_records (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('present','absent','late','excused')),
      remarks TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(session_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS fee_assignments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id),
      course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      fee_period TEXT NOT NULL,
      amount REAL NOT NULL,
      discount REAL NOT NULL DEFAULT 0,
      late_fee REAL NOT NULL DEFAULT 0,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unpaid' CHECK(status IN ('unpaid','partial','paid','overdue','void')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id),
      fee_assignment_id TEXT REFERENCES fee_assignments(id),
      receipt_number TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_date TEXT NOT NULL,
      payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','bank_transfer','mobile_wallet','other')),
      fee_period TEXT NOT NULL,
      reference_number TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      recorded_by_user_id TEXT REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('completed','voided')),
      void_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(tenant_id, receipt_number)
    );

    CREATE TABLE IF NOT EXISTS payment_adjustments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      payment_id TEXT NOT NULL REFERENCES payments(id),
      adjustment_type TEXT NOT NULL CHECK(adjustment_type IN ('correction','void','refund')),
      previous_amount REAL NOT NULL,
      new_amount REAL NOT NULL,
      reason TEXT NOT NULL,
      authorized_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('salaries','rent','internet','marketing','utilities','software','teaching_materials','other')),
      amount REAL NOT NULL,
      expense_date TEXT NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
      description TEXT NOT NULL DEFAULT '',
      reference TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','voided')),
      created_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS timetable_entries (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      batch_id TEXT REFERENCES batches(id) ON DELETE CASCADE,
      course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
      teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
      day_of_week TEXT NOT NULL CHECK(day_of_week IN ('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday')),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      room_or_link TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','cancelled','completed')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notices (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('normal','important','urgent')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
      expiry_date TEXT,
      created_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
      target_role TEXT NOT NULL CHECK(target_role IN ('super_admin','tenant_admin')),
      target_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link_path TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
      actor_user_id TEXT,
      actor_name TEXT NOT NULL,
      record_type TEXT NOT NULL,
      record_id TEXT NOT NULL,
      action TEXT NOT NULL,
      previous_values_json TEXT,
      new_values_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS integration_credentials (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      source_name TEXT NOT NULL,
      api_key_hash TEXT NOT NULL UNIQUE,
      key_prefix TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      rate_limit_per_min INTEGER NOT NULL DEFAULT 30,
      created_at TEXT NOT NULL,
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS integration_events (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      credential_id TEXT REFERENCES integration_credentials(id) ON DELETE SET NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('success','rejected','rate_limited')),
      payload_summary TEXT NOT NULL,
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_outbox (
      id TEXT PRIMARY KEY,
      tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      html_body TEXT NOT NULL,
      text_body TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('sent_smtp','sent_gmail','queued_local')),
      provider_note TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_students_tenant ON students(tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_admissions_tenant ON admissions(tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_teachers_tenant ON teachers(tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_courses_tenant ON courses(tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_batches_tenant ON batches(tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_payments_tenant ON payments(tenant_id, payment_date);
    CREATE INDEX IF NOT EXISTS idx_fees_tenant ON fee_assignments(tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_expenses_tenant ON expenses(tenant_id, expense_date);
    CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs(tenant_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notif_target ON notifications(target_role, tenant_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_invitations_token ON tenant_invitations(token_hash);
  `);

  const psCols = db.prepare(`PRAGMA table_info(platform_settings)`).all() as Array<{ name: string }>;
  if (!psCols.some((c) => c.name === 'allow_google_login')) {
    db.exec(`ALTER TABLE platform_settings ADD COLUMN allow_google_login INTEGER NOT NULL DEFAULT 1`);
  }
  if (!psCols.some((c) => c.name === 'smtp_host')) {
    db.exec(`ALTER TABLE platform_settings ADD COLUMN smtp_host TEXT NOT NULL DEFAULT ''`);
  }
  if (!psCols.some((c) => c.name === 'smtp_port')) {
    db.exec(`ALTER TABLE platform_settings ADD COLUMN smtp_port INTEGER NOT NULL DEFAULT 465`);
  }
  if (!psCols.some((c) => c.name === 'smtp_user')) {
    db.exec(`ALTER TABLE platform_settings ADD COLUMN smtp_user TEXT NOT NULL DEFAULT ''`);
  }
  if (!psCols.some((c) => c.name === 'smtp_pass')) {
    db.exec(`ALTER TABLE platform_settings ADD COLUMN smtp_pass TEXT NOT NULL DEFAULT ''`);
  }
  if (!psCols.some((c) => c.name === 'smtp_from')) {
    db.exec(`ALTER TABLE platform_settings ADD COLUMN smtp_from TEXT NOT NULL DEFAULT ''`);
  }

  const outboxMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'email_outbox'`)
    .get() as { sql?: string } | undefined;
  if (outboxMeta?.sql && !outboxMeta.sql.includes('sent_gmail')) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE email_outbox_v2 (
          id TEXT PRIMARY KEY,
          tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
          to_email TEXT NOT NULL,
          subject TEXT NOT NULL,
          html_body TEXT NOT NULL,
          text_body TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('sent_smtp','sent_gmail','queued_local')),
          provider_note TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        INSERT INTO email_outbox_v2 (id, tenant_id, to_email, subject, html_body, text_body, status, provider_note, created_at)
        SELECT id, tenant_id, to_email, subject, html_body, text_body, status, provider_note, created_at FROM email_outbox;
        DROP TABLE email_outbox;
        ALTER TABLE email_outbox_v2 RENAME TO email_outbox;
      `);
    })();
  }
}

export interface SnapshotInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export function listDatabaseSnapshots(): SnapshotInfo[] {
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.db'))
    .map((filename) => {
      const st = fs.statSync(path.join(backupDir, filename));
      return {
        filename,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createDatabaseSnapshot(prefix = 'snapshot'): Promise<SnapshotInfo> {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'snapshot';
  const filename = `ACADEX-${safePrefix}-${stamp}.db`;
  const target = path.join(backupDir, filename);

  await db.backup(target);

  // Retain latest 10 snapshots so local storage stays compact
  const all = listDatabaseSnapshots();
  for (const old of all.slice(10)) {
    try {
      fs.unlinkSync(path.join(backupDir, old.filename));
    } catch {
      // ignore cleanup error
    }
  }

  const st = fs.statSync(target);
  return {
    filename,
    sizeBytes: st.size,
    createdAt: st.mtime.toISOString(),
  };
}

export function getDatabaseStats() {
  const sizeBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const counts = {
    tenants: (db.prepare('SELECT COUNT(*) as c FROM tenants').get() as { c: number }).c,
    users: (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c,
    students: (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c,
    teachers: (db.prepare('SELECT COUNT(*) as c FROM teachers').get() as { c: number }).c,
    payments: (db.prepare('SELECT COUNT(*) as c FROM payments').get() as { c: number }).c,
  };
  return {
    engine: 'SQLite (WAL Mode)',
    filePath: dbPath,
    sizeBytes,
    counts,
    snapshots: listDatabaseSnapshots(),
  };
}
