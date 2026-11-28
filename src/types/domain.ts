export type PlatformRole = 'super_admin' | 'tenant_user';
export type TenantRole = 'owner' | 'admin' | 'staff';

export type TenantStatus =
  | 'pending_setup'
  | 'pending_approval'
  | 'active'
  | 'suspended'
  | 'deactivated';

export type InvitationStatus =
  | 'pending'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'revoked';

export type ThemePreset =
  | 'ocean-blue'
  | 'emerald'
  | 'violet'
  | 'slate'
  | 'warm-sand'
  | 'custom';

export type ColorMode = 'light' | 'dark' | 'system';
export type SidebarStyle = 'light' | 'dark' | 'tinted';
export type TableDensity = 'comfortable' | 'compact';

export interface TenantPermissions {
  viewStudents: boolean;
  manageStudents: boolean;
  viewPayments: boolean;
  recordPayments: boolean;
  editPayments: boolean;
  viewReports: boolean;
  manageSettings: boolean;
  manageAttendance: boolean;
  manageAdmissions: boolean;
}

export interface TenantThemeSettings {
  tenantId: string;
  preset: ThemePreset;
  primaryColor: string;
  accentColor: string;
  secondaryColor: string;
  neutralBg: string;
  sidebarStyle: SidebarStyle;
  colorMode: ColorMode;
  tableDensity: TableDensity;
  defaultDashboardView: string;
  updatedAt: string;
}

export interface TenantBranding {
  tenantId: string;
  displayName: string;
  logoLightData: string | null;
  logoDarkData: string | null;
  logoFit: 'contain' | 'cover';
  faviconData: string | null;
  loginTagline: string;
  updatedAt: string;
}

export interface TenantSettings {
  tenantId: string;
  studentIdPrefix: string;
  receiptPrefix: string;
  nextReceiptSeq: number;
  batchPrefix: string;
  defaultFeeFrequency: 'monthly' | 'one_time' | 'per_course' | 'custom';
  lateFeeEnabled: boolean;
  attendanceAutoLockDays: number;
  onboardingDismissed: boolean;
  updatedAt: string;
}

export interface TenantInfo {
  id: string;
  name: string;
  shortName: string;
  slug: string;
  email: string;
  phone: string;
  whatsapp: string;
  address: string;
  website: string;
  aboutText: string;
  currency: string;
  timezone: string;
  dateFormat: string;
  status: TenantStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  user?: {
    id: string;
    email: string;
    username: string | null;
    fullName: string;
    platformRole: PlatformRole;
  };
  tenant?: TenantInfo | null;
  branding?: TenantBranding | null;
  theme?: TenantThemeSettings | null;
  settings?: TenantSettings | null;
  membership?: {
    role: TenantRole;
    permissions: TenantPermissions;
  } | null;
}

export type AdmissionStatus =
  | 'new'
  | 'contacted'
  | 'follow_up'
  | 'trial_scheduled'
  | 'trial_completed'
  | 'approved'
  | 'enrolled'
  | 'rejected'
  | 'cancelled';

export type StudentStatus =
  | 'active'
  | 'on_hold'
  | 'completed'
  | 'withdrawn'
  | 'archived';

export type TeacherStatus = 'active' | 'on_leave' | 'archived';
export type CourseFeeType = 'monthly' | 'one_time' | 'per_course' | 'custom';
export type CourseStatus = 'active' | 'inactive' | 'archived';
export type BatchStatus = 'active' | 'completed' | 'archived';
export type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused';
export type PaymentMethod = 'cash' | 'bank_transfer' | 'mobile_wallet' | 'other';
export type FeeStatus = 'unpaid' | 'partial' | 'paid' | 'overdue' | 'void';
export type NoticePriority = 'normal' | 'important' | 'urgent';

export type NavSection =
  | 'dashboard'
  | 'admissions'
  | 'students'
  | 'teachers'
  | 'courses'
  | 'batches'
  | 'attendance'
  | 'fees'
  | 'expenses'
  | 'timetable'
  | 'notices'
  | 'reports'
  | 'settings';
