import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2, Pencil } from 'lucide-react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type { Site } from '@horaires/shared-types';
import { apiClient, useAuth } from '../services/AuthService';
import { queryKeys, useJointCommittees, useSiteScope } from '../lib/queries';
import { SiteForm } from '../components/SiteForm';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice, loadError } from '../components/ErrorNotice';

const NO_SITES: Site[] = [];

export function SitesPage() {
  // Suppression de site réservée aux admins (DELETE /sites/:id, @Roles('admin')) —
  // inutile de proposer à un manager un bouton qui finirait en 403.
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const queryClient = useQueryClient();
  const sitesQuery = useSiteScope();
  const sites = sitesQuery.data?.sites ?? NO_SITES;
  const isLoading = sitesQuery.isPending;
  const jointCommittees = useJointCommittees().data ?? [];

  const [editingSiteId, setEditingSiteId] = useState<string | null>(null);
  const [error, setError] = useState<ErrorState>(null);
  const [busySiteId, setBusySiteId] = useState<string | null>(null);
  // Change après chaque enregistrement : le formulaire repart vide.
  const [formVersion, setFormVersion] = useState(0);
  const editingSite = sites.find((site) => site.id === editingSiteId) ?? null;

  // Liste partagée avec les sélecteurs de site des autres pages : la
  // recharger ici les met à jour partout.
  const load = () => queryClient.invalidateQueries({ queryKey: queryKeys.siteScope });

  const startEdit = (site: Site) => setEditingSiteId(site.id);

  const removeSite = async (siteId: string) => {
    setBusySiteId(siteId);
    setError(null);
    try {
      await apiClient.deleteSite(siteId);
      await load();
    } catch (err) {
      setError(failure(err, 'deleteSite', () => removeSite(siteId)));
    } finally {
      setBusySiteId(null);
    }
  };

  return (
    <div>
      <h1 style={styles.title}>Sites</h1>

      <SiteForm
        key={`${editingSite?.id ?? 'new'}:${formVersion}`}
        site={editingSite}
        isAdmin={isAdmin}
        title={editingSite ? 'Modifier le site' : 'Ajouter un site'}
        onSaved={async () => {
          setEditingSiteId(null);
          setFormVersion((v) => v + 1);
          await load();
        }}
        onCancel={editingSite ? () => setEditingSiteId(null) : undefined}
      />

      <ErrorNotice error={error} />
      {loadError('loadSites', sitesQuery) ?? (isLoading ? (
        <p style={styles.muted}>Chargement…</p>
      ) : sites.length === 0 ? (
        <p style={styles.muted}>Aucun site enregistré.</p>
      ) : (
        <div style={styles.grid}>
          {sites.map((site) => (
            <div key={site.id} className="card-hover" style={styles.card}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <span style={styles.siteName}>{site.name}</span>
                {site.address ? <span style={styles.siteAddress}>{site.address}</span> : null}
                {site.jointCommittee ? (
                  <span style={styles.siteAddress}>
                    {jointCommittees.find((jc) => jc.code === site.jointCommittee)?.label ?? `CP ${site.jointCommittee}`}
                  </span>
                ) : null}
                {site.workSource === 'schedule' ? (
                  <span style={styles.siteAddress}>Prestations depuis l'horaire</span>
                ) : null}
                {site.geoLat == null || site.geoLng == null ? (
                  <span style={styles.noCoords}>Pas de coordonnées — distance GPS indisponible</span>
                ) : null}
              </div>
              <div style={styles.cardActions}>
                <button
                  type="button"
                  className="btn"
                  style={styles.iconButton}
                  onClick={() => startEdit(site)}
                  aria-label="Modifier"
                >
                  <Pencil size={14} strokeWidth={2.25} />
                </button>
                {isAdmin ? (
                  <button
                    type="button"
                    className="btn"
                    style={styles.iconButton}
                    disabled={busySiteId === site.id}
                    onClick={() => removeSite(site.id)}
                    aria-label="Supprimer"
                  >
                    <Trash2 size={14} strokeWidth={2.25} color={colors.danger} />
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  title: { fontSize: typography.sizes['2xl'], fontWeight: 700, color: colors.textPrimary, marginBottom: spacing.lg },
  muted: { color: colors.textSecondary, fontSize: typography.sizes.sm },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: spacing.md },
  card: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    border: `1px solid ${colors.border}`,
    boxShadow: shadows.sm,
  },
  siteName: { display: 'block', fontWeight: 600, color: colors.textPrimary },
  siteAddress: { display: 'block', fontSize: typography.sizes.xs, color: colors.textSecondary, marginTop: 2 },
  noCoords: { display: 'block', fontSize: typography.sizes.xs, color: colors.warning, marginTop: 4, fontWeight: 600 },
  cardActions: { display: 'flex', gap: spacing.xs, flexShrink: 0 },
  iconButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    cursor: 'pointer',
  },
};
