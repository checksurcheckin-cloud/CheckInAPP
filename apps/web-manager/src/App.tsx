import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { colors } from '@horaires/ui-tokens';
import { AuthProvider, useAuth } from './services/AuthService';
import { queryClient } from './lib/queryClient';
import { useRealtimeInvalidation, useSiteScope } from './lib/queries';
import { AppShell } from './components/AppShell';
import { LoginPage } from './pages/LoginPage';
import { FirstSiteSetupPage } from './pages/FirstSiteSetupPage'; // premier magasin, obligatoire
import { DashboardPage } from './pages/DashboardPage'; // page d'accueil
import { PlanningPage } from './pages/PlanningPage'; // SEUL endroit avec création d'horaires
import { PresenceLivePage } from './pages/PresenceLivePage';
import { ShiftApprovalPage } from './pages/ShiftApprovalPage';
import { TeamPage } from './pages/TeamPage'; // gestion des employés, badges, PIN
import { SettingsPage } from './pages/SettingsPage'; // réglages entreprise (ex: pointage GPS)
import { SitesPage } from './pages/SitesPage'; // gestion des lieux de travail (adresse -> coordonnées)
import { NeedsPage } from './pages/NeedsPage';
import { AbsencesPage } from './pages/AbsencesPage'; // maladies, congés (décision #42)
import { PayCodesPage } from './pages/PayCodesPage'; // codes de paie (admin, décision #43)
import { DevicesPage } from './pages/DevicesPage'; // tablettes de pointage et appairage
import { PrestationsPage } from './pages/PrestationsPage'; // prestations validées (décision #44) // besoins journaliers en personnel (admin)

/**
 * App web réservée aux managers/admins. C'est le SEUL endroit de tout le
 * produit où on peut créer/éditer des horaires (voir CLAUDE.md — décision
 * d'architecture, traitée comme un choix produit plutôt qu'un blocage API).
 *
 * Reprend aussi les fonctionnalités manager déjà présentes sur checkin-mobile
 * (validation d'échanges, présence en direct) pour un usage confortable sur
 * grand écran.
 */
export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <RootRoutes />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

function RootRoutes() {
  const { user, isLoading, socket } = useAuth();
  // Un seul abonnement aux signaux temps réel pour toute l'app : chaque page
  // lit le cache, qui se recharge tout seul quand le backend signale un
  // changement.
  useRealtimeInvalidation(socket);

  if (isLoading) return <FullPageLoading />;

  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  return <AuthenticatedApp role={user.role} />;
}

function FullPageLoading() {
  return (
    <div style={{ display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center', color: colors.textSecondary }}>
      Chargement…
    </div>
  );
}

function AuthenticatedApp({ role }: { role: string }) {
  // Une entreprise sans aucun magasin ne peut rien faire (tout se travaille
  // magasin par magasin) : à la première connexion, l'admin doit d'abord en
  // créer un. Si la liste ne se charge pas, on n'enferme personne : l'app
  // s'ouvre normalement.
  const scopeQuery = useSiteScope();
  if (scopeQuery.isPending) return <FullPageLoading />;
  if (scopeQuery.data && scopeQuery.data.sites.length === 0) return <FirstSiteSetupPage />;

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/planning" element={<PlanningPage />} />
        <Route path="/presence" element={<PresenceLivePage />} />
        <Route path="/approvals" element={<ShiftApprovalPage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="/absences" element={<AbsencesPage />} />
        <Route path="/prestations" element={<PrestationsPage />} />
        <Route path="/devices" element={<DevicesPage />} />
        {/* Admin uniquement (décision #37) — un manager qui tape l'URL
            retombe sur l'accueil. */}
        {role === 'admin' ? (
          <>
            <Route path="/needs" element={<NeedsPage />} />
            <Route path="/sites" element={<SitesPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/pay-codes" element={<PayCodesPage />} />
          </>
        ) : null}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </AppShell>
  );
}
