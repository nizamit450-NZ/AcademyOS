import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Download,
  History,
  KeyRound,
  Palette,
  Plus,
  Settings as SettingsIcon,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import {
  Button,
  Card,
  FormField,
  Input,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
} from '../../components/ui/Primitives';
import { useToast } from '../../components/ui/Toast';
import { useAuth } from '../../context/AuthContext';
import { api, ApiError } from '../../services/api';
import type { ColorMode, SidebarStyle, TableDensity, TenantThemeSettings, ThemePreset } from '../../types/domain';
import { applyTenantThemeToDocument, THEME_PRESETS } from '../../utils/theme';

type SettingsTab = 'profile' | 'branding' | 'theme' | 'config' | 'staff' | 'integrations' | 'audit';

export function SettingsPage() {
  const { updateLocalBundle } = useAuth();
  const { pushToast } = useToast();

  const [activeTab, setActiveTab] = useState<SettingsTab>('theme');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Dirty-state protection
  const [isDirty, setIsDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<SettingsTab | null>(null);

  const [profile, setProfile] = useState<any>({});
  const [branding, setBranding] = useState<any>({});
  const [themeForm, setThemeForm] = useState<TenantThemeSettings>({
    tenantId: '',
    preset: 'ocean-blue',
    primaryColor: '',
    accentColor: '',
    secondaryColor: '',
    neutralBg: '',
    sidebarStyle: 'light',
    colorMode: 'light',
    tableDensity: 'comfortable',
    defaultDashboardView: 'overview',
    updatedAt: '',
  });
  const [savedThemeSnapshot, setSavedThemeSnapshot] = useState<TenantThemeSettings | null>(null);

  const [config, setConfig] = useState<any>({});
  const [staff, setStaff] = useState<any[]>([]);
  const [integrations, setIntegrations] = useState<{ credentials: any[]; events: any[] }>({
    credentials: [],
    events: [],
  });
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // New Staff Modal
  const [staffModal, setStaffModal] = useState(false);
  const [newStaff, setNewStaff] = useState({ fullName: '', email: '', username: '', password: '', role: 'staff' });

  // New Integration Key Modal
  const [keyLabel, setKeyLabel] = useState('Primary Academy Website');
  const [createdApiKey, setCreatedApiKey] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, auditRes] = await Promise.all([
        api.get<any>('/api/settings/all'),
        api.get<any[]>('/api/audit-logs'),
      ]);
      setProfile(settingsRes.tenant || {});
      setBranding(settingsRes.branding || {});
      if (settingsRes.theme) {
        setThemeForm(settingsRes.theme);
        setSavedThemeSnapshot(settingsRes.theme);
      }
      setConfig(settingsRes.settings || {});
      setStaff(settingsRes.staff || []);
      setIntegrations(settingsRes.integrations || { credentials: [], events: [] });
      setAuditLogs(auditRes);
      setIsDirty(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  function handleTabSwitch(nextTab: SettingsTab) {
    if (isDirty) {
      setPendingTab(nextTab);
      return;
    }
    setActiveTab(nextTab);
  }

  function handleLogoUpload(field: 'logoLightData' | 'logoDarkData', file: File) {
    if (file.size > 1_200_000) {
      pushToast({ title: 'File Too Large', message: 'Logo image must be under 1.2 MB.', variant: 'error' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setBranding((prev: any) => ({ ...prev, [field]: String(reader.result) }));
      setIsDirty(true);
    };
    reader.readAsDataURL(file);
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put<any>('/api/settings/profile', profile);
      updateLocalBundle({ tenant: res.tenant });
      setIsDirty(false);
      pushToast({ title: 'Academy Profile Saved', variant: 'success' });
    } catch (err) {
      pushToast({ title: 'Save failed', message: err instanceof ApiError ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function saveBranding(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put<any>('/api/settings/branding', branding);
      updateLocalBundle({ branding: res.branding });
      setIsDirty(false);
      pushToast({ title: 'Branding Saved', variant: 'success' });
    } catch (err) {
      pushToast({ title: 'Save failed', message: err instanceof ApiError ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function saveTheme(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put<any>('/api/settings/theme', themeForm);
      updateLocalBundle({ theme: res.theme });
      setSavedThemeSnapshot(res.theme);
      setIsDirty(false);
      pushToast({
        title: 'Tenant Theme Saved',
        message: 'Theme preferences are isolated to this academy only.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({ title: 'Save failed', message: err instanceof ApiError ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function saveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put<any>('/api/settings/config', config);
      updateLocalBundle({ settings: res.settings });
      setIsDirty(false);
      pushToast({ title: 'Configuration Saved', variant: 'success' });
    } finally {
      setSaving(false);
    }
  }

  // Live Theme Preview helper (updates <html> immediately; reverts if discarded)
  function previewThemeUpdate(patch: Partial<TenantThemeSettings>) {
    const next = { ...themeForm, ...patch };
    setThemeForm(next);
    setIsDirty(true);
    applyTenantThemeToDocument(next);
  }

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'theme', label: 'Themes & Appearance', icon: Palette },
    { id: 'branding', label: 'Branding & Logo', icon: Upload },
    { id: 'profile', label: 'Academy Profile', icon: SettingsIcon },
    { id: 'config', label: 'Configuration', icon: SettingsIcon },
    { id: 'staff', label: 'Users & Permissions', icon: Users },
    { id: 'integrations', label: 'Website Integration', icon: KeyRound },
    { id: 'audit', label: 'Audit & Backup', icon: History },
  ];

  if (loading) {
    return (
      <div className="space-y-5">
        <PageHeader title="Settings" subtitle="Loading tenant settings…" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Customization"
        subtitle="Customize branding, theme, permissions, and integrations exclusively for this academy."
        breadcrumbs={['Academy', 'Settings']}
      />

      {/* Horizontal Settings Navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-border-hairline pb-3">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => handleTabSwitch(t.id)}
              className={`inline-flex items-center gap-2 rounded-[var(--radius-md)] px-3 py-2 text-xs font-medium transition-colors duration-150 ${
                active
                  ? 'bg-brand text-brand-fg'
                  : 'bg-surface border border-border-hairline text-ink-secondary hover:bg-surface-subtle hover:text-ink'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* THEME & APPEARANCE TAB */}
      {activeTab === 'theme' && (
        <form onSubmit={saveTheme} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-6">
            <Card>
              <h2 className="text-base font-semibold text-ink">Predefined Themes</h2>
              <p className="mt-1 text-xs text-ink-muted mb-4">
                Select a curated palette or switch to Custom to define your academy&apos;s exact brand colors.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {THEME_PRESETS.map((preset) => {
                  const selected = themeForm.preset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        previewThemeUpdate({
                          preset: preset.id,
                          primaryColor: preset.primarySwatch,
                          accentColor: preset.accentSwatch,
                        })
                      }
                      className={`text-left rounded-[var(--radius-lg)] border p-3.5 transition-colors duration-150 ${
                        selected
                          ? 'border-brand bg-brand-soft/40'
                          : 'border-border-hairline bg-surface hover:bg-surface-hover'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-4 w-4 rounded-full border border-border-hairline"
                            style={{ backgroundColor: preset.primarySwatch }}
                            aria-hidden="true"
                          />
                          <span
                            className="h-4 w-4 rounded-full border border-border-hairline"
                            style={{ backgroundColor: preset.accentSwatch }}
                            aria-hidden="true"
                          />
                        </div>
                        {selected && <Check className="h-4 w-4 text-brand" aria-hidden="true" />}
                      </div>
                      <p className="text-sm font-semibold text-ink">{preset.label}</p>
                      <p className="mt-0.5 text-xs text-ink-muted">{preset.description}</p>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => previewThemeUpdate({ preset: 'custom' })}
                  className={`text-left rounded-[var(--radius-lg)] border p-3.5 transition-colors duration-150 ${
                    themeForm.preset === 'custom'
                      ? 'border-brand bg-brand-soft/40'
                      : 'border-border-hairline bg-surface hover:bg-surface-hover'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <Palette className="h-4 w-4 text-brand" aria-hidden="true" />
                    {themeForm.preset === 'custom' && <Check className="h-4 w-4 text-brand" aria-hidden="true" />}
                  </div>
                  <p className="text-sm font-semibold text-ink">Custom Theme</p>
                  <p className="mt-0.5 text-xs text-ink-muted">Choose custom primary & accent colors with live preview.</p>
                </button>
              </div>

              {themeForm.preset === 'custom' && (
                <div className="mt-5 pt-5 border-t border-border-hairline grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="Primary Brand Color">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        aria-label="Primary Brand Color"
                        value={themeForm.primaryColor || THEME_PRESETS[0].primarySwatch}
                        onChange={(e) => previewThemeUpdate({ preset: 'custom', primaryColor: e.target.value })}
                        className="h-10 w-12 rounded-[var(--radius-md)] border border-border-hairline bg-surface cursor-pointer"
                      />
                      <Input
                        value={themeForm.primaryColor}
                        onChange={(e) => previewThemeUpdate({ preset: 'custom', primaryColor: e.target.value })}
                        className="font-mono"
                      />
                    </div>
                  </FormField>

                  <FormField label="Accent Color">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        aria-label="Accent Color"
                        value={themeForm.accentColor || THEME_PRESETS[0].accentSwatch}
                        onChange={(e) => previewThemeUpdate({ preset: 'custom', accentColor: e.target.value })}
                        className="h-10 w-12 rounded-[var(--radius-md)] border border-border-hairline bg-surface cursor-pointer"
                      />
                      <Input
                        value={themeForm.accentColor}
                        onChange={(e) => previewThemeUpdate({ preset: 'custom', accentColor: e.target.value })}
                        className="font-mono"
                      />
                    </div>
                  </FormField>
                </div>
              )}
            </Card>

            <Card>
              <h2 className="text-base font-semibold text-ink mb-4">Mode, Sidebar & Table Density</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <FormField label="Color Mode">
                  <Select
                    value={themeForm.colorMode}
                    onChange={(e) => previewThemeUpdate({ colorMode: e.target.value as ColorMode })}
                  >
                    <option value="light">Light Mode</option>
                    <option value="dark">Dark Mode</option>
                    <option value="system">System Preference</option>
                  </Select>
                </FormField>

                <FormField label="Sidebar Appearance">
                  <Select
                    value={themeForm.sidebarStyle}
                    onChange={(e) => previewThemeUpdate({ sidebarStyle: e.target.value as SidebarStyle })}
                  >
                    <option value="light">Clean Light</option>
                    <option value="dark">Contrast Dark</option>
                    <option value="tinted">Brand Tinted</option>
                  </Select>
                </FormField>

                <FormField label="Table Row Density">
                  <Select
                    value={themeForm.tableDensity}
                    onChange={(e) => previewThemeUpdate({ tableDensity: e.target.value as TableDensity })}
                  >
                    <option value="comfortable">Comfortable</option>
                    <option value="compact">Compact</option>
                  </Select>
                </FormField>
              </div>
            </Card>
          </div>

          {/* Live Theme Preview Panel */}
          <div className="lg:col-span-4 space-y-4">
            <Card>
              <h2 className="text-sm font-semibold text-ink mb-1">Live Theme Preview</h2>
              <p className="text-xs text-ink-muted mb-4">
                Changes preview immediately across the workspace. Save to persist for this academy only.
              </p>

              <div className="rounded-[var(--radius-lg)] border border-border-hairline bg-canvas p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">{branding.displayName || profile.name}</span>
                  <StatusBadge status="active" />
                </div>
                <div className="rounded-[var(--radius-md)] border border-border-hairline bg-surface p-3 space-y-2">
                  <p className="text-xs text-ink-secondary">Sample Card Surface</p>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center rounded-[var(--radius-md)] bg-brand px-3 py-1.5 text-xs font-medium text-brand-fg">
                      Primary CTA
                    </span>
                    <span className="inline-flex items-center rounded-[var(--radius-md)] bg-brand-soft px-3 py-1.5 text-xs font-medium text-brand">
                      Soft Accent
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-end gap-2">
                {isDirty && savedThemeSnapshot && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setThemeForm(savedThemeSnapshot);
                      applyTenantThemeToDocument(savedThemeSnapshot);
                      setIsDirty(false);
                    }}
                  >
                    Discard
                  </Button>
                )}
                <Button type="submit" loading={saving}>
                  Save Theme
                </Button>
              </div>
            </Card>
          </div>
        </form>
      )}

      {/* BRANDING & LOGO TAB */}
      {activeTab === 'branding' && (
        <form onSubmit={saveBranding} className="max-w-3xl space-y-6">
          <Card>
            <h2 className="text-base font-semibold text-ink mb-4">Identity & Logos</h2>
            <div className="space-y-4">
              <FormField label="Academy Display Name">
                <Input
                  value={branding.displayName || ''}
                  onChange={(e) => {
                    setBranding({ ...branding, displayName: e.target.value });
                    setIsDirty(true);
                  }}
                />
              </FormField>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-[var(--radius-md)] border border-border-hairline p-4 space-y-3">
                  <p className="text-xs font-semibold text-ink">Light Background Logo</p>
                  {branding.logoLightData ? (
                    <img
                      src={branding.logoLightData}
                      alt="Light theme logo preview"
                      className="h-16 w-auto max-w-full rounded border border-border-hairline bg-surface p-1 object-contain"
                    />
                  ) : (
                    <p className="text-xs text-ink-muted">No light logo uploaded</p>
                  )}
                  <div className="flex items-center gap-2">
                    <Input
                      type="file"
                      accept="image/png,image/jpeg,image/svg+xml,image/webp"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleLogoUpload('logoLightData', f);
                      }}
                    />
                    {branding.logoLightData && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Remove light logo"
                        onClick={() => {
                          setBranding({ ...branding, logoLightData: null });
                          setIsDirty(true);
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-danger" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="rounded-[var(--radius-md)] border border-border-hairline p-4 space-y-3">
                  <p className="text-xs font-semibold text-ink">Dark Sidebar Logo (Optional)</p>
                  {branding.logoDarkData ? (
                    <img
                      src={branding.logoDarkData}
                      alt="Dark theme logo preview"
                      className="h-16 w-auto max-w-full rounded border border-border-hairline bg-sidebar p-1 object-contain"
                    />
                  ) : (
                    <p className="text-xs text-ink-muted">No dark logo uploaded</p>
                  )}
                  <div className="flex items-center gap-2">
                    <Input
                      type="file"
                      accept="image/png,image/jpeg,image/svg+xml,image/webp"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleLogoUpload('logoDarkData', f);
                      }}
                    />
                    {branding.logoDarkData && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Remove dark logo"
                        onClick={() => {
                          setBranding({ ...branding, logoDarkData: null });
                          setIsDirty(true);
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-danger" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Logo Fit Mode">
                  <Select
                    value={branding.logoFit || 'contain'}
                    onChange={(e) => {
                      setBranding({ ...branding, logoFit: e.target.value });
                      setIsDirty(true);
                    }}
                  >
                    <option value="contain">Contain (Preserve aspect ratio)</option>
                    <option value="cover">Cover (Fill square badge)</option>
                  </Select>
                </FormField>
                <FormField label="Portal Tagline">
                  <Input
                    value={branding.loginTagline || ''}
                    onChange={(e) => {
                      setBranding({ ...branding, loginTagline: e.target.value });
                      setIsDirty(true);
                    }}
                  />
                </FormField>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" loading={saving}>
                  Save Branding
                </Button>
              </div>
            </div>
          </Card>
        </form>
      )}

      {/* ACADEMY PROFILE TAB */}
      {activeTab === 'profile' && (
        <form onSubmit={saveProfile} className="max-w-3xl">
          <Card>
            <h2 className="text-base font-semibold text-ink mb-4">Academy Profile</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Academy Name" required>
                <Input
                  value={profile.name || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, name: e.target.value });
                    setIsDirty(true);
                  }}
                />
              </FormField>
              <FormField label="Short Name">
                <Input
                  value={profile.shortName || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, shortName: e.target.value });
                    setIsDirty(true);
                  }}
                />
              </FormField>
              <FormField label="Contact Email">
                <Input
                  type="email"
                  value={profile.email || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, email: e.target.value });
                    setIsDirty(true);
                  }}
                />
              </FormField>
              <FormField label="Phone">
                <Input
                  value={profile.phone || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, phone: e.target.value });
                    setIsDirty(true);
                  }}
                />
              </FormField>
              <FormField label="Currency">
                <Select
                  value={profile.currency || 'USD'}
                  onChange={(e) => {
                    setProfile({ ...profile, currency: e.target.value });
                    setIsDirty(true);
                  }}
                >
                  <option value="USD">USD ($)</option>
                  <option value="GBP">GBP (£)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="AED">AED</option>
                  <option value="PKR">PKR</option>
                  <option value="SAR">SAR</option>
                </Select>
              </FormField>
              <FormField label="Timezone">
                <Input
                  value={profile.timezone || 'UTC'}
                  onChange={(e) => {
                    setProfile({ ...profile, timezone: e.target.value });
                    setIsDirty(true);
                  }}
                />
              </FormField>
              <div className="sm:col-span-2">
                <FormField label="Address">
                  <Input
                    value={profile.address || ''}
                    onChange={(e) => {
                      setProfile({ ...profile, address: e.target.value });
                      setIsDirty(true);
                    }}
                  />
                </FormField>
              </div>
              <div className="sm:col-span-2">
                <FormField label="About Academy">
                  <Textarea
                    value={profile.aboutText || ''}
                    onChange={(e) => {
                      setProfile({ ...profile, aboutText: e.target.value });
                      setIsDirty(true);
                    }}
                  />
                </FormField>
              </div>
            </div>
            <div className="flex justify-end mt-5">
              <Button type="submit" loading={saving}>
                Save Profile
              </Button>
            </div>
          </Card>
        </form>
      )}

      {/* CONFIGURATION TAB */}
      {activeTab === 'config' && (
        <form onSubmit={saveConfig} className="max-w-3xl">
          <Card>
            <h2 className="text-base font-semibold text-ink mb-4">Operational Defaults</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Student ID Prefix">
                <Input
                  value={config.studentIdPrefix || 'STU'}
                  onChange={(e) => {
                    setConfig({ ...config, studentIdPrefix: e.target.value.toUpperCase() });
                    setIsDirty(true);
                  }}
                />
              </FormField>
              <FormField label="Receipt Number Prefix">
                <Input
                  value={config.receiptPrefix || 'RCPT'}
                  onChange={(e) => {
                    setConfig({ ...config, receiptPrefix: e.target.value.toUpperCase() });
                    setIsDirty(true);
                  }}
                />
              </FormField>
              <FormField label="Batch Prefix">
                <Input
                  value={config.batchPrefix || 'BATCH'}
                  onChange={(e) => {
                    setConfig({ ...config, batchPrefix: e.target.value.toUpperCase() });
                    setIsDirty(true);
                  }}
                />
              </FormField>
              <FormField label="Default Fee Frequency">
                <Select
                  value={config.defaultFeeFrequency || 'monthly'}
                  onChange={(e) => {
                    setConfig({ ...config, defaultFeeFrequency: e.target.value });
                    setIsDirty(true);
                  }}
                >
                  <option value="monthly">Monthly</option>
                  <option value="one_time">One-time</option>
                  <option value="per_course">Per Course</option>
                  <option value="custom">Custom</option>
                </Select>
              </FormField>
            </div>
            <div className="flex justify-end mt-5">
              <Button type="submit" loading={saving}>
                Save Configuration
              </Button>
            </div>
          </Card>
        </form>
      )}

      {/* USERS & PERMISSIONS TAB */}
      {activeTab === 'staff' && (
        <Card>
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-ink">Academy Administrators & Staff</h2>
              <p className="text-xs text-ink-muted">Manage authorized staff accounts and role presets for this academy.</p>
            </div>
            <Button size="sm" onClick={() => setStaffModal(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Staff
            </Button>
          </div>
          <div className="divide-y divide-border-hairline">
            {staff.map((member) => (
              <div key={member.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-ink">{member.fullName}</p>
                  <p className="text-xs text-ink-muted">
                    @{member.username || 'pending'} · {member.email} · <span className="capitalize">{member.role}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={member.membershipStatus} />
                  {member.role !== 'owner' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        const nextStatus = member.membershipStatus === 'active' ? 'disabled' : 'active';
                        await api.patch(`/api/settings/staff/${member.id}`, { status: nextStatus });
                        loadAll();
                      }}
                    >
                      {member.membershipStatus === 'active' ? 'Disable' : 'Enable'}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* WEBSITE INTEGRATION TAB */}
      {activeTab === 'integrations' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-base font-semibold text-ink">Website Admissions API</h2>
              <StatusBadge
                status={integrations.credentials.some((c) => c.isActive) ? 'active' : 'inactive'}
                label={integrations.credentials.some((c) => c.isActive) ? 'API Key Active' : 'Integration not connected'}
              />
            </div>
            <p className="text-xs text-ink-muted mb-4">
              Generate a tenant-scoped API key to receive admission inquiries from your academy website or WordPress form at{' '}
              <code className="font-mono text-ink">POST /api/v1/integrations/admissions</code> using header{' '}
              <code className="font-mono text-ink">x-academy-api-key</code>.
            </p>

            <div className="flex gap-2 mb-4">
              <Input value={keyLabel} onChange={(e) => setKeyLabel(e.target.value)} placeholder="Key label" />
              <Button
                onClick={async () => {
                  const res = await api.post<{ apiKeyOnce: string }>('/api/settings/integrations/keys', {
                    label: keyLabel,
                    sourceName: 'website',
                  });
                  setCreatedApiKey(res.apiKeyOnce);
                  loadAll();
                }}
              >
                Create Key
              </Button>
            </div>

            {createdApiKey && (
              <div className="mb-4 rounded-[var(--radius-md)] border border-warning/40 bg-warning-soft p-3 text-xs space-y-1">
                <p className="font-semibold text-warning">Copy your API key now — it will not be shown again:</p>
                <p className="font-mono text-ink break-all">{createdApiKey}</p>
              </div>
            )}

            <div className="divide-y divide-border-hairline text-xs">
              {integrations.credentials.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-ink">{c.label}</p>
                    <p className="font-mono text-ink-muted">{c.keyPrefix}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={c.isActive ? 'active' : 'revoked'} />
                    {c.isActive && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={async () => {
                          await api.post(`/api/settings/integrations/keys/${c.id}/revoke`);
                          loadAll();
                        }}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-ink mb-3">Integration Activity Log</h2>
            {integrations.events.length === 0 ? (
              <p className="text-xs text-ink-muted">No webhook events received yet.</p>
            ) : (
              <div className="divide-y divide-border-hairline text-xs">
                {integrations.events.map((ev) => (
                  <div key={ev.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-ink">{ev.payload_summary}</p>
                      <p className="text-ink-muted">{ev.source} · {ev.created_at.slice(0, 16)}</p>
                    </div>
                    <StatusBadge status={ev.status} />
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* AUDIT & BACKUP TAB */}
      {activeTab === 'audit' && (
        <div className="space-y-6">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">Academy Data Export & Backup</h2>
                <p className="text-xs text-ink-muted">
                  Export a full structured JSON snapshot of your academy&apos;s students, admissions, courses, and financial records.
                </p>
              </div>
              <Button
                variant="secondary"
                onClick={async () => {
                  const data = await api.get<any>('/api/settings/export-json');
                  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${profile.slug || 'academy'}-backup-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export Full Backup (JSON)
              </Button>
            </div>
          </Card>

          <Card padding="p-0">
            <div className="px-5 py-4 border-b border-border-hairline">
              <h2 className="text-base font-semibold text-ink">Read-Only Activity History</h2>
              <p className="text-xs text-ink-muted">Permanent change log for students, admissions, fees, payments, attendance, and settings.</p>
            </div>
            <div className="divide-y divide-border-hairline">
              {auditLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-semibold text-ink">{log.actorName}</span>{' '}
                    <span className="text-ink-secondary">executed</span>{' '}
                    <span className="font-mono text-brand">{log.action}</span>{' '}
                    <span className="text-ink-muted">({log.recordType})</span>
                  </div>
                  <span className="text-ink-muted tabular-nums">{log.createdAt.slice(0, 19).replace('T', ' ')}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* Add Staff Modal */}
      <Modal open={staffModal} onClose={() => setStaffModal(false)} title="Add Staff Member">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.post('/api/settings/staff', newStaff);
              setStaffModal(false);
              setNewStaff({ fullName: '', email: '', username: '', password: '', role: 'staff' });
              pushToast({ title: 'Staff Account Created', variant: 'success' });
              loadAll();
            } catch (err) {
              pushToast({ title: 'Error', message: err instanceof ApiError ? err.message : 'Failed', variant: 'error' });
            }
          }}
          className="space-y-4"
        >
          <FormField label="Full Name" required>
            <Input value={newStaff.fullName} onChange={(e) => setNewStaff({ ...newStaff, fullName: e.target.value })} />
          </FormField>
          <FormField label="Email" required>
            <Input type="email" value={newStaff.email} onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })} />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Username" required>
              <Input value={newStaff.username} onChange={(e) => setNewStaff({ ...newStaff, username: e.target.value })} />
            </FormField>
            <FormField label="Role">
              <Select value={newStaff.role} onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}>
                <option value="staff">Staff (Restricted)</option>
                <option value="admin">Academy Admin</option>
              </Select>
            </FormField>
          </div>
          <FormField label="Initial Password (min 8 chars)" required>
            <Input type="password" value={newStaff.password} onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setStaffModal(false)}>Cancel</Button>
            <Button type="submit">Create Staff Account</Button>
          </div>
        </form>
      </Modal>

      {/* Unsaved Changes Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingTab)}
        onClose={() => setPendingTab(null)}
        onConfirm={() => {
          if (savedThemeSnapshot) {
            setThemeForm(savedThemeSnapshot);
            applyTenantThemeToDocument(savedThemeSnapshot);
          }
          setIsDirty(false);
          if (pendingTab) setActiveTab(pendingTab);
          setPendingTab(null);
        }}
        title="Unsaved Changes"
        message="Your changes have not been saved. Do you want to discard them?"
        confirmLabel="Discard Changes"
        cancelLabel="Stay & Save"
      />
    </div>
  );
}
