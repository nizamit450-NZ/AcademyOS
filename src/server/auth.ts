import type { NextFunction, Request, Response } from 'express';
import type { PlatformRole, TenantPermissions, TenantRole } from '../types/domain.ts';
import { db, hashToken, nowIso, signTokenPayload, uid, verifyTokenPayload } from './db.ts';

export const SESSION_COOKIE_NAME = 'aos_session';
const SESSION_TTL_DAYS = 7;

export const DEFAULT_PERMISSIONS_BY_ROLE: Record<TenantRole, TenantPermissions> = {
  owner: {
    viewStudents: true,
    manageStudents: true,
    viewPayments: true,
    recordPayments: true,
    editPayments: true,
    viewReports: true,
    manageSettings: true,
    manageAttendance: true,
    manageAdmissions: true,
  },
  admin: {
    viewStudents: true,
    manageStudents: true,
    viewPayments: true,
    recordPayments: true,
    editPayments: true,
    viewReports: true,
    manageSettings: true,
    manageAttendance: true,
    manageAdmissions: true,
  },
  staff: {
    viewStudents: true,
    manageStudents: true,
    viewPayments: true,
    recordPayments: true,
    editPayments: false,
    viewReports: false,
    manageSettings: false,
    manageAttendance: true,
    manageAdmissions: true,
  },
};

export interface AuthContext {
  sessionId: string;
  userId: string;
  email: string;
  username: string | null;
  fullName: string;
  platformRole: PlatformRole;
  tenantId: string | null;
  tenantSlug: string | null;
  tenantRole: TenantRole | null;
  permissions: TenantPermissions | null;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

function isHttpsRequest(req?: Request): boolean {
  if (!req) return process.env.NODE_ENV === 'production';
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || xfProto.includes('https');
}

export function createSession(params: {
  req?: Request;
  userId: string;
  tenantId: string | null;
  activeSubdomain: string | null;
  res: Response;
}): string {
  const id = uid();
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400_000).toISOString();
  const userRow = db
    .prepare('SELECT email, username, full_name, platform_role FROM users WHERE id = ?')
    .get(params.userId) as
    | { email: string; username: string | null; full_name: string; platform_role: PlatformRole }
    | undefined;
  const membershipRow =
    params.tenantId && userRow?.platform_role === 'tenant_user'
      ? (db
          .prepare('SELECT role, permissions_json FROM tenant_memberships WHERE tenant_id = ? AND user_id = ?')
          .get(params.tenantId, params.userId) as { role: TenantRole; permissions_json: string } | undefined)
      : undefined;

  const rawToken = signTokenPayload('ses1', {
    sid: id,
    uid: params.userId,
    em: userRow?.email || '',
    un: userRow?.username || null,
    fn: userRow?.full_name || 'User',
    pr: userRow?.platform_role || 'tenant_user',
    tid: params.tenantId,
    ts: params.activeSubdomain,
    tr: membershipRow?.role || null,
    perms: membershipRow?.permissions_json ? JSON.parse(membershipRow.permissions_json) : null,
    exp: expiresAt,
  });
  const tokenHash = hashToken(rawToken);
  const https = isHttpsRequest(params.req);

