import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Check, Megaphone, Users, X } from 'lucide-react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type { PendingShiftOffer, ProposeShiftOnMarketPayload, Shift, Site, User } from '@horaires/shared-types';
import { ApiError } from '@horaires/api-client';
import { apiClient } from '../services/AuthService';
import { queryKeys, usePendingOffers, useSiteScope, useUsers } from '../lib/queries';
import { Dialog } from '../components/Dialog';
import { MarketProposalDialog, marketScopeLabel } from '../components/MarketProposalDialog';
import { durationMinutes, formatDurationLabel } from '../lib/date';

const NO_OFFERS: PendingShiftOffer[] = [];
const NO_USERS: User[] = [];
const NO_SITES: Site[] = [];

// Page « Shift market » : tout ce qui est en jeu sur le marché de shifts, en
// deux blocs — les shifts ouverts (publiés par un manager sans titulaire,
// avec ou sans candidat, et leur public) et les échanges proposés par les
// employés (y compris ceux sans preneur). Plusieurs employés peuvent
// candidater sur la même entrée ; le manager choisit lequel approuver.
export function ShiftApprovalPage() {
  const queryClient = useQueryClient();
  // Un employé peut candidater (ou un autre manager valider/rejeter) pendant
  // que cette page reste ouverte : le signal `shifts:changed` recharge les
  // offres en cache (voir lib/queries.ts).
  const offersQuery = usePendingOffers();
  const usersQuery = useUsers();
  const scopeQuery = useSiteScope();
  const offers = offersQuery.data ?? NO_OFFERS;
  const users = usersQuery.data ?? NO_USERS;
  const sites = scopeQuery.data?.sites ?? NO_SITES;
  const isLoading = offersQuery.isPending || usersQuery.isPending || scopeQuery.isPending;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Candidat sélectionné dans le menu déroulant, par offre — par défaut le
  // premier candidat s'il y en a.
  const [selectedCandidate, setSelectedCandidate] = useState<Record<string, string>>({});
  // Shift ouvert dont on modifie le public (MarketProposalDialog).
  const [marketTarget, setMarketTarget] = useState<Shift | null>(null);

  const byStart = (a: PendingShiftOffer, b: PendingShiftOffer) => a.shift.startsAt.localeCompare(b.shift.startsAt);
  const openShifts = useMemo(() => offers.filter((o) => o.kind === 'open_shift').sort(byStart), [offers]);
  const swaps = useMemo(() => offers.filter((o) => o.kind === 'swap').sort(byStart), [offers]);

  useEffect(() => {
    setSelectedCandidate((current) => {
      const next = { ...current };
      for (const offer of offers) {
        if (!next[offer.id] && offer.candidates.length > 0) {
          next[offer.id] = offer.candidates[0].userId;
        }
      }
      return next;
    });
  }, [offers]);

  // Valider ou retirer une offre change aussi le planning (titulaire du shift).
  const load = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.pendingOffers }),
      queryClient.invalidateQueries({ queryKey: queryKeys.shifts }),
    ]);

  const approve = async (offer: PendingShiftOffer) => {
    const userId = selectedCandidate[offer.id];
    if (!userId) return;
    setBusyId(offer.id);
    try {
      await apiClient.approveMarketEntry(offer, userId);
      await load();
    } catch (err) {
      // Le backend refuse (409) si le candidat choisi a depuis récupéré un
      // shift qui chevauche celui-ci dans le temps, ou s'est déclaré
      // indisponible — sans ce catch, l'erreur passait inaperçue et le
      // bouton semblait ne rien faire pour la ligne.
      setErrorMessage(err instanceof ApiError ? err.message : "Impossible de valider cet échange");
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (offer: PendingShiftOffer) => {
    setBusyId(offer.id);
    try {
      await apiClient.rejectMarketEntry(offer);
      await load();
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : "Impossible de retirer cette offre");
    } finally {
      setBusyId(null);
    }
  };

  const proposeOnMarket = async (shiftId: string, payload: ProposeShiftOnMarketPayload) => {
    await apiClient.proposeShiftOnMarket(shiftId, payload);
    await load();
  };

  const siteName = (siteId: string) => sites.find((s) => s.id === siteId)?.name ?? siteId;
  const userName = (userId: string) => {
    const u = users.find((candidate) => candidate.id === userId);
    return u ? `${u.firstName} ${u.lastName}` : userId;
  };

  const shiftCell = (offer: PendingShiftOffer) => (
    <>
      <span style={styles.shiftMain}>
        {new Date(offer.shift.startsAt).toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short' })}{' '}
        · {time(offer.shift.startsAt)}–{time(offer.shift.endsAt)}
      </span>
      <span style={styles.shiftSub}>
        {formatDurationLabel(durationMinutes(offer.shift.startsAt, offer.shift.endsAt))}
        {offer.shift.roleNeeded ? ` · ${offer.shift.roleNeeded}` : ''}
      </span>
    </>
  );

  const candidateCell = (offer: PendingShiftOffer) =>
    offer.candidates.length > 0 ? (
      <select
        style={styles.select}
        value={selectedCandidate[offer.id] ?? ''}
        onChange={(e) => setSelectedCandidate((prev) => ({ ...prev, [offer.id]: e.target.value }))}
      >
        {offer.candidates.map((c) => (
          <option key={c.id} value={c.userId}>
            {userName(c.userId)}
          </option>
        ))}
      </select>
    ) : (
      <span style={styles.noCandidate}>Aucun candidat pour l'instant</span>
    );

  const actionsCell = (offer: PendingShiftOffer) => {
    const busy = busyId === offer.id;
    const hasCandidates = offer.candidates.length > 0;
    const isSwap = offer.kind === 'swap';
    return (
      <div style={styles.actions}>
        <button
          className="btn"
          style={styles.approveButton}
          disabled={busy || !hasCandidates}
          onClick={() => approve(offer)}
          title={hasCandidates ? undefined : 'Aucun candidat à valider'}
        >
          <Check size={14} strokeWidth={2.5} />
          Valider
        </button>
        {isSwap || hasCandidates ? (
          <button
            className="btn"
            style={styles.rejectButton}
            disabled={busy}
            onClick={() => reject(offer)}
            title={isSwap ? 'Retirer cette offre du marché' : 'Refuser les candidatures (le shift reste sur le marché)'}
          >
            <X size={14} strokeWidth={2.5} />
            {isSwap ? 'Retirer' : 'Refuser'}
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <div>
      <h1 style={styles.title}>Shift market</h1>
      <p style={styles.intro}>
        Les shifts ouverts publiés sans titulaire et les échanges proposés par les employés. Quand plusieurs personnes
        candidatent, choisissez-en une puis validez.
      </p>

      {isLoading ? (
        <p style={styles.muted}>Chargement…</p>
      ) : (
        <>
          <section style={styles.section}>
            <div style={styles.sectionHeader}>
              <Megaphone size={18} color={colors.accent} />
              <h2 style={styles.sectionTitle}>Shifts ouverts</h2>
              <span style={styles.count}>{openShifts.length}</span>
            </div>
            <p style={styles.hint}>
              Publiés par un manager sans titulaire : ils apparaissent sur le marché de l'app mobile pour le public choisi.
            </p>
            {openShifts.length === 0 ? (
              <p style={styles.empty}>Aucun shift ouvert à venir — publiez un shift sans titulaire depuis le planning.</p>
            ) : (
              <div style={styles.tableWrap}>
                <table className="data-table" style={styles.table}>
                  <thead>
                    <tr>
                      <th style={styles.th}>Shift</th>
                      <th style={styles.th}>Magasin</th>
                      <th style={styles.th}>Proposé à</th>
                      <th style={styles.th}>Candidats</th>
                      <th style={styles.th} />
                    </tr>
                  </thead>
                  <tbody>
                    {openShifts.map((offer) => (
                      <tr key={offer.id}>
                        <td style={styles.td}>{shiftCell(offer)}</td>
                        <td style={styles.td}>{siteName(offer.shift.siteId)}</td>
                        <td style={styles.td}>
                          <button
                            className="btn"
                            style={styles.audienceButton}
                            onClick={() => setMarketTarget(offer.shift)}
                            title="Changer à qui ce shift est proposé"
                          >
                            <Users size={13} />
                            {marketScopeLabel(offer.shift)}
                          </button>
                        </td>
                        <td style={styles.td}>
                          {candidateCell(offer)}
                          {offer.candidates.length > 1 ? (
                            <span style={styles.shiftSub}>{offer.candidates.length} candidats</span>
                          ) : null}
                        </td>
                        <td style={styles.td}>{actionsCell(offer)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section style={styles.section}>
            <div style={styles.sectionHeader}>
              <ArrowLeftRight size={18} color={colors.primary} />
              <h2 style={styles.sectionTitle}>Échanges entre employés</h2>
              <span style={styles.count}>{swaps.length}</span>
            </div>
            <p style={styles.hint}>
              Un employé cède un de ses shifts : il le garde tant que vous n'avez pas validé un remplaçant.
            </p>
            {swaps.length === 0 ? (
              <p style={styles.empty}>Aucun échange en cours.</p>
            ) : (
              <div style={styles.tableWrap}>
                <table className="data-table" style={styles.table}>
                  <thead>
                    <tr>
                      <th style={styles.th}>Shift</th>
                      <th style={styles.th}>Magasin</th>
                      <th style={styles.th}>Proposé par</th>
                      <th style={styles.th}>Candidat</th>
                      <th style={styles.th} />
                    </tr>
                  </thead>
                  <tbody>
                    {swaps.map((offer) => (
                      <tr key={offer.id}>
                        <td style={styles.td}>{shiftCell(offer)}</td>
                        <td style={styles.td}>{siteName(offer.shift.siteId)}</td>
                        <td style={styles.td}>{offer.offeredBy ? userName(offer.offeredBy) : '—'}</td>
                        <td style={styles.td}>{candidateCell(offer)}</td>
                        <td style={styles.td}>{actionsCell(offer)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <MarketProposalDialog
        shift={marketTarget}
        sites={sites}
        users={users}
        onClose={() => setMarketTarget(null)}
        onSave={proposeOnMarket}
      />

      <Dialog
        open={errorMessage !== null}
        variant="warning"
        title="Action impossible"
        message={errorMessage ?? ''}
        cancelLabel="Compris"
        onClose={() => setErrorMessage(null)}
      />
    </div>
  );
}

function time(iso: string) {
  return new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
}

const styles: Record<string, React.CSSProperties> = {
  title: { fontSize: typography.sizes['2xl'], fontWeight: 700, color: colors.textPrimary, margin: 0 },
  intro: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: `${spacing.xs}px 0 ${spacing.lg}px` },
  section: { marginBottom: spacing.xl },
  sectionHeader: { display: 'flex', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { fontSize: typography.sizes.lg, fontWeight: 700, color: colors.textPrimary, margin: 0 },
  count: {
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.textSecondary,
    backgroundColor: colors.background,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.full,
    padding: '1px 8px',
  },
  hint: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: `2px 0 ${spacing.sm}px` },
  empty: { fontSize: typography.sizes.sm, color: colors.textSecondary, fontStyle: 'italic', margin: 0 },
  shiftMain: { display: 'block', fontWeight: 600, textTransform: 'capitalize' },
  shiftSub: { display: 'block', fontSize: typography.sizes.xs, color: colors.textSecondary, marginTop: 2 },
  audienceButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: `2px ${spacing.sm}px`,
    borderRadius: radius.full,
    border: `1px solid ${colors.accent}`,
    backgroundColor: colors.accentTint,
    color: colors.accent,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  muted: { color: colors.textSecondary },
  tableWrap: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    border: `1px solid ${colors.border}`,
    overflowX: 'auto',
    boxShadow: shadows.sm,
  },
  table: { width: '100%', minWidth: 720, borderCollapse: 'collapse' },
  th: {
    textAlign: 'left',
    padding: spacing.sm,
    borderBottom: `1px solid ${colors.border}`,
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
  },
  td: { padding: spacing.sm, borderBottom: `1px solid ${colors.border}`, color: colors.textPrimary },
  select: {
    padding: `${spacing.xs}px ${spacing.sm}px`,
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
  },
  noCandidate: { fontSize: typography.sizes.sm, color: colors.textSecondary, fontStyle: 'italic' },
  openSlot: {
    fontSize: typography.sizes.sm,
    fontWeight: 600,
    color: colors.accent,
    backgroundColor: colors.accentTint,
    padding: `2px ${spacing.sm}px`,
    borderRadius: radius.full,
  },
  actions: { display: 'flex', gap: spacing.xs },
  approveButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: `${spacing.xs}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: colors.primary,
    color: colors.surface,
    fontWeight: 600,
    cursor: 'pointer',
  },
  rejectButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: `${spacing.xs}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textSecondary,
    fontWeight: 600,
    cursor: 'pointer',
  },
};
