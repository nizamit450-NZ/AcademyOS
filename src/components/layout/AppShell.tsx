import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronsUpDown,
  CreditCard,
  GraduationCap,
  Layers,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Receipt,
  Search,
  Settings,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import type { NavSection } from '../../types/domain';
import { useTimeGreeting } from '../../utils/greeting';

interface NavItemDef {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'core' | 'operations';
}

const NAV_ITEMS: NavItemDef[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'core' },
  { id: 'admissions', label: 'Admissions', icon: UserPlus, group: 'core' },
  { id: 'students', label: 'Students', icon: GraduationCap, group: 'core' },
  { id: 'teachers', label: 'Teachers', icon: Users, group: 'core' },
  { id: 'courses', label: 'Courses', icon: BookOpen, group: 'core' },
  { id: 'batches', label: 'Classes & Batches', icon: Layers, group: 'core' },
  { id: 'attendance', label: 'Attendance', icon: CheckSquare, group: 'operations' },
  { id: 'fees', label: 'Fees & Payments', icon: CreditCard, group: 'operations' },
  { id: 'expenses', label: 'Expenses', icon: Receipt, group: 'operations' },
  { id: 'timetable', label: 'Timetable', icon: CalendarDays, group: 'operations' },
  { id: 'notices', label: 'Notices', icon: Megaphone, group: 'operations' },
  { id: 'reports', label: 'Reports', icon: BarChart3, group: 'operations' },
  { id: 'settings', label: 'Settings', icon: Settings, group: 'operations' },
];

interface SearchResults {
  students: Array<{ id: string; student_code: string; full_name: string; primary_phone: string }>;
  admissions: Array<{ id: string; application_code: string; applicant_name: string; status: string }>;
  teachers: Array<{ id: string; teacher_code: string; full_name: string }>;
  courses: Array<{ id: string; code: string; name: string }>;
  batches: Array<{ id: string; name: string }>;
}

interface TenantNotif {
  id: string;
  type: string;
  title: string;
  message: string;
  linkPath: string;
  isRead: boolean;
  createdAt: string;
}

