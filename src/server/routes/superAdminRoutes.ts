import express from 'express';
import crypto from 'node:crypto';
import { DEFAULT_PERMISSIONS_BY_ROLE, logAudit, requireSuperAdmin } from '../auth.ts';
import {
  createDatabaseSnapshot,
  createSignedActivationToken,
  createSignedInviteToken,
  db,
  generateSecureToken,
  getDatabaseStats,
  hashPassword,
  hashToken,
  nowIso,
  uid,
  verifyPassword,
  verifySignedApprovalToken,
} from '../db.ts';
import {
  dispatchOutboxViaGmail,
  dispatchOutboxViaSmtp,
  resolveSmtpConfig,
  sendTenantApprovalEmail,
  sendTenantInvitationEmail,
  verifyAndTestSmtp,
} from '../email.ts';
import { pushTablesToFirestore } from '../sync.ts';

function extractGmailBearerToken(req: express.Request): string | undefined {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.startsWith('Bearer ')) {
    const tok = auth.slice(7).trim();
    return tok || undefined;
  }
  return undefined;
}

export const superAdminRouter = express.Router();
superAdminRouter.use('/super-admin', requireSuperAdmin);

function getAppBaseUrl(req: express.Request): string {
  const configured = process.env.APP_URL?.trim();
  const isLocalConfigured = !configured || configured === 'MY_APP_URL' || (Boolean(process.env.VERCEL) && configured.includes('localhost'));
  if (!isLocalConfigured && configured) {
    return configured.replace(/\/$/, '');
  }
  const vercelProdUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProdUrl) {
    return `https://${vercelProdUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  }
  const proto = req.get('x-forwarded-proto') || req.protocol;
  return `${proto}://${req.get('host')}`;
}

superAdminRouter.get('/super-admin/overview', (_req, res) => {
  const tenantStats = db
    .prepare(
      `SELECT
         COUNT(*) as total_tenants,
         SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active_tenants,
         SUM(CASE WHEN status = 'pending_approval' THEN 1 ELSE 0 END) as pending_approval,
         SUM(CASE WHEN status = 'pending_setup' THEN 1 ELSE 0 END) as pending_setup,
         SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) as suspended_tenants
       FROM tenants`
    )
    .get() as Record<string, number>;

  const studentCount = (db.prepare(`SELECT COUNT(*) as cnt FROM students WHERE status != 'archived'`).get() as { cnt: number }).cnt;
  const teacherCount = (db.prepare(`SELECT COUNT(*) as cnt FROM teachers WHERE status != 'archived'`).get() as { cnt: number }).cnt;
  const unreadNotifs = (
    db.prepare(`SELECT COUNT(*) as cnt FROM notifications WHERE target_role = 'super_admin' AND is_read = 0`).get() as { cnt: number }
  ).cnt;

  res.json({
    totalTenants: tenantStats.total_tenants || 0,
    activeTenants: tenantStats.active_tenants || 0,
    pendingApproval: tenantStats.pending_approval || 0,
    pendingSetup: tenantStats.pending_setup || 0,
    suspendedTenants: tenantStats.suspended_tenants || 0,
    totalStudentsAcrossPlatform: studentCount,
    totalTeachersAcrossPlatform: teacherCount,
    unreadNotifications: unreadNotifs,
  });
});

superAdminRouter.get('/super-admin/plans', (_req, res) => { const cnt=(db.prepare('SELECT COUNT(*) as c FROM subscription_plans').get() as any)?.c||0; if(cnt===0){ const ins=db.prepare('INSERT INTO subscription_plans (id,code,name,max_students,max_teachers,price_monthly,features_json,is_active) VALUES (?,?,?,?,?,?,?,1)'); ins.run('plan-starter','starter','Starter Plan',150,15,29,'[]'); ins.run('plan-growth','growth','Growth Plan',500,50,79,'[]'); ins.run('plan-enterprise','enterprise','Enterprise Plan',5000,500,199,'[]'); }
  const plans = db.prepare('SELECT * FROM subscription_plans WHERE is_active = 1 ORDER BY price_monthly ASC').all() as Array<
    Record<string, any>
  >;
  res.json(
    plans.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      maxStudents: p.max_students,
      maxTeachers: p.max_teachers,
      priceMonthly: p.price_monthly,
      features: JSON.parse(p.features_json || '[]'),
    }))
  );
});

