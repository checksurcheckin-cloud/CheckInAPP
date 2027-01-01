import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { ApiError, isNetworkError, type UserMessage } from '@horaires/api-client';
import type { DeviceTimeEntryResult, OfflineTimeEntryPayload } from '@horaires/shared-types';
import { apiClient, hasDeviceToken, useDeviceAuth } from './DeviceAuthService';
import { newClientEntryId } from '../lib/clientId';
import { failure } from '../lib/errors';
import { employeeName, saveEmployees } from '../lib/employeeCache';

// File d'attente hors connexion de la tablette (décision #53).
//
// Un pointage qui ne peut pas partir (réseau coupé, serveur injoignable,
// démarrage sans réseau) est gardé sur la tablette avec l'heure du scan, puis
// envoyé dans l'ordre au retour du réseau. Le serveur revérifie tout à ce
// moment-là (PIN, QR à l'heure du scan) et décide arrivée/départ ; un refus
// est notifié à l'employé. Le même identifiant (clientEntryId) accompagne le
// pointage du premier essai au dernier renvoi : jamais enregistré deux fois.
//
// Stockage : la file (sans secret) dans AsyncStorage ; le PIN d'un pointage
// en attente dans SecureStore (trousseau du système), effacé dès l'envoi.

const QUEUE_KEY = 'horaires_pos_offline_queue';
const pinKey = (clientEntryId: string) => `horaires_pos_queued_pin_${clientEntryId}`;
const FLUSH_INTERVAL_MS = 20 * 1000;
// Annuaire du site, gardé pour le hors connexion : rafraîchi toutes les heures.
const EMPLOYEES_REFRESH_MS = 60 * 60 * 1000;

interface QueuedEntry {
  clientEntryId: string;
  // Tablette qui a pris le pointage : jamais envoyé au nom d'une autre (son
  // site serait celui de l'autre tablette).
  deviceId: string;
  capturedAt: string;
  method: 'qr' | 'pin';
  payload?: string;
  userId?: string;
}

export type ClockRequest = { method: 'qr'; payload: string } | { method: 'pin'; userId: string; pin: string };

export type ClockOutcome =
  | { kind: 'clock'; result: DeviceTimeEntryResult }
  | { kind: 'queued'; name: string | null; capturedAt: string; pinUnchecked: boolean }
  | { kind: 'error'; error: UserMessage };

interface OfflineQueueValue {
  pending: number;
  clockIn: (request: ClockRequest) => Promise<ClockOutcome>;
}

const OfflineQueueContext = createContext<OfflineQueueValue | undefined>(undefined);

// 401 du garde de la tablette (jeton expiré, ou code d'appairage changé) —
// pas un refus du pointage lui-même (« PIN incorrect », « Code expiré »…). Le
// texte du serveur sert ici à les distinguer, jamais à l'affichage.
const DEVICE_TOKEN_MESSAGES = new Set(['Unauthorized', 'Terminal à ré-appairer']);
function isDeviceTokenRejection(err: ApiError): boolean {
  return err.status === 401 && DEVICE_TOKEN_MESSAGES.has(err.serverMessage ?? '');
}

function qrUserId(payload: string): string | undefined {
  try {
    const parsed = JSON.parse(payload) as { userId?: unknown };
    return typeof parsed.userId === 'string' ? parsed.userId : undefined;
  } catch {
    return undefined;
  }
}

