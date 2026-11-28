/**
 * Client-Side Centralized Date & Time Utility for AcademyOS
 * Displays all timestamps consistently in Pakistan Standard Time (Asia/Karachi - UTC+5:00)
 */

export const PKT_TIMEZONE = 'Asia/Karachi';

/**
 * Formats a date string, timestamp or Date object into human-readable PKT date & time.
 * Example: "Nov 24, 2026, 07:45 PM"
 */
export function formatDateTime(input: string | number | Date | null | undefined, includeTz = false): string {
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
    return includeTz ? `${formatter.format(d)} PKT` : formatter.format(d);
  } catch {
    return String(input);
  }
}

/**
 * Formats a date only in PKT (e.g. "Nov 24, 2026")
 */
export function formatDate(input: string | number | Date | null | undefined): string {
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
 * Formats time only in PKT (e.g. "07:45 PM")
 */
export function formatTime(input: string | number | Date | null | undefined): string {
  if (!input) return '—';
  try {
    const d = new Date(input);
    if (isNaN(d.getTime())) return String(input);
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: PKT_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return formatter.format(d);
  } catch {
    return String(input);
  }
}

/**
 * Returns today's date formatted as YYYY-MM-DD in PKT (useful for date inputs)
 */
export function getTodayPktInputString(): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: PKT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}
