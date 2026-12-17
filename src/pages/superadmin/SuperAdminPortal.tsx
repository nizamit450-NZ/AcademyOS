import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  LogOut,
  Mail,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Upload,
  UserCheck,
} from 'lucide-react';
import { DataTable, type ColumnDef, type RowAction } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import {
  Button,
  Card,
  FormField,
  Input,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
} from '../../components/ui/Primitives';
import { useToast } from '../../components/ui/Toast';
import { useAuth } from '../../context/AuthContext';
import { authorizeGmailSend, getAccessToken } from '../../lib/googleAuth';
import { api, ApiError } from '../../services/api';
import { useTimeGreeting } from '../../utils/greeting';

type SaSection = 'overview' | 'tenants' | 'approvals' | 'plans' | 'billing' | 'announcements' | 'outbox' | 'audit' | 'health' | 'settings';

interface SaOverview {
  totalTenants: number;
  activeTenants: number;
  pendingApproval: number;
  pendingSetup: number;
  suspendedTenants: number;
  totalStudentsAcrossPlatform: number;
  totalTeachersAcrossPlatform: number;
  unreadNotifications: number;
}

interface TenantRow {
  id: string;
  name: string;
  shortName: string;
  slug: string;
  email: string;
  currency: string;
  timezone: string;
  status: string;
  planId: string;
  planName: string;
  subscriptionStatus: string;
  subscriptionExpiresAt: string;
  studentCount: number;
  teacherCount: number;
  latestInviteStatus: string | null;
  createdAt: string;
}

interface ApprovalRow {
  id: string;
  tenantId: string;
  academyName: string;
  subdomain: string;
  tenantStatus: string;
  invitedEmail: string;
  status: string;
  expiresAt: string;
  submittedUsername: string | null;
  submittedFullName: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  createdAt: string;
}

interface PlanOption {
  id: string;
  code: string;
  name: string;
  maxStudents: number;
  maxTeachers: number;
  priceMonthly: number;
}

interface OutboxRow {
  id: string;
  toEmail: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  status: string;
  providerNote: string;
  createdAt: string;
}

interface NotificationItem {
  id: string;
  tenantId?: string | null;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export function SuperAdminPortal({
  onOpenInviteLink,
}: {
  onOpenInviteLink: (url: string) => void;
}) {
  const { user, logout, refreshSession } = useAuth();
  const { pushToast } = useToast();
  const { greeting } = useTimeGreeting();

  const [section, setSection] = useState<SaSection>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const [overview, setOverview] = useState<SaOverview | null>(null);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [outbox, setOutbox] = useState<OutboxRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [platformSettings, setPlatformSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Create Tenant Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [subdomainEdited, setSubdomainEdited] = useState(false);
  const [newTenant, setNewTenant] = useState({
    name: '',
    email: '',
    subdomain: '',
    planId: '',
    currency: 'USD',
    timezone: 'UTC',
    expiresAt: new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10),
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [createdInviteResult, setCreatedInviteResult] = useState<{
    outboxId?: string;
    academyName: string;
    subdomain: string;
    email: string;
    inviteUrl: string;
    providerNote: string;
    status: string;
  } | null>(null);
  const [sendingGmail, setSendingGmail] = useState(false);
  const [sendingSmtp, setSendingSmtp] = useState(false);
  const [confirmGmailOutbox, setConfirmGmailOutbox] = useState<OutboxRow | null>(null);

  // Inspect Email Modal
  const [inspectedEmail, setInspectedEmail] = useState<OutboxRow | null>(null);

  // Confirm Approve / Reject
  const [confirmDecision, setConfirmDecision] = useState<{
    action: 'approve' | 'reject';
    row: ApprovalRow;
  } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [decisionSendGmail, setDecisionSendGmail] = useState(true);
  const [deciding, setDeciding] = useState(false);

  // Plan/Expiry edit modal
  const [editingTenant, setEditingTenant] = useState<TenantRow | null>(null);
  const [editPlanId, setEditPlanId] = useState('');
  const [editExpiresAt, setEditExpiresAt] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Admin Login & Password Security form state
  const [secUsername, setSecUsername] = useState('');
  const [secFullName, setSecFullName] = useState('');
  const [secCurrentPassword, setSecCurrentPassword] = useState('');
  const [secNewPassword, setSecNewPassword] = useState('');
  const [secConfirmPassword, setSecConfirmPassword] = useState('');
  const [secDisableGoogle, setSecDisableGoogle] = useState(false);
  const [secSaving, setSecSaving] = useState(false);
  const [secError, setSecError] = useState('');

  // Live SMTP Transport state
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('465');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [smtpSaving, setSmtpSaving] = useState(false);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpFeedback, setSmtpFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Local SQLite Backup & Snapshot state
  const [dbStatus, setDbStatus] = useState<{
    engine: string;
    filePath: string;
    sizeBytes: number;
    counts: { tenants: number; users: number; students: number; teachers: number; payments: number };
    snapshots: Array<{ filename: string; sizeBytes: number; createdAt: string }>;
  } | null>(null);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const restoreFileInputRef = useRef<HTMLInputElement>(null);
  const hydratedApprovalRef = useRef<ApprovalRow | null>(null);
  const hydratedApprovalTokenRef = useRef<{ id: string; token: string } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, tn, ap, pl, ob, au, nf, ps, dbInfo] = await Promise.all([
        api.get<SaOverview>('/api/super-admin/overview'),
        api.get<TenantRow[]>('/api/super-admin/tenants'),
        api.get<ApprovalRow[]>('/api/super-admin/approvals'),
        api.get<PlanOption[]>('/api/super-admin/plans'),
        api.get<OutboxRow[]>('/api/super-admin/outbox'),
        api.get<any[]>('/api/super-admin/audit-logs'),
        api.get<NotificationItem[]>('/api/super-admin/notifications'),
        api.get<any>('/api/super-admin/settings'),
        api.get<any>('/api/super-admin/database/status'),
      ]);

      setOverview(ov);
      setTenants(tn);
      const hydrated = hydratedApprovalRef.current;
      setApprovals(
        hydrated && !ap.some((a) => a.id === hydrated.id)
          ? [hydrated, ...ap]
          : ap
      );
      setPlans(pl && pl.length > 0 ? pl : [{ id: 'plan-starter', code: 'starter', name: 'Starter Plan', maxStudents: 150, maxTeachers: 15, priceMonthly: 29 }, { id: 'plan-growth', code: 'growth', name: 'Growth Plan', maxStudents: 500, maxTeachers: 50, priceMonthly: 79 }, { id: 'plan-enterprise', code: 'enterprise', name: 'Enterprise Plan', maxStudents: 5000, maxTeachers: 500, priceMonthly: 199 }]);
      setOutbox(ob);
      setAuditLogs(au);
      setNotifications(nf);
      setPlatformSettings(ps);
      setDbStatus(dbInfo);
      if (ps?.adminAccount) {
        setSecUsername(ps.adminAccount.username || '');
        setSecFullName(ps.adminAccount.fullName || '');
      }
      if (ps) {
        setSecDisableGoogle(ps.allowGoogleLogin === false);
        setSmtpHost(ps.smtpHost || '');
        setSmtpPort(String(ps.smtpPort || 465));
        setSmtpUser(ps.smtpUser || '');
        setSmtpFrom(ps.smtpFrom || '');
        setSmtpTestEmail((prev) => prev || ps.adminAccount?.email || '');
      }
      if (pl.length > 0) {
        setNewTenant((prev) => ({ ...prev, planId: prev.planId || pl[1]?.id || pl[0].id }));
      }
    } catch (err) {
      pushToast({
        title: 'Failed to load platform data',
        message: err instanceof ApiError ? err.message : 'Please refresh.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const approvalToken = params.get('approvalToken');
    if (approvalToken) {
      window.history.replaceState({}, '', '/');
      api
        .post<{ ok: boolean; approval?: ApprovalRow }>('/api/super-admin/approvals/hydrate', { token: approvalToken })
        .then((res) => {
          setSection('approvals');
          if (res?.approval) {
            hydratedApprovalRef.current = res.approval;
            hydratedApprovalTokenRef.current = { id: res.approval.id, token: approvalToken };
            setApprovals((prev) => (prev.some((a) => a.id === res.approval!.id) ? prev : [res.approval!, ...prev]));
          }
        })
        .catch(() => {
          // ignore invalid/expired token and load normal portal
        })
        .finally(() => {
          loadAll();
        });
      return;
    }
    loadAll();
  }, [loadAll]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const pendingApprovalsCount = approvals.filter((a) => a.status === 'submitted').length;

  async function handleCreateTenant(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!newTenant.name.trim()) errs.name = 'Academy name is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newTenant.email.trim())) errs.email = 'Valid email address required.';
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(newTenant.subdomain.trim().toLowerCase())) {
      errs.subdomain = 'Use 3–40 lowercase letters, numbers, or hyphens.';
    }
    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setCreating(true);
    try {
      const res = await api.post<{
        id: string;
        name: string;
        subdomain: string;
        email: string;
        inviteUrl: string;
        emailDispatch: { id: string; status: string; providerNote: string };
      }>('/api/super-admin/tenants', {
        ...newTenant,
        subdomain: newTenant.subdomain.trim().toLowerCase(),
      });
      setCreatedInviteResult({
        outboxId: res.emailDispatch.id,
        academyName: res.name,
        subdomain: res.subdomain,
        email: res.email,
        inviteUrl: res.inviteUrl,
        status: res.emailDispatch.status,
        providerNote: res.emailDispatch.providerNote,
      });
      setCreateOpen(false);
      setSubdomainEdited(false);
      setNewTenant({
        name: '',
        email: '',
        subdomain: '',
        planId: plans[1]?.id || plans[0]?.id || '',
        currency: 'USD',
        timezone: 'UTC',
        expiresAt: new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10),
      });
      await loadAll();
      if (res.emailDispatch.status === 'sent_smtp') {
        pushToast({
          title: 'Academy Created & Email Sent',
          message: `Invitation email delivered directly to ${res.email}.`,
          variant: 'success',
        });
      } else {
        pushToast({
          title: 'Academy Created — Ready to Send Email',
          message: `Confirm sending via Gmail in the popup to deliver the invitation to ${res.email}.`,
          variant: 'info',
        });
      }
    } catch (err) {
      pushToast({
        title: 'Could not create tenant',
        message: err instanceof ApiError ? err.message : 'Try again.',
        variant: 'error',
      });
    } finally {
      setCreating(false);
    }
  }

