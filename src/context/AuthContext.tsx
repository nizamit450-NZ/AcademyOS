import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { googleLogout } from '../lib/googleAuth';
import { api, setAppSessionToken } from '../services/api';
import type {
  AuthSessionResponse,
  TenantBranding,
  TenantInfo,
  TenantPermissions,
  TenantRole,
  TenantSettings,
  TenantThemeSettings,
} from '../types/domain';
import { applyTenantThemeToDocument, resetDocumentThemeToPlatformDefault } from '../utils/theme';

interface AuthContextValue {
  loading: boolean;
  authenticated: boolean;
  user: AuthSessionResponse['user'] | null;
  tenant: TenantInfo | null;
  branding: TenantBranding | null;
  theme: TenantThemeSettings | null;
  settings: TenantSettings | null;
  membership: { role: TenantRole; permissions: TenantPermissions } | null;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  updateLocalBundle: (bundle: {
    tenant?: TenantInfo | null;
    branding?: TenantBranding | null;
    theme?: TenantThemeSettings | null;
    settings?: TenantSettings | null;
  }) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<AuthSessionResponse>({ authenticated: false });

  const refreshSession = useCallback(async () => {
    try {
      const res = await api.get<AuthSessionResponse>('/api/auth/me');
      setSession(res);
      if (!res.authenticated) {
        setAppSessionToken(null);
      }
      if (res.authenticated && res.theme) {
        applyTenantThemeToDocument(res.theme);
      } else {
        resetDocumentThemeToPlatformDefault();
      }
    } catch {
      setAppSessionToken(null);
      setSession({ authenticated: false });
      resetDocumentThemeToPlatformDefault();
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const logout = useCallback(async () => {
    await Promise.allSettled([api.post('/api/auth/logout'), googleLogout()]);
    setAppSessionToken(null);
    setSession({ authenticated: false });
    resetDocumentThemeToPlatformDefault();
  }, []);

  const updateLocalBundle = useCallback(
    (bundle: {
      tenant?: TenantInfo | null;
      branding?: TenantBranding | null;
      theme?: TenantThemeSettings | null;
      settings?: TenantSettings | null;
    }) => {
      setSession((prev) => ({
        ...prev,
        tenant: bundle.tenant !== undefined ? bundle.tenant : prev.tenant,
        branding: bundle.branding !== undefined ? bundle.branding : prev.branding,
        theme: bundle.theme !== undefined ? bundle.theme : prev.theme,
        settings: bundle.settings !== undefined ? bundle.settings : prev.settings,
      }));
      if (bundle.theme) {
        applyTenantThemeToDocument(bundle.theme);
      }
    },
    []
  );

  return (
    <AuthContext.Provider
      value={{
        loading,
        authenticated: session.authenticated,
        user: session.user || null,
        tenant: session.tenant || null,
        branding: session.branding || null,
        theme: session.theme || null,
        settings: session.settings || null,
        membership: session.membership || null,
        refreshSession,
        logout,
        updateLocalBundle,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
