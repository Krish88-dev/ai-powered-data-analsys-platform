import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AUTH_UPDATED_EVENT, apiClient } from '../lib/api';
import type { AuthSessionResponse, AuthUser } from '../types/api';

const AUTH_STORAGE_KEY = 'datalens-auth-session';

interface StoredSession {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, fullName: string, password: string) => Promise<void>;
  refreshTokens: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function readStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<StoredSession | null>(readStoredSession);

  const persistSession = (data: AuthSessionResponse | null) => {
    if (!data) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      setSession(null);
      return;
    }
    const next: StoredSession = {
      user: data.user,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    };
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(next));
    setSession(next);
  };

  useEffect(() => {
    const handleAuthUpdated = (event: Event) => {
      const detail = (event as CustomEvent<AuthSessionResponse | null>).detail;
      if (!detail) {
        setSession(null);
      } else {
        setSession({
          user: detail.user,
          accessToken: detail.accessToken,
          refreshToken: detail.refreshToken,
        });
      }
    };
    window.addEventListener(AUTH_UPDATED_EVENT, handleAuthUpdated);
    return () => window.removeEventListener(AUTH_UPDATED_EVENT, handleAuthUpdated);
  }, []);

  useEffect(() => {
    if (!session?.accessToken) return;
    apiClient.getMe().catch(() => {
      // Session refresh/clear is handled automatically in api.ts
    });
  }, [session?.accessToken]);

  const login = async (email: string, password: string) => {
    const res = await apiClient.login({ email, password });
    persistSession(res.data);
  };

  const register = async (email: string, fullName: string, password: string) => {
    const res = await apiClient.register({ email, fullName, password });
    persistSession(res.data);
  };

  const refreshTokens = async () => {
    if (!session?.refreshToken) return;
    const res = await apiClient.refreshAuth(session.refreshToken);
    persistSession(res.data);
  };

  const logout = async () => {
    try {
      await apiClient.logout(session?.refreshToken);
    } finally {
      persistSession(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user: session?.user ?? null,
        isAuthenticated: Boolean(session?.accessToken),
        login,
        register,
        refreshTokens,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

