import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { queryClient } from './queryClient';
import { api, getToken, setToken, setUnauthorizedHandler } from './api';
import { logError } from './errors';
import type { PlatformAdmin } from './types';

interface AuthState {
  admin: PlatformAdmin | null;
  isLoading: boolean;
  // Le serveur a refusé la session : l'écran de connexion l'explique.
  sessionExpired: boolean;
  // La session n'a pas pu être vérifiée (réseau, serveur) : à réessayer.
  sessionError: unknown;
  checkSession: () => void;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [admin, setAdmin] = useState<PlatformAdmin | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [sessionError, setSessionError] = useState<unknown>(null);

  const logout = useCallback(() => {
    setToken(null);
    queryClient.clear();
    setAdmin(null);
  }, []);

  // Session expirée ou admin désactivé : retour à l'écran de connexion.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionExpired(true);
      logout();
    });
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  // Session de l'onglet : on relit l'admin (rôle à jour) plutôt que de faire
  // confiance à ce qui a été stocké.
  const checkSession = useCallback(() => {
    setSessionError(null);
    if (!getToken()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    api
      .me()
      .then(setAdmin)
      // Une coupure ne déconnecte pas : seul un refus (401) le fait.
      .catch((err) => {
        logError(err, 'session');
        if (getToken()) setSessionError(err);
      })
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(checkSession, [checkSession]);

  const login = useCallback(async (email: string, password: string) => {
    const { accessToken, admin: loggedIn } = await api.login(email, password);
    queryClient.clear();
    setToken(accessToken);
    setSessionExpired(false);
    setAdmin(loggedIn);
  }, []);

  return <AuthContext.Provider value={{ admin, isLoading, sessionExpired, sessionError, checkSession, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth() doit être utilisé dans <AuthProvider>');
  return ctx;
}