export function AppShell({
  activeNav,
  onNavigate,
  children,
}: {
  activeNav: NavSection;
  onNavigate: (nav: NavSection) => void;
  children: React.ReactNode;
}) {
  const { user, tenant, branding, theme, membership, logout } = useAuth();
  const { greeting, formattedDate } = useTimeGreeting();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  const [notifications, setNotifications] = useState<TenantNotif[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const [sidebarProfileOpen, setSidebarProfileOpen] = useState(false);
  const sidebarProfileRef = useRef<HTMLDivElement>(null);

  const [mobileProfileOpen, setMobileProfileOpen] = useState(false);
  const mobileProfileRef = useRef<HTMLDivElement>(null);

  const fetchNotifications = () => {
    api
      .get<TenantNotif[]>('/api/notifications')
      .then(setNotifications)
      .catch(() => {});
  };

  useEffect(() => {
    fetchNotifications();
  }, [activeNav]);

  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .get<SearchResults>(`/api/search?q=${encodeURIComponent(searchQuery.trim())}`)
        .then((res) => {
          setSearchResults(res);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setSearchOpen(false);
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (sidebarProfileRef.current && !sidebarProfileRef.current.contains(e.target as Node)) setSidebarProfileOpen(false);
      if (mobileProfileRef.current && !mobileProfileRef.current.contains(e.target as Node)) setMobileProfileOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
        setSidebarProfileOpen(false);
        setMobileProfileOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const displayName = branding?.displayName || tenant?.name || 'AcademyOS';
  const activeLogo =
    theme?.colorMode === 'dark' || theme?.sidebarStyle === 'dark'
      ? branding?.logoDarkData || branding?.logoLightData
      : branding?.logoLightData || branding?.logoDarkData;

  const initials = displayName
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  const userInitials = (user?.fullName || 'A')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  const coreNavItems = NAV_ITEMS.filter((n) => n.group === 'core');
  const opsNavItems = NAV_ITEMS.filter((n) => n.group === 'operations');
  const activeItemLabel = NAV_ITEMS.find((n) => n.id === activeNav)?.label || 'Dashboard';

  const renderNavButton = (item: NavItemDef, isMobile: boolean) => {
    const Icon = item.icon;
    const active = activeNav === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          onNavigate(item.id);
          setMobileOpen(false);
        }}
        aria-current={active ? 'page' : undefined}
        title={collapsed && !isMobile ? item.label : undefined}
        className={`relative flex w-full items-center gap-3 rounded-[var(--radius-lg)] px-3 py-2 text-sm font-medium border transition-colors duration-150 whitespace-nowrap ${
          collapsed && !isMobile ? 'justify-center px-2' : ''
        } ${
          active
            ? 'bg-sidebar-active-bg text-sidebar-active-fg border-sidebar-border shadow-[var(--shadow-xs)]'
            : 'border-transparent text-sidebar-muted hover:bg-surface/60 hover:text-sidebar-fg'
        }`}
      >
        <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-brand' : ''}`} aria-hidden="true" />
        {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
      </button>
    );
  };

  const renderSidebar = (isMobile = false) => (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-fg border-r border-sidebar-border">
      {/* Brand Header + Inline Collapse Toggle */}
      <div className="flex h-[var(--topbar-height)] items-center justify-between gap-2 px-3.5 border-b border-sidebar-border/80">
        <div className={`flex items-center gap-2.5 min-w-0 ${collapsed && !isMobile ? 'mx-auto' : ''}`}>
          {activeLogo ? (
            <img
              src={activeLogo}
              alt={`${displayName} logo`}
              referrerPolicy="no-referrer"
              className={`h-8 w-8 shrink-0 rounded-[var(--radius-md)] border border-sidebar-border bg-surface ${
                branding?.logoFit === 'cover' ? 'object-cover' : 'object-contain p-0.5'
              }`}
            />
          ) : (
            <img
              src="/logo.png"
              alt={`${displayName} logo`}
              className="h-8 w-8 shrink-0 rounded-[var(--radius-md)] object-contain bg-black p-0.5"
            />
          )}
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <p className="text-sm font-semibold tracking-tight truncate">{displayName}</p>
            </div>
          )}
        </div>

        {!isMobile && !collapsed && (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label="Collapse sidebar"
            className="hidden lg:inline-flex rounded-[var(--radius-md)] p-1.5 text-sidebar-muted hover:bg-surface/70 hover:text-sidebar-fg transition-colors duration-150 shrink-0"
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation drawer"
            className="rounded-[var(--radius-md)] p-1.5 text-sidebar-muted hover:text-sidebar-fg"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {!isMobile && collapsed && (
        <div className="hidden lg:flex justify-center pt-2.5">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-label="Expand sidebar"
            className="rounded-[var(--radius-md)] p-1.5 text-sidebar-muted hover:bg-surface/70 hover:text-sidebar-fg transition-colors duration-150"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Grouped Navigation */}
      <nav aria-label="Academy Navigation" className="flex-1 overflow-y-auto px-3 py-3">
        <div className="space-y-1">{coreNavItems.map((item) => renderNavButton(item, isMobile))}</div>
        <div className="my-3 border-t border-sidebar-border" />
        <div className="space-y-1">{opsNavItems.map((item) => renderNavButton(item, isMobile))}</div>
      </nav>

      {/* Pinned Bottom User Profile Card */}
      <div ref={sidebarProfileRef} className="relative border-t border-sidebar-border p-3">
        {sidebarProfileOpen && (
          <div className="absolute bottom-full left-3 right-3 mb-2 rounded-[var(--radius-lg)] border border-border-hairline bg-surface p-2 shadow-[var(--shadow-popover)] z-40">
            <div className="px-2.5 py-2 border-b border-border-hairline mb-1">
              <p className="text-xs font-semibold text-ink truncate">{user?.fullName}</p>
              <p className="text-[11px] text-ink-muted truncate">{user?.email}</p>
              <p className="text-[11px] text-ink-muted font-mono truncate mt-0.5">
                {tenant?.slug}.theonesolutions.app
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSidebarProfileOpen(false);
                onNavigate('settings');
                setMobileOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors duration-150"
            >
              <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Branding & Settings
            </button>
            <button
              type="button"
              onClick={logout}
              className="flex w-full items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-xs font-medium text-danger hover:bg-danger-soft transition-colors duration-150"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Sign out
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setSidebarProfileOpen((v) => !v)}
          aria-expanded={sidebarProfileOpen}
          aria-label="Open account menu"
          className={`flex w-full items-center gap-2.5 rounded-[var(--radius-lg)] p-1.5 text-left hover:bg-surface/70 transition-colors duration-150 ${
            collapsed && !isMobile ? 'justify-center' : ''
          }`}
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand text-xs font-semibold border border-border-hairline">
            {userInitials}
          </div>
          {(!collapsed || isMobile) && (
            <>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-sidebar-fg truncate">{user?.fullName}</p>
                <p className="text-[11px] text-sidebar-muted truncate">{user?.email || membership?.role}</p>
              </div>
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-sidebar-muted" aria-hidden="true" />
            </>
          )}
        </button>
      </div>
    </div>
  );

  const hasSearchHits =
    searchResults &&
    (searchResults.students.length > 0 ||
      searchResults.admissions.length > 0 ||
      searchResults.teachers.length > 0 ||
      searchResults.courses.length > 0 ||
      searchResults.batches.length > 0);

  return (
    <div className="min-h-screen flex bg-canvas text-ink">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-150 ${
          collapsed ? 'w-[var(--sidebar-collapsed-width)]' : 'w-[var(--sidebar-width)]'
        }`}
      >
        <div className="sticky top-0 h-screen">{renderSidebar(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-ink/40" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-64 max-w-[82vw] h-full">{renderSidebar(true)}</div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Studio Top Header */}
        <header className="sticky top-0 z-20 h-[var(--topbar-height)] border-b border-border-hairline bg-surface/95 backdrop-blur-xs px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 sm:gap-5 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-[var(--radius-md)] p-2 text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors duration-150 shrink-0"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            {activeNav === 'dashboard' ? (
              <h1
                className="hidden md:block text-lg lg:text-xl font-semibold tracking-tight text-ink truncate max-w-[320px] shrink-0"
                title={`${greeting}, ${user?.fullName || 'Welcome'}!`}
              >
                {greeting}, {user?.fullName || 'Welcome'}!
              </h1>
            ) : (
              <span className="hidden md:block text-sm font-semibold text-ink whitespace-nowrap shrink-0">
                {activeItemLabel}
              </span>
            )}

            {/* Inline Global Search */}
            <div ref={searchRef} className="relative flex-1 max-w-sm">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3 h-4 w-4 text-ink-muted" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onFocus={() => {
                    if (searchResults) setSearchOpen(true);
                  }}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search…"
                  aria-label="Global academy search"
                  className="w-full h-9 rounded-[var(--radius-lg)] border border-transparent bg-surface-subtle/70 pl-9 pr-3 text-xs sm:text-sm text-ink placeholder:text-ink-muted focus:border-border-hairline focus:bg-surface focus:outline-none transition-colors duration-150"
                />
              </div>

              {searchOpen && searchResults && (
                <div className="absolute left-0 right-0 mt-1.5 rounded-[var(--radius-lg)] border border-border-hairline bg-surface shadow-[var(--shadow-popover)] z-40 max-h-96 overflow-y-auto p-2">
                  {!hasSearchHits ? (
                    <p className="px-3 py-4 text-xs text-ink-muted text-center">No matching records in {displayName}.</p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {searchResults.students.length > 0 && (
                        <div>
                          <p className="px-2 py-1 font-semibold text-ink-muted">Students</p>
                          {searchResults.students.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                onNavigate('students');
                              }}
                              className="flex w-full items-center justify-between rounded-[var(--radius-sm)] px-2 py-1.5 hover:bg-surface-subtle text-left"
                            >
                              <span className="font-medium text-ink">{s.full_name}</span>
                              <span className="font-mono text-ink-muted">{s.student_code}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.admissions.length > 0 && (
                        <div>
                          <p className="px-2 py-1 font-semibold text-ink-muted">Admissions</p>
                          {searchResults.admissions.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                onNavigate('admissions');
                              }}
                              className="flex w-full items-center justify-between rounded-[var(--radius-sm)] px-2 py-1.5 hover:bg-surface-subtle text-left"
                            >
                              <span className="font-medium text-ink">{a.applicant_name}</span>
                              <span className="font-mono text-ink-muted">{a.application_code}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.teachers.length > 0 && (
                        <div>
                          <p className="px-2 py-1 font-semibold text-ink-muted">Teachers</p>
                          {searchResults.teachers.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                onNavigate('teachers');
                              }}
                              className="flex w-full items-center justify-between rounded-[var(--radius-sm)] px-2 py-1.5 hover:bg-surface-subtle text-left"
                            >
                              <span className="font-medium text-ink">{t.full_name}</span>
                              <span className="font-mono text-ink-muted">{t.teacher_code}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.courses.length > 0 && (
                        <div>
                          <p className="px-2 py-1 font-semibold text-ink-muted">Courses</p>
                          {searchResults.courses.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                onNavigate('courses');
                              }}
                              className="flex w-full items-center justify-between rounded-[var(--radius-sm)] px-2 py-1.5 hover:bg-surface-subtle text-left"
                            >
                              <span className="font-medium text-ink">{c.name}</span>
                              <span className="font-mono text-ink-muted">{c.code}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.batches.length > 0 && (
                        <div>
                          <p className="px-2 py-1 font-semibold text-ink-muted">Batches</p>
                          {searchResults.batches.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                onNavigate('batches');
                              }}
                              className="flex w-full items-center justify-between rounded-[var(--radius-sm)] px-2 py-1.5 hover:bg-surface-subtle text-left"
                            >
                              <span className="font-medium text-ink">{b.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Controls: Notification Bell, Schedule Date Link, Primary CTA */}
          <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0">
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-lg)] px-2.5 text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors duration-150 whitespace-nowrap"
              >
                <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="text-xs font-semibold text-ink tabular-nums">+{unreadCount}</span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-[var(--radius-lg)] border border-border-hairline bg-surface shadow-[var(--shadow-popover)] z-40">
                  <div className="flex items-center justify-between border-b border-border-hairline px-4 py-3">
                    <span className="text-xs font-semibold text-ink">Academy Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.post('/api/notifications/mark-read', {});
                          fetchNotifications();
                        }}
                        className="text-xs font-medium text-brand hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-border-hairline">
                    {notifications.length === 0 ? (
                      <p className="p-4 text-xs text-ink-muted">You are all caught up.</p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            if (n.linkPath.includes('admissions')) onNavigate('admissions');
                            else if (n.linkPath.includes('fees')) onNavigate('fees');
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

            <button
              type="button"
              onClick={() => onNavigate('timetable')}
              className="hidden xl:inline-flex items-center gap-1.5 rounded-[var(--radius-lg)] px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              <CalendarDays className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <span className="tabular-nums">{formattedDate}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('admissions')}
              className="inline-flex h-9 items-center gap-2 rounded-[var(--radius-xl)] bg-ink px-4 text-xs font-semibold text-canvas hover:opacity-90 transition-opacity duration-150 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>New Admission</span>
            </button>

            {/* Mobile Profile Shortcut */}
            <div ref={mobileProfileRef} className="relative lg:hidden">
              <button
                type="button"
                onClick={() => setMobileProfileOpen((v) => !v)}
                aria-label="Account menu"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-soft text-brand text-xs font-semibold border border-border-hairline"
              >
                {userInitials}
              </button>
              {mobileProfileOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-[var(--radius-lg)] border border-border-hairline bg-surface p-2 shadow-[var(--shadow-popover)] z-40">
                  <div className="px-2.5 py-2 border-b border-border-hairline mb-1">
                    <p className="text-xs font-semibold text-ink truncate">{user?.fullName}</p>
                    <p className="text-[11px] text-ink-muted truncate">{user?.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileProfileOpen(false);
                      onNavigate('settings');
                    }}
                    className="flex w-full items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-xs font-medium text-ink-secondary hover:bg-surface-subtle"
                  >
                    <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                    Settings
                  </button>
                  <button
                    type="button"
                    onClick={logout}
                    className="flex w-full items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-xs font-medium text-danger hover:bg-danger-soft"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
