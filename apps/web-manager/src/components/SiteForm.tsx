import React, { useState } from 'react';
import { MapPin, Pencil, Plus, Search, X } from 'lucide-react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type { GeocodeCandidate, Site, WorkSource } from '@horaires/shared-types';
import { apiClient } from '../services/AuthService';
import { useJointCommittees } from '../lib/queries';

type FormState = {
  name: string;
  address: string;
  geoLat: string;
  geoLng: string;
  // '' = commission paritaire de l'entreprise.
  jointCommittee: string;
  // Source des prestations du site (décision #47).
  workSource: WorkSource;
};

function toForm(site: Site | null): FormState {
  return {
    name: site?.name ?? '',
    address: site?.address ?? '',
    geoLat: site?.geoLat != null ? String(site.geoLat) : '',
    geoLng: site?.geoLng != null ? String(site.geoLng) : '',
    jointCommittee: site?.jointCommittee ?? '',
    workSource: site?.workSource ?? 'clock',
  };
}

type Props = {
  // Site à modifier ; null = création. Pour changer de site, changer la `key`.
  site: Site | null;
  isAdmin: boolean;
  // Après l'enregistrement — l'appelant recharge la liste des sites.
  onSaved: (site: Site) => void | Promise<void>;
  onCancel?: () => void;
  title?: string;
  submitLabel?: string;
  // Carte avec bordure (page Sites) ; sans, dans un écran qui l'encadre déjà.
  framed?: boolean;
};

// Formulaire d'un site (nom, adresse localisée, commission paritaire, source
// des prestations) — page Sites et création du premier magasin.
export function SiteForm({ site, isAdmin, onSaved, onCancel, title, submitLabel, framed = true }: Props) {
  const jointCommittees = useJointCommittees().data ?? [];
  const [form, setForm] = useState<FormState>(() => toForm(site));
  const [candidates, setCandidates] = useState<GeocodeCandidate[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Cherche l'adresse tapée via le géocodage (Nominatim) plutôt que de faire
  // saisir des coordonnées GPS brutes au manager.
  const searchAddress = async () => {
    if (!form.address.trim()) return;
    setError(null);
    setIsSearching(true);
    try {
      const results = await apiClient.geocodeSearch(form.address.trim());
      setCandidates(results);
      if (results.length === 0) {
        setError("Aucune adresse trouvée — vous pouvez tout de même enregistrer le site sans coordonnées.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la recherche d'adresse");
    } finally {
      setIsSearching(false);
    }
  };

  const pickCandidate = (candidate: GeocodeCandidate) => {
    setForm((prev) => ({
      ...prev,
      address: candidate.label,
      geoLat: String(candidate.lat),
      geoLng: String(candidate.lng),
    }));
    setCandidates([]);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setError(null);
    setIsSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        address: form.address.trim() || undefined,
        geoLat: form.geoLat ? Number(form.geoLat) : undefined,
        geoLng: form.geoLng ? Number(form.geoLng) : undefined,
        jointCommittee: form.jointCommittee || null,
        // Seul un admin règle la source des prestations.
        ...(isAdmin ? { workSource: form.workSource } : {}),
      };
      const saved = site ? await apiClient.updateSite(site.id, payload) : await apiClient.createSite(payload);
      await onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'enregistrement");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form style={framed ? styles.formCard : undefined} onSubmit={submit}>
      {title ? <h2 style={styles.sectionTitle}>{title}</h2> : null}

      <div style={styles.formRow}>
        <input
          style={{ ...styles.input, flex: 1 }}
          placeholder="Nom du site (ex: Magasin Namur Centre)"
          value={form.name}
          onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
        />
      </div>

      <div style={styles.formRow}>
        <input
          style={{ ...styles.input, flex: 1 }}
          placeholder="Adresse (ex: Rue de la Loi 16, 1000 Bruxelles)"
          value={form.address}
          onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value, geoLat: '', geoLng: '' }))}
        />
        <button
          type="button"
          className="btn"
          style={styles.searchButton}
          onClick={searchAddress}
          disabled={isSearching || !form.address.trim()}
        >
          <Search size={14} strokeWidth={2.25} />
          {isSearching ? 'Recherche…' : 'Localiser'}
        </button>
      </div>

      {candidates.length > 0 ? (
        <div style={styles.candidateList}>
          {candidates.map((c) => (
            <button
              type="button"
              key={`${c.lat},${c.lng}`}
              style={styles.candidateItem}
              onClick={() => pickCandidate(c)}
            >
              <MapPin size={13} color={colors.primary} strokeWidth={2.25} />
              {c.label}
            </button>
          ))}
        </div>
      ) : null}

      {form.geoLat && form.geoLng ? (
        <p style={styles.coordsHint}>
          <MapPin size={13} color={colors.success} strokeWidth={2.25} />
          Coordonnées localisées : {Number(form.geoLat).toFixed(5)}, {Number(form.geoLng).toFixed(5)} — utilisées
          pour calculer la distance des pointages GPS sur ce site.
        </p>
      ) : (
        <p style={styles.muted}>
          Sans coordonnées, la distance du pointage GPS ne pourra pas être calculée sur l'écran Présence.
        </p>
      )}

      <div style={styles.formRow}>
        <select
          value={form.jointCommittee}
          onChange={(e) => setForm((f) => ({ ...f, jointCommittee: e.target.value }))}
          style={{ ...styles.input, flex: 1 }}
          aria-label="Commission paritaire du site"
        >
          <option value="">Commission paritaire : celle de l'entreprise (Réglages)</option>
          {jointCommittees.map((jc) => (
            <option key={jc.code} value={jc.code}>
              {jc.label}
            </option>
          ))}
        </select>
      </div>

      {isAdmin ? (
        <>
          <div style={styles.formRow}>
            <select
              value={form.workSource}
              onChange={(e) => setForm((f) => ({ ...f, workSource: e.target.value as WorkSource }))}
              style={{ ...styles.input, flex: 1 }}
              aria-label="Source des prestations du site"
            >
              <option value="clock">Prestations calculées depuis le pointage</option>
              <option value="schedule">Prestations calculées depuis l'horaire publié</option>
            </select>
          </div>
          {form.workSource === 'schedule' ? (
            <p style={styles.muted}>
              Chaque shift publié et terminé compte comme presté, à ses heures prévues ; le pointage de ce site est
              ignoré et aucune anomalie de pointage n'est signalée. Une absence non encodée sera payée : encodez-la
              dans Absences.
            </p>
          ) : null}
        </>
      ) : null}

      {error ? <p style={styles.error}>{error}</p> : null}

      <div style={styles.formActions}>
        <button className="btn btn-gradient" style={styles.submitButton} type="submit" disabled={isSaving || !form.name.trim()}>
          {site ? <Pencil size={14} strokeWidth={2.25} /> : <Plus size={14} strokeWidth={2.25} />}
          {isSaving ? 'Enregistrement…' : (submitLabel ?? (site ? 'Enregistrer' : 'Créer le site'))}
        </button>
        {onCancel ? (
          <button type="button" className="btn" style={styles.cancelButton} onClick={onCancel}>
            <X size={14} strokeWidth={2.25} />
            Annuler
          </button>
        ) : null}
      </div>
    </form>
  );
}

