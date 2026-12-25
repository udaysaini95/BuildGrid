"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { API_URL, parseApiResponse } from "@/lib/api";

export interface AuthUser {
  id: string;
  email: string;
  role: "CANDIDATE" | "ADMIN";
  profile: {
    displayName: string;
    handle: string;
    avatarUrl: string | null;
  };
}

interface AuthSessionPayload {
  accessToken: string;
  user: AuthUser;
}

interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  isLoading: boolean;
  setSession: (payload: AuthSessionPayload | null) => void;
  refreshSession: () => Promise<string | null>;
  logout: () => Promise<void>;
  apiFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const tokenRef = useRef<string | null>(null);
  const refreshInFlightRef = useRef<Promise<string | null> | null>(null);

  const setSession = useCallback((payload: AuthSessionPayload | null) => {
    tokenRef.current = payload?.accessToken ?? null;
    setAccessToken(payload?.accessToken ?? null);
    setUser(payload?.user ?? null);
  }, []);

  const refreshSession = useCallback(async (): Promise<string | null> => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const promise = (async () => {
      try {
        const res = await fetch(`${API_URL}/api/auth/refresh`, {
          method: "POST",
          credentials: "include",
        });
        if (!res.ok) {
          setSession(null);
          return null;
        }
        const data = (await res.json()) as AuthSessionPayload;
        setSession(data);
        return data.accessToken;
      } catch {
        setSession(null);
        return null;
      } finally {
        refreshInFlightRef.current = null;
      }
    })();

    refreshInFlightRef.current = promise;
    return promise;
  }, [setSession]);

  useEffect(() => {
    let active = true;
    void (async () => {
      await refreshSession();
      if (active) setIsLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [refreshSession]);

  const logout = useCallback(async () => {
    try {
      await fetch(`${API_URL}/api/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
    } finally {
      setSession(null);
    }
  }, [setSession]);

  const apiFetch = useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
      const makeHeaders = (token: string | null) => {
        const headers = new Headers(init.headers);
        if (token) headers.set("Authorization", `Bearer ${token}`);
        if (init.body && !headers.has("Content-Type")) {
          headers.set("Content-Type", "application/json");
        }
        return headers;
      };

      let res = await fetch(`${API_URL}${path}`, {
        ...init,
        credentials: "include",
        headers: makeHeaders(tokenRef.current),
      });

      if (res.status === 401) {
        const freshToken = await refreshSession();
        if (freshToken) {
          res = await fetch(`${API_URL}${path}`, {
            ...init,
            credentials: "include",
            headers: makeHeaders(freshToken),
          });
        }
      }

      return parseApiResponse<T>(res);
    },
    [refreshSession]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      accessToken,
      isLoading,
      setSession,
      refreshSession,
      logout,
      apiFetch,
    }),
    [user, accessToken, isLoading, setSession, refreshSession, logout, apiFetch]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
