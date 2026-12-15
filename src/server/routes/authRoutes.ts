import express from 'express';
import { createSession, DEFAULT_PERMISSIONS_BY_ROLE, destroySession, logAudit, resolveAuthContext } from '../auth.ts';
import {
  createSignedApprovalToken,
  db,
  generateSecureToken,
  hashPassword,
  hashToken,
  nowIso,
  uid,
  verifyPassword,
  verifySignedActivationToken,
  verifySignedInviteToken,
} from '../db.ts';
import {
  dispatchEmail,
  isSmtpConfigured,
  sendAdminNewRegistrationAlertEmail,
  sendTenantRegistrationConfirmationEmail,
} from '../email.ts';
import { getTenantBundle } from '../serializers.ts';
import { pushTablesToFirestore } from '../sync.ts';

export const authRouter = express.Router();

// Simple in-memory rate limit for auth attempts per IP
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkAuthRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 30) return false;
  entry.count += 1;
  return true;
}

authRouter.get('/auth/me', (req, res) => {
  const ctx = resolveAuthContext(req);
  if (!ctx) {
    res.json({ authenticated: false });
    return;
  }

  if (ctx.platformRole === 'super_admin') {
    res.json({
      authenticated: true,
      user: {
        id: ctx.userId,
        email: ctx.email,
        username: ctx.username,
        fullName: ctx.fullName,
        platformRole: ctx.platformRole,
      },
      tenant: null,
      branding: null,
      theme: null,
      settings: null,
      membership: null,
    });
    return;
  }

  const bundle = ctx.tenantId ? getTenantBundle(ctx.tenantId) : null;
  res.json({
    authenticated: true,
    user: {
      id: ctx.userId,
      email: ctx.email,
      username: ctx.username,
      fullName: ctx.fullName,
      platformRole: ctx.platformRole,
    },
    tenant: bundle?.tenant ?? null,
    branding: bundle?.branding ?? null,
    theme: bundle?.theme ?? null,
    settings: bundle?.settings ?? null,
    membership: ctx.tenantRole && ctx.permissions ? { role: ctx.tenantRole, permissions: ctx.permissions } : null,
  });
});