  db.prepare(
    `INSERT INTO sessions (id, token_hash, user_id, tenant_id, active_subdomain, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, tokenHash, params.userId, params.tenantId, params.activeSubdomain, expiresAt, nowIso());

  params.res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: https ? 'none' : 'lax',
    secure: https,
    path: '/',
    maxAge: SESSION_TTL_DAYS * 86400_000,
  });

  return rawToken;
}

export function destroySession(req: Request, res: Response): void {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  const headerToken = req.headers['x-session-token'];
  for (const tok of [cookieToken, headerToken]) {
    if (typeof tok === 'string' && tok.length > 0) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(tok));
    }
  }
  const https = isHttpsRequest(req);
  res.clearCookie(SESSION_COOKIE_NAME, {
    path: '/',
    sameSite: https ? 'none' : 'lax',
    secure: https,
  });
}

export function resolveAuthContext(req: Request): AuthContext | null {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  const headerToken = req.headers['x-session-token'];
  const rawToken =
    typeof cookieToken === 'string' && cookieToken.length > 0
      ? cookieToken
      : typeof headerToken === 'string' && headerToken.length > 0
        ? headerToken
        : '';
  if (!rawToken) return null;

  const sessionRow = db
    .prepare(
      `SELECT s.id as session_id, s.user_id, s.tenant_id, s.active_subdomain, s.expires_at,
              u.email, u.username, u.full_name, u.platform_role, u.is_active
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(hashToken(rawToken)) as
    | {
        session_id: string;
        user_id: string;
        tenant_id: string | null;
        active_subdomain: string | null;
        expires_at: string;
        email: string;
        username: string | null;
        full_name: string;
        platform_role: PlatformRole;
        is_active: number;
      }
    | undefined;

  if (!sessionRow) {
    const signed = verifyTokenPayload<{
      sid: string;
      uid: string;
      em: string;
      un: string | null;
      fn: string;
      pr: PlatformRole;
      tid: string | null;
      ts: string | null;
      tr: TenantRole | null;
      perms: TenantPermissions | null;
      exp: string;
    }>('ses1', rawToken);

    if (signed && new Date(signed.exp).getTime() >= Date.now()) {
      return {
        sessionId: signed.sid,
        userId: signed.uid,
        email: signed.em,
        username: signed.un,
        fullName: signed.fn,
        platformRole: signed.pr,
        tenantId: signed.tid,
        tenantSlug: signed.ts,
        tenantRole: signed.tr,
        permissions: signed.perms,
      };
    }
    return null;
  }
  if (new Date(sessionRow.expires_at).getTime() < Date.now() || sessionRow.is_active !== 1) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionRow.session_id);
    return null;
  }

  if (sessionRow.platform_role === 'super_admin') {
    return {
      sessionId: sessionRow.session_id,
      userId: sessionRow.user_id,
      email: sessionRow.email,
      username: sessionRow.username,
      fullName: sessionRow.full_name,
      platformRole: 'super_admin',
      tenantId: null,
      tenantSlug: null,
      tenantRole: null,
      permissions: null,
    };
  }

  if (!sessionRow.tenant_id) return null;

  const membership = db
    .prepare(
      `SELECT m.role, m.permissions_json, m.status as membership_status,
              t.slug, t.status as tenant_status
       FROM tenant_memberships m
       JOIN tenants t ON t.id = m.tenant_id
       WHERE m.tenant_id = ? AND m.user_id = ?`
    )
    .get(sessionRow.tenant_id, sessionRow.user_id) as
    | {
        role: TenantRole;
        permissions_json: string;
        membership_status: string;
        slug: string;
        tenant_status: string;
      }
    | undefined;

  if (!membership || membership.membership_status !== 'active' || membership.tenant_status !== 'active') {
    return null;
  }

  let parsedPerms: TenantPermissions;
  try {
    parsedPerms = {
      ...DEFAULT_PERMISSIONS_BY_ROLE[membership.role],
      ...JSON.parse(membership.permissions_json || '{}'),
    };
  } catch {
    parsedPerms = DEFAULT_PERMISSIONS_BY_ROLE[membership.role];
  }

  return {
    sessionId: sessionRow.session_id,
    userId: sessionRow.user_id,
    email: sessionRow.email,
    username: sessionRow.username,
    fullName: sessionRow.full_name,
    platformRole: 'tenant_user',
    tenantId: sessionRow.tenant_id,
    tenantSlug: membership.slug,
    tenantRole: membership.role,
    permissions: parsedPerms,
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const ctx = resolveAuthContext(req);
  if (!ctx) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  req.auth = ctx;
  next();
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  const ctx = resolveAuthContext(req);
  if (!ctx) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (ctx.platformRole !== 'super_admin') {
    res.status(403).json({ error: 'Super Admin authorization required.' });
    return;
  }
  req.auth = ctx;
  next();
}

export function requireTenantAuth(req: Request, res: Response, next: NextFunction): void {
  const ctx = resolveAuthContext(req);
  if (!ctx) {
    res.status(401).json({ error: 'Authentication required or account not yet active.' });
    return;
  }
  if (ctx.platformRole !== 'tenant_user' || !ctx.tenantId || !ctx.permissions) {
    res.status(403).json({ error: 'Active academy tenant membership required.' });
    return;
  }
  req.auth = ctx;
  next();
}

export function requirePermission(perm: keyof TenantPermissions) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth?.permissions?.[perm]) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}

export function logAudit(params: {
  tenantId: string | null;
  actorUserId: string | null;
  actorName: string;
  recordType: string;
  recordId: string;
  action: string;
  previousValues?: unknown;
  newValues?: unknown;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (
       id, tenant_id, actor_user_id, actor_name, record_type, record_id, action, previous_values_json, new_values_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    uid(),
    params.tenantId,
    params.actorUserId,
    params.actorName,
    params.recordType,
    params.recordId,
    params.action,
    params.previousValues !== undefined ? JSON.stringify(params.previousValues) : null,
    params.newValues !== undefined ? JSON.stringify(params.newValues) : null,
    nowIso()
  );
}