superAdminRouter.get('/super-admin/tenants', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT t.*,
              ts.plan_id, ts.status as subscription_status, ts.expires_at as subscription_expires_at,
              p.name as plan_name,
              (SELECT COUNT(*) FROM students s WHERE s.tenant_id = t.id AND s.status != 'archived') as student_count,
              (SELECT COUNT(*) FROM teachers tc WHERE tc.tenant_id = t.id AND tc.status != 'archived') as teacher_count,
              (SELECT status FROM tenant_invitations i WHERE i.tenant_id = t.id ORDER BY i.created_at DESC LIMIT 1) as latest_invite_status
       FROM tenants t
       LEFT JOIN tenant_subscriptions ts ON ts.tenant_id = t.id
       LEFT JOIN subscription_plans p ON p.id = ts.plan_id
       ORDER BY t.created_at DESC`
    )
    .all() as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      shortName: r.short_name,
      slug: r.slug,
      email: r.email,
      phone: r.phone,
      currency: r.currency,
      timezone: r.timezone,
      status: r.status,
      planId: r.plan_id,
      planName: r.plan_name || 'Standard',
      subscriptionStatus: r.subscription_status,
      subscriptionExpiresAt: r.subscription_expires_at,
      studentCount: r.student_count || 0,
      teacherCount: r.teacher_count || 0,
      latestInviteStatus: r.latest_invite_status,
      createdAt: r.created_at,
    }))
  );
});

superAdminRouter.post('/super-admin/tenants', async (req, res) => {
  const academyName = String(req.body?.name || '').trim();
  const shortName = String(req.body?.shortName || academyName.split(' ').slice(0, 2).join(' ')).trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const subdomain = String(req.body?.subdomain || '').trim().toLowerCase();
  const planIdInput = String(req.body?.planId || '').trim();
  const expiresAtInput = String(req.body?.expiresAt || '').trim();
  const currency = String(req.body?.currency || 'USD').trim().toUpperCase();
  const timezone = String(req.body?.timezone || 'UTC').trim();

  if (!academyName || !email || !subdomain) {
    res.status(400).json({ error: 'Academy name, admin email, and unique subdomain are required.' });
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please provide a valid administrator email address.' });
    return;
  }

  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(subdomain)) {
    res.status(400).json({
      error: 'Subdomain must be 3–40 characters, lowercase letters, numbers, and hyphens only.',
    });
    return;
  }

  const existingSubdomain = db.prepare('SELECT id FROM tenants WHERE LOWER(slug) = LOWER(?)').get(subdomain);
  if (existingSubdomain) {
    res.status(409).json({ error: 'That subdomain is already assigned to another academy.' });
    return;
  }

  const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email);
  if (existingUser) {
    res.status(409).json({ error: 'A user account with this email already exists.' });
    return;
  }

  const plan =
    (planIdInput
      ? db.prepare('SELECT id FROM subscription_plans WHERE id = ?').get(planIdInput)
      : db.prepare('SELECT id FROM subscription_plans WHERE code = ?').get('growth')) ||
    db.prepare('SELECT id FROM subscription_plans LIMIT 1').get();

  if (!plan || typeof (plan as { id: string }).id !== 'string') {
    res.status(400).json({ error: 'Valid subscription plan not found.' });
    return;
  }
  const resolvedPlanId = (plan as { id: string }).id;

  const tenantId = uid();
  const userId = uid();
  const invitationId = uid();
  const ts = nowIso();
  const inviteExpiresAt = new Date(Date.now() + 72 * 3600_000).toISOString();
  const rawToken = createSignedInviteToken({
    iid: invitationId,
    tid: tenantId,
    uid: userId,
    an: academyName,
    sd: subdomain,
    em: email,
    exp: inviteExpiresAt,
  });
  const tokenHash = hashToken(rawToken);
  const subExpiresAt = expiresAtInput || new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);

  db.transaction(() => {
    db.prepare(
      `INSERT INTO tenants (id, name, short_name, slug, email, currency, timezone, date_format, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'YYYY-MM-DD', 'pending_setup', ?, ?)`
    ).run(tenantId, academyName, shortName, subdomain, email, currency, timezone, ts, ts);

    db.prepare(
      `INSERT INTO tenant_subscriptions (id, tenant_id, plan_id, status, started_at, expires_at, updated_at)
       VALUES (?, ?, ?, 'trial', ?, ?, ?)`
    ).run(uid(), tenantId, resolvedPlanId, ts.slice(0, 10), subExpiresAt, ts);

    db.prepare(
      `INSERT INTO tenant_branding (tenant_id, display_name, logo_fit, login_tagline, updated_at)
       VALUES (?, ?, 'contain', 'Academy Management Portal', ?)`
    ).run(tenantId, academyName, ts);

    db.prepare(
      `INSERT INTO tenant_theme_settings (tenant_id, preset, primary_color, accent_color, secondary_color, neutral_bg, sidebar_style, color_mode, table_density, default_dashboard_view, updated_at)
       VALUES (?, 'ocean-blue', '#1D4ED8', '#0284C7', '#334155', '#F8FAFC', 'light', 'light', 'comfortable', 'overview', ?)`
    ).run(tenantId, ts);

    db.prepare(`INSERT INTO tenant_settings (tenant_id, updated_at) VALUES (?, ?)`).run(tenantId, ts);

    // Create inactive user placeholder locked to this email until invitation submitted + approved
    db.prepare(
      `INSERT INTO users (id, email, username, password_hash, full_name, platform_role, is_active, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, 'tenant_user', 0, ?, ?)`
    ).run(userId, email, academyName + ' Admin', ts, ts);

    db.prepare(
      `INSERT INTO tenant_memberships (id, tenant_id, user_id, role, permissions_json, status, created_at, updated_at)
       VALUES (?, ?, ?, 'owner', ?, 'invited', ?, ?)`
    ).run(uid(), tenantId, userId, JSON.stringify(DEFAULT_PERMISSIONS_BY_ROLE.owner), ts, ts);

    db.prepare(
      `INSERT INTO tenant_invitations (id, tenant_id, invited_email, token_hash, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`
    ).run(invitationId, tenantId, email, tokenHash, inviteExpiresAt, ts);

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'tenant',
      recordId: tenantId,
      action: 'tenant_created_and_invited',
      newValues: { academyName, email, subdomain, status: 'pending_setup' },
    });
  })();

  const inviteUrl = `${getAppBaseUrl(req)}/invite?token=${rawToken}`;
  const emailResult = await sendTenantInvitationEmail({
    tenantId,
    academyName,
    subdomain,
    toEmail: email,
    inviteUrl,
    expiresAt: inviteExpiresAt,
  });

  res.status(201).json({
    id: tenantId,
    name: academyName,
    subdomain,
    email,
    status: 'pending_setup',
    inviteUrl,
    emailDispatch: emailResult,
  });
});

superAdminRouter.patch('/super-admin/tenants/:id', (req, res) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM tenants WHERE id = ?').get(id) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Tenant not found.' });
    return;
  }

  const nextStatus = req.body?.status ? String(req.body.status) : existing.status;
  const planId = req.body?.planId ? String(req.body.planId) : null;
  const expiresAt = req.body?.expiresAt ? String(req.body.expiresAt) : null;

  // SECURITY: Never bypass the approval workflow via status toggle!
  if (
    nextStatus === 'active' &&
    (existing.status === 'pending_setup' || existing.status === 'pending_approval')
  ) {
    res.status(400).json({
      error: 'Pending tenants must complete invitation setup and be explicitly approved from the Approvals queue.',
    });
    return;
  }

  const allowedStatuses = ['active', 'suspended', 'deactivated'];
  if (req.body?.status && !allowedStatuses.includes(nextStatus)) {
    res.status(400).json({ error: 'Invalid target tenant status.' });
    return;
  }

  const ts = nowIso();
  db.transaction(() => {
    db.prepare('UPDATE tenants SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, ts, id);
    if (planId || expiresAt) {
      const currentSub = db.prepare('SELECT * FROM tenant_subscriptions WHERE tenant_id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (currentSub) {
        db.prepare(
          'UPDATE tenant_subscriptions SET plan_id = ?, expires_at = ?, updated_at = ? WHERE tenant_id = ?'
        ).run(planId || currentSub.plan_id, expiresAt || currentSub.expires_at, ts, id);
      }
    }
    logAudit({
      tenantId: id,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'tenant',
      recordId: id,
      action: 'tenant_governance_updated',
      previousValues: { status: existing.status },
      newValues: { status: nextStatus, planId, expiresAt },
    });
  })();

  res.json({ ok: true });
});

superAdminRouter.get('/super-admin/approvals', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT i.id, i.tenant_id, i.invited_email, i.status, i.expires_at, i.used_at,
              i.submitted_username, i.submitted_full_name, i.submitted_at, i.reviewed_at, i.review_notes, i.created_at,
              t.name as academy_name, t.slug as subdomain, t.status as tenant_status
       FROM tenant_invitations i
       JOIN tenants t ON t.id = i.tenant_id
       ORDER BY
         CASE i.status WHEN 'submitted' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
         i.created_at DESC`
    )
    .all() as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      academyName: r.academy_name,
      subdomain: r.subdomain,
      tenantStatus: r.tenant_status,
      invitedEmail: r.invited_email,
      status: r.status,
      expiresAt: r.expires_at,
      usedAt: r.used_at,
      submittedUsername: r.submitted_username,
      submittedFullName: r.submitted_full_name,
      submittedAt: r.submitted_at,
      reviewedAt: r.reviewed_at,
      reviewNotes: r.review_notes,
      createdAt: r.created_at,
    }))
  );
});

