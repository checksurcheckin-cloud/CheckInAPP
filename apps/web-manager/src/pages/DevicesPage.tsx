import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { Copy, Plus, RefreshCw, Tablet } from 'lucide-react';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import type { SiteDevice, SiteDeviceWithSecret } from '@horaires/shared-types';
import { apiClient } from '../services/AuthService';
import { queryKeys, useSiteDevices, useSiteScope } from '../lib/queries';
import { canManageSite } from '../lib/siteScope';
import { SiteSelect } from '../components/SiteSelect';
import { Dialog } from '../components/Dialog';

// « En ligne » = activité dans les 10 dernières minutes (même règle que la
// console plateforme, décision #41).
const ONLINE_WINDOW_MS = 10 * 60 * 1000;

const NO_DEVICES: SiteDevice[] = [];

function lastSeenLabel(device: SiteDevice, now: number): { online: boolean; text: string } {
  if (!device.lastSeenAt) return { online: false, text: 'Jamais connectée' };
  const seen = new Date(device.lastSeenAt).getTime();
  if (now - seen <= ONLINE_WINDOW_MS) return { online: true, text: 'En ligne' };
  const date = new Date(device.lastSeenAt).toLocaleString('fr-BE', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return { online: false, text: `Hors ligne · vue le ${date}` };
}

// Tablettes de pointage (checkin-pos) : ajout d'une tablette à un magasin et
// QR d'appairage, « Réappairer » pour une tablette réinstallée, remplacée,
// perdue ou volée.
// Admin et managers, dans leur périmètre (décision #36) : un manager limité
// voit les autres magasins sans pouvoir y agir.
export function DevicesPage() {
  const queryClient = useQueryClient();
  const scopeData = useSiteScope().data;
  const sites = scopeData?.sites ?? [];
  const managedSites = scopeData?.managedSites ?? [];
  const devicesQuery = useSiteDevices();
  const devices = devicesQuery.data ?? NO_DEVICES;
  const [siteFilter, setSiteFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newSiteId, setNewSiteId] = useState('');
  const [rotateTarget, setRotateTarget] = useState<SiteDevice | null>(null);
  const [pairing, setPairing] = useState<SiteDeviceWithSecret | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = Date.now();

  const siteName = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);
  const visible = siteFilter ? devices.filter((d) => d.siteId === siteFilter) : devices;
  const sorted = [...visible].sort(
    (a, b) =>
      (siteName.get(a.siteId) ?? '').localeCompare(siteName.get(b.siteId) ?? '') ||
      a.deviceLabel.localeCompare(b.deviceLabel),
  );

  const openAdd = () => {
    setError(null);
    setNewLabel('');
    setNewSiteId(siteFilter && canManageSite(scopeData?.scope ?? null, siteFilter) ? siteFilter : managedSites[0]?.id ?? '');
    setAdding(true);
  };

  const create = async () => {
    if (newLabel.trim().length < 2 || !newSiteId) {
      setError('Donnez un nom (au moins 2 caractères) et choisissez un magasin.');
      return;
    }
    setBusy(true);
    try {
      const device = await apiClient.createSiteDevice(newSiteId, newLabel.trim());
      setAdding(false);
      setPairing(device);
      await queryClient.invalidateQueries({ queryKey: queryKeys.siteDevices });
    } catch (err) {
      setError(err instanceof Error ? err.message : "La tablette n'a pas pu être ajoutée.");
    } finally {
      setBusy(false);
    }
  };

  const rotate = async () => {
    if (!rotateTarget) return;
    setBusy(true);
    try {
      const device = await apiClient.rotateSiteDeviceSecret(rotateTarget.id);
      setRotateTarget(null);
      setPairing(device);
      await queryClient.invalidateQueries({ queryKey: queryKeys.siteDevices });
    } catch (err) {
      setRotateTarget(null);
      setError(err instanceof Error ? err.message : "Le code n'a pas pu être changé.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div style={styles.header}>
        <div>
          <h1 style={styles.title}>Tablettes</h1>
          <p style={styles.subtitle}>Les terminaux de pointage installés dans les magasins (badge, PIN, QR du téléphone).</p>
        </div>
        <div style={styles.headerActions}>
          <SiteSelect sites={sites} value={siteFilter} onChange={setSiteFilter} allOptionLabel="Tous les magasins" />
          {managedSites.length > 0 ? (
            <button className="btn btn-gradient" style={styles.primaryButton} onClick={openAdd}>
              <Plus size={16} strokeWidth={2} /> Ajouter une tablette
            </button>
          ) : null}
        </div>
      </div>

      {error && !adding ? <p style={styles.error}>{error}</p> : null}

      {devicesQuery.isPending ? (
        <p style={styles.muted}>Chargement…</p>
      ) : sorted.length === 0 ? (
        <div style={styles.empty}>
          <Tablet size={28} strokeWidth={2} color={colors.brand} />
          <p style={styles.emptyTitle}>Aucune tablette{siteFilter ? ' dans ce magasin' : ''}</p>
          <p style={styles.muted}>Ajoutez une tablette, puis scannez son QR d'appairage avec la tablette du magasin.</p>
        </div>
      ) : (
        <table className="data-table" style={styles.table}>
          <thead>
            <tr>
              <th style={styles.th}>Tablette</th>
              <th style={styles.th}>Magasin</th>
              <th style={styles.th}>État</th>
              <th style={styles.th}>QR créé le</th>
              <th style={styles.th} />
            </tr>
          </thead>
          <tbody>
            {sorted.map((device) => {
              const status = lastSeenLabel(device, now);
              const canManage = canManageSite(scopeData?.scope ?? null, device.siteId);
              return (
                <tr key={device.id}>
                  <td style={{ ...styles.td, fontWeight: 600 }}>{device.deviceLabel}</td>
                  <td style={styles.td}>{siteName.get(device.siteId) ?? '—'}</td>
                  <td style={styles.td}>
                    <span
                      style={{
                        ...styles.badge,
                        color: status.online ? colors.success : colors.neutral,
                        backgroundColor: status.online ? colors.successTint : colors.neutralTint,
                      }}
                    >
                      <span
                        className={status.online ? 'live-dot' : undefined}
                        style={{ ...styles.dot, backgroundColor: status.online ? colors.success : colors.textMuted }}
                      />
                      {status.text}
                    </span>
                  </td>
                  <td style={{ ...styles.td, color: colors.textSecondary }}>
                    {new Date(device.qrRotatedAt).toLocaleDateString('fr-BE', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </td>
                  <td style={{ ...styles.td, textAlign: 'right' }}>
                    {canManage ? (
                      <button className="btn" style={styles.secondaryButton} onClick={() => setRotateTarget(device)}>
                        <RefreshCw size={14} strokeWidth={2} /> Réappairer
                      </button>
                    ) : (
                      <span style={styles.muted}>Lecture seule</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <Dialog
        open={adding}
        title="Ajouter une tablette"
        message="Donnez-lui un nom qui permet de la retrouver (ex. « Caisse », « Vestiaire »)."
        confirmLabel={busy ? 'Ajout…' : 'Ajouter et afficher le QR'}
        cancelLabel="Annuler"
        onConfirm={() => void create()}
        onClose={() => setAdding(false)}
      >
        <div style={styles.form}>
          <label style={styles.field}>
            <span style={styles.label}>Nom</span>
            <input
              style={styles.input}
              value={newLabel}
              placeholder="Caisse"
              autoFocus
              onChange={(e) => setNewLabel(e.target.value)}
            />
          </label>
          <label style={styles.field}>
            <span style={styles.label}>Magasin</span>
            <SiteSelect sites={managedSites} value={newSiteId} onChange={setNewSiteId} />
          </label>
          {error ? <p style={styles.error}>{error}</p> : null}
        </div>
      </Dialog>

      <Dialog
        open={rotateTarget !== null}
        variant="warning"
        title={`Réappairer « ${rotateTarget?.deviceLabel ?? ''} » ?`}
        message="À utiliser si la tablette a été réinstallée ou remplacée, ou si elle a été perdue ou volée : un nouveau QR d'appairage est créé et l'ancienne tablette est déconnectée (elle ne peut plus pointer)."
        confirmLabel={busy ? 'Création…' : 'Créer un nouveau QR'}
        cancelLabel="Annuler"
        onConfirm={() => void rotate()}
        onClose={() => setRotateTarget(null)}
      />

      <Dialog
        open={pairing !== null}
        title={`Appairer « ${pairing?.deviceLabel ?? ''} »`}
        message="Sur la tablette du magasin, ouvrez l'app de pointage et scannez ce QR. Il ne sera plus affiché ensuite : pour appairer à nouveau, utilisez « Réappairer »."
        cancelLabel="Terminé"
        onClose={() => setPairing(null)}
      >
        {pairing ? <PairingDetails device={pairing} /> : null}
      </Dialog>
    </div>
  );
}

// QR lu par checkin-pos (DevicePairingScreen) + saisie manuelle en secours.
function PairingDetails({ device }: { device: SiteDeviceWithSecret }) {
  const payload = JSON.stringify({ deviceId: device.id, qrSecret: device.qrSecret });
  return (
    <div style={styles.pairing}>
      <div style={styles.qrBox}>
        <QRCodeSVG value={payload} size={208} bgColor={colors.surface} fgColor={colors.textPrimary} marginSize={2} />
      </div>
      <p style={styles.manualTitle}>Saisie manuelle</p>
      <CopyField label="Identifiant" value={device.id} />
      <CopyField label="Secret" value={device.qrSecret} />
    </div>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Presse-papiers refusé : la valeur reste sélectionnable à la main.
    }
  };
  return (
    <div style={styles.copyRow}>
      <span style={styles.copyLabel}>{label}</span>
      <code style={styles.copyValue}>{value}</code>
      <button className="btn btn-icon" style={styles.iconButton} onClick={() => void copy()} title="Copier">
        {copied ? <span style={styles.copied}>Copié</span> : <Copy size={14} strokeWidth={2} />}
      </button>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  header: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
    flexWrap: 'wrap',
    marginBottom: spacing.lg,
  },
  headerActions: { display: 'flex', alignItems: 'center', gap: spacing.sm },
  title: { fontSize: typography.sizes['2xl'], fontWeight: 700, color: colors.textPrimary, margin: 0 },
  subtitle: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: 0, marginTop: spacing.xs },
  primaryButton: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    fontWeight: 600,
    fontSize: typography.sizes.md,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  secondaryButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontSize: typography.sizes.sm,
    fontWeight: 600,
    cursor: 'pointer',
  },
  table: {
    width: '100%',
    borderCollapse: 'separate',
    borderSpacing: 0,
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  th: {
    textAlign: 'left',
    fontSize: typography.sizes.xs,
    fontWeight: 600,
    color: colors.textSecondary,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderBottom: `1px solid ${colors.border}`,
  },
  td: {
    fontSize: typography.sizes.md,
    color: colors.textPrimary,
    padding: `${spacing.sm + 4}px ${spacing.md}px`,
    borderBottom: `1px solid ${colors.border}`,
  },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '4px 10px',
    borderRadius: radius.full,
    fontSize: typography.sizes.xs,
    fontWeight: 600,
  },
  dot: { width: 8, height: 8, borderRadius: radius.full, display: 'inline-block' },
  empty: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacing.xs,
    padding: spacing.xl,
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    textAlign: 'center',
  },
  emptyTitle: { fontSize: typography.sizes.lg, fontWeight: 700, color: colors.textPrimary, margin: 0 },
  muted: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: 0 },
  error: { fontSize: typography.sizes.sm, color: colors.danger, margin: 0, marginBottom: spacing.sm },
  form: { display: 'flex', flexDirection: 'column', gap: spacing.sm, marginTop: spacing.md, textAlign: 'left' },
  field: { display: 'flex', flexDirection: 'column', gap: spacing.xs },
  label: { fontSize: typography.sizes.sm, fontWeight: 500, color: colors.textSecondary },
  input: {
    height: 40,
    padding: `0 ${spacing.sm + 4}px`,
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontSize: typography.sizes.md,
  },
  pairing: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: spacing.xs, marginTop: spacing.md },
  qrBox: {
    alignSelf: 'center',
    padding: spacing.sm,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    marginBottom: spacing.sm,
  },
  manualTitle: { fontSize: typography.sizes.xs, fontWeight: 600, color: colors.textSecondary, margin: 0, textAlign: 'left' },
  copyRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    textAlign: 'left',
  },
  copyLabel: { fontSize: typography.sizes.xs, fontWeight: 600, color: colors.textSecondary, width: 72, flexShrink: 0 },
  copyValue: {
    flex: 1,
    minWidth: 0,
    fontSize: typography.sizes.xs,
    color: colors.textPrimary,
    overflowWrap: 'anywhere',
    userSelect: 'all',
  },
  iconButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 32,
    height: 32,
    border: 'none',
    borderRadius: radius.sm,
    backgroundColor: 'transparent',
    color: colors.textSecondary,
    cursor: 'pointer',
  },
  copied: { fontSize: typography.sizes.xs, fontWeight: 600, color: colors.success },
};
