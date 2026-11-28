/**
 * Centralized Date & Time Utility for AcademyOS (Server-side)
 * Configured for Pakistan Standard Time (Asia/Karachi - UTC+5:00)
 */

export const PKT_TIMEZONE = 'Asia/Karachi';

/**
 * Returns current timestamp as ISO 8601 string (e.g. 2026-11-24T19:45:00.000Z)
 */
export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Returns today's date formatted in Pakistan Standard Time (YYYY-MM-DD)
 */
export function todayPktDate(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: PKT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

/**
 * Returns current time formatted in Pakistan Standard Time (e.g. "07:45 PM")
 */
export function currentPktTime(): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: PKT_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  return formatter.format(new Date());
}

/**
 * Formats a Date or ISO string into a human-readable Pakistan Standard Time string
 * Example: "Nov 24, 2026, 07:45 PM PKT"
 */
export function formatPktDateTime(input: string | number | Date | null | undefined): string {
  if (!input) return '—';
  try {
    const d = new Date(input);
    if (isNaN(d.getTime())) return String(input);
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: PKT_TIMEZONE,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return `${formatter.format(d)} PKT`;
  } catch {
    return String(input);
  }
}

/**
 * Formats a date only in PKT (e.g. "Nov 24, 2026")
 */
export function formatPktDate(input: string | number | Date | null | undefined): string {
  if (!input) return '—';
  try {
    const d = new Date(input);
    if (isNaN(d.getTime())) return String(input);
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: PKT_TIMEZONE,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
    return formatter.format(d);
  } catch {
    return String(input);
  }
}

/**
 * Ensures record timestamps are preserved and updated appropriately.
 * - Retains original createdAt if present (NEVER overwrites historical dates)
 * - Sets updatedAt to current timestamp
 * - Sets transactionDate if record represents a financial or temporal event
 */
export function ensureTimestamps<T extends Record<string, any>>(
  record: T,
  options: {
    isUpdate?: boolean;
    userId?: string | null;
    existingCreatedAt?: string | null;
    transactionDate?: string | null;
  } = {}
): T & {
  created_at: string;
  updated_at: string;
  transaction_date?: string;
  created_by_user_id?: string;
} {
  const now = nowIso();
  const existingCreatedAt =
    record.created_at || record.createdAt || options.existingCreatedAt;

  const result: any = { ...record };

  // Retain historical createdAt date, only assign new on initial creation
  result.created_at = existingCreatedAt || now;
  result.updated_at = now;

  // Add createdBy if applicable
  if (options.userId && !result.created_by_user_id && !options.isUpdate) {
    result.created_by_user_id = options.userId;
  }

  // Handle transactionDate for payments / expenses / admissions
  if (options.transactionDate) {
    result.transaction_date = options.transactionDate;
  } else if (!result.transaction_date && (result.payment_date || result.expense_date || result.application_date)) {
    result.transaction_date = result.payment_date || result.expense_date || result.application_date;
  }

  return result;
}