const styles: Record<string, React.CSSProperties> = {
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    border: `1px solid ${colors.border}`,
    marginBottom: spacing.xl,
    boxShadow: shadows.sm,
    maxWidth: 640,
  },
  sectionTitle: { fontSize: typography.sizes.md, fontWeight: 700, color: colors.textPrimary, margin: 0, marginBottom: spacing.sm },
  formRow: { display: 'flex', gap: spacing.sm, marginBottom: spacing.sm },
  input: {
    padding: spacing.sm,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    fontSize: typography.sizes.sm,
  },
  searchButton: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    cursor: 'pointer',
    fontSize: typography.sizes.sm,
    whiteSpace: 'nowrap',
  },
  candidateList: {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.xs,
    marginBottom: spacing.sm,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  candidateItem: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: spacing.sm,
    border: 'none',
    borderBottom: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    textAlign: 'left',
    cursor: 'pointer',
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
  },
  coordsHint: { display: 'flex', alignItems: 'center', gap: spacing.xs, fontSize: typography.sizes.xs, color: colors.success, margin: 0, marginBottom: spacing.sm },
  muted: { color: colors.textSecondary, fontSize: typography.sizes.sm },
  error: { color: colors.danger, fontSize: typography.sizes.sm, marginBottom: spacing.sm },
  formActions: { display: 'flex', gap: spacing.sm },
  submitButton: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: colors.primary,
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  cancelButton: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    cursor: 'pointer',
    fontSize: typography.sizes.sm,
  },
};