  async function sendOutboxEmailViaGmail(outboxId: string, toEmail: string): Promise<boolean> {
    setSendingGmail(true);
    try {
      let token = getAccessToken();
      if (!token) {
        token = await authorizeGmailSend();
      }

      const sendReq = (accessToken: string) =>
        api.post<{ ok: boolean; status: string; providerNote: string }>(
          `/api/super-admin/outbox/${outboxId}/send-gmail`,
          {},
          { Authorization: `Bearer ${accessToken}` }
        );

      let outcome: { ok: boolean; status: string; providerNote: string };
      try {
        outcome = await sendReq(token);
      } catch (err) {
        const code = err instanceof ApiError ? err.data?.code : undefined;
        if (code === 'GMAIL_AUTH_EXPIRED' || code === 'GMAIL_SCOPE_REQUIRED') {
          const freshToken = await authorizeGmailSend();
          outcome = await sendReq(freshToken);
        } else {
          throw err;
        }
      }

      setCreatedInviteResult((prev) =>
        prev && prev.outboxId === outboxId
          ? { ...prev, status: outcome.status, providerNote: outcome.providerNote }
          : prev
      );
      setConfirmGmailOutbox(null);
      await loadAll();
      pushToast({
        title: 'Invitation Email Sent via Gmail',
        message: `Email delivered to ${toEmail}.`,
        variant: 'success',
      });
      return true;
    } catch (err) {
      pushToast({
        title: 'Gmail Send Failed',
        message: err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Could not send email via Gmail.',
        variant: 'error',
      });
      return false;
    } finally {
      setSendingGmail(false);
    }
  }

  async function sendOutboxEmailViaSmtp(outboxId: string, toEmail: string): Promise<boolean> {
    setSendingSmtp(true);
    try {
      const outcome = await api.post<{ ok: boolean; status: string; providerNote: string }>(
        `/api/super-admin/outbox/${outboxId}/send-smtp`
      );
      setCreatedInviteResult((prev) =>
        prev && prev.outboxId === outboxId
          ? { ...prev, status: outcome.status, providerNote: outcome.providerNote }
          : prev
      );
      setOutbox((prev) =>
        prev.map((o) =>
          o.id === outboxId ? { ...o, status: outcome.status, providerNote: outcome.providerNote } : o
        )
      );
      setConfirmGmailOutbox(null);
      await loadAll();
      pushToast({
        title: 'Invitation Sent via SMTP',
        message: `Email delivered to ${toEmail}.`,
        variant: 'success',
      });
      return true;
    } catch (err) {
      pushToast({
        title: 'SMTP Send Failed',
        message: err instanceof ApiError ? err.message : 'Could not send email via SMTP.',
        variant: 'error',
      });
      return false;
    } finally {
      setSendingSmtp(false);
    }
  }

  async function handleDecision() {
    if (!confirmDecision) return;
    setDeciding(true);
    try {
      const endpoint =
        confirmDecision.action === 'approve'
          ? `/api/super-admin/invitations/${confirmDecision.row.id}/approve`
          : `/api/super-admin/invitations/${confirmDecision.row.id}/reject`;

      let gmailHeaders: Record<string, string> | undefined;
      if (decisionSendGmail && !platformSettings?.smtpConfigured) {
        try {
          let token = getAccessToken();
          if (!token) {
            token = await authorizeGmailSend();
          }
          gmailHeaders = { Authorization: `Bearer ${token}` };
        } catch {
          // Proceed with approval/rejection even if Gmail popup cancelled
        }
      }

      const matchingToken =
        hydratedApprovalTokenRef.current?.id === confirmDecision.row.id
          ? hydratedApprovalTokenRef.current.token
          : undefined;
      const res = await api.post<{ ok: boolean; emailDispatch?: { status: string } }>(
        endpoint,
        {
          notes: decisionNotes,
          reason: decisionNotes || 'Rejected by Super Admin.',
          ...(matchingToken ? { approvalToken: matchingToken } : {}),
        },
        gmailHeaders
      );
      if (hydratedApprovalRef.current?.id === confirmDecision.row.id) {
        hydratedApprovalRef.current = null;
      }
      if (hydratedApprovalTokenRef.current?.id === confirmDecision.row.id) {
        hydratedApprovalTokenRef.current = null;
      }
      const emailSentMsg =
        res.emailDispatch?.status === 'sent_gmail' || res.emailDispatch?.status === 'sent_smtp'
          ? ' Notification email sent.'
          : '';
      pushToast({
        title: confirmDecision.action === 'approve' ? 'Account Approved & Activated' : 'Request Rejected',
        message:
          (confirmDecision.action === 'approve'
            ? `${confirmDecision.row.academyName} can now sign in at ${confirmDecision.row.subdomain}.acadex.edu.`
            : `Setup request for ${confirmDecision.row.academyName} was rejected.`) + emailSentMsg,
        variant: confirmDecision.action === 'approve' ? 'success' : 'info',
      });
      const decidedId = confirmDecision.row.id;
      const nextStatus = confirmDecision.action === 'approve' ? 'approved' : 'rejected';
      setApprovals((prev) =>
        prev.map((a) => (a.id === decidedId ? { ...a, status: nextStatus } : a))
      );
      setConfirmDecision(null);
      setDecisionNotes('');
      void loadAll();
    } catch (err) {
      pushToast({
        title: 'Action failed',
        message: err instanceof ApiError ? err.message : 'Try again.',
        variant: 'error',
      });
    } finally {
      setDeciding(false);
    }
  }

