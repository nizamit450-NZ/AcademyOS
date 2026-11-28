import React, { useEffect, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastProvider } from './components/ui/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { BatchesPage, CoursesPage, TeachersPage } from './pages/academy/AcademicModulesPages';
import { AdmissionsPage } from './pages/academy/AdmissionsPage';
import { DashboardPage } from './pages/academy/DashboardPage';
import {
  AttendancePage,
  ExpensesPage,
  FeesPaymentsPage,
  NoticesPage,
  TimetablePage,
} from './pages/academy/OperationsPages';
import { ReportsPage } from './pages/academy/ReportsPage';
import { SettingsPage } from './pages/academy/SettingsPage';
import { StudentsPage } from './pages/academy/StudentsPage';
import { InviteAcceptPage } from './pages/InviteAcceptPage';
import { LoginPage } from './pages/LoginPage';
import { SuperAdminPortal } from './pages/superadmin/SuperAdminPortal';
import type { NavSection } from './types/domain';

function parseInviteTokenFromLocation(): string | null {
  const url = new URL(window.location.href);
  if (url.pathname === '/invite') {
    return url.searchParams.get('token');
  }
  return null;
}

function parseResetTokenFromLocation(): string | null {
  const url = new URL(window.location.href);
  if (url.pathname === '/reset-password') {
    return url.searchParams.get('token');
  }
  return null;
}

function AppRouter() {
  const { loading, authenticated, user } = useAuth();
  const [inviteToken, setInviteToken] = useState<string | null>(() => parseInviteTokenFromLocation());
  const [resetToken, setResetToken] = useState<string | null>(() => parseResetTokenFromLocation());
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');

  useEffect(() => {
    const onPopState = () => {
      setInviteToken(parseInviteTokenFromLocation());
      setResetToken(parseResetTokenFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  if (inviteToken) {
    return (
      <InviteAcceptPage
        token={inviteToken}
        onNavigateLogin={() => {
          window.history.pushState({}, '', '/');
          setInviteToken(null);
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 rounded-[var(--radius-md)] bg-brand animate-pulse" />
          <p className="text-xs font-medium text-ink-muted">Loading AcademyOS…</p>
        </div>
      </div>
    );
  }

  if (resetToken || !authenticated || !user) {
    return <LoginPage resetToken={resetToken} />;
  }

  if (user.platformRole === 'super_admin') {
    return (
      <SuperAdminPortal
        onOpenInviteLink={(fullUrl) => {
          try {
            const parsed = new URL(fullUrl);
            const tok = parsed.searchParams.get('token');
            if (tok) {
              window.history.pushState({}, '', `/invite?token=${encodeURIComponent(tok)}`);
              setInviteToken(tok);
            }
          } catch {
            // ignore invalid URL
          }
        }}
      />
    );
  }

  const renderAcademyPage = () => {
    switch (activeNav) {
      case 'dashboard':
        return <DashboardPage onNavigate={setActiveNav} />;
      case 'admissions':
        return <AdmissionsPage />;
      case 'students':
        return <StudentsPage />;
      case 'teachers':
        return <TeachersPage />;
      case 'courses':
        return <CoursesPage />;
      case 'batches':
        return <BatchesPage />;
      case 'attendance':
        return <AttendancePage />;
      case 'fees':
        return <FeesPaymentsPage />;
      case 'expenses':
        return <ExpensesPage />;
      case 'timetable':
        return <TimetablePage />;
      case 'notices':
        return <NoticesPage />;
      case 'reports':
        return <ReportsPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage onNavigate={setActiveNav} />;
    }
  };

  return (
    <AppShell activeNav={activeNav} onNavigate={setActiveNav}>
      {renderAcademyPage()}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <AppRouter />
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
