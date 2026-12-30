import checkinLogo from '../assets/checkin-logo.svg';
import React, { useEffect, useMemo, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  CalendarDays,
  Radio,
  ArrowLeftRight,
  Users,
  LogOut,
  Settings,
  MapPin,
  ChevronLeft,
  Tablet,
  ChevronRight,
  ClipboardList,
  LayoutDashboard,
  CalendarOff,
  ClipboardCheck,
  Compass,
} from 'lucide-react';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import { useAuth } from '../services/AuthService';
import { PayrollScrollIcon } from './PayrollScrollIcon';
import { useSiteScope } from '../lib/queries';
import { clockingSites } from '../lib/siteScope';
import { buildTourSteps, hasSeenTour, markTourSeen } from '../lib/tour';
import { GuidedTour } from './GuidedTour';

const COLLAPSE_KEY = 'horaires_sidebar_collapsed';

function readCollapsedPreference(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Accueil', icon: LayoutDashboard },
  { to: '/planning', label: 'Planning', icon: CalendarDays },
  // adminOnly = réservé à l'admin (décision #37) : un manager ne crée ni ne
  // modifie de site, et ne touche pas aux réglages de l'entreprise.
  { to: '/needs', label: 'Besoins', icon: ClipboardList, adminOnly: true },
  // Masqué si aucun magasin de l'utilisateur ne pointe (décision #47).
  { to: '/presence', label: 'Présence', icon: Radio, clockingOnly: true },
  { to: '/approvals', label: 'Shift market', icon: ArrowLeftRight },
  { to: '/absences', label: 'Absences', icon: CalendarOff },
  { to: '/prestations', label: 'Prestations', icon: ClipboardCheck },
  { to: '/sites', label: 'Sites', icon: MapPin, adminOnly: true },
  { to: '/pay-codes', label: 'Codes de paie', icon: PayrollScrollIcon, adminOnly: true },
  { to: '/team', label: 'Équipe', icon: Users },
  // Appairage des tablettes : admin et managers (décision #37).
  { to: '/devices', label: 'Tablettes', icon: Tablet },
  { to: '/settings', label: 'Réglages', icon: Settings, adminOnly: true },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const scope = useSiteScope().data;
  // Tant que les magasins ne sont pas chargés, l'onglet reste affiché.
  const hasClocking = !scope || clockingSites(scope.managedSites).length > 0;
  // Repliable surtout pour la page Planning (grille large, décision #12) —
  // persisté en localStorage pour ne pas revenir déplié à chaque navigation
  // ou rechargement. Best-effort : une exception ici (mode privé, storage
  // bloqué) ne doit jamais empêcher la page de s'afficher.
  const [collapsed, setCollapsed] = useState(readCollapsedPreference);

  // Visite guidée : lancée d'elle-même à la première connexion (une fois par
  // compte et par navigateur), une fois les magasins chargés pour savoir si
  // l'onglet Présence existe ; relançable par le bouton du bas.
  const [tourOpen, setTourOpen] = useState(false);
  useEffect(() => {
    if (user && scope && !hasSeenTour(user.id)) setTourOpen(true);
  }, [user, scope]);
  const tourSteps = useMemo(
    () => buildTourSteps({ firstName: user?.firstName ?? '', isAdmin: user?.role === 'admin', hasClocking }),
    [user?.firstName, user?.role, hasClocking],
  );
  const closeTour = () => {
    if (user) markTourSeen(user.id);
    setTourOpen(false);
  };

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        // Best-effort — voir readCollapsedPreference.
      }
      return next;
    });
  };

  return (
    <div className="app-shell" style={styles.root}>
      <aside
        className="app-sidebar"
        style={{ ...styles.sidebar, width: collapsed ? 84 : 220, padding: collapsed ? spacing.sm : spacing.lg }}
      >
        <div style={styles.brandRow}>
          {collapsed ? (
            <img src="/checkin-mark.svg" alt="CheckIn" style={styles.brandMark} />
          ) : (
            <img src={checkinLogo} alt="CheckIn" style={styles.brandLogo} />
          )}
        </div>
        <nav className="app-sidebar-nav" style={styles.nav}>
          {NAV_ITEMS.filter((item) => (!item.adminOnly || user?.role === 'admin') && (!item.clockingOnly || hasClocking)).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              data-tour={item.to}
              className="nav-link"
              title={collapsed ? item.label : undefined}
              style={({ isActive }) => ({
                ...styles.navLink,
                ...(collapsed ? styles.navLinkCollapsed : {}),
                ...(isActive ? styles.navLinkActive : {}),
              })}
            >
              <item.icon size={collapsed ? 28 : 18} strokeWidth={2} />
              {collapsed ? null : item.label}
            </NavLink>
          ))}
        </nav>
        <button
          className="btn btn-gradient sidebar-collapse"
          style={styles.collapseButton}
          onClick={toggleCollapsed}
          title={collapsed ? 'Déplier le menu' : 'Replier le menu'}
        >
          {collapsed ? (
            <ChevronRight size={16} strokeWidth={2} />
          ) : (
            <ChevronLeft size={14} strokeWidth={2} />
          )}
          {collapsed ? null : 'Replier'}
        </button>
        <div className="app-sidebar-footer" style={styles.footer}>
          {collapsed ? null : (
            <div className="app-sidebar-footer-name" style={styles.userName}>
              {user?.firstName} {user?.lastName}
            </div>
          )}
          <button
            className="btn nav-link sidebar-tour"
            style={{ ...styles.tourButton, ...(collapsed ? styles.navLinkCollapsed : {}) }}
            onClick={() => setTourOpen(true)}
            title={collapsed ? 'Visite guidée' : undefined}
          >
            <Compass size={collapsed ? 24 : 16} strokeWidth={2} />
            {collapsed ? null : 'Visite guidée'}
          </button>
          <button
            className="btn btn-gradient"
            style={{ ...styles.logoutButton, ...(collapsed ? styles.logoutButtonCollapsed : {}) }}
            onClick={logout}
            title={collapsed ? 'Déconnexion' : undefined}
          >
            <LogOut size={collapsed ? 24 : 16} strokeWidth={2} />
            {collapsed ? null : 'Déconnexion'}
          </button>
        </div>
      </aside>
      <main className="page-padding" style={styles.main}>
        {children}
      </main>
      {tourOpen ? <GuidedTour steps={tourSteps} onClose={closeTour} /> : null}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  // height (pas minHeight) : la sidebar reste fixe à l'écran et seul `main`
  // défile quand le contenu d'une page (ex: grille planning) dépasse la
  // hauteur visible — avant ce changement, root grandissait avec le
  // contenu et faisait défiler toute la page, sidebar comprise.
  root: { display: 'flex', height: '100vh', backgroundColor: colors.background },
  sidebar: {
    flexShrink: 0,
    backgroundColor: colors.surface,
    borderRight: `1px solid ${colors.border}`,
    display: 'flex',
    flexDirection: 'column',
    padding: spacing.lg,
    transition: 'width 0.15s ease',
    // overflowY (pas overflowX) en style inline : sous 880px, la CSS
    // (index.css) bascule la sidebar en barre horizontale avec son propre
    // `overflow-x: auto` — un overflowX inline ici (plus prioritaire que la
    // feuille de style externe faute de !important) le casserait.
    overflowY: 'auto',
  },
  brandRow: { display: 'flex', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xl },
  // Logo de la charte (fichiers de assets/brand copiés dans public/) : jamais
  // réécrit en texte à côté du symbole. Logo complet ≥ 96 px de large.
  brandMark: { width: 32, height: 32, flexShrink: 0 },
  brandLogo: { width: 120, height: 'auto', flexShrink: 0 },
  nav: { display: 'flex', flexDirection: 'column', gap: spacing.xs, flex: 1 },
  navLink: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    color: colors.textSecondary,
    textDecoration: 'none',
    fontSize: typography.sizes.md,
    fontWeight: 500,
    whiteSpace: 'nowrap',
  },
  // Actif = état actif de la charte : fond `primaryTint`, texte `primary`.
  navLinkActive: { backgroundColor: colors.primaryTint, color: colors.primary, fontWeight: 600 },
  navLinkCollapsed: { justifyContent: 'center', paddingLeft: spacing.xs, paddingRight: spacing.xs },
  // Petit, et visible seulement au survol de la barre (index.css,
  // .sidebar-collapse) : il ne prend pas la place des onglets.
  collapseButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    gap: spacing.xs,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    borderRadius: radius.md,
    // Vert de la charte (`primary`, texte blanc) ; survol par .btn-gradient.
    border: `1px solid ${colors.primary}`,
    backgroundColor: colors.primary,
    color: colors.onPrimary,
    fontWeight: 600,
    fontSize: typography.sizes.xs,
    whiteSpace: 'nowrap',
    marginBottom: spacing.md,
  },
  footer: { borderTop: `1px solid ${colors.border}`, paddingTop: spacing.md },
  userName: { fontSize: typography.sizes.sm, color: colors.textPrimary, marginBottom: spacing.sm, whiteSpace: 'nowrap' },
  tourButton: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    width: '100%',
    padding: `${spacing.sm}px ${spacing.md}px`,
    marginBottom: spacing.sm,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: 'transparent',
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
    fontWeight: 500,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  },
  logoutButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    width: '100%',
    padding: spacing.sm,
    borderRadius: radius.md,
    // Vert de la charte (`primary`, texte blanc) ; survol par .btn-gradient.
    border: `1px solid ${colors.primary}`,
    backgroundColor: colors.primary,
    color: colors.onPrimary,
    fontWeight: 600,
    whiteSpace: 'nowrap',
  },
  logoutButtonCollapsed: { padding: spacing.sm, width: 'auto' },
  // minHeight: 0 est nécessaire ici : un enfant flex a par défaut une
  // hauteur minimale = celle de son contenu, ce qui empêcherait `overflowY:
  // auto` de jamais s'activer (le conteneur grandirait plutôt que de
  // défiler) même avec `root` en hauteur fixe.
  main: { flex: 1, padding: spacing.xl, overflowY: 'auto', minWidth: 0, minHeight: 0 },
};
