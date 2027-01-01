import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import * as SecureStore from 'expo-secure-store';
import { ApiClient, ApiError, isNetworkError } from '@horaires/api-client';
import { clearEmployees } from '../lib/employeeCache';

const DEVICE_ID_KEY = 'horaires_pos_device_id';
const QR_SECRET_KEY = 'horaires_pos_qr_secret';
// Dernière session reçue (site, nom de la tablette) : au démarrage sans
// réseau, la tablette reste utilisable et met les pointages en file
// (décision #53) au lieu de bloquer sur l'écran « Connexion impossible ».
const SESSION_KEY = 'horaires_pos_session';

const HEARTBEAT_INTERVAL_MS = 60 * 1000;
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000; // token device valide 12h, on rafraîchit avant
// Hors connexion : on retente de se connecter souvent, pour envoyer la file
// dès le retour du réseau.
const OFFLINE_RETRY_MS = 30 * 1000;
// Au-delà, une requête sans réponse est traitée comme une coupure réseau : le
// pointage part en file plutôt que de faire attendre l'employé.
const REQUEST_TIMEOUT_MS = 8 * 1000;

// Accès synchrone au token courant pour ApiClient — SecureStore est async,
// donc on garde une copie en mémoire mise à jour par le DeviceAuthProvider.
let currentDeviceToken: string | null = null;

// Réponse 401 sur un appel de la tablette (code d'appairage changé depuis le
// web-manager, jeton refusé) : le fournisseur ré-authentifie aussitôt, ce qui
// ramène à l'écran d'appairage si le secret n'est plus valable.
let handleUnauthorized: (() => void) | null = null;

export const apiClient = new ApiClient({
  baseUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000',
  getAccessToken: () => currentDeviceToken,
  onUnauthorized: () => handleUnauthorized?.(),
  timeoutMs: REQUEST_TIMEOUT_MS,
});

// Jeton de la tablette en mémoire : sans lui (démarrage hors connexion), rien
// ne peut partir vers l'API.
export function hasDeviceToken(): boolean {
  return currentDeviceToken !== null;
}

interface DeviceSession {
  deviceId: string;
  siteId: string;
  deviceLabel: string;
}

interface DeviceAuthContextValue {
  isLoading: boolean;
  // Appairé = identifiants (deviceId + qrSecret) stockés localement, que le
  // dernier rafraîchissement de token ait réussi ou non (voir isOffline).
  isPaired: boolean;
  session: DeviceSession | null;
  // Dernière connexion au serveur ratée pour une raison réseau : les
  // pointages vont en file (décision #53).
  isOffline: boolean;
  // Une requête vient d'échouer faute de réseau : passe hors connexion et
  // relance les tentatives de reconnexion.
  reportNetworkFailure: () => void;
  pair: (deviceId: string, qrSecret: string) => Promise<void>;
  unpair: () => Promise<void>;
  retry: () => Promise<void>;
}

const DeviceAuthContext = createContext<DeviceAuthContextValue | undefined>(undefined);

