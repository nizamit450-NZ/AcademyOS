import type {
  TenantBranding,
  TenantInfo,
  TenantSettings,
  TenantThemeSettings,
} from '../types/domain.ts';
import { db } from './db.ts';

export function getTenantBundle(tenantId: string): {
  tenant: TenantInfo | null;
  branding: TenantBranding | null;
  theme: TenantThemeSettings | null;
  settings: TenantSettings | null;
} {
  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId) as Record<string, any> | undefined;
  if (!t) return { tenant: null, branding: null, theme: null, settings: null };

  const b = db.prepare('SELECT * FROM tenant_branding WHERE tenant_id = ?').get(tenantId) as Record<string, any> | undefined;
  const th = db.prepare('SELECT * FROM tenant_theme_settings WHERE tenant_id = ?').get(tenantId) as Record<string, any> | undefined;
  const s = db.prepare('SELECT * FROM tenant_settings WHERE tenant_id = ?').get(tenantId) as Record<string, any> | undefined;

  return {
    tenant: {
      id: t.id,
      name: t.name,
      shortName: t.short_name,
      slug: t.slug,
      email: t.email,
      phone: t.phone,
      whatsapp: t.whatsapp,
      address: t.address,
      website: t.website,
      aboutText: t.about_text,
      currency: t.currency,
      timezone: t.timezone,
      dateFormat: t.date_format,
      status: t.status,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    },
    branding: b
      ? {
          tenantId: b.tenant_id,
          displayName: b.display_name,
          logoLightData: b.logo_light_data,
          logoDarkData: b.logo_dark_data,
          logoFit: b.logo_fit,
          faviconData: b.favicon_data,
          loginTagline: b.login_tagline,
          updatedAt: b.updated_at,
        }
      : null,
    theme: th
      ? {
          tenantId: th.tenant_id,
          preset: th.preset,
          primaryColor: th.primary_color,
          accentColor: th.accent_color,
          secondaryColor: th.secondary_color,
          neutralBg: th.neutral_bg,
          sidebarStyle: th.sidebar_style,
          colorMode: th.color_mode,
          tableDensity: th.table_density,
          defaultDashboardView: th.default_dashboard_view,
          updatedAt: th.updated_at,
        }
      : null,
    settings: s
      ? {
          tenantId: s.tenant_id,
          studentIdPrefix: s.student_id_prefix,
          receiptPrefix: s.receipt_prefix,
          nextReceiptSeq: s.next_receipt_seq,
          batchPrefix: s.batch_prefix,
          defaultFeeFrequency: s.default_fee_frequency,
          lateFeeEnabled: Boolean(s.late_fee_enabled),
          attendanceAutoLockDays: s.attendance_auto_lock_days,
          onboardingDismissed: Boolean(s.onboarding_dismissed),
          updatedAt: s.updated_at,
        }
      : null,
  };
}
