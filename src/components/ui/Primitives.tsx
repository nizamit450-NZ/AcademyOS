import React from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';

export function Card({
  children,
  className = '',
  padding = 'p-5',
}: {
  children: React.ReactNode;
  className?: string;
  padding?: string;
}) {
  return (
    <div
      className={`rounded-[var(--radius-lg)] border border-border-hairline bg-surface ${padding} ${className}`}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  breadcrumbs,
  actions,
}: {
  title: string;
  subtitle?: string;
  breadcrumbs?: string[];
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
      <div className="min-w-0">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-1 flex items-center gap-1.5 text-xs text-ink-muted">
            {breadcrumbs.map((crumb, i) => (
              <React.Fragment key={crumb}>
                {i > 0 && <span aria-hidden="true">/</span>}
                <span className={i === breadcrumbs.length - 1 ? 'text-ink-secondary font-medium' : ''}>
                  {crumb}
                </span>
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md';

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}) {
  const variantClasses: Record<ButtonVariant, string> = {
    primary:
      'bg-brand text-brand-fg hover:bg-brand-hover border border-transparent',
    secondary:
      'bg-surface text-ink border border-border-hairline hover:bg-surface-subtle hover:border-border-strong',
    ghost:
      'bg-transparent text-ink-secondary border border-transparent hover:bg-surface-subtle hover:text-ink',
    danger:
      'bg-danger text-brand-fg hover:opacity-90 border border-transparent',
  };

  const sizeClasses: Record<ButtonSize, string> = {
    sm: 'px-3 py-1.5 text-xs min-h-[34px]',
    md: 'px-4 py-2 text-sm min-h-[40px]',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-md)] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-55 disabled:cursor-not-allowed ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export type SemanticTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const STATUS_TONES: Record<string, SemanticTone> = {
  active: 'success',
  approved: 'success',
  enrolled: 'success',
  paid: 'success',
  present: 'success',
  completed: 'success',
  sent_smtp: 'success',
  sent_gmail: 'success',
  success: 'success',

  pending_approval: 'warning',
  pending_setup: 'warning',
  pending: 'warning',
  submitted: 'warning',
  partial: 'warning',
  trial: 'warning',
  trial_scheduled: 'warning',
  follow_up: 'warning',
  late: 'warning',
  on_hold: 'warning',
  on_leave: 'warning',
  important: 'warning',
  queued_local: 'warning',

  overdue: 'danger',
  rejected: 'danger',
  suspended: 'danger',
  absent: 'danger',
  urgent: 'danger',
  voided: 'danger',
  void: 'danger',
  withdrawn: 'danger',
  expired: 'danger',
  rate_limited: 'danger',

  new: 'info',
  contacted: 'info',
  trial_completed: 'info',
  excused: 'info',
  scheduled: 'info',

  archived: 'neutral',
  deactivated: 'neutral',
  cancelled: 'neutral',
  inactive: 'neutral',
  unpaid: 'neutral',
  normal: 'neutral',
  revoked: 'neutral',
};

const TONE_CLASS_MAP: Record<SemanticTone, string> = {
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
  neutral: 'bg-surface-subtle text-ink-secondary',
};

export function StatusBadge({
  status,
  label,
  tone,
}: {
  status: string;
  label?: string;
  tone?: SemanticTone;
}) {
  const resolvedTone = tone || STATUS_TONES[status.toLowerCase()] || 'neutral';
  const display =
    label ||
    status
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (m) => m.toUpperCase());

  return (
    <span
      className={`inline-flex items-center rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONE_CLASS_MAP[resolvedTone]}`}
    >
      {display}
    </span>
  );
}

export function FormField({
  label,
  htmlFor,
  error,
  hint,
  required,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-ink-secondary">
        {label}
        {required && <span className="text-danger ml-0.5">*</span>}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export const inputBaseClass =
  'w-full rounded-[var(--radius-md)] border border-border-hairline bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted transition-colors duration-150 focus:border-brand focus:outline-none disabled:opacity-60 disabled:bg-surface-subtle min-h-[40px]';

export function Input({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${inputBaseClass} ${className}`} {...props} />;
}

export function PasswordInput({
  className = '',
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [visible, setVisible] = React.useState(false);
  return (
    <div className="relative flex items-center">
      <input
        type={visible ? 'text' : 'password'}
        className={`${inputBaseClass} pr-10 ${className}`}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute right-2 inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
      >
        {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  );
}

export function Select({ className = '', children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${inputBaseClass} ${className}`} {...props}>
      {children}
    </select>
  );
}

export function Textarea({ className = '', ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${inputBaseClass} min-h-[84px] py-2 ${className}`} {...props} />;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-lg)] border border-border-hairline bg-surface px-6 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] bg-surface-subtle text-ink-muted mb-3">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-ink-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  meta,
}: {
  label: string;
  value: string | number;
  meta?: string;
}) {
  return (
    <Card padding="p-4">
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tracking-tight text-ink tabular-nums">{value}</p>
      {meta && <p className="mt-1 text-xs text-ink-muted">{meta}</p>}
    </Card>
  );
}