function hydrateSubmittedApprovalFromToken(token: string) {
  const payload = verifySignedApprovalToken(token);
  if (!payload) return null;

  const ts = nowIso();
  db.transaction(() => {
    const shortName = payload.an.slice(0, 12).trim() || payload.sd;
    db.prepare(
      `INSERT OR IGNORE INTO tenants (id, name, short_name, slug, email, currency, timezone, date_format, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'USD', 'UTC', 'YYYY-MM-DD', 'pending_approval', ?, ?)`
    ).run(payload.tid, payload.an, shortName, payload.sd, payload.em, payload.sa || ts, ts);

    const existingTenant = db.prepare('SELECT status FROM tenants WHERE id = ?').get(payload.tid) as { status: string } | undefined;
    if (existingTenant && existingTenant.status === 'pending_setup') {
      db.prepare(`UPDATE tenants SET status = 'pending_approval', updated_at = ? WHERE id = ?`).run(ts, payload.tid);
    }

    const defaultPlan = db.prepare('SELECT id FROM subscription_plans LIMIT 1').get() as { id: string } | undefined;
    if (defaultPlan?.id) {
      const subExpiresAt = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
      db.prepare(
        `INSERT OR IGNORE INTO tenant_subscriptions (id, tenant_id, plan_id, status, started_at, expires_at, updated_at)
         VALUES (?, ?, ?, 'trial', ?, ?, ?)`
      ).run(uid(), payload.tid, defaultPlan.id, ts.slice(0, 10), subExpiresAt, ts);
    }

    db.prepare(
      `INSERT OR IGNORE INTO tenant_branding (tenant_id, display_name, logo_fit, login_tagline, updated_at)
       VALUES (?, ?, 'contain', 'Academy Management Portal', ?)`
    ).run(payload.tid, payload.an, ts);

    db.prepare(
      `INSERT OR IGNORE INTO tenant_theme_settings (tenant_id, preset, primary_color, accent_color, secondary_color, neutral_bg, sidebar_style, color_mode, table_density, default_dashboard_view, updated_at)
       VALUES (?, 'ocean-blue', '#1D4ED8', '#0284C7', '#334155', '#F8FAFC', 'light', 'light', 'comfortable', 'overview', ?)`
    ).run(payload.tid, ts);

    db.prepare(`INSERT OR IGNORE INTO tenant_settings (tenant_id, updated_at) VALUES (?, ?)`).run(payload.tid, ts);

    const existingUser = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
      .get(payload.em) as { id: string } | undefined;
    const resolvedUserId = existingUser?.id || payload.uid;

    if (!existingUser) {
      db.prepare(
        `INSERT OR IGNORE INTO users (id, email, username, password_hash, full_name, platform_role, is_active, created_at, updated_at)
         VALUES (?, ?, NULL, NULL, ?, 'tenant_user', 0, ?, ?)`
      ).run(resolvedUserId, payload.em, payload.fn, ts, ts);
    }

    db.prepare(
      `INSERT OR IGNORE INTO tenant_memberships (id, tenant_id, user_id, role, permissions_json, status, created_at, updated_at)
       VALUES (?, ?, ?, 'owner', ?, 'pending_approval', ?, ?)`
    ).run(uid(), payload.tid, resolvedUserId, JSON.stringify(DEFAULT_PERMISSIONS_BY_ROLE.owner), ts, ts);

    const existingInvite = db
      .prepare('SELECT id, status FROM tenant_invitations WHERE id = ?')
      .get(payload.iid) as { id: string; status: string } | undefined;

    if (!existingInvite) {
      db.prepare(
        `INSERT INTO tenant_invitations (id, tenant_id, invited_email, token_hash, status, expires_at, used_at, submitted_username, submitted_password_hash, submitted_full_name, submitted_at, created_at)
         VALUES (?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        payload.iid,
        payload.tid,
        payload.em,
        hashToken(token),
        payload.exp,
        payload.sa || ts,
        payload.un,
        payload.ph,
        payload.fn,
        payload.sa || ts,
        payload.sa || ts
      );
    } else if (existingInvite.status === 'pending') {
      db.prepare(
        `UPDATE tenant_invitations
         SET status = 'submitted',
             used_at = COALESCE(used_at, ?),
             submitted_username = ?,
             submitted_password_hash = ?,
             submitted_full_name = ?,
             submitted_at = ?
         WHERE id = ?`
      ).run(payload.sa || ts, payload.un, payload.ph, payload.fn, payload.sa || ts, payload.iid);
    }

    const existingNotif = db
      .prepare(`SELECT id FROM notifications WHERE tenant_id = ? AND type = 'tenant_approval_request' LIMIT 1`)
      .get(payload.tid);
    if (!existingNotif) {
      db.prepare(
        `INSERT INTO notifications (id, tenant_id, target_role, type, title, message, link_path, metadata_json, is_read, created_at)
         VALUES (?, ?, 'super_admin', 'tenant_approval_request', ?, ?, '/super-admin/approvals', ?, 0, ?)`
      ).run(
        uid(),
        payload.tid,
        `Account Approval Required: ${payload.an}`,
        `${payload.fn} (@${payload.un}, ${payload.em}) completed account setup for ${payload.sd} and awaits approval.`,
        JSON.stringify({
          invitationId: payload.iid,
          tenantId: payload.tid,
          subdomain: payload.sd,
          username: payload.un,
        }),
        payload.sa || ts
      );
    }
  })();

  return payload;
}

superAdminRouter.post('/super-admin/approvals/hydrate', (req, res) => {
  const token = String(req.body?.token || '').trim();
  const payload = hydrateSubmittedApprovalFromToken(token);
  if (!payload) {
    res.status(400).json({ error: 'Invalid or tampered approval token.' });
    return;
  }

  const ts = nowIso();
  res.json({
    ok: true,
    invitationId: payload.iid,
    tenantId: payload.tid,
    academyName: payload.an,
    approval: {
      id: payload.iid,
      tenantId: payload.tid,
      academyName: payload.an,
      subdomain: payload.sd,
      tenantStatus: 'pending_approval',
      invitedEmail: payload.em,
      status: 'submitted',
      expiresAt: payload.exp,
      usedAt: payload.sa || ts,
      submittedUsername: payload.un,
      submittedFullName: payload.fn,
      submittedAt: payload.sa || ts,
      reviewedAt: null,
      reviewNotes: null,
      createdAt: payload.sa || ts,
    },
  });
});

superAdminRouter.post('/super-admin/invitations/:id/approve', async (req, res) => {
  const { id } = req.params;
  const reviewNotes = String(req.body?.notes || '').trim();
  const approvalToken = String(req.body?.approvalToken || '').trim();
  const ts = nowIso();

  const preCheck = db.prepare('SELECT id FROM tenant_invitations WHERE id = ?').get(id);
  if (!preCheck && approvalToken) {
    hydrateSubmittedApprovalFromToken(approvalToken);
  }

  const result = db.transaction(() => {
    const invite = db
      .prepare(
        `SELECT i.*, t.name as academy_name, t.slug as subdomain
         FROM tenant_invitations i
         JOIN tenants t ON t.id = i.tenant_id
         WHERE i.id = ?`
      )
      .get(id) as Record<string, any> | undefined;

    if (!invite) {
      return { error: 'Invitation request not found.', code: 404 };
    }
    if (invite.status !== 'submitted') {
      return {
        error: 'Only submitted credential requests awaiting approval can be approved.',
        code: 400,
      };
    }
    if (!invite.submitted_username || !invite.submitted_password_hash) {
      return { error: 'Submitted credentials are incomplete.', code: 400 };
    }

    // Finalize credentials and activate user + membership + tenant
    db.prepare(
      `UPDATE users
       SET username = ?,
           password_hash = ?,
           full_name = ?,
           is_active = 1,
           updated_at = ?
       WHERE LOWER(email) = LOWER(?)`
    ).run(
      invite.submitted_username,
      invite.submitted_password_hash,
      invite.submitted_full_name || invite.academy_name + ' Admin',
      ts,
      invite.invited_email
    );

    db.prepare(`UPDATE tenants SET status = 'active', updated_at = ? WHERE id = ?`).run(ts, invite.tenant_id);
    db.prepare(`UPDATE tenant_memberships SET status = 'active', updated_at = ? WHERE tenant_id = ?`).run(
      ts,
      invite.tenant_id
    );
    db.prepare(
      `UPDATE tenant_invitations
       SET status = 'approved',
           reviewed_by_user_id = ?,
           reviewed_at = ?,
           review_notes = ?
       WHERE id = ?`
    ).run(req.auth!.userId, ts, reviewNotes, id);

    // Mark Super Admin approval notification read
    db.prepare(
      `UPDATE notifications
       SET is_read = 1
       WHERE target_role = 'super_admin' AND tenant_id = ? AND type = 'tenant_approval_request'`
    ).run(invite.tenant_id);

    logAudit({
      tenantId: invite.tenant_id,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'tenant_invitation',
      recordId: id,
      action: 'tenant_approved_and_activated',
      newValues: {
        academyName: invite.academy_name,
        subdomain: invite.subdomain,
        username: invite.submitted_username,
      },
    });

    const activatedUser = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
      .get(invite.invited_email) as { id: string } | undefined;

    return {
      ok: true,
      tenantId: invite.tenant_id,
      userId: activatedUser?.id || uid(),
      academyName: invite.academy_name,
      subdomain: invite.subdomain,
      email: invite.invited_email,
      username: invite.submitted_username,
      fullName: invite.submitted_full_name || invite.academy_name + ' Admin',
      passwordHash: invite.submitted_password_hash,
    };
  })();

  if ('error' in result) {
    res.status(result.code ?? 400).json({ error: result.error });
    return;
  }

  const activationToken = createSignedActivationToken({
    tid: result.tenantId,
    uid: result.userId,
    an: result.academyName,
    sd: result.subdomain,
    em: result.email,
    fn: result.fullName,
    un: result.username,
    ph: result.passwordHash,
  });

  const [emailDispatch] = await Promise.all([
    Promise.race([
      sendTenantApprovalEmail({
        tenantId: result.tenantId,
        academyName: result.academyName,
        subdomain: result.subdomain,
        toEmail: result.email,
        username: result.username,
        approved: true,
        notes: reviewNotes,
        loginUrl: `${getAppBaseUrl(req)}/login?activate=${encodeURIComponent(activationToken)}`,
        gmailAccessToken: extractGmailBearerToken(req),
        senderEmail: req.auth!.email,
      }),
      new Promise<{ id: string; status: 'queued_local'; providerNote: string }>((resolve) =>
        setTimeout(
          () =>
            resolve({
              id: uid(),
              status: 'queued_local',
              providerNote: 'Email delivery timed out; account was still approved.',
            }),
          4_500
        )
      ),
    ]),
    Promise.race([
      pushTablesToFirestore([
        'tenants',
        'users',
        'tenant_memberships',
        'tenant_invitations',
        'notifications',
        'email_outbox',
      ]),
      new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
    ]),
  ]);
  res.json({ ok: true, emailDispatch });
});

superAdminRouter.post('/super-admin/invitations/:id/reject', async (req, res) => {
  const { id } = req.params;
  const reason = String(req.body?.reason || 'Application rejected by Super Admin.').trim();
  const approvalToken = String(req.body?.approvalToken || '').trim();
  const ts = nowIso();

  const preCheck = db.prepare('SELECT id FROM tenant_invitations WHERE id = ?').get(id);
  if (!preCheck && approvalToken) {
    hydrateSubmittedApprovalFromToken(approvalToken);
  }

  const invite = db
    .prepare(
      `SELECT i.*, t.name as academy_name, t.slug as subdomain
       FROM tenant_invitations i
       JOIN tenants t ON t.id = i.tenant_id
       WHERE i.id = ?`
    )
    .get(id) as Record<string, any> | undefined;

  if (!invite) {
    res.status(404).json({ error: 'Invitation not found.' });
    return;
  }

  if (invite.status !== 'submitted' && invite.status !== 'pending') {
    res.status(400).json({ error: 'Invitation cannot be rejected in its current state.' });
    return;
  }

  db.transaction(() => {
    db.prepare(
      `UPDATE tenant_invitations
       SET status = 'rejected',
           reviewed_by_user_id = ?,
           reviewed_at = ?,
           review_notes = ?
       WHERE id = ?`
    ).run(req.auth!.userId, ts, reason, id);

    db.prepare(`UPDATE tenants SET status = 'deactivated', updated_at = ? WHERE id = ?`).run(ts, invite.tenant_id);
    db.prepare(`UPDATE tenant_memberships SET status = 'disabled', updated_at = ? WHERE tenant_id = ?`).run(
      ts,
      invite.tenant_id
    );
    db.prepare(`UPDATE users SET is_active = 0, updated_at = ? WHERE LOWER(email) = LOWER(?)`).run(
      ts,
      invite.invited_email
    );
    db.prepare(
      `UPDATE notifications SET is_read = 1 WHERE target_role = 'super_admin' AND tenant_id = ? AND type = 'tenant_approval_request'`
    ).run(invite.tenant_id);

    logAudit({
      tenantId: invite.tenant_id,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'tenant_invitation',
      recordId: id,
      action: 'tenant_approval_rejected',
      newValues: { reason },
    });
  })();

  const emailDispatch = await sendTenantApprovalEmail({
    tenantId: invite.tenant_id,
    academyName: invite.academy_name,
    subdomain: invite.subdomain,
    toEmail: invite.invited_email,
    username: invite.submitted_username || '',
    approved: false,
    notes: reason,
    gmailAccessToken: extractGmailBearerToken(req),
    senderEmail: req.auth!.email,
  });

  await pushTablesToFirestore([
    'tenants',
    'users',
    'tenant_memberships',
    'tenant_invitations',
    'notifications',
    'email_outbox',
  ]);
  res.json({ ok: true, emailDispatch });
});

superAdminRouter.post('/super-admin/tenants/:id/resend-invite', async (req, res) => {
  const { id } = req.params;
  const tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(id) as Record<string, any> | undefined;
  if (!tenant) {
    res.status(404).json({ error: 'Tenant not found.' });
    return;
  }
  if (tenant.status === 'active') {
    res.status(400).json({ error: 'Tenant is already active.' });
    return;
  }

  const expiresAt = new Date(Date.now() + 72 * 3600_000).toISOString();
  const ts = nowIso();
  const invitationId = uid();
  const membership = db
    .prepare('SELECT user_id FROM tenant_memberships WHERE tenant_id = ? LIMIT 1')
    .get(id) as { user_id: string } | undefined;
  const rawToken = createSignedInviteToken({
    iid: invitationId,
    tid: id,
    uid: membership?.user_id || uid(),
    an: tenant.name,
    sd: tenant.slug,
    em: tenant.email,
    exp: expiresAt,
  });

  db.transaction(() => {
    db.prepare(`UPDATE tenant_invitations SET status = 'revoked' WHERE tenant_id = ? AND status = 'pending'`).run(id);
    db.prepare(`UPDATE tenants SET status = 'pending_setup', updated_at = ? WHERE id = ?`).run(ts, id);
    db.prepare(`UPDATE tenant_memberships SET status = 'invited', updated_at = ? WHERE tenant_id = ?`).run(ts, id);
    db.prepare(
      `INSERT INTO tenant_invitations (id, tenant_id, invited_email, token_hash, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`
    ).run(invitationId, id, tenant.email, hashToken(rawToken), expiresAt, ts);
  })();

  const inviteUrl = `${getAppBaseUrl(req)}/invite?token=${rawToken}`;
  const emailDispatch = await sendTenantInvitationEmail({
    tenantId: id,
    academyName: tenant.name,
    subdomain: tenant.slug,
    toEmail: tenant.email,
    inviteUrl,
    expiresAt,
  });

  res.json({ ok: true, inviteUrl, emailDispatch });
});

superAdminRouter.get('/super-admin/notifications', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM notifications
       WHERE target_role = 'super_admin'
       ORDER BY created_at DESC LIMIT 50`
    )
    .all() as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      type: r.type,
      title: r.title,
      message: r.message,
      linkPath: r.link_path,
      metadata: JSON.parse(r.metadata_json || '{}'),
      isRead: Boolean(r.is_read),
      createdAt: r.created_at,
    }))
  );
});