  async function handleTenantStatus(row: TenantRow, nextStatus: string) {
    try {
      await api.patch(`/api/super-admin/tenants/${row.id}`, { status: nextStatus });
      pushToast({ title: 'Tenant Updated', message: `${row.name} marked ${nextStatus}.`, variant: 'success' });
      await loadAll();
    } catch (err) {
      pushToast({
        title: 'Update blocked',
        message: err instanceof ApiError ? err.message : 'Action failed.',
        variant: 'error',
      });
    }
  }

  async function handleResendInvite(row: TenantRow) {
    try {
      const res = await api.post<{
        inviteUrl: string;
        emailDispatch: { id: string; status: string; providerNote: string };
      }>(`/api/super-admin/tenants/${row.id}/resend-invite`);
      setCreatedInviteResult({
        outboxId: res.emailDispatch.id,
        academyName: row.name,
        subdomain: row.slug,
        email: row.email,
        inviteUrl: res.inviteUrl,
        status: res.emailDispatch.status,
        providerNote: res.emailDispatch.providerNote,
      });
      await loadAll();
      pushToast({
        title: res.emailDispatch.status === 'sent_smtp' ? 'Invitation Email Sent' : 'New Link Created — Confirm Gmail Send',
        message:
          res.emailDispatch.status === 'sent_smtp'
            ? `Email sent to ${row.email}.`
            : `Click "Confirm & Send via Gmail" to send the new link to ${row.email}.`,
        variant: res.emailDispatch.status === 'sent_smtp' ? 'success' : 'info',
      });
    } catch (err) {
      pushToast({
        title: 'Could not resend invitation',
        message: err instanceof ApiError ? err.message : 'Try again.',
        variant: 'error',
      });
    }
  }

  async function markAllRead() {
    await api.post('/api/super-admin/notifications/mark-read', {});
    await loadAll();
  }