authRouter.post('/auth/login', (req, res) => {
  try {
    const ip = req.ip || 'local';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute and try again.' });
      return;
    }

  const identifier = String(req.body?.identifier || '').trim();
  const password = String(req.body?.password || '');
  const subdomain = String(req.body?.subdomain || '').trim().toLowerCase();
  const activationToken = String(req.body?.activationToken || '').trim();

  if (!identifier || !password) {
    res.status(400).json({ error: 'Email or username and password are required.' });
    return;
  }

  let user = db
    .prepare(
      `SELECT id, email, username, password_hash, full_name, platform_role, is_active
       FROM users
       WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)`
    )
    .get(identifier, identifier) as
    | {
        id: string;
        email: string;
        username: string | null;
        password_hash: string | null;
        full_name: string;
        platform_role: 'super_admin' | 'tenant_user';
        is_active: number;
      }
    | undefined;

  if ((!user || user.is_active !== 1 || !user.password_hash) && activationToken) {
    const act = verifySignedActivationToken(activationToken);
    if (act && (act.em.toLowerCase() === identifier.toLowerCase() || act.un.toLowerCase() === identifier.toLowerCase())) {
      const ts = nowIso();
      db.transaction(() => {
        const shortName = act.an.slice(0, 12).trim() || act.sd;
        db.prepare(
          `INSERT OR IGNORE INTO tenants (id, name, short_name, slug, email, currency, timezone, date_format, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'USD', 'UTC', 'YYYY-MM-DD', 'active', ?, ?)`
        ).run(act.tid, act.an, shortName, act.sd, act.em, ts, ts);
        db.prepare(`UPDATE tenants SET status = 'active', updated_at = ? WHERE id = ?`).run(ts, act.tid);

        const defaultPlan = db.prepare('SELECT id FROM subscription_plans LIMIT 1').get() as { id: string } | undefined;
        if (defaultPlan?.id) {
          const subExpiresAt = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
          db.prepare(
            `INSERT OR IGNORE INTO tenant_subscriptions (id, tenant_id, plan_id, status, started_at, expires_at, updated_at)
             VALUES (?, ?, ?, 'trial', ?, ?, ?)`
          ).run(uid(), act.tid, defaultPlan.id, ts.slice(0, 10), subExpiresAt, ts);
        }

        db.prepare(
          `INSERT OR IGNORE INTO tenant_branding (tenant_id, display_name, logo_fit, login_tagline, updated_at)
           VALUES (?, ?, 'contain', 'Academy Management Portal', ?)`
        ).run(act.tid, act.an, ts);
        db.prepare(
          `INSERT OR IGNORE INTO tenant_theme_settings (tenant_id, preset, primary_color, accent_color, secondary_color, neutral_bg, sidebar_style, color_mode, table_density, default_dashboard_view, updated_at)
           VALUES (?, 'ocean-blue', '#1D4ED8', '#0284C7', '#334155', '#F8FAFC', 'light', 'light', 'comfortable', 'overview', ?)`
        ).run(act.tid, ts);
        db.prepare(`INSERT OR IGNORE INTO tenant_settings (tenant_id, updated_at) VALUES (?, ?)`).run(act.tid, ts);

        const existingByEmail = db
          .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
          .get(act.em) as { id: string } | undefined;
        const resolvedUid = existingByEmail?.id || act.uid;
        if (!existingByEmail) {
          db.prepare(
            `INSERT OR IGNORE INTO users (id, email, username, password_hash, full_name, platform_role, is_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'tenant_user', 1, ?, ?)`
          ).run(resolvedUid, act.em, act.un, act.ph, act.fn, ts, ts);
        } else {
          db.prepare(
            `UPDATE users SET username = ?, password_hash = ?, full_name = ?, is_active = 1, updated_at = ? WHERE id = ?`
          ).run(act.un, act.ph, act.fn, ts, resolvedUid);
        }

        db.prepare(
          `INSERT OR IGNORE INTO tenant_memberships (id, tenant_id, user_id, role, permissions_json, status, created_at, updated_at)
           VALUES (?, ?, ?, 'owner', ?, 'active', ?, ?)`
        ).run(uid(), act.tid, resolvedUid, JSON.stringify(DEFAULT_PERMISSIONS_BY_ROLE.owner), ts, ts);
        db.prepare(`UPDATE tenant_memberships SET status = 'active', updated_at = ? WHERE tenant_id = ? AND user_id = ?`).run(
          ts,
          act.tid,
          resolvedUid
        );
      })();

      user = db
        .prepare(
          `SELECT id, email, username, password_hash, full_name, platform_role, is_active
           FROM users
           WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)`
        )
        .get(identifier, identifier) as typeof user;
    }
  }

  if (!user) {
    const pendingInvite = db
      .prepare(
        `SELECT i.status, t.slug FROM tenant_invitations i
         JOIN tenants t ON t.id = i.tenant_id
         WHERE LOWER(i.submitted_username) = LOWER(?)
         ORDER BY i.created_at DESC LIMIT 1`
      )
      .get(identifier) as { status: string; slug: string } | undefined;

    if (pendingInvite && (!subdomain || pendingInvite.slug.toLowerCase() === subdomain)) {
      if (pendingInvite.status === 'submitted') {
        res.status(403).json({
          error: 'Your academy account is pending Super Admin approval. Dashboard access is disabled until approved.',
        });
        return;
      }
      if (pendingInvite.status === 'rejected') {
        res.status(403).json({ error: 'Your academy onboarding request was rejected by the Super Admin.' });
        return;
      }
    }

    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  // Check pending approval or pending setup state BEFORE granting access
  if (user.platform_role === 'tenant_user') {
    const memberships = db
      .prepare(
        `SELECT m.tenant_id, m.role, m.status as membership_status, t.slug, t.name, t.status as tenant_status
         FROM tenant_memberships m
         JOIN tenants t ON t.id = m.tenant_id
         WHERE m.user_id = ?`
      )
      .all(user.id) as Array<{
      tenant_id: string;
      role: string;
      membership_status: string;
      slug: string;
      name: string;
      tenant_status: string;
    }>;

    const targetMembership = subdomain
      ? memberships.find((m) => m.slug.toLowerCase() === subdomain)
      : memberships[0];

    if (!targetMembership) {
      res.status(403).json({ error: 'No academy membership found for that subdomain.' });
      return;
    }

    if (targetMembership.tenant_status === 'pending_setup' || targetMembership.membership_status === 'invited') {
      res.status(403).json({
        error: 'Account setup is incomplete. Please open the invitation link sent to your registered email.',
      });
      return;
    }

    if (targetMembership.tenant_status === 'pending_approval' || targetMembership.membership_status === 'pending_approval') {
      res.status(403).json({
        error: 'Your academy account is pending Super Admin approval. Dashboard access is disabled until approved.',
      });
      return;
    }

    if (targetMembership.tenant_status === 'suspended') {
      res.status(403).json({ error: 'This academy workspace is currently suspended. Contact platform support.' });
      return;
    }

    if (targetMembership.tenant_status === 'deactivated' || targetMembership.membership_status === 'disabled') {
      res.status(403).json({ error: 'This account has been deactivated.' });
      return;
    }

    if (user.is_active !== 1 || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const sessionToken = createSession({
      req,
      userId: user.id,
      tenantId: targetMembership.tenant_id,
      activeSubdomain: targetMembership.slug,
      res,
    });

    logAudit({
      tenantId: targetMembership.tenant_id,
      actorUserId: user.id,
      actorName: user.full_name,
      recordType: 'auth',
      recordId: user.id,
      action: 'login',
      newValues: { subdomain: targetMembership.slug },
    });

    res.json({ ok: true, platformRole: 'tenant_user', subdomain: targetMembership.slug, sessionToken });
    void pushTablesToFirestore(['sessions']);
    return;
  }

  // Super Admin login
  if (user.is_active !== 1 || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  const sessionToken = createSession({
    req,
    userId: user.id,
    tenantId: null,
    activeSubdomain: null,
    res,
  });

  logAudit({
    tenantId: null,
    actorUserId: user.id,
    actorName: user.full_name,
    recordType: 'auth',
    recordId: user.id,
    action: 'super_admin_login',
  });

  res.json({ ok: true, platformRole: 'super_admin', sessionToken });
  } catch (err: any) {
    console.error('[Auth] Login error:', err);
    res.status(500).json({ error: err?.message || 'Internal login error. Please check server logs.' });
  }
});

authRouter.get('/auth/config', (_req, res) => {
  const row = db
    .prepare('SELECT allow_google_login FROM platform_settings LIMIT 1')
    .get() as { allow_google_login?: number } | undefined;
  res.json({
    googleLoginEnabled: row ? Boolean(row.allow_google_login) : true,
  });
});

authRouter.post('/auth/google', async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkAuthRateLimit(ip)) {
    res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute and try again.' });
    return;
  }

  const platformCfg = db
    .prepare('SELECT allow_google_login FROM platform_settings LIMIT 1')
    .get() as { allow_google_login?: number } | undefined;
  if (platformCfg && Number(platformCfg.allow_google_login) === 0) {
    res.status(403).json({
      error: 'Gmail sign-in has been disabled for security. Please sign in with your username and password.',
    });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const accessToken = bearerToken || String(req.body?.accessToken || '').trim();
  const subdomain = String(req.body?.subdomain || '').trim().toLowerCase();

  if (!accessToken) {
    res.status(401).json({ error: 'Google sign-in credential is required.' });
    return;
  }

  let verifiedEmail = '';
  let verifiedName = '';

  try {
    const googleRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!googleRes.ok) {
      res.status(401).json({ error: 'Google authentication token is invalid or expired.' });
      return;
    }

    const profile = (await googleRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
    };

    if (!profile.email || !profile.email_verified) {
      res.status(401).json({ error: 'A verified Google email address is required.' });
      return;
    }

    verifiedEmail = profile.email.trim().toLowerCase();
    verifiedName = (profile.name || '').trim();
  } catch (err) {
    console.error('Google token verification failed:', err);
    res.status(502).json({ error: 'Unable to verify Google credentials at this time.' });
    return;
  }

  const user = db
    .prepare(
      `SELECT id, email, username, full_name, platform_role, is_active
       FROM users
       WHERE LOWER(email) = LOWER(?)`
    )
    .get(verifiedEmail) as
    | {
        id: string;
        email: string;
        username: string | null;
        full_name: string;
        platform_role: 'super_admin' | 'tenant_user';
        is_active: number;
      }
    | undefined;

  if (!user) {
    res.status(403).json({
      error: `Access denied. ${verifiedEmail} is not authorized on this Admin Portal.`,
    });
    return;
  }

  if (user.platform_role === 'tenant_user') {
    const memberships = db
      .prepare(
        `SELECT m.tenant_id, m.role, m.status as membership_status, t.slug, t.name, t.status as tenant_status
         FROM tenant_memberships m
         JOIN tenants t ON t.id = m.tenant_id
         WHERE m.user_id = ?`
      )
      .all(user.id) as Array<{
      tenant_id: string;
      role: string;
      membership_status: string;
      slug: string;
      name: string;
      tenant_status: string;
    }>;

    const targetMembership = subdomain
      ? memberships.find((m) => m.slug.toLowerCase() === subdomain)
      : memberships[0];

    if (!targetMembership) {
      res.status(403).json({ error: 'No academy membership found for that subdomain.' });
      return;
    }

    if (targetMembership.tenant_status === 'pending_setup' || targetMembership.membership_status === 'invited') {
      res.status(403).json({
        error: 'Account setup is incomplete. Please open the invitation link sent to your registered email.',
      });
      return;
    }

    if (targetMembership.tenant_status === 'pending_approval' || targetMembership.membership_status === 'pending_approval') {
      res.status(403).json({
        error: 'Your academy account is pending Super Admin approval. Dashboard access is disabled until approved.',
      });
      return;
    }

    if (targetMembership.tenant_status === 'suspended') {
      res.status(403).json({ error: 'This academy workspace is currently suspended. Contact platform support.' });
      return;
    }

    if (targetMembership.tenant_status === 'deactivated' || targetMembership.membership_status === 'disabled' || user.is_active !== 1) {
      res.status(403).json({ error: 'This account has been deactivated.' });
      return;
    }

    const sessionToken = createSession({
      req,
      userId: user.id,
      tenantId: targetMembership.tenant_id,
      activeSubdomain: targetMembership.slug,
      res,
    });

    logAudit({
      tenantId: targetMembership.tenant_id,
      actorUserId: user.id,
      actorName: user.full_name,
      recordType: 'auth',
      recordId: user.id,
      action: 'google_login',
      newValues: { subdomain: targetMembership.slug, email: verifiedEmail },
    });

    res.json({ ok: true, platformRole: 'tenant_user', subdomain: targetMembership.slug, sessionToken });
    void pushTablesToFirestore(['sessions']);
    return;
  }

  if (user.is_active !== 1) {
    res.status(403).json({ error: 'This administrator account is disabled.' });
    return;
  }

  if (verifiedName && user.full_name === 'Platform Administrator') {
    db.prepare('UPDATE users SET full_name = ?, updated_at = ? WHERE id = ?').run(verifiedName, nowIso(), user.id);
  }

  const sessionToken = createSession({
    req,
    userId: user.id,
    tenantId: null,
    activeSubdomain: null,
    res,
  });

  logAudit({
    tenantId: null,
    actorUserId: user.id,
    actorName: verifiedName || user.full_name,
    recordType: 'auth',
    recordId: user.id,
    action: 'super_admin_google_login',
    newValues: { email: verifiedEmail },
  });

  res.json({ ok: true, platformRole: 'super_admin', sessionToken });
});