superAdminRouter.post('/super-admin/notifications/mark-read', (req, res) => {
  const id = req.body?.id ? String(req.body.id) : null;
  if (id) {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND target_role = 'super_admin'`).run(id);
  } else {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE target_role = 'super_admin'`).run();
  }
  res.json({ ok: true });
});

superAdminRouter.get('/super-admin/outbox', (_req, res) => {
  const rows = db
    .prepare('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 50')
    .all() as Array<Record<string, any>>;
  res.json(
    rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      toEmail: r.to_email,
      subject: r.subject,
      textBody: r.text_body,
      htmlBody: r.html_body,
      status: r.status,
      providerNote: r.provider_note,
      createdAt: r.created_at,
    }))
  );
});

superAdminRouter.post('/super-admin/outbox/:id/send-gmail', async (req, res) => {
  const { id } = req.params;
  const gmailAccessToken = extractGmailBearerToken(req);
  if (!gmailAccessToken) {
    res.status(401).json({
      code: 'GMAIL_AUTH_EXPIRED',
      error: 'Gmail authorization token is missing. Please authorize Gmail to send this email.',
    });
    return;
  }

  const outcome = await dispatchOutboxViaGmail({
    outboxId: id,
    gmailAccessToken,
    senderEmail: req.auth!.email,
  });

  if (!outcome.ok) {
    const httpCode =
      outcome.code === 'GMAIL_AUTH_EXPIRED' ? 401 : outcome.code === 'GMAIL_SCOPE_REQUIRED' ? 403 : 400;
    res.status(httpCode).json({
      error: outcome.error || outcome.providerNote,
      code: outcome.code,
      providerNote: outcome.providerNote,
    });
    return;
  }

  logAudit({
    tenantId: outcome.tenantId ?? null,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'email_outbox',
    recordId: id,
    action: 'email_sent_via_gmail_api',
    newValues: { toEmail: outcome.toEmail, providerNote: outcome.providerNote },
  });

  res.json({
    ok: true,
    id,
    status: outcome.status,
    providerNote: outcome.providerNote,
    toEmail: outcome.toEmail,
  });
});

