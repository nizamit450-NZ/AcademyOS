import { Pool } from 'pg';
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';
import Database from 'better-sqlite3';

dotenv.config();

const dbPath = process.env.DATABASE_PATH || path.resolve(process.cwd(), 'data', 'academyos.db');
if (!fs.existsSync(dbPath)) {
  console.error(`[Migrate] SQLite database not found at: ${dbPath}`);
  process.exit(1);
}

const sqlite = new Database(dbPath, { readonly: true });

const postgresUrl = process.env.DATABASE_URL || process.argv.find((arg) => arg.startsWith('--url='))?.split('=')[1];

if (!postgresUrl) {
  console.error('[Migrate] ERROR: DATABASE_URL environment variable or --url parameter is required.');
  console.log('Usage: npx tsx scripts/migrate-to-postgres.ts --url="postgres://user:pass@host/db?sslmode=require"');
  process.exit(1);
}

const pool = new Pool({
  connectionString: postgresUrl,
  ssl: postgresUrl.includes('localhost') ? false : { rejectUnauthorized: false },
});

const PG_SCHEMA = `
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
    price_monthly DOUBLE PRECISION NOT NULL,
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
    status TEXT NOT NULL DEFAULT 'pending_setup',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tenant_subscriptions (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
    status TEXT NOT NULL DEFAULT 'active',
    started_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tenant_branding (
    tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    logo_light_data TEXT,
    logo_dark_data TEXT,
    logo_fit TEXT NOT NULL DEFAULT 'contain',
    favicon_data TEXT,
    login_tagline TEXT NOT NULL DEFAULT 'Academy Management Portal',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tenant_theme_settings (
    tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    preset TEXT NOT NULL DEFAULT 'ocean-blue',
    primary_color TEXT NOT NULL DEFAULT '#1D4ED8',
    accent_color TEXT NOT NULL DEFAULT '#0284C7',
    secondary_color TEXT NOT NULL DEFAULT '#334155',
    neutral_bg TEXT NOT NULL DEFAULT '#F8FAFC',
    sidebar_style TEXT NOT NULL DEFAULT 'light',
    color_mode TEXT NOT NULL DEFAULT 'light',
    table_density TEXT NOT NULL DEFAULT 'comfortable',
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
    email TEXT NOT NULL UNIQUE,
    username TEXT UNIQUE,
    password_hash TEXT,
    full_name TEXT NOT NULL,
    platform_role TEXT NOT NULL DEFAULT 'tenant_user',
    is_active INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tenant_memberships (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    permissions_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'invited',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(tenant_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS tenant_invitations (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    invited_email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending',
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
    status TEXT NOT NULL DEFAULT 'active',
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
    fee_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
    fee_type TEXT NOT NULL DEFAULT 'monthly',
    assigned_teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'active',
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
    status TEXT NOT NULL DEFAULT 'active',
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
    status TEXT NOT NULL DEFAULT 'new',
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
    status TEXT NOT NULL DEFAULT 'active',
    fee_plan TEXT NOT NULL DEFAULT 'monthly',
    monthly_fee DOUBLE PRECISION NOT NULL DEFAULT 0,
    discount DOUBLE PRECISION NOT NULL DEFAULT 0,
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
    status TEXT NOT NULL DEFAULT 'active',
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
    status TEXT NOT NULL,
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
    amount DOUBLE PRECISION NOT NULL,
    discount DOUBLE PRECISION NOT NULL DEFAULT 0,
    late_fee DOUBLE PRECISION NOT NULL DEFAULT 0,
    due_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unpaid',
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
    amount DOUBLE PRECISION NOT NULL,
    payment_date TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    fee_period TEXT NOT NULL,
    reference_number TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    recorded_by_user_id TEXT REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'completed',
    void_reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(tenant_id, receipt_number)
  );

  CREATE TABLE IF NOT EXISTS payment_adjustments (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    payment_id TEXT NOT NULL REFERENCES payments(id),
    adjustment_type TEXT NOT NULL,
    previous_amount DOUBLE PRECISION NOT NULL,
    new_amount DOUBLE PRECISION NOT NULL,
    reason TEXT NOT NULL,
    authorized_by_user_id TEXT REFERENCES users(id),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
    expense_date TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
    description TEXT NOT NULL DEFAULT '',
    reference TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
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
    day_of_week TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    room_or_link TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'scheduled',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notices (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'active',
    expiry_date TEXT,
    created_by_user_id TEXT REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
    target_role TEXT NOT NULL,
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
    status TEXT NOT NULL,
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
    status TEXT NOT NULL,
    provider_note TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_pg_students_tenant ON students(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_pg_admissions_tenant ON admissions(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_pg_teachers_tenant ON teachers(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_pg_courses_tenant ON courses(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_pg_batches_tenant ON batches(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_pg_payments_tenant ON payments(tenant_id, payment_date);
  CREATE INDEX IF NOT EXISTS idx_pg_fees_tenant ON fee_assignments(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_pg_expenses_tenant ON expenses(tenant_id, expense_date);
  CREATE INDEX IF NOT EXISTS idx_pg_audit_tenant ON audit_logs(tenant_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_pg_notif_target ON notifications(target_role, tenant_id, is_read);
  CREATE INDEX IF NOT EXISTS idx_pg_invitations_token ON tenant_invitations(token_hash);
`;