authRouter.post('/auth/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

authRouter.post('/auth/password-reset-request', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!email) {
    res.status(400).json({ error: 'Please enter your registered email address.' });
    return;
  }

  const smtpConfigured = isSmtpConfigured();

  const user = db
    .prepare('SELECT id, email, full_name FROM users WHERE LOWER(email) = LOWER(?) AND is_active = 1')
    .get(email) as { id: string; email: string; full_name: string } | undefined;

  let dispatchStatus: 'sent_smtp' | 'sent_gmail' | 'queued_local' | null = null;

  if (user) {
    const rawToken = generateSecureToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
    const ts = nowIso();

    db.prepare(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(uid(), user.id, tokenHash, expiresAt, ts);

    const configuredAppUrl = process.env.APP_URL?.trim();
    const useConfigured = configuredAppUrl && configuredAppUrl !== 'MY_APP_URL' && !(process.env.VERCEL && configuredAppUrl.includes('localhost'));
    const vercelProdUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const baseUrl = useConfigured
      ? configuredAppUrl.replace(/\/$/, '')
      : vercelProdUrl
        ? `https://${vercelProdUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}`
        : `${proto}://${req.get('host')}`;
    const resetUrl = `${baseUrl}/reset-password?token=${rawToken}`;

    const dispatchResult = await dispatchEmail({
      tenantId: null,
      toEmail: user.email,
      subject: 'ACADEX.edu — Password Reset Link',
      textBody: [
        `Hello ${user.full_name},`,
        '',
        'A password reset was requested for your account on ACADEX.edu.',
        `Reset link (expires in 1 hour): ${resetUrl}`,
        '',
        'If you did not request this, you can safely ignore this message.',
      ].join('\n'),
      htmlBody: `<p>Hello ${user.full_name},</p><p>A password reset was requested for your account on ACADEX.edu.</p><p><a href="${resetUrl}">Reset Your Password</a> (expires in 1 hour).</p>`,
    });
    dispatchStatus = dispatchResult.status;
  }

  if (!smtpConfigured || dispatchStatus === 'queued_local') {
    res.status(503).json({
      smtpConfigured: false,
      error:
        'Password reset email could not be delivered (SMTP is either unconfigured or rejected the SMTP credentials). Please use Sign in with Google above to access your Admin Portal.',
    });
    return;
  }

  res.json({
    ok: true,
    smtpConfigured: true,
    message: 'If an active account matches that email, a password reset link has been sent to your inbox.',
  });
});