export function DeviceAuthProvider({ children }: { children: React.ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);
  const [session, setSession] = useState<DeviceSession | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [credentials, setCredentials] = useState<{ deviceId: string; qrSecret: string } | null>(
    null,
  );

  const authenticate = useCallback(async (deviceId: string, qrSecret: string) => {
    const response = await apiClient.authenticateDevice(deviceId, qrSecret);
    currentDeviceToken = response.deviceToken;
    const next = { deviceId, siteId: response.siteId, deviceLabel: response.deviceLabel };
    setSession(next);
    setIsOffline(false);
    await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const unpair = useCallback(async () => {
    currentDeviceToken = null;
    setSession(null);
    setCredentials(null);
    setIsOffline(false);
    await Promise.all([
      SecureStore.deleteItemAsync(DEVICE_ID_KEY),
      SecureStore.deleteItemAsync(QR_SECRET_KEY),
      SecureStore.deleteItemAsync(SESSION_KEY),
      clearEmployees(),
    ]);
  }, []);

  const pair = useCallback(
    async (deviceId: string, qrSecret: string) => {
      await authenticate(deviceId, qrSecret);
      await Promise.all([
        SecureStore.setItemAsync(DEVICE_ID_KEY, deviceId),
        SecureStore.setItemAsync(QR_SECRET_KEY, qrSecret),
      ]);
      setCredentials({ deviceId, qrSecret });
    },
    [authenticate],
  );

  // Distingue un vrai rejet (qrSecret révoqué par une rotation manager, il
  // faut ré-appairer) d'un simple souci réseau (on garde les identifiants et
  // on retentera — pas question de dé-appairer un kiosk juste parce qu'il a
  // perdu le wifi un instant).
  const refreshOrHandleFailure = useCallback(
    async (deviceId: string, qrSecret: string) => {
      try {
        await authenticate(deviceId, qrSecret);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
          await unpair();
        } else {
          setIsOffline(true);
          // Démarrage sans réseau : on reprend la dernière session connue
          // (jeton absent — la file attendra la reconnexion).
          const cached = await SecureStore.getItemAsync(SESSION_KEY).catch(() => null);
          if (cached) {
            try {
              const parsed = JSON.parse(cached) as DeviceSession;
              if (parsed.deviceId === deviceId) setSession((current) => current ?? parsed);
            } catch {
              // Session illisible : écran « Connexion impossible » comme avant.
            }
          }
        }
      }
    },
    [authenticate, unpair],
  );

  useEffect(() => {
    (async () => {
      const [deviceId, qrSecret] = await Promise.all([
        SecureStore.getItemAsync(DEVICE_ID_KEY),
        SecureStore.getItemAsync(QR_SECRET_KEY),
      ]);

      if (!deviceId || !qrSecret) {
        setIsLoading(false);
        return;
      }

      setCredentials({ deviceId, qrSecret });
      await refreshOrHandleFailure(deviceId, qrSecret);
      setIsLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!credentials) return;
    const interval = setInterval(() => {
      void refreshOrHandleFailure(credentials.deviceId, credentials.qrSecret);
    }, isOffline ? OFFLINE_RETRY_MS : REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [credentials, refreshOrHandleFailure, isOffline]);

  const reportNetworkFailure = useCallback(() => setIsOffline(true), []);

  // Au repos, la tablette n'appelle pas l'API : ce signal de vie chaque
  // minute la garde « En ligne » dans le web-manager et lui fait voir tout de
  // suite un changement de code (401 -> handleUnauthorized -> écran
  // d'appairage). Une erreur réseau fait passer hors connexion (bandeau, file
  // d'attente) jusqu'à la prochaine reconnexion réussie.
  useEffect(() => {
    if (!session) return;
    const interval = setInterval(() => {
      apiClient.pingDevice().catch((err) => {
        if (isNetworkError(err)) setIsOffline(true);
      });
    }, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [session]);

  // Un seul ré-essai à la fois ; sans identifiants (déjà dé-appairée), rien.
  const refreshing = useRef(false);
  useEffect(() => {
    handleUnauthorized = () => {
      if (!credentials || refreshing.current) return;
      refreshing.current = true;
      void refreshOrHandleFailure(credentials.deviceId, credentials.qrSecret).finally(() => {
        refreshing.current = false;
      });
    };
    return () => {
      handleUnauthorized = null;
    };
  }, [credentials, refreshOrHandleFailure]);

  const retry = useCallback(async () => {
    if (!credentials) return;
    setIsLoading(true);
    await refreshOrHandleFailure(credentials.deviceId, credentials.qrSecret);
    setIsLoading(false);
  }, [credentials, refreshOrHandleFailure]);

  return (
    <DeviceAuthContext.Provider
      value={{ isLoading, isPaired: !!credentials, session, isOffline, reportNetworkFailure, pair, unpair, retry }}
    >
      {children}
    </DeviceAuthContext.Provider>
  );
}

export function useDeviceAuth(): DeviceAuthContextValue {
  const ctx = useContext(DeviceAuthContext);
  if (!ctx) {
    throw new Error("useDeviceAuth() doit être utilisé à l'intérieur d'un <DeviceAuthProvider>");
  }
  return ctx;
}