superAdminRouter.post('/super-admin/outbox/:id/send-smtp', async (req, res) => {
  const { id } = req.params;
  const outcome = await dispatchOutboxViaSmtp(id);
  if (!outcome.ok) {
    res.status(400).json({ error: outcome.providerNote });
    return;
  }

  logAudit({
    tenantId: outcome.tenantId ?? null,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'email_outbox',
    recordId: id,
    action: 'email_sent_via_smtp',
    newValues: { toEmail: outcome.toEmail, providerNote: outcome.providerNote },
  });

  res.json({
    ok: true,
    id,
    status: outcome.status,
    providerNote: outcome.providerNote,
    toEmail: outcome.toEmail,
  });
});

superAdminRouter.get('/super-admin/audit-logs', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT a.*, t.name as tenant_name
       FROM audit_logs a
       LEFT JOIN tenants t ON t.id = a.tenant_id
       ORDER BY a.created_at DESC LIMIT 100`
    )
    .all() as Array<Record<string, any>>;
  res.json(
    rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      tenantName: r.tenant_name || 'Platform',
      actorName: r.actor_name,
      recordType: r.record_type,
      recordId: r.record_id,
      action: r.action,
      previousValues: r.previous_values_json ? JSON.parse(r.previous_values_json) : null,
      newValues: r.new_values_json ? JSON.parse(r.new_values_json) : null,
      createdAt: r.created_at,
    }))
  );
});

superAdminRouter.get('/super-admin/settings', (req, res) => {
  const row = db.prepare('SELECT * FROM platform_settings LIMIT 1').get() as Record<string, any> | undefined;
  const adminUser = db
    .prepare('SELECT id, email, username, full_name, password_hash FROM users WHERE id = ?')
    .get(req.auth!.userId) as
    | { id: string; email: string; username: string | null; full_name: string; password_hash: string | null }
    | undefined;
  const smtpCfg = resolveSmtpConfig();

  res.json(
    row
      ? {
          id: row.id,
          platformName: row.platform_name,
          supportEmail: row.support_email,
          allowSelfSignup: Boolean(row.allow_self_signup),
          allowGoogleLogin: row.allow_google_login !== undefined ? Boolean(row.allow_google_login) : true,
          defaultPlanId: row.default_plan_id,
          smtpHost: smtpCfg.host,
          smtpPort: smtpCfg.port,
          smtpUser: smtpCfg.user,
          smtpFrom: smtpCfg.from,
          hasSmtpPassword: Boolean(smtpCfg.pass),
          smtpConfigured: smtpCfg.configured,
          adminAccount: adminUser
            ? {
                email: adminUser.email,
                username: adminUser.username || '',
                fullName: adminUser.full_name,
                hasPassword: Boolean(adminUser.password_hash),
              }
            : null,
        }
      : null
  );
});

superAdminRouter.put('/super-admin/settings', (req, res) => {
  const platformName = String(req.body?.platformName || 'ACADEX.edu').trim();
  const supportEmail = String(req.body?.supportEmail || 'support@theonesolutions.io').trim();
  const defaultPlanId = req.body?.defaultPlanId ? String(req.body.defaultPlanId) : null;
  db.prepare(
    `UPDATE platform_settings SET platform_name = ?, support_email = ?, default_plan_id = ?, updated_at = ?`
  ).run(platformName, supportEmail, defaultPlanId, nowIso());
  res.json({ ok: true });
});

superAdminRouter.put('/super-admin/security', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const fullName = String(req.body?.fullName || '').trim();
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  const allowGoogleLogin = Boolean(req.body?.allowGoogleLogin);

  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
    res.status(400).json({
      error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
    });
    return;
  }

  const user = db
    .prepare('SELECT id, email, username, full_name, password_hash FROM users WHERE id = ?')
    .get(req.auth!.userId) as
    | { id: string; email: string; username: string | null; full_name: string; password_hash: string | null }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'Administrator account not found.' });
    return;
  }

  const existingUsername = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?')
    .get(username, user.id) as { id: string } | undefined;
  if (existingUsername) {
    res.status(409).json({ error: 'That username is already in use. Please choose another.' });
    return;
  }

  let nextPasswordHash = user.password_hash;
  if (newPassword.length > 0) {
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }
    if (user.password_hash && !verifyPassword(currentPassword, user.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    nextPasswordHash = hashPassword(newPassword);
  }

  if (!allowGoogleLogin && !nextPasswordHash) {
    res.status(400).json({
      error: 'Please set a password before disabling Gmail sign-in so you do not get locked out.',
    });
    return;
  }

  const ts = nowIso();
  const nextFullName = fullName || user.full_name;

  db.transaction(() => {
    db.prepare(
      `UPDATE users
       SET username = ?, full_name = ?, password_hash = ?, updated_at = ?
       WHERE id = ?`
    ).run(username, nextFullName, nextPasswordHash, ts, user.id);

    db.prepare(
      `UPDATE platform_settings SET allow_google_login = ?, updated_at = ?`
    ).run(allowGoogleLogin ? 1 : 0, ts);

    if (newPassword.length > 0) {
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(user.id, req.auth!.sessionId);
    }

    logAudit({
      tenantId: null,
      actorUserId: user.id,
      actorName: nextFullName,
      recordType: 'platform_security',
      recordId: user.id,
      action: 'super_admin_security_updated',
      newValues: {
        username,
        passwordUpdated: newPassword.length > 0,
        allowGoogleLogin,
      },
    });
  })();

  res.json({
    ok: true,
    username,
    fullName: nextFullName,
    hasPassword: Boolean(nextPasswordHash),
    allowGoogleLogin,
  });
});

superAdminRouter.put('/super-admin/smtp', (req, res) => {
  const smtpHost = String(req.body?.smtpHost || '').trim();
  const portRaw = Number(req.body?.smtpPort || 465);
  const smtpPort = Number.isFinite(portRaw) && portRaw >= 1 && portRaw <= 65535 ? Math.round(portRaw) : 465;
  const smtpUser = String(req.body?.smtpUser || '').trim();
  const smtpFrom = String(req.body?.smtpFrom || smtpUser).trim();
  const rawPass = typeof req.body?.smtpPass === 'string' ? req.body.smtpPass.trim() : '';
  const clearPassword = Boolean(req.body?.clearPassword);

  if (!smtpHost || !smtpUser) {
    res.status(400).json({ error: 'SMTP Host and SMTP Username/Email are required.' });
    return;
  }

  // Strip spaces in Google App Passwords (e.g. "abcd efgh ijkl mnop")
  const normalizedPass =
    smtpHost.toLowerCase().includes('gmail.com') && rawPass ? rawPass.replace(/\s+/g, '') : rawPass;

  const existing = db.prepare('SELECT smtp_pass FROM platform_settings LIMIT 1').get() as
    | { smtp_pass?: string }
    | undefined;
  const nextPass = clearPassword ? '' : normalizedPass || existing?.smtp_pass || '';
  const ts = nowIso();

  db.prepare(
    `UPDATE platform_settings
     SET smtp_host = ?, smtp_port = ?, smtp_user = ?, smtp_pass = ?, smtp_from = ?, updated_at = ?`
  ).run(smtpHost, smtpPort, smtpUser, nextPass, smtpFrom, ts);

  logAudit({
    tenantId: null,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'smtp_settings',
    recordId: 'platform',
    action: 'smtp_settings_updated',
    newValues: { smtpHost, smtpPort, smtpUser, smtpFrom, passwordUpdated: Boolean(normalizedPass) },
  });

  const cfg = resolveSmtpConfig();
  res.json({
    ok: true,
    smtpHost: cfg.host,
    smtpPort: cfg.port,
    smtpUser: cfg.user,
    smtpFrom: cfg.from,
    hasSmtpPassword: Boolean(cfg.pass),
    smtpConfigured: cfg.configured,
  });
});

superAdminRouter.post('/super-admin/smtp/test', async (req, res) => {
  const targetEmail = String(req.body?.toEmail || req.auth!.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
    res.status(400).json({ error: 'Please enter a valid recipient email address for the test.' });
    return;
  }

  const result = await verifyAndTestSmtp(targetEmail);
  if (!result.ok) {
    res.status(400).json({ error: result.providerNote });
    return;
  }

  res.json({
    ok: true,
    message: `Test email delivered successfully to ${targetEmail}.`,
    providerNote: result.providerNote,
  });
});

superAdminRouter.get('/super-admin/database/status', (_req, res) => {
  res.json(getDatabaseStats());
});

superAdminRouter.post('/super-admin/database/snapshot', async (req, res) => {
  try {
    const snapshot = await createDatabaseSnapshot('manual');
    logAudit({
      tenantId: null,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      action: 'database.snapshot',
      recordType: 'database',
      recordId: snapshot.filename,
    });
    res.json({ ok: true, snapshot, status: getDatabaseStats() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create database snapshot.' });
  }
});

const BACKUP_TABLES = [
  'platform_settings',
  'tenants',
  'tenant_subscriptions',
  'tenant_branding',
  'tenant_theme_settings',
  'tenant_settings',
  'users',
  'tenant_memberships',
  'tenant_invitations',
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
  'expenses',
  'timetable_entries',
  'notices',
  'notifications',
] as const;

superAdminRouter.get('/super-admin/database/export', (req, res) => {
  const tables: Record<string, any[]> = {};
  for (const table of BACKUP_TABLES) {
    const rows = db.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, any>>;
    if (table === 'platform_settings') {
      tables[table] = rows.map(({ smtp_pass: _omit, ...safe }) => safe);
    } else if (table === 'users') {
      tables[table] = rows.map(({ password_hash: _omit, ...safe }) => safe);
    } else {
      tables[table] = rows;
    }
  }
  const serializedTables = JSON.stringify(tables);
  const checksum = crypto.createHash('sha256').update(serializedTables).digest('hex');

  logAudit({
    tenantId: null,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    action: 'database.export',
    recordType: 'database',
    recordId: checksum.slice(0, 12),
  });

  res.json({
    format: 'ACADEX-backup-v1',
    exportedAt: nowIso(),
    checksum,
    tables,
  });
});

superAdminRouter.post('/super-admin/database/restore', async (req, res) => {
  const body = req.body || {};
  if (body.format !== 'ACADEX-backup-v1' || !body.tables || typeof body.tables !== 'object') {
    res.status(400).json({ error: 'Invalid backup file format. Expected ACADEX-backup-v1.' });
    return;
  }

  const expectedHash = crypto.createHash('sha256').update(JSON.stringify(body.tables)).digest('hex');
  const providedHash = String(body.checksum || '');
  if (
    providedHash.length !== expectedHash.length ||
    !crypto.timingSafeEqual(Buffer.from(providedHash), Buffer.from(expectedHash))
  ) {
    res.status(400).json({ error: 'Backup integrity check failed (checksum mismatch).' });
    return;
  }

  try {
    // Always save a pre-restore atomic SQLite snapshot before applying changes
    await createDatabaseSnapshot('pre-restore');

    let restoredRows = 0;
    const incoming = body.tables as Record<string, any[]>;

    db.transaction(() => {
      for (const table of BACKUP_TABLES) {
        const rows = Array.isArray(incoming[table]) ? incoming[table] : [];
        if (rows.length === 0) continue;

        const validCols = new Set(
          (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
        );

        for (const rawRow of rows) {
          if (!rawRow || typeof rawRow !== 'object') continue;
          const entries = Object.entries(rawRow).filter(([col]) => validCols.has(col));
          if (entries.length === 0) continue;

          const cols = entries.map(([col]) => col);
          const vals = entries.map(([, val]) => val);
          const placeholders = cols.map(() => '?').join(', ');

          const info = db
            .prepare(`INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`)
            .run(...vals);
          restoredRows += info.changes;
        }
      }
    })();

    logAudit({
      tenantId: null,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      action: 'database.restore',
      recordType: 'database',
      recordId: String(restoredRows),
    });

    res.json({
      ok: true,
      restoredRows,
      status: getDatabaseStats(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Database restore failed.' });
  }
});