authRouter.post('/auth/password-reset-confirm', (req, res) => {
  const rawToken = String(req.body?.token || '').trim();
  const newPassword = String(req.body?.password || '');

  if (!rawToken || newPassword.length < 8) {
    res.status(400).json({ error: 'A valid reset token and password (minimum 8 characters) are required.' });
    return;
  }

  const tokenHash = hashToken(rawToken);
  const ts = nowIso();

  const result = db.transaction(() => {
    const row = db
      .prepare(
        `SELECT id, user_id, expires_at, used_at
         FROM password_reset_tokens WHERE token_hash = ?`
      )
      .get(tokenHash) as
      | { id: string; user_id: string; expires_at: string; used_at: string | null }
      | undefined;

    if (!row || row.used_at) {
      return { error: 'This password reset link is invalid or has already been used.', code: 410 };
    }
    if (new Date(row.expires_at).getTime() < Date.now()) {
      return { error: 'This password reset link has expired.', code: 410 };
    }

    db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(ts, row.id);
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      ts,
      row.user_id
    );
    return { ok: true };
  })();

  if ('error' in result) {
    res.status(result.code ?? 400).json({ error: result.error });
    return;
  }

  res.json({ ok: true, message: 'Your password has been updated. You can now sign in.' });
});

// =========================================================================
// SECURE INVITATION VERIFICATION & CREDENTIAL SUBMISSION (NO AUTO-ACTIVATION)
// =========================================================================