export function OfflineQueueProvider({ children }: { children: React.ReactNode }) {
  const { session, isOffline, reportNetworkFailure } = useDeviceAuth();
  const queue = useRef<QueuedEntry[]>([]);
  const [pending, setPending] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const flushing = useRef<Promise<void> | null>(null);

  const persist = useCallback(async () => {
    setPending(queue.current.length);
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue.current)).catch(() => {});
  }, []);

  useEffect(() => {
    AsyncStorage.getItem(QUEUE_KEY)
      .then((raw) => {
        if (raw) queue.current = JSON.parse(raw) as QueuedEntry[];
      })
      .catch(() => {})
      .finally(() => {
        setPending(queue.current.length);
        setLoaded(true);
      });
  }, []);

  const removeEntry = useCallback(
    async (clientEntryId: string) => {
      queue.current = queue.current.filter((e) => e.clientEntryId !== clientEntryId);
      await SecureStore.deleteItemAsync(pinKey(clientEntryId)).catch(() => {});
      await persist();
    },
    [persist],
  );

  // Envoie la file dans l'ordre des scans (l'ordre décide arrivée / départ).
  // S'arrête au premier échec réseau ou serveur : le reste attend le prochain
  // essai, dans le même ordre.
  const flush = useCallback((): Promise<void> => {
    if (flushing.current) return flushing.current;
    const run = (async () => {
      while (queue.current.length > 0 && session && hasDeviceToken()) {
        const entry = queue.current[0];
        if (entry.deviceId !== session.deviceId) {
          await removeEntry(entry.clientEntryId);
          continue;
        }
        let body: OfflineTimeEntryPayload;
        if (entry.method === 'pin') {
          const pin = await SecureStore.getItemAsync(pinKey(entry.clientEntryId)).catch(() => null);
          if (!pin || !entry.userId) {
            await removeEntry(entry.clientEntryId);
            continue;
          }
          body = { clientEntryId: entry.clientEntryId, capturedAt: entry.capturedAt, sentAt: new Date().toISOString(), method: 'pin', userId: entry.userId, pin };
        } else {
          body = { clientEntryId: entry.clientEntryId, capturedAt: entry.capturedAt, sentAt: new Date().toISOString(), method: 'qr', payload: entry.payload ?? '' };
        }
        try {
          // Accepté ou refusé, le serveur a tranché : le pointage sort de la file.
          await apiClient.syncOfflineTimeEntry(body);
          await removeEntry(entry.clientEntryId);
        } catch (err) {
          if (!(err instanceof ApiError) || isNetworkError(err)) {
            reportNetworkFailure();
            return;
          }
          // Jeton refusé (la tablette se ré-authentifie), trop de requêtes ou
          // panne serveur : on réessaiera plus tard.
          if (err.kind === 'unauthorized' || err.retryable) return;
          // Pointage malformé : il ne passera jamais, inutile de bloquer la file.
          await removeEntry(entry.clientEntryId);
        }
      }
    })();
    flushing.current = run.finally(() => {
      flushing.current = null;
    });
    return flushing.current;
  }, [session, removeEntry, reportNetworkFailure]);

  // Envoi dès la reconnexion, puis régulièrement tant qu'il reste des pointages.
  useEffect(() => {
    if (!loaded || isOffline || !session || pending === 0) return;
    void flush();
    const interval = setInterval(() => void flush(), FLUSH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [loaded, isOffline, session, pending, flush]);

  // Annuaire du site gardé pour le hors connexion (noms, choix pour le PIN).
  useEffect(() => {
    if (isOffline || !session) return;
    const refresh = () => {
      if (!hasDeviceToken()) return;
      apiClient.getKioskEmployees().then(saveEmployees).catch(() => {});
    };
    refresh();
    const interval = setInterval(refresh, EMPLOYEES_REFRESH_MS);
    return () => clearInterval(interval);
  }, [isOffline, session]);

  const enqueue = useCallback(
    async (request: ClockRequest, clientEntryId: string, capturedAt: string): Promise<ClockOutcome> => {
      if (request.method === 'pin') {
        await SecureStore.setItemAsync(pinKey(clientEntryId), request.pin);
      }
      queue.current = [
        ...queue.current,
        {
          clientEntryId,
          deviceId: session?.deviceId ?? '',
          capturedAt,
          method: request.method,
          ...(request.method === 'qr' ? { payload: request.payload } : { userId: request.userId }),
        },
      ];
      await persist();
      const userId = request.method === 'qr' ? qrUserId(request.payload) : request.userId;
      return { kind: 'queued', name: await employeeName(userId), capturedAt, pinUnchecked: request.method === 'pin' };
    },
    [session, persist],
  );

  // Pointage depuis la tablette : en direct si possible, sinon en file.
  const attempt = useCallback(
    async (request: ClockRequest): Promise<ClockOutcome> => {
      const clientEntryId = newClientEntryId();
      const capturedAt = new Date().toISOString();

      // Des pointages plus anciens attendent : ils passent d'abord, sinon
      // l'arrivée / le départ serait déduit dans le désordre.
      if (queue.current.length > 0 && !isOffline && hasDeviceToken()) await flush();
      if (queue.current.length > 0 || isOffline || !hasDeviceToken()) {
        return enqueue(request, clientEntryId, capturedAt);
      }

      try {
        const result =
          request.method === 'qr'
            ? await apiClient.scanRotatingQr(request.payload, clientEntryId)
            : await apiClient.clockInWithPin(request.userId, request.pin, clientEntryId);
        return { kind: 'clock', result };
      } catch (err) {
        if (err instanceof ApiError && !isNetworkError(err)) {
          // Jeton de la tablette refusé : le serveur n'a pas jugé le pointage,
          // il part en file le temps de la ré-authentification.
          if (isDeviceTokenRejection(err)) {
            return enqueue(request, clientEntryId, capturedAt);
          }
          if (err.kind === 'server') return enqueue(request, clientEntryId, capturedAt);
          return { kind: 'error', error: failure(err, request.method === 'qr' ? 'clockInQr' : 'clockInPin') };
        }
        // Pas de réponse : peut-être enregistré quand même — le même
        // identifiant évite le doublon au renvoi.
        reportNetworkFailure();
        return enqueue(request, clientEntryId, capturedAt);
      }
    },
    [isOffline, flush, enqueue, reportNetworkFailure],
  );

  // La tablette ne reste jamais bloquée sur un échec imprévu (ex. PIN
  // impossible à garder dans le trousseau).
  const clockIn = useCallback(
    (request: ClockRequest): Promise<ClockOutcome> =>
      attempt(request).catch((err) => ({
        kind: 'error',
        error: failure(err, request.method === 'qr' ? 'clockInQr' : 'clockInPin'),
      })),
    [attempt],
  );

  return <OfflineQueueContext.Provider value={{ pending, clockIn }}>{children}</OfflineQueueContext.Provider>;
}

export function useOfflineQueue(): OfflineQueueValue {
  const ctx = useContext(OfflineQueueContext);
  if (!ctx) throw new Error('useOfflineQueue() doit être utilisé dans un <OfflineQueueProvider>');
  return ctx;
}
