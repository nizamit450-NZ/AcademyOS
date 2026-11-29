import { db, hashPassword, nowIso, uid } from './db.ts';

export function seedDatabase(): void {
  const existingPlans = db.prepare('SELECT COUNT(*) as cnt FROM subscription_plans').get() as { cnt: number };
  if (existingPlans.cnt > 0) return;

  const ts = nowIso();
  const primaryAdminEmail = (process.env.ADMIN_EMAIL || 'nizamit450@gmail.com').trim().toLowerCase();

  const insertMinimal = db.transaction(() => {
    // 1. Subscription Plans (reference catalog for provisioning academies)
    const starterPlanId = uid();
    const growthPlanId = uid();
    const enterprisePlanId = uid();

    const insertPlan = db.prepare(
      `INSERT INTO subscription_plans (id, code, name, max_students, max_teachers, price_monthly, features_json, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    );
    insertPlan.run(
      starterPlanId,
      'starter',
      'Starter',
      150,
      15,
      49,
      JSON.stringify(['Up to 150 active students', 'Admissions & Attendance', 'Fee Receipts & CSV Export'])
    );
    insertPlan.run(
      growthPlanId,
      'growth',
      'Growth',
      600,
      50,
      119,
      JSON.stringify(['Up to 600 active students', 'Website Admissions API', 'Custom Branding & Audit Log'])
    );
    insertPlan.run(
      enterprisePlanId,
      'enterprise',
      'Enterprise',
      5000,
      250,
      249,
      JSON.stringify(['Up to 5,000 active students', 'Dedicated Subdomain & Custom Theme', 'Multi-Staff RBAC'])
    );

    // 2. Platform Settings
    db.prepare(
      `INSERT INTO platform_settings (id, platform_name, support_email, allow_self_signup, default_plan_id, updated_at)
       VALUES (?, 'ACADEX — Institution Management System', ?, 0, ?, ?)`
    ).run(uid(), primaryAdminEmail, growthPlanId, ts);

    // 3. Primary Super Admin Owner (Default credentials: admin / Admin@1234)
    db.prepare(
      `INSERT INTO users (id, email, username, password_hash, full_name, platform_role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'super_admin', 1, ?, ?)`
    ).run(uid(), primaryAdminEmail, 'admin', hashPassword('Admin@1234'), 'Platform Administrator', ts, ts);
  });

  insertMinimal();
}