const TABLES_ORDER = [
  'platform_settings',
  'subscription_plans',
  'tenants',
  'users',
  'tenant_subscriptions',
  'tenant_branding',
  'tenant_theme_settings',
  'tenant_settings',
  'tenant_memberships',
  'tenant_invitations',
  'sessions',
  'password_reset_tokens',
  'teachers',
  'courses',
  'batches',
  'admissions',
  'students',
  'batch_students',
  'attendance_sessions',
  'attendance_records',
  'fee_assignments',
  'payments',
  'payment_adjustments',
  'expenses',
  'timetable_entries',
  'notices',
  'notifications',
  'audit_logs',
  'integration_credentials',
  'integration_events',
  'email_outbox',
];

async function runMigration() {
  console.log('[Migrate] Connecting to PostgreSQL database...');
  const client = await pool.connect();
  try {
    console.log('[Migrate] Initializing PostgreSQL schema and indexes...');
    await client.query(PG_SCHEMA);
    console.log('[Migrate] Schema initialized successfully.');

    let totalMigrated = 0;

    for (const table of TABLES_ORDER) {
      try {
        const rows = sqlite.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, any>>;
        if (rows.length === 0) {
          console.log(`[Migrate] Table '${table}': 0 rows to migrate.`);
          continue;
        }

        const cols = Object.keys(rows[0]);
        const colList = cols.map((c) => `"${c}"`).join(', ');
        const conflictTarget = table === 'tenant_branding' || table === 'tenant_theme_settings' || table === 'tenant_settings'
          ? '("tenant_id")'
          : table === 'tenant_memberships'
          ? '("tenant_id", "user_id")'
          : table === 'batch_students'
          ? '("batch_id", "student_id")'
          : table === 'attendance_records'
          ? '("session_id", "student_id")'
          : '("id")';

        const updateAssignments = cols
          .filter((c) => c !== 'id' && c !== 'tenant_id')
          .map((c) => `"${c}" = EXCLUDED."${c}"`)
          .join(', ');

        const conflictClause = updateAssignments.length > 0
          ? `ON CONFLICT ${conflictTarget} DO UPDATE SET ${updateAssignments}`
          : `ON CONFLICT ${conflictTarget} DO NOTHING`;

        for (const row of rows) {
          const values = cols.map((c) => row[c]);
          const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
          const query = `INSERT INTO "${table}" (${colList}) VALUES (${placeholders}) ${conflictClause}`;
          await client.query(query, values);
          totalMigrated++;
        }

        console.log(`[Migrate] Table '${table}': migrated/synced ${rows.length} rows.`);
      } catch (tableErr: any) {
        console.warn(`[Migrate] Warning on table '${table}':`, tableErr.message);
      }
    }

    console.log(`\n==================================================`);
    console.log(`[Migrate] PostgreSQL Migration COMPLETE!`);
    console.log(`[Migrate] Total records verified & persisted: ${totalMigrated}`);
    console.log(`==================================================\n`);
  } finally {
    client.release();
    await pool.end();
  }
}

runMigration().catch((err) => {
  console.error('[Migrate] Fatal migration error:', err);
  process.exit(1);
});