authRouter.get('/invitations/verify', (req, res) => {
  const rawToken = String(req.query.token || '').trim();
  if (!rawToken) {
    res.status(400).json({ valid: false, error: 'Invitation token is missing.' });
    return;
  }

  const invite = db
    .prepare(
      `SELECT i.id, i.tenant_id, i.invited_email, i.status, i.expires_at, i.used_at,
              t.name as academy_name, t.slug as subdomain
       FROM tenant_invitations i
       JOIN tenants t ON t.id = i.tenant_id
       WHERE i.token_hash = ?`
    )
    .get(hashToken(rawToken)) as
    | {
        id: string;
        tenant_id: string;
        invited_email: string;
        status: string;
        expires_at: string;
        used_at: string | null;
        academy_name: string;
        subdomain: string;
      }
    | undefined;

  if (!invite) {
    const signed = verifySignedInviteToken(rawToken);
    if (!signed) {
      res.status(404).json({ valid: false, error: 'This invitation link is invalid.' });
      return;
    }
    if (new Date(signed.exp).getTime() < Date.now()) {
      res.status(410).json({ valid: false, status: 'expired', error: 'This invitation link has expired.' });
      return;
    }
    res.json({
      valid: true,
      academyName: signed.an,
      subdomain: signed.sd,
      invitedEmail: signed.em,
      expiresAt: signed.exp,
    });
    return;
  }

  if (invite.used_at || invite.status === 'submitted') {
    res.status(410).json({
      valid: false,
      status: invite.status,
      academyName: invite.academy_name,
      subdomain: invite.subdomain,
      error:
        'This invitation has already been submitted and is awaiting Super Admin approval. You cannot reuse this link.',
    });
    return;
  }

  if (invite.status === 'approved') {
    res.status(410).json({
      valid: false,
      status: 'approved',
      error: 'This invitation has already been approved. Please sign in on the login page.',
    });
    return;
  }

  if (invite.status === 'revoked' || invite.status === 'rejected') {
    res.status(410).json({ valid: false, status: invite.status, error: 'This invitation is no longer active.' });
    return;
  }

  if (new Date(invite.expires_at).getTime() < Date.now()) {
    db.prepare(`UPDATE tenant_invitations SET status = 'expired' WHERE id = ? AND status = 'pending'`).run(invite.id);
    res.status(410).json({ valid: false, status: 'expired', error: 'This invitation link has expired.' });
    return;
  }

  res.json({
    valid: true,
    academyName: invite.academy_name,
    subdomain: invite.subdomain,
    invitedEmail: invite.invited_email,
    expiresAt: invite.expires_at,
  });
});

