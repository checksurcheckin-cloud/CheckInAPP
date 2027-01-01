import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileDown } from 'lucide-react';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import { apiClient } from '../services/AuthService';
import { queryKeys } from '../lib/queries';
import { dialogStyles } from './ContractDialog';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice, loadError } from './ErrorNotice';

const CATEGORY: Record<string, string> = {
  all: 'toutes catégories',
  blue_collar: 'ouvriers',
  white_collar: 'employés',
  student: 'étudiants',
  flexi_job: 'flexi-jobs',
};

function saveFile(fileName: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Export du mois clôturé d'un magasin vers le secrétariat social (admin,
// décision #46) : aperçu, ce qui bloque, puis le fichier — gardé avec son
// empreinte.
export function PayrollExportDialog({
  month,
  siteId,
  siteName,
  onClose,
}: {
  month: string;
  siteId: string;
  siteName: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const key = [...queryKeys.workEntries, 'export', month, siteId];
  const query = useQuery({ queryKey: key, queryFn: () => apiClient.getPayrollExportPreview(month, siteId) });
  const data = query.data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorState>(null);
  const s = dialogStyles;

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await apiClient.createPayrollExport(month, siteId);
      saveFile(file.fileName, file.content);
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (err) {
      setError(failure(err, 'exportPayroll', generate));
    } finally {
      setBusy(false);
    }
  };

  const redownload = async (id: string) => {
    setError(null);
    try {
      const file = await apiClient.downloadPayrollExport(id);
      saveFile(file.fileName, file.content);
    } catch (err) {
      setError(failure(err, 'exportPayroll', () => redownload(id)));
    }
  };

  const issues = data?.issues;

  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={{ ...s.box, width: 760, maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 style={s.title}>Export pour le secrétariat social · {siteName}</h2>
          <p style={s.subtitle}>
            Les prestations validées du mois pour ce magasin, une ligne par employé, jour et code, avec le code de votre
            secrétariat.
            Importez le fichier dans son portail, ou transmettez-le à votre gestionnaire de dossier.
          </p>
        </div>

        {loadError('loadWorkEntries', query) ?? (query.isPending || !data ? (
          <p style={s.hint}>Préparation…</p>
        ) : (
          <>
            {data.periodStatus !== 'closed' ? (
              <p style={styles.warning}>Le mois de ce magasin doit être clôturé avant l'export.</p>
            ) : null}

            {issues && issues.unmappedCodes.length > 0 ? (
              <div style={styles.issue}>
                <strong>Codes sans correspondance</strong> — sans eux, ces heures disparaîtraient de la paie.{' '}
                <Link to="/pay-codes" onClick={onClose}>
                  Compléter les codes de paie
                </Link>
                <ul style={styles.list}>
                  {issues.unmappedCodes.map((u) => (
                    <li key={`${u.code}-${u.status}`}>
                      <code>{u.code}</code> pour les {CATEGORY[u.status] ?? u.status} ({u.employees.join(', ')})
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {issues && issues.missingPayrollIds.length > 0 ? (
              <div style={styles.issue}>
                <strong>Matricule secrétariat manquant</strong>{' '}
                <Link to="/team" onClick={onClose}>
                  Compléter dans Équipe (colonne Contrat)
                </Link>
                <ul style={styles.list}>
                  {issues.missingPayrollIds.map((m) => (
                    <li key={m.userId}>{m.name}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {issues && issues.unitMismatches.length > 0 ? (
              <div style={styles.issue}>
                <strong>Unités incompatibles</strong> — CheckIn ne convertit pas heures et jours.{' '}
                <Link to="/pay-codes" onClick={onClose}>
                  Revoir l'unité d'export
                </Link>
                <ul style={styles.list}>
                  {issues.unitMismatches.map((u) => (
                    <li key={`${u.code}-${u.entryUnit}`}>
                      <code>{u.code}</code> : prestation en {u.entryUnit === 'days' ? 'jours' : 'heures'}, export en{' '}
                      {u.exportUnit === 'days' ? 'jours' : 'heures'}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div>
              <strong style={styles.previewTitle}>
                Aperçu — {data.rowCount} ligne{data.rowCount > 1 ? 's' : ''}
              </strong>
              {data.rows.length === 0 ? (
                <p style={s.hint}>Aucune prestation validée à exporter.</p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        {['Matricule', 'Nom', 'Statut', 'Date', 'Code CheckIn', 'Code secrétariat', 'Quantité', 'Unité', 'Motif'].map((h) => (
                          <th key={h} style={styles.th}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((r, i) => (
                        <tr key={i}>
                          {r.map((c, j) => (
                            <td key={j} style={styles.td}>
                              {c}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.rowCount > data.rows.length ? (
                    <p style={s.hint}>… et {data.rowCount - data.rows.length} autres lignes dans le fichier.</p>
                  ) : null}
                </div>
              )}
            </div>

            {data.exports.length > 0 ? (
              <div>
                <strong style={styles.previewTitle}>Exports déjà générés</strong>
                {data.exports.map((e) => (
                  <div key={e.id} style={styles.exportRow}>
                    <span>{new Date(e.createdAt).toLocaleString('fr-BE', { dateStyle: 'short', timeStyle: 'short' })}</span>
                    <span>{e.rowCount} lignes</span>
                    {e.isCorrection ? <span style={styles.correction}>rectificatif</span> : null}
                    <code style={styles.hash} title={`Empreinte SHA-256 : ${e.fileHash}`}>
                      {e.fileHash.slice(0, 12)}…
                    </code>
                    <div style={{ flex: 1 }} />
                    <button className="btn" style={styles.link} onClick={() => void redownload(e.id)}>
                      <Download size={13} /> Re-télécharger
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ))}

        <ErrorNotice error={error} />

        <div style={s.actions}>
          <button className="btn" style={s.secondaryButton} onClick={onClose}>
            Fermer
          </button>
          <button
            className="btn"
            style={{ ...s.primaryButton, display: 'flex', alignItems: 'center', gap: 6 }}
            disabled={busy || !data || data.blocking || data.periodStatus !== 'closed' || data.rowCount === 0}
            onClick={() => void generate()}
          >
            <FileDown size={15} />
            {busy ? 'Génération…' : data && data.exports.length > 0 ? 'Générer un export rectificatif' : 'Générer et télécharger'}
          </button>
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  warning: { color: colors.warning, fontWeight: 600, fontSize: typography.sizes.sm, margin: 0 },
  issue: {
    fontSize: typography.sizes.sm,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    backgroundColor: colors.dangerTint,
    border: `1px solid ${colors.border}`,
    color: colors.textPrimary,
  },
  list: { margin: `${spacing.xs}px 0 0`, paddingLeft: spacing.lg },
  previewTitle: { display: 'block', fontSize: typography.sizes.sm, marginBottom: spacing.xs, color: colors.textPrimary },
  tableWrap: { overflowX: 'auto', border: `1px solid ${colors.border}`, borderRadius: radius.md },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: typography.sizes.xs },
  th: { textAlign: 'left', padding: '4px 6px', backgroundColor: colors.background, color: colors.textSecondary, whiteSpace: 'nowrap' },
  td: { padding: '4px 6px', borderTop: `1px solid ${colors.border}`, whiteSpace: 'nowrap', color: colors.textPrimary },
  exportRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
    padding: `${spacing.xs}px 0`,
    borderTop: `1px solid ${colors.border}`,
    fontSize: typography.sizes.sm,
  },
  correction: { fontSize: 11, fontWeight: 700, color: colors.warning, backgroundColor: colors.warningTint, borderRadius: radius.full, padding: '1px 8px' },
  hash: { fontSize: typography.sizes.xs, color: colors.textSecondary },
  link: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    border: 'none',
    background: 'transparent',
    color: colors.primary,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
    padding: 0,
  },
};
