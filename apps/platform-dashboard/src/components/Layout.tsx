import React from 'react';
import { NavLink } from 'react-router-dom';
import { Activity, Building2, LayoutDashboard, LogOut, ScrollText, Tablet } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS } from '../lib/format';

const NAV = [
  { to: '/', label: "Vue d'ensemble", icon: LayoutDashboard, end: true },
  { to: '/companies', label: 'Entreprises', icon: Building2 },
  { to: '/devices', label: 'Tablettes', icon: Tablet },
  { to: '/health', label: 'Santé', icon: Activity },
  { to: '/audit', label: 'Journal', icon: ScrollText },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const { admin, logout } = useAuth();
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src="/checkin-logo-dark-bg.svg" alt="CheckIn" />
          <div className="brand-sub">Console plateforme</div>
        </div>
        <nav className="nav">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              <item.icon size={17} />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="who">
            <span className="who-name">{admin?.name}</span>
            <span className="who-role">{admin ? ROLE_LABELS[admin.role] : ''}</span>
          </div>
          <button className="btn btn-ghost-dark" onClick={logout}>
            <LogOut size={15} />
            Déconnexion
          </button>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