authRouter.post('/invitations/accept', async (req, res) => {
  const rawToken = String(req.body?.token || '').trim();
  const emailConfirm = String(req.body?.email || '').trim().toLowerCase();
  const fullName = String(req.body?.fullName || '').trim();
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!rawToken || !emailConfirm || !fullName || !username || !password) {
    res.status(400).json({ error: 'All fields are required.' });
    return;
  }

  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
    res.status(400).json({
      error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
    });
    return;
  }

  if (password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  const tokenHash = hashToken(rawToken);
  const ts = nowIso();

  try {
    const result = db.transaction(() => {
      let invite = db
        .prepare(
          `SELECT i.id, i.tenant_id, i.invited_email, i.status, i.expires_at, i.used_at,
                  t.name as academy_name, t.slug as subdomain
           FROM tenant_invitations i
           JOIN tenants t ON t.id = i.tenant_id
           WHERE i.token_hash = ?`
        )
        .get(tokenHash) as
        | {
            id: string;
            tenant_id: string;
            invited_email: string;
            status: string;
            expires_at: string;
            used_at: string | null;
            academy_name: string;
            subdomain: string;
          }
        | undefined;

      if (!invite) {
        const signed = verifySignedInviteToken(rawToken);
        if (!signed) {
          return { error: 'Invitation link is invalid.', code: 404 };
        }
        if (new Date(signed.exp).getTime() < Date.now()) {
          return { error: 'This invitation link has expired.', code: 410 };
        }

        // Hydrate tenant/user/membership/invitation on fresh serverless instances
        const shortName = signed.an.slice(0, 12).trim() || signed.sd;
        db.prepare(
          `INSERT OR IGNORE INTO tenants (id, name, short_name, slug, email, currency, timezone, date_format, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'USD', 'UTC', 'YYYY-MM-DD', 'pending_setup', ?, ?)`
        ).run(signed.tid, signed.an, shortName, signed.sd, signed.em, ts, ts);

        const defaultPlan = db.prepare('SELECT id FROM subscription_plans LIMIT 1').get() as { id: string } | undefined;
        if (defaultPlan?.id) {
          const subExpiresAt = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
          db.prepare(
            `INSERT OR IGNORE INTO tenant_subscriptions (id, tenant_id, plan_id, status, started_at, expires_at, updated_at)
             VALUES (?, ?, ?, 'trial', ?, ?, ?)`
          ).run(uid(), signed.tid, defaultPlan.id, ts.slice(0, 10), subExpiresAt, ts);
        }

        db.prepare(
          `INSERT OR IGNORE INTO tenant_branding (tenant_id, display_name, logo_fit, login_tagline, updated_at)
           VALUES (?, ?, 'contain', 'Academy Management Portal', ?)`
        ).run(signed.tid, signed.an, ts);

        db.prepare(
          `INSERT OR IGNORE INTO tenant_theme_settings (tenant_id, preset, primary_color, accent_color, secondary_color, neutral_bg, sidebar_style, color_mode, table_density, default_dashboard_view, updated_at)
           VALUES (?, 'ocean-blue', '#1D4ED8', '#0284C7', '#334155', '#F8FAFC', 'light', 'light', 'comfortable', 'overview', ?)`
        ).run(signed.tid, ts);

        db.prepare(`INSERT OR IGNORE INTO tenant_settings (tenant_id, updated_at) VALUES (?, ?)`).run(signed.tid, ts);

        const existingUser = db
          .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
          .get(signed.em) as { id: string } | undefined;
        const resolvedUserId = existingUser?.id || signed.uid;

        if (!existingUser) {
          db.prepare(
            `INSERT OR IGNORE INTO users (id, email, username, password_hash, full_name, platform_role, is_active, created_at, updated_at)
             VALUES (?, ?, NULL, NULL, ?, 'tenant_user', 0, ?, ?)`
          ).run(resolvedUserId, signed.em, `${signed.an} Admin`, ts, ts);
        }

        db.prepare(
          `INSERT OR IGNORE INTO tenant_memberships (id, tenant_id, user_id, role, permissions_json, status, created_at, updated_at)
           VALUES (?, ?, ?, 'owner', ?, 'invited', ?, ?)`
        ).run(uid(), signed.tid, resolvedUserId, JSON.stringify(DEFAULT_PERMISSIONS_BY_ROLE.owner), ts, ts);

        db.prepare(
          `INSERT OR IGNORE INTO tenant_invitations (id, tenant_id, invited_email, token_hash, status, expires_at, created_at)
           VALUES (?, ?, ?, ?, 'pending', ?, ?)`
        ).run(signed.iid, signed.tid, signed.em, tokenHash, signed.exp, ts);

        invite = db
          .prepare(
            `SELECT i.id, i.tenant_id, i.invited_email, i.status, i.expires_at, i.used_at,
                    t.name as academy_name, t.slug as subdomain
             FROM tenant_invitations i
             JOIN tenants t ON t.id = i.tenant_id
             WHERE i.token_hash = ?`
          )
          .get(tokenHash) as typeof invite;

        if (!invite) {
          return { error: 'Invitation link is invalid.', code: 404 };
        }
      }

      if (invite.used_at || invite.status !== 'pending') {
        return { error: 'This single-use invitation link has already been consumed.', code: 410 };
      }

      if (new Date(invite.expires_at).getTime() < Date.now()) {
        db.prepare(`UPDATE tenant_invitations SET status = 'expired' WHERE id = ?`).run(invite.id);
        return { error: 'This invitation link has expired.', code: 410 };
      }

      // SECURITY: Strictly enforce email lock to assigned invited_email
      if (invite.invited_email.toLowerCase() !== emailConfirm) {
        return {
          error: 'This invitation is locked to the email address assigned by the Super Admin. Unauthorized email rejected.',
          code: 403,
        };
      }

      const existingUsername = db
        .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
        .get(username) as { id: string } | undefined;
      const pendingUsername = db
        .prepare(
          `SELECT id FROM tenant_invitations
           WHERE LOWER(submitted_username) = LOWER(?) AND status = 'submitted' AND id != ?`
        )
        .get(username, invite.id) as { id: string } | undefined;

      if (existingUsername || pendingUsername) {
        return { error: 'That username is already in use. Please choose another username.', code: 409 };
      }

      const passwordHash = hashPassword(password);

      // Consume token atomically and store submitted credentials WITHOUT activating the user
      db.prepare(
        `UPDATE tenant_invitations
         SET status = 'submitted',
             used_at = ?,
             submitted_username = ?,
             submitted_password_hash = ?,
             submitted_full_name = ?,
             submitted_at = ?
         WHERE id = ? AND status = 'pending' AND used_at IS NULL`
      ).run(ts, username, passwordHash, fullName, ts, invite.id);

      // Keep users.is_active = 0! Update tenant & membership to pending_approval
      db.prepare(`UPDATE tenants SET status = 'pending_approval', updated_at = ? WHERE id = ?`).run(ts, invite.tenant_id);
      db.prepare(
        `UPDATE tenant_memberships SET status = 'pending_approval', updated_at = ?
         WHERE tenant_id = ?`
      ).run(ts, invite.tenant_id);
      db.prepare(`UPDATE users SET full_name = ?, updated_at = ? WHERE LOWER(email) = LOWER(?)`).run(
        fullName,
        ts,
        invite.invited_email
      );

      // Notify Super Admin for explicit review and approval
      db.prepare(
        `INSERT INTO notifications (id, tenant_id, target_role, type, title, message, link_path, metadata_json, is_read, created_at)
         VALUES (?, ?, 'super_admin', 'tenant_approval_request', ?, ?, '/super-admin/approvals', ?, 0, ?)`
      ).run(
        uid(),
        invite.tenant_id,
        `Account Approval Required: ${invite.academy_name}`,
        `${fullName} (@${username}, ${invite.invited_email}) completed account setup for ${invite.subdomain}.theonesolutions.app and awaits approval.`,
        JSON.stringify({
          invitationId: invite.id,
          tenantId: invite.tenant_id,
          subdomain: invite.subdomain,
          username,
        }),
        ts
      );

      logAudit({
        tenantId: invite.tenant_id,
        actorUserId: null,
        actorName: fullName,
        recordType: 'tenant_invitation',
        recordId: invite.id,
        action: 'invitation_submitted_for_approval',
        newValues: { email: invite.invited_email, username, subdomain: invite.subdomain },
      });

      const membershipRow = db
        .prepare('SELECT user_id FROM tenant_memberships WHERE tenant_id = ? LIMIT 1')
        .get(invite.tenant_id) as { user_id: string } | undefined;

      const approvalToken = createSignedApprovalToken({
        iid: invite.id,
        tid: invite.tenant_id,
        uid: membershipRow?.user_id || uid(),
        an: invite.academy_name,
        sd: invite.subdomain,
        em: invite.invited_email,
        fn: fullName,
        un: username,
        ph: passwordHash,
        sa: ts,
        exp: invite.expires_at,
      });

      return {
        ok: true,
        status: 'pending_approval',
        tenantId: invite.tenant_id,
        academyName: invite.academy_name,
        subdomain: invite.subdomain,
        approvalToken,
      };
    })();

    if ('error' in result) {
      res.status(result.code ?? 400).json({ error: result.error });
      return;
    }

    const configuredAppUrl = process.env.APP_URL?.trim();
    const useConfigured = configuredAppUrl && configuredAppUrl !== 'MY_APP_URL' && !(process.env.VERCEL && configuredAppUrl.includes('localhost'));
    const vercelProdUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const baseUrl = useConfigured
      ? configuredAppUrl.replace(/\/$/, '')
      : vercelProdUrl
        ? `https://${vercelProdUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}`
        : `${proto}://${req.get('host')}`;

    // 1. Send confirmation email to applicant
    let userDispatch = null;
    try {
      userDispatch = await sendTenantRegistrationConfirmationEmail({
        tenantId: result.tenantId,
        academyName: result.academyName,
        subdomain: result.subdomain,
        toEmail: emailConfirm,
        fullName,
        username,
      });
    } catch (mailErr) {
      console.warn('[Email] User confirmation email warning:', mailErr);
    }

    // 2. Send notification email to Super Admin
    try {
      const superAdminEmail = (process.env.ADMIN_EMAIL || 'nizamit450@gmail.com').trim();
      await sendAdminNewRegistrationAlertEmail({
        superAdminEmail,
        academyName: result.academyName,
        subdomain: result.subdomain,
        applicantName: fullName,
        applicantEmail: emailConfirm,
        username,
        reviewUrl: `${baseUrl}/?approvalToken=${encodeURIComponent(result.approvalToken)}`,
      });
    } catch (mailErr) {
      console.warn('[Email] Admin notification warning:', mailErr);
    }

    await pushTablesToFirestore([
      'tenants',
      'users',
      'tenant_memberships',
      'tenant_invitations',
      'notifications',
      'email_outbox',
    ]);
    res.json({
      ...result,
      emailDispatch: userDispatch,
    });
  } catch (err) {
    console.error('Invitation accept error:', err);
    res.status(500).json({ error: 'Unable to submit account setup. Please try again.' });
  }
});