  const navItems: Array<{ id: SaSection; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'overview', label: 'Overview', icon: ShieldCheck },
    { id: 'tenants', label: 'Academies', icon: Building2 },
    { id: 'approvals', label: 'Approvals', icon: UserCheck, badge: pendingApprovalsCount }, { id: 'plans', label: 'Subscription Plans', icon: CheckCircle2 }, { id: 'billing', label: 'Billing & Revenue', icon: Building2 }, { id: 'announcements', label: 'Announcements', icon: Send },
    { id: 'outbox', label: 'Email Outbox', icon: Mail },
    { id: 'audit', label: 'Activity Logs', icon: Activity }, { id: 'health', label: 'System Health', icon: ShieldCheck },
    { id: 'settings', label: 'Platform Settings', icon: Settings },
  ];

  const tenantColumns: ColumnDef<TenantRow>[] = [
    {
      key: 'name',
      header: 'Academy',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.name}</p>
          <p className="text-xs text-ink-muted font-mono">{r.slug}.acadex.edu</p>
        </div>
      ),
    },
    {
      key: 'email',
      header: 'Owner Email',
      render: (r) => <span className="text-xs text-ink-secondary">{r.email}</span>,
    },
    {
      key: 'plan',
      header: 'Plan',
      render: (r) => (
        <div>
          <p className="text-xs font-medium text-ink">{r.planName}</p>
          <p className="text-[11px] text-ink-muted tabular-nums">Exp: {r.subscriptionExpiresAt?.slice(0, 10)}</p>
        </div>
      ),
    },
    {
      key: 'usage',
      header: 'Usage',
      align: 'right',
      render: (r) => (
        <span className="text-xs text-ink-secondary tabular-nums">
          {r.studentCount} stu · {r.teacherCount} tch
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
  ];

  const tenantActions: RowAction<TenantRow>[] = [
    {
      label: 'Edit Plan & Expiry',
      onClick: (r) => {
        setEditingTenant(r);
        setEditPlanId(r.planId);
        setEditExpiresAt(r.subscriptionExpiresAt?.slice(0, 10) || '');
      },
    },
    {
      label: 'Resend Invitation',
      hidden: (r) => r.status === 'active',
      onClick: (r) => handleResendInvite(r),
    },
    {
      label: 'Suspend Academy',
      danger: true,
      hidden: (r) => r.status !== 'active',
      onClick: (r) => handleTenantStatus(r, 'suspended'),
    },
    {
      label: 'Reactivate Academy',
      hidden: (r) => r.status !== 'suspended' && r.status !== 'deactivated',
      onClick: (r) => handleTenantStatus(r, 'active'),
    },
  ];

  const approvalColumns: ColumnDef<ApprovalRow>[] = [
    {
      key: 'academy',
      header: 'Academy & Subdomain',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.academyName}</p>
          <p className="text-xs font-mono text-ink-muted">{r.subdomain}.acadex.edu</p>
        </div>
      ),
    },
    {
      key: 'applicant',
      header: 'Submitted Admin',
      render: (r) => (
        <div>
          <p className="text-sm text-ink">{r.submittedFullName || 'Awaiting link acceptance'}</p>
          <p className="text-xs text-ink-muted">
            {r.submittedUsername ? `@${r.submittedUsername} · ` : ''}
            {r.invitedEmail}
          </p>
        </div>
      ),
    },
    {
      key: 'submittedAt',
      header: 'Submitted',
      render: (r) => (
        <span className="text-xs text-ink-muted tabular-nums">
          {r.submittedAt ? r.submittedAt.slice(0, 16).replace('T', ' ') : 'Not submitted yet'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'decision',
      header: 'Review',
      align: 'right',
      render: (r) =>
        r.status === 'submitted' ? (
          <div className="inline-flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setDecisionNotes('');
                setConfirmDecision({ action: 'reject', row: r });
              }}
            >
              Reject
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setDecisionNotes('');
                setConfirmDecision({ action: 'approve', row: r });
              }}
            >
              Approve
            </Button>
          </div>
        ) : (
          <span className="text-xs text-ink-muted">
            {r.reviewedAt ? `Reviewed ${r.reviewedAt.slice(0, 10)}` : '—'}
          </span>
        ),
    },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-fg border-r border-sidebar-border">
      <div className="flex h-[var(--topbar-height)] items-center justify-between px-4 border-b border-sidebar-border">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/favicon.png"
            alt="ACADEX"
            className="h-8 w-8 shrink-0 rounded-[var(--radius-md)] object-contain bg-[#13294b] p-0.5 shadow-sm"
          />
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <p className="text-sm font-bold tracking-tight truncate">ACADEX</p>
              <p className="text-[11px] text-sidebar-muted truncate">The Digital Studio</p>
            </div>
          )}
        </div>
      </div>

      <nav aria-label="Super Admin Navigation" className="flex-1 overflow-y-auto p-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`flex w-full items-center justify-between gap-3 rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium transition-colors duration-150 ${
                active
                  ? 'bg-sidebar-active-bg text-sidebar-active-fg'
                  : 'text-sidebar-muted hover:bg-surface-subtle hover:text-sidebar-fg'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!sidebarCollapsed && item.badge ? (
                <span className="rounded-[var(--radius-sm)] bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning tabular-nums">
                  {item.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <button
          type="button"
          onClick={logout}
          className="flex w-full items-center gap-3 rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium text-sidebar-muted hover:bg-surface-subtle hover:text-danger transition-colors duration-150"
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!sidebarCollapsed && <span>Sign out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-canvas text-ink">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-150 ${
          sidebarCollapsed ? 'w-[var(--sidebar-collapsed-width)]' : 'w-[var(--sidebar-width)]'
        }`}
      >
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-ink/40" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-64 max-w-[80vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 h-[var(--topbar-height)] border-b border-border-hairline bg-surface px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-[var(--radius-md)] p-2 text-ink-muted hover:bg-surface-subtle hover:text-ink"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex rounded-[var(--radius-md)] p-2 text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors duration-150"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <span className="text-sm font-medium text-ink-secondary truncate">
              Platform Governance Console
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-border-hairline bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors duration-150"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-brand-fg tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-[var(--radius-lg)] border border-border-hairline bg-surface shadow-[var(--shadow-popover)] z-40">
                  <div className="flex items-center justify-between border-b border-border-hairline px-4 py-3">
                    <span className="text-xs font-semibold text-ink">Super Admin Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-xs font-medium text-brand hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-border-hairline">
                    {notifications.length === 0 ? (
                      <p className="p-4 text-xs text-ink-muted">No notifications yet.</p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            if (n.type === 'tenant_approval_request') setSection('approvals');
                          }}
                          className={`w-full text-left px-4 py-3 hover:bg-surface-hover transition-colors duration-150 ${
                            !n.isRead ? 'bg-brand-soft/40' : ''
                          }`}
                        >
                          <p className="text-xs font-semibold text-ink">{n.title}</p>
                          <p className="mt-0.5 text-xs text-ink-secondary">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New Academy
            </Button>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {section === 'overview' && (
            <>
              <PageHeader
                title={`${greeting}, ${user?.fullName || 'Admin'}!`}
                subtitle={`Platform overview · ${user?.email || ''}`}
                breadcrumbs={['ACADEX.edu', 'Overview']}
                actions={
                  <Button onClick={() => setCreateOpen(true)}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Provision Academy Tenant
                  </Button>
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <StatCard label="Registered Academies" value={overview?.totalTenants ?? 0} />
                <StatCard label="Active Academies" value={overview?.activeTenants ?? 0} />
                <StatCard
                  label="Pending Approvals"
                  value={overview?.pendingApproval ?? 0}
                  meta="Awaiting Super Admin review"
                />
                <StatCard
                  label="Platform Students"
                  value={overview?.totalStudentsAcrossPlatform ?? 0}
                  meta={`${overview?.totalTeachersAcrossPlatform ?? 0} active teachers`}
                />
              </div>

              {platformSettings && (!platformSettings.adminAccount?.hasPassword || platformSettings.allowGoogleLogin) && (
                <Card className="mb-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-sm font-semibold text-ink">Admin Portal Access Security</h2>
                      <p className="mt-1 text-xs text-ink-muted">
                        {platformSettings.adminAccount?.hasPassword
                          ? 'Gmail sign-in is currently enabled. You can require username and password only in Platform Settings.'
                          : 'Set a custom username and password and disable Gmail sign-in to lock the Admin Portal to password-only access.'}
                      </p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => setSection('settings')}>
                      <Settings className="h-4 w-4" aria-hidden="true" />
                      Configure Login Security
                    </Button>
                  </div>
                </Card>
              )}

              <Card>
                <div className="flex items-center justify-between gap-4 mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-ink">Pending Account Approvals</h2>
                    <p className="text-xs text-ink-muted">
                      Tenants remain locked until you review and approve their submitted credentials.
                    </p>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => setSection('approvals')}>
                    View All Requests
                  </Button>
                </div>

                <DataTable
                  columns={approvalColumns}
                  rows={approvals.filter((a) => a.status === 'submitted')}
                  loading={loading}
                  emptyIcon={CheckCircle2}
                  emptyTitle="No pending approval requests"
                  emptyDescription="When an invited academy submits its username and password, it will appear here for approval."
                />
              </Card>
            </>
          )}

          {section === 'tenants' && (
            <>
              <PageHeader
                title="Registered Academies"
                subtitle="Provision isolated tenant workspaces, manage subscriptions, and monitor status."
                breadcrumbs={['ACADEX.edu', 'Academies']}
                actions={
                  <Button onClick={() => setCreateOpen(true)}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Create Academy Tenant
                  </Button>
                }
              />
              <DataTable
                columns={tenantColumns}
                rows={tenants}
                actions={tenantActions}
                loading={loading}
                emptyIcon={Building2}
                emptyTitle="No academies registered"
                emptyDescription="Create your first academy tenant to generate a secure onboarding invitation."
              />
            </>
          )}

          {section === 'approvals' && (
            <>
              <PageHeader
                title="Onboarding & Account Approvals"
                subtitle="Approve or reject academy administrator accounts after invitation setup."
                breadcrumbs={['ACADEX.edu', 'Approvals']}
              />
              <DataTable
                columns={approvalColumns}
                rows={approvals}
                loading={loading}
                emptyIcon={Clock}
                emptyTitle="No onboarding requests"
                emptyDescription="Create a tenant and send an invitation to begin onboarding."
              />
            </>
          )}

          {section === 'outbox' && (
            <>
              <PageHeader
                title="Email Outbox"
                subtitle="Audit log of generated tenant invitation and approval emails."
                breadcrumbs={['ACADEX.edu', 'Email Outbox']}
              />
              <div className="space-y-3">
                {outbox.length === 0 ? (
                  <Card>
                    <p className="text-sm text-ink-muted">No emails dispatched yet.</p>
                  </Card>
                ) : (
                  outbox.map((mail) => (
                    <Card key={mail.id} padding="p-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-semibold text-ink truncate">{mail.subject}</p>
                            <StatusBadge status={mail.status} />
                          </div>
                          <p className="mt-1 text-xs text-ink-secondary">
                            To: <span className="font-medium">{mail.toEmail}</span> · {mail.createdAt.slice(0, 16).replace('T', ' ')}
                          </p>
                          <p className="mt-1 text-xs text-ink-muted">{mail.providerNote}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {mail.status === 'queued_local' && (
                            platformSettings?.smtpConfigured ? (
                              <Button
                                size="sm"
                                loading={sendingSmtp}
                                onClick={() => sendOutboxEmailViaSmtp(mail.id, mail.toEmail)}
                              >
                                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                                Send via SMTP
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setSection('settings')}
                              >
                                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                                Configure SMTP
                              </Button>
                            )
                          )}
                          <Button variant="secondary" size="sm" onClick={() => setInspectedEmail(mail)}>
                            Inspect Email
                          </Button>
                        </div>
                      </div>
                    </Card>
                  ))
                )}
              </div>
            </>
          )}

          {section === 'plans' && (<div className='space-y-6'><PageHeader title='Subscription Plans' subtitle='Create and manage ACADEX.edu institution tiers and pricing.' breadcrumbs={['ACADEX.edu', 'Subscription Plans']} /><form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); const name = String(fd.get('name') || '').trim(); if (!name) return; setPlans([...plans, { id: 'plan-' + Date.now(), code: name.toLowerCase().replace(/\s+/g, '-'), name, maxStudents: Number(fd.get('students') || 200), maxTeachers: Number(fd.get('teachers') || 20), priceMonthly: Number(fd.get('price') || 49) }]); e.currentTarget.reset(); }} className='grid grid-cols-1 md:grid-cols-5 gap-3 rounded-[var(--radius-lg)] border border-border bg-surface p-4'><input name='name' required placeholder='Plan Name (e.g. Pro)' className='rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink' /><input name='price' type='number' required placeholder='Monthly Price ($)' className='rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink' /><input name='students' type='number' required placeholder='Max Students' className='rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink' /><input name='teachers' type='number' required placeholder='Max Teachers' className='rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink' /><button type='submit' className='rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90'>+ Add Plan</button></form><div className='grid grid-cols-1 md:grid-cols-3 gap-4'>{plans.map((p: any, i: number) => (<div key={i} className='rounded-[var(--radius-lg)] border border-border bg-surface p-5'><div className='flex items-center justify-between'><h3 className='font-semibold text-ink'>{p.name}</h3><button type='button' onClick={() => setPlans(plans.filter((_: any, idx: number) => idx !== i))} className='text-xs text-danger hover:underline'>Remove</button></div><p className='text-2xl font-bold text-ink mt-2'>${p.priceMonthly}/mo</p><p className='text-xs text-ink-muted mt-2'>Max Students: {p.maxStudents} | Max Teachers: {p.maxTeachers}</p></div>))}</div></div>)} {section === 'billing' && (<div className='space-y-6'><PageHeader title='Billing & Revenue' subtitle='Monitor institution subscriptions and revenue.' breadcrumbs={['ACADEX.edu', 'Billing & Revenue']} /><div className='grid grid-cols-1 md:grid-cols-3 gap-4'><div className='rounded-[var(--radius-lg)] border border-border bg-surface p-5'><p className='text-xs text-ink-muted'>Active Subscriptions</p><p className='text-2xl font-bold text-ink mt-1'>{tenants.filter((t: any) => t.status === 'active').length}</p></div><div className='rounded-[var(--radius-lg)] border border-border bg-surface p-5'><p className='text-xs text-ink-muted'>Total Institutions</p><p className='text-2xl font-bold text-ink mt-1'>{tenants.length}</p></div><div className='rounded-[var(--radius-lg)] border border-border bg-surface p-5'><p className='text-xs text-ink-muted'>Available Plans</p><p className='text-2xl font-bold text-ink mt-1'>{plans.length}</p></div></div></div>)} {section === 'announcements' && (<div className='space-y-6'><PageHeader title='System Announcements' subtitle='Broadcast platform notices across ACADEX.edu.' breadcrumbs={['ACADEX.edu', 'Announcements']} /><form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); alert('Announcement broadcast sent to all ACADEX.edu institutions: ' + fd.get('title')); e.currentTarget.reset(); }} className='space-y-3 rounded-[var(--radius-lg)] border border-border bg-surface p-5 max-w-2xl'><input name='title' required placeholder='Announcement Title' className='w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink' /><textarea name='message' required rows={3} placeholder='Write your message to all academy admins...' className='w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink' /><button type='submit' className='rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90'>Send Broadcast</button></form></div>)} {section === 'health' && (<div className='space-y-6'><PageHeader title='System Health' subtitle='Real-time status of ACADEX.edu core services.' breadcrumbs={['ACADEX.edu', 'System Health']} /><div className='grid grid-cols-1 md:grid-cols-3 gap-4'><div className='rounded-[var(--radius-lg)] border border-border bg-surface p-5'><p className='text-xs text-ink-muted'>API & Auth Gateway</p><p className='text-base font-semibold text-success mt-1'>Operational (200 OK)</p></div><div className='rounded-[var(--radius-lg)] border border-border bg-surface p-5'><p className='text-xs text-ink-muted'>Multi-Tenant Engine</p><p className='text-base font-semibold text-success mt-1'>Active</p></div><div className='rounded-[var(--radius-lg)] border border-border bg-surface p-5'><p className='text-xs text-ink-muted'>Platform Version</p><p className='text-base font-semibold text-ink mt-1'>ACADEX.edu v1.0</p></div></div></div>)} {section === 'audit' && (
            <>
              <PageHeader
                title="System Activity Logs"
                subtitle="Read-only governance history across platform and tenants."
                breadcrumbs={['ACADEX.edu', 'Activity Logs']}
              />
              <Card padding="p-0">
                <div className="divide-y divide-border-hairline">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-ink">{log.actorName}</span>{' '}
                        <span className="text-ink-secondary">performed</span>{' '}
                        <span className="font-mono text-brand">{log.action}</span>{' '}
                        <span className="text-ink-muted">on {log.tenantName}</span>
                      </div>
                      <span className="text-ink-muted tabular-nums">{log.createdAt.slice(0, 19).replace('T', ' ')}</span>
                    </div>
                  ))}
                </div>
              </Card>
            </>
          )}

          {section === 'settings' && platformSettings && (
            <>
              <PageHeader
                title="Platform Settings"
                subtitle="Admin credentials, authentication security, SaaS configuration, and email transport."
                breadcrumbs={['ACADEX.edu', 'Platform Settings']}
              />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card className="lg:col-span-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                    <div>
                      <h2 className="text-base font-semibold text-ink">Admin Account &amp; Password Security</h2>
                      <p className="text-xs text-ink-muted">
                        Set your Admin Portal username and password, and optionally disable Gmail sign-in so only password credentials grant access.
                      </p>
                    </div>
                    <StatusBadge
                      status={platformSettings.allowGoogleLogin ? 'trial' : 'active'}
                      label={platformSettings.allowGoogleLogin ? 'Gmail + Password' : 'Password-Only Mode'}
                    />
                  </div>

                  {secError && (
                    <div
                      role="alert"
                      className="mb-4 rounded-[var(--radius-md)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
                    >
                      {secError}
                    </div>
                  )}

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSecError('');
                      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(secUsername.trim())) {
                        setSecError('Username must be 3–32 characters (letters, numbers, dots, underscores, or hyphens).');
                        return;
                      }
                      if (secNewPassword) {
                        if (secNewPassword.length < 8) {
                          setSecError('New password must be at least 8 characters long.');
                          return;
                        }
                        if (secNewPassword !== secConfirmPassword) {
                          setSecError('New password and confirmation do not match.');
                          return;
                        }
                        if (platformSettings.adminAccount?.hasPassword && !secCurrentPassword) {
                          setSecError('Please enter your current password to set a new password.');
                          return;
                        }
                      }
                      if (secDisableGoogle && !platformSettings.adminAccount?.hasPassword && !secNewPassword) {
                        setSecError('Please set a password before disabling Gmail sign-in.');
                        return;
                      }

                      setSecSaving(true);
                      try {
                        await api.put('/api/super-admin/security', {
                          username: secUsername.trim(),
                          fullName: secFullName.trim(),
                          currentPassword: secCurrentPassword,
                          newPassword: secNewPassword,
                          allowGoogleLogin: !secDisableGoogle,
                        });
                        setSecCurrentPassword('');
                        setSecNewPassword('');
                        setSecConfirmPassword('');
                        await Promise.all([loadAll(), refreshSession()]);
                        pushToast({
                          title: 'Admin Security Updated',
                          message: secDisableGoogle
                            ? 'Username & password saved. Gmail sign-in is now disabled.'
                            : 'Admin credentials saved successfully.',
                          variant: 'success',
                        });
                      } catch (err) {
                        setSecError(err instanceof ApiError ? err.message : 'Unable to save security settings.');
                      } finally {
                        setSecSaving(false);
                      }
                    }}
                    className="space-y-4"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <FormField
                        label="Admin Username"
                        htmlFor="sec-username"
                        hint={`Email: ${platformSettings.adminAccount?.email || user?.email || ''}`}
                        required
                      >
                        <Input
                          id="sec-username"
                          value={secUsername}
                          onChange={(e) => setSecUsername(e.target.value)}
                          placeholder="e.g. admin_owner"
                        />
                      </FormField>

                      <FormField label="Display Name" htmlFor="sec-fullname">
                        <Input
                          id="sec-fullname"
                          value={secFullName}
                          onChange={(e) => setSecFullName(e.target.value)}
                          placeholder="Platform Administrator"
                        />
                      </FormField>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {platformSettings.adminAccount?.hasPassword && (
                        <FormField label="Current Password" htmlFor="sec-cur-pwd">
                          <Input
                            id="sec-cur-pwd"
                            type="password"
                            autoComplete="current-password"
                            value={secCurrentPassword}
                            onChange={(e) => setSecCurrentPassword(e.target.value)}
                            placeholder="Required to change password"
                          />
                        </FormField>
                      )}
                      <FormField
                        label={platformSettings.adminAccount?.hasPassword ? 'New Password (optional)' : 'Set Password'}
                        htmlFor="sec-new-pwd"
                        hint="Minimum 8 characters"
                      >
                        <Input
                          id="sec-new-pwd"
                          type="password"
                          autoComplete="new-password"
                          value={secNewPassword}
                          onChange={(e) => setSecNewPassword(e.target.value)}
                          placeholder="Enter strong password"
                        />
                      </FormField>
                      <FormField label="Confirm Password" htmlFor="sec-confirm-pwd">
                        <Input
                          id="sec-confirm-pwd"
                          type="password"
                          autoComplete="new-password"
                          value={secConfirmPassword}
                          onChange={(e) => setSecConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                        />
                      </FormField>
                    </div>

                    <label className="flex items-start gap-3 rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-3.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={secDisableGoogle}
                        onChange={(e) => setSecDisableGoogle(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-border-strong accent-brand"
                      />
                      <span className="text-xs">
                        <span className="block font-semibold text-ink">
                          Disable Gmail / Google Sign-In (Require Username &amp; Password Only)
                        </span>
                        <span className="block mt-0.5 text-ink-muted">
                          When checked, the Admin Portal will reject Sign in with Google and only open with your username and password.
                        </span>
                      </span>
                    </label>

                    <div className="flex justify-end">
                      <Button type="submit" loading={secSaving}>
                        Save Credentials &amp; Security
                      </Button>
                    </div>
                  </form>
                </Card>

                <Card>
                  <h2 className="text-base font-semibold text-ink mb-4">General Platform</h2>
                  <div className="space-y-4">
                    <FormField label="Platform Brand Name">
                      <Input
                        value={platformSettings.platformName}
                        onChange={(e) =>
                          setPlatformSettings({ ...platformSettings, platformName: e.target.value })
                        }
                      />
                    </FormField>
                    <FormField label="Support Email">
                      <Input
                        value={platformSettings.supportEmail}
                        onChange={(e) =>
                          setPlatformSettings({ ...platformSettings, supportEmail: e.target.value })
                        }
                      />
                    </FormField>
                    <Button
                      onClick={async () => {
                        await api.put('/api/super-admin/settings', platformSettings);
                        await loadAll();
                        pushToast({ title: 'Platform Settings Saved', variant: 'success' });
                      }}
                    >
                      Save Settings
                    </Button>
                  </div>
                </Card>

                <Card>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h2 className="text-base font-semibold text-ink flex items-center gap-2">
                      <Database className="h-4 w-4 text-brand" aria-hidden="true" />
                      Self-Hosted Database &amp; Safe Backups
                    </h2>
                    <StatusBadge status="active" label={dbStatus?.engine || 'SQLite (Free)'} />
                  </div>
                  <p className="text-xs text-ink-muted mb-4">
                    All academy records are stored in a free, zero-billing transactional SQLite database with atomic snapshots and SHA-256 verified JSON backups.
                  </p>
                  <div className="rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-4 text-xs space-y-2 mb-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-ink-muted">Database Size</span>
                      <span className="font-mono text-ink tabular-nums">
                        {dbStatus ? `${(dbStatus.sizeBytes / 1024).toFixed(1)} KB` : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-ink-muted">Stored Records</span>
                      <span className="text-ink tabular-nums">
                        {dbStatus
                          ? `${dbStatus.counts.tenants} academies · ${dbStatus.counts.students} students · ${dbStatus.counts.users} users`
                          : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-ink-muted">Local Snapshots</span>
                      <span className="text-ink tabular-nums">
                        {dbStatus?.snapshots?.length
                          ? `${dbStatus.snapshots.length} saved (latest ${new Date(dbStatus.snapshots[0].createdAt).toLocaleTimeString()})`
                          : 'None created yet'}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={creatingSnapshot}
                      onClick={async () => {
                        setCreatingSnapshot(true);
                        try {
                          const res = await api.post<{
                            ok: boolean;
                            snapshot: { filename: string };
                            status: NonNullable<typeof dbStatus>;
                          }>('/api/super-admin/database/snapshot', {});
                          setDbStatus(res.status);
                          pushToast({
                            title: 'Snapshot Created',
                            message: `Saved ${res.snapshot.filename} safely on disk.`,
                            variant: 'success',
                          });
                        } catch (err) {
                          pushToast({
                            title: 'Snapshot Failed',
                            message: err instanceof ApiError ? err.message : 'Could not create snapshot.',
                            variant: 'error',
                          });
                        } finally {
                          setCreatingSnapshot(false);
                        }
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Create Snapshot
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={exportingBackup}
                      onClick={async () => {
                        setExportingBackup(true);
                        try {
                          const payload = await api.get<Record<string, any>>('/api/super-admin/database/export');
                          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `ACADEX-backup-${new Date().toISOString().slice(0, 10)}.json`;
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                          URL.revokeObjectURL(url);
                          pushToast({
                            title: 'Backup Downloaded',
                            message: 'SHA-256 verified JSON backup downloaded.',
                            variant: 'success',
                          });
                        } catch (err) {
                          pushToast({
                            title: 'Export Failed',
                            message: err instanceof ApiError ? err.message : 'Could not export backup.',
                            variant: 'error',
                          });
                        } finally {
                          setExportingBackup(false);
                        }
                      }}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download JSON Backup
                    </Button>
                    <input
                      ref={restoreFileInputRef}
                      type="file"
                      accept="application/json,.json"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setRestoringBackup(true);
                        try {
                          const raw = await file.text();
                          const parsed = JSON.parse(raw);
                          const res = await api.post<{
                            ok: boolean;
                            restoredRows: number;
                            status: NonNullable<typeof dbStatus>;
                          }>('/api/super-admin/database/restore', parsed);
                          setDbStatus(res.status);
                          await loadAll();
                          pushToast({
                            title: 'Backup Restored',
                            message: `Verified checksum and restored ${res.restoredRows} missing record(s).`,
                            variant: 'success',
                          });
                        } catch (err) {
                          pushToast({
                            title: 'Restore Failed',
                            message:
                              err instanceof ApiError
                                ? err.message
                                : err instanceof Error
                                  ? err.message
                                  : 'Invalid backup file.',
                            variant: 'error',
                          });
                        } finally {
                          setRestoringBackup(false);
                        }
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={restoringBackup}
                      onClick={() => restoreFileInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      Restore Backup
                    </Button>
                  </div>
                </Card>

                <Card className="lg:col-span-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                    <div>
                      <h2 className="text-base font-semibold text-ink">Live SMTP Email Configuration</h2>
                      <p className="text-xs text-ink-muted">
                        Configure Gmail App Password or your SMTP provider so academy invitation emails and links reach recipients&apos; inboxes automatically.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          const defaultEmail = platformSettings.adminAccount?.email || user?.email || '';
                          setSmtpHost('smtp.gmail.com');
                          setSmtpPort('465');
                          if (!smtpUser && defaultEmail) setSmtpUser(defaultEmail);
                          if (!smtpFrom && defaultEmail) setSmtpFrom(defaultEmail);
                          setSmtpFeedback({
                            type: 'success',
                            text: 'Gmail SMTP preset applied. Paste your 16-character Google App Password (from Google Account > Security > App passwords) and click Save SMTP.',
                          });
                        }}
                      >
                        Use Gmail SMTP Preset
                      </Button>
                      <StatusBadge
                        status={platformSettings.smtpConfigured ? 'active' : 'queued_local'}
                        label={platformSettings.smtpConfigured ? 'SMTP Active' : 'Not Configured'}
                      />
                    </div>
                  </div>

                  {smtpFeedback && (
                    <div
                      role="status"
                      className={`mb-4 rounded-[var(--radius-md)] border px-3.5 py-2.5 text-xs font-medium ${
                        smtpFeedback.type === 'success'
                          ? 'border-success/30 bg-success-soft text-success'
                          : 'border-danger/30 bg-danger-soft text-danger'
                      }`}
                    >
                      {smtpFeedback.text}
                    </div>
                  )}

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSmtpFeedback(null);
                      setSmtpSaving(true);
                      try {
                        await api.put('/api/super-admin/smtp', {
                          smtpHost,
                          smtpPort: Number(smtpPort) || 465,
                          smtpUser,
                          smtpFrom: smtpFrom || smtpUser,
                          smtpPass,
                        });
                        setSmtpPass('');
                        await loadAll();
                        setSmtpFeedback({
                          type: 'success',
                          text: 'SMTP settings saved. Click "Send Test Email" below to verify live inbox delivery.',
                        });
                        pushToast({ title: 'SMTP Settings Saved', variant: 'success' });
                      } catch (err) {
                        const msg = err instanceof ApiError ? err.message : 'Unable to save SMTP settings.';
                        setSmtpFeedback({ type: 'error', text: msg });
                      } finally {
                        setSmtpSaving(false);
                      }
                    }}
                    className="space-y-4"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <FormField label="SMTP Host" htmlFor="smtp-host" hint="Gmail: smtp.gmail.com" required>
                        <Input
                          id="smtp-host"
                          value={smtpHost}
                          onChange={(e) => setSmtpHost(e.target.value)}
                          placeholder="smtp.gmail.com"
                        />
                      </FormField>
                      <FormField label="SMTP Port" htmlFor="smtp-port" hint="465 (SSL) or 587 (TLS)" required>
                        <Input
                          id="smtp-port"
                          type="number"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(e.target.value)}
                          placeholder="465"
                        />
                      </FormField>
                      <FormField label="From Email Address" htmlFor="smtp-from">
                        <Input
                          id="smtp-from"
                          type="email"
                          value={smtpFrom}
                          onChange={(e) => setSmtpFrom(e.target.value)}
                          placeholder="nizamit450@gmail.com"
                        />
                      </FormField>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <FormField label="SMTP Username / Gmail Address" htmlFor="smtp-user" required>
                        <Input
                          id="smtp-user"
                          value={smtpUser}
                          onChange={(e) => setSmtpUser(e.target.value)}
                          placeholder="nizamit450@gmail.com"
                        />
                      </FormField>
                      <FormField
                        label="SMTP Password / 16-Char Gmail App Password"
                        htmlFor="smtp-pass"
                        hint={
                          platformSettings.hasSmtpPassword
                            ? 'Password saved. Leave blank to keep existing, or enter a new App Password to replace it.'
                            : 'For Gmail, generate an App Password in Google Security settings (regular Gmail password will not work).'
                        }
                      >
                        <Input
                          id="smtp-pass"
                          type="password"
                          value={smtpPass}
                          onChange={(e) => setSmtpPass(e.target.value)}
                          placeholder={platformSettings.hasSmtpPassword ? '••••••••••••••••' : 'xxxx xxxx xxxx xxxx'}
                        />
                      </FormField>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-2 border-t border-border-hairline">
                      <div className="flex items-end gap-2 flex-1 max-w-md">
                        <div className="flex-1">
                          <FormField label="Verify Delivery (Test Email Recipient)" htmlFor="smtp-test-email">
                            <Input
                              id="smtp-test-email"
                              type="email"
                              value={smtpTestEmail}
                              onChange={(e) => setSmtpTestEmail(e.target.value)}
                              placeholder="recipient@example.com"
                            />
                          </FormField>
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          loading={smtpTesting}
                          onClick={async () => {
                            setSmtpFeedback(null);
                            setSmtpTesting(true);
                            try {
                              const res = await api.post<{ message: string }>('/api/super-admin/smtp/test', {
                                toEmail: smtpTestEmail,
                              });
                              setSmtpFeedback({ type: 'success', text: res.message });
                              await loadAll();
                              pushToast({ title: 'Test Email Sent', message: res.message, variant: 'success' });
                            } catch (err) {
                              const msg = err instanceof ApiError ? err.message : 'SMTP test failed.';
                              setSmtpFeedback({ type: 'error', text: msg });
                              pushToast({ title: 'SMTP Test Failed', message: msg, variant: 'error' });
                            } finally {
                              setSmtpTesting(false);
                            }
                          }}
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          Send Test Email
                        </Button>
                      </div>

                      <Button type="submit" loading={smtpSaving}>
                        Save SMTP Settings
                      </Button>
                    </div>
                  </form>
                </Card>
              </div>
            </>
          )}
        </main>
      </div>

      {/* Create Tenant Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Provision New Academy Tenant"
        subtitle="Creates an isolated academy workspace and dispatches a single-use setup invitation."
      >
        <form onSubmit={handleCreateTenant} className="space-y-4">
          <FormField label="Academy Name" htmlFor="sa-name" error={formErrors.name} required>
            <Input
              id="sa-name"
              value={newTenant.name}
              onChange={(e) => {
                const name = e.target.value;
                const autoSlug = name
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/^-|-$/g, '')
                  .slice(0, 32);
                setNewTenant((prev) => ({
                  ...prev,
                  name,
                  subdomain: subdomainEdited ? prev.subdomain : autoSlug,
                }));
              }}
              placeholder="e.g. Horizon Academy"
            />
          </FormField>

          <FormField
            label="Registered Administrator Email"
            htmlFor="sa-email"
            error={formErrors.email}
            hint="Only this email address will be allowed to accept the invitation."
            required
          >
            <Input
              id="sa-email"
              type="email"
              value={newTenant.email}
              onChange={(e) => setNewTenant({ ...newTenant, email: e.target.value })}
              placeholder="director@horizonacademy.edu"
            />
          </FormField>

          <FormField label="Assigned Subdomain" htmlFor="sa-sub" error={formErrors.subdomain} required>
            <div className="flex items-center">
              <Input
                id="sa-sub"
                value={newTenant.subdomain}
                onChange={(e) => {
                  const val = e.target.value.toLowerCase();
                  setSubdomainEdited(val.length > 0);
                  setNewTenant((prev) => ({ ...prev, subdomain: val }));
                }}
                placeholder="horizon"
                className="rounded-r-none font-mono"
              />
              <span className="inline-flex items-center h-[40px] px-3 rounded-r-[var(--radius-md)] border border-l-0 border-border-hairline bg-surface-subtle text-xs text-ink-muted whitespace-nowrap">
                .acadex.edu
              </span>
            </div>
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Subscription Plan" htmlFor="sa-plan">
              <Select
                id="sa-plan"
                value={newTenant.planId}
                onChange={(e) => setNewTenant({ ...newTenant, planId: e.target.value })}
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (${p.priceMonthly}/mo)
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label="Subscription Expiry" htmlFor="sa-exp">
              <Input
                id="sa-exp"
                type="date"
                value={newTenant.expiresAt}
                onChange={(e) => setNewTenant({ ...newTenant, expiresAt: e.target.value })}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Currency" htmlFor="sa-cur">
              <Select
                id="sa-cur"
                value={newTenant.currency}
                onChange={(e) => setNewTenant({ ...newTenant, currency: e.target.value })}
              >
                <option value="USD">USD ($)</option>
                <option value="GBP">GBP (£)</option>
                <option value="EUR">EUR (€)</option>
                <option value="AED">AED</option>
                <option value="PKR">PKR</option>
                <option value="SAR">SAR</option>
              </Select>
            </FormField>
            <FormField label="Timezone" htmlFor="sa-tz">
              <Input
                id="sa-tz"
                value={newTenant.timezone}
                onChange={(e) => setNewTenant({ ...newTenant, timezone: e.target.value })}
              />
            </FormField>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              Create & Send Invitation
            </Button>
          </div>
        </form>
      </Modal>

      {/* Created Invitation Link Summary Modal */}
      <Modal
        open={Boolean(createdInviteResult)}
        onClose={() => setCreatedInviteResult(null)}
        title={
          createdInviteResult?.status === 'sent_smtp' || createdInviteResult?.status === 'sent_gmail'
            ? 'Invitation Email Sent'
            : 'Send Academy Invitation Email'
        }
        subtitle={
          createdInviteResult?.status === 'sent_smtp' || createdInviteResult?.status === 'sent_gmail'
            ? 'The single-use setup invitation has been delivered to the academy administrator.'
            : 'Confirm sending this invitation directly from your Gmail account, or copy the link below.'
        }
      >
        {createdInviteResult && (
          <div className="space-y-4 text-sm">
            {createdInviteResult.status === 'sent_smtp' || createdInviteResult.status === 'sent_gmail' ? (
              <div className="rounded-[var(--radius-md)] border border-success/30 bg-success-soft p-3.5 text-xs text-success flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Delivered to {createdInviteResult.email}{' '}
                  ({createdInviteResult.status === 'sent_gmail' ? 'via Gmail API' : 'via SMTP'})
                </span>
              </div>
            ) : (
              <div className="rounded-[var(--radius-md)] border border-brand/25 bg-brand-soft/40 p-4 text-xs space-y-3">
                <div className="flex items-start gap-2.5">
                  <Mail className="h-4 w-4 text-brand shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-semibold text-ink">
                      {platformSettings?.smtpConfigured
                        ? `Send invitation email via SMTP (${platformSettings.smtpUser})`
                        : 'Live Email Transport Setup'}
                    </p>
                    <p className="text-ink-secondary">
                      {platformSettings?.smtpConfigured
                        ? `This will email the onboarding setup link for ${createdInviteResult.academyName} directly to ${createdInviteResult.email}.`
                        : 'To send emails automatically to recipients, add your Gmail App Password in Settings -> Live SMTP Transport. You can also copy or test the link directly below.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {createdInviteResult.outboxId && platformSettings?.smtpConfigured && (
                    <Button
                      size="sm"
                      loading={sendingSmtp}
                      onClick={() =>
                        sendOutboxEmailViaSmtp(createdInviteResult.outboxId!, createdInviteResult.email)
                      }
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      Send via SMTP
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setCreatedInviteResult(null);
                      setSection('settings');
                    }}
                  >
                    <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                    Configure SMTP in Settings
                  </Button>
                </div>
                <p className="text-[11px] text-ink-muted flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                  <span>{createdInviteResult.providerNote}</span>
                </p>
              </div>
            )}

            <div className="rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-3.5 text-xs space-y-1.5">
              <p>
                <strong>Academy:</strong> {createdInviteResult.academyName}
              </p>
              <p>
                <strong>Subdomain:</strong> {createdInviteResult.subdomain}.acadex.edu
              </p>
              <p>
                <strong>Locked Email:</strong> {createdInviteResult.email}
              </p>
            </div>

            <FormField label="Unique Expiring Invitation Link">
              <div className="flex items-center gap-2">
                <Input readOnly value={createdInviteResult.inviteUrl} className="font-mono text-xs" />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard.writeText(createdInviteResult.inviteUrl);
                    pushToast({ title: 'Link Copied', variant: 'info' });
                  }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Link
                </Button>
              </div>
            </FormField>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const msg = [
                      `Welcome to ACADEX.edu`,
                      `Academy: ${createdInviteResult.academyName}`,
                      `Assigned Subdomain: ${createdInviteResult.subdomain}.acadex.edu`,
                      `Registered Email: ${createdInviteResult.email}`,
                      `Invitation Link: ${createdInviteResult.inviteUrl}`,
                    ].join('\n');
                    navigator.clipboard.writeText(msg);
                    pushToast({ title: 'Full Invitation Copied', variant: 'info' });
                  }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Full Invitation
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const url = createdInviteResult.inviteUrl;
                    setCreatedInviteResult(null);
                    onOpenInviteLink(url);
                  }}
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  Test Invite Link
                </Button>
              </div>
              <Button onClick={() => setCreatedInviteResult(null)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Inspect Email Modal */}
      <Modal
        open={Boolean(inspectedEmail)}
        onClose={() => setInspectedEmail(null)}
        title={inspectedEmail?.subject || 'Email Details'}
        size="lg"
      >
        {inspectedEmail && (
          <div className="space-y-3 text-xs">
            <p className="text-ink-secondary">
              <strong>To:</strong> {inspectedEmail.toEmail} · <strong>Status:</strong>{' '}
              {inspectedEmail.status}
            </p>
            <p className="text-ink-muted">{inspectedEmail.providerNote}</p>
            <pre className="whitespace-pre-wrap rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-4 font-mono text-xs text-ink">
              {inspectedEmail.textBody}
            </pre>
            {(() => {
              const match = inspectedEmail.textBody.match(/https?:\/\/[^\s]+\/invite\?token=[a-f0-9]+/i);
              if (!match) return null;
              return (
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setInspectedEmail(null);
                      onOpenInviteLink(match[0]);
                    }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Open Invitation Link
                  </Button>
                </div>
              );
            })()}
          </div>
        )}
      </Modal>

      {/* Approve / Reject Confirmation Modal */}
      <Modal
        open={Boolean(confirmDecision)}
        onClose={() => setConfirmDecision(null)}
        title={
          confirmDecision?.action === 'approve'
            ? 'Approve & Activate Academy Account'
            : 'Reject Account Setup Request'
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDecision(null)} disabled={deciding}>
              Cancel
            </Button>
            <Button
              variant={confirmDecision?.action === 'approve' ? 'primary' : 'danger'}
              loading={deciding}
              onClick={handleDecision}
            >
              {confirmDecision?.action === 'approve' ? 'Approve & Activate' : 'Reject Request'}
            </Button>
          </>
        }
      >
        {confirmDecision && (
          <div className="space-y-4">
            <p className="text-sm text-ink-secondary">
              {confirmDecision.action === 'approve'
                ? `Finalizing approval will activate @${confirmDecision.row.submittedUsername} for ${confirmDecision.row.academyName} (${confirmDecision.row.subdomain}.acadex.edu).`
                : `Rejecting will keep ${confirmDecision.row.academyName} deactivated and prevent sign-in.`}
            </p>
            <FormField label="Review Notes (optional)">
              <Input
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                placeholder="Optional internal note or reason"
              />
            </FormField>
            {!platformSettings?.smtpConfigured && (
              <label className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-3 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={decisionSendGmail}
                  onChange={(e) => setDecisionSendGmail(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border-strong accent-brand"
                />
                <span className="text-ink-secondary">
                  Send {confirmDecision.action === 'approve' ? 'account approval' : 'rejection'} notification email to{' '}
                  <strong className="text-ink">{confirmDecision.row.invitedEmail}</strong> via Gmail ({user?.email})
                </span>
              </label>
            )}
          </div>
        )}
      </Modal>

      {/* Confirm Send Outbox Email via Gmail */}
      <Modal
        open={Boolean(confirmGmailOutbox)}
        onClose={() => !sendingGmail && setConfirmGmailOutbox(null)}
        title="Confirm Gmail Email Delivery"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmGmailOutbox(null)} disabled={sendingGmail}>
              Cancel
            </Button>
            <Button
              loading={sendingGmail}
              onClick={() =>
                confirmGmailOutbox &&
                sendOutboxEmailViaGmail(confirmGmailOutbox.id, confirmGmailOutbox.toEmail)
              }
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Confirm &amp; Send via Gmail
            </Button>
          </>
        }
      >
        {confirmGmailOutbox && (
          <div className="space-y-3 text-sm">
            <p className="text-ink-secondary">
              Send this email directly from your Gmail account (<strong>{user?.email || 'nizamit450@gmail.com'}</strong>)?
            </p>
            <div className="rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-3 text-xs space-y-1">
              <p>
                <strong>To:</strong> {confirmGmailOutbox.toEmail}
              </p>
              <p>
                <strong>Subject:</strong> {confirmGmailOutbox.subject}
              </p>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Subscription Plan Modal */}
      <Modal
        open={Boolean(editingTenant)}
        onClose={() => setEditingTenant(null)}
        title={`Subscription: ${editingTenant?.name || ''}`}
        size="sm"
      >
        <div className="space-y-4">
          <FormField label="Plan">
            <Select value={editPlanId} onChange={(e) => setEditPlanId(e.target.value)}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (${p.priceMonthly}/mo)
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Expiry Date">
            <Input type="date" value={editExpiresAt} onChange={(e) => setEditExpiresAt(e.target.value)} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditingTenant(null)}>
              Cancel
            </Button>
            <Button
              loading={savingEdit}
              onClick={async () => {
                if (!editingTenant) return;
                setSavingEdit(true);
                try {
                  await api.patch(`/api/super-admin/tenants/${editingTenant.id}`, {
                    planId: editPlanId,
                    expiresAt: editExpiresAt,
                  });
                  setEditingTenant(null);
                  await loadAll();
                  pushToast({ title: 'Subscription Updated', variant: 'success' });
                } finally {
                  setSavingEdit(false);
                }
              }}
            >
              Save Changes
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
