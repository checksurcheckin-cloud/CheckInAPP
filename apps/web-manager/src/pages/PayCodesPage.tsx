import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Save, Sparkles, X } from 'lucide-react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type {
  PayCodeConfidence,
  PayCodeDefinition,
  PayCodeExportUnit,
  PayCodeFamily,
  PayCodeStatus,
  PayCodeSuggestionResult,
  PayCodeUnit,
} from '@horaires/shared-types';
import { ApiError } from '@horaires/api-client';
import { apiClient } from '../services/AuthService';
import { queryKeys } from '../lib/queries';

type Row = { externalCode: string; externalLabel: string; exportUnit: PayCodeExportUnit };
// Clé `${code}|${status}` — une ligne générale ('all') et d'éventuelles
// surcharges par catégorie de travailleur.
type Draft = Record<string, Row>;
type Suggestion = PayCodeSuggestionResult['suggestions'][number];

const FAMILIES: { family: PayCodeFamily; title: string; hint: string }[] = [
  { family: 'worked', title: 'Heures prestées', hint: 'Une seule par heure travaillée.' },
  {
    family: 'supplement',
    title: 'Suppléments',
    hint: "S'ajoutent aux heures prestées sans les remplacer (2 h un dimanche de nuit = heures normales + dimanche + nuit).",
  },
  { family: 'absence', title: 'Absences', hint: 'Le non presté : congés, maladie, chômage temporaire…' },
];

const STATUS_LABELS: Record<PayCodeStatus, string> = {
  all: 'Tous',
  blue_collar: 'Ouvriers',
  white_collar: 'Employés',
  student: 'Étudiants',
  flexi_job: 'Flexi-jobs',
};
const OVERRIDE_STATUSES: PayCodeStatus[] = ['blue_collar', 'white_collar', 'student', 'flexi_job'];

const UNIT_LABELS: Record<PayCodeExportUnit, string> = {
  hours_decimal: 'Heures (7,50)',
  hours_hhmm: 'Heures (7:30)',
  days: 'Jours',
};
const CATALOG_UNIT: Record<PayCodeUnit, string> = { hours: 'heures', days: 'jours', hours_or_days: 'heures ou jours' };

const CONFIDENCE: Record<PayCodeConfidence, { label: string; bg: string; fg: string }> = {
  high: { label: 'Sûr', bg: colors.successTint, fg: colors.success },
  medium: { label: 'Probable', bg: colors.primaryTint, fg: colors.primary },
  low: { label: 'À vérifier', bg: colors.warningTint, fg: colors.warning },
  none: { label: 'Non trouvé', bg: colors.background, fg: colors.textSecondary },
};

const ACCEPT = '.pdf,.csv,.txt,.tsv,.png,.jpg,.jpeg,.webp';

function allowedUnits(unit: PayCodeUnit): PayCodeExportUnit[] {
  if (unit === 'hours') return ['hours_decimal', 'hours_hhmm'];
  if (unit === 'days') return ['days'];
  return ['hours_decimal', 'hours_hhmm', 'days'];
}

function defaultUnit(unit: PayCodeUnit): PayCodeExportUnit {
  return unit === 'days' ? 'days' : 'hours_decimal';
}

const key = (code: string, status: PayCodeStatus) => `${code}|${status}`;

function normalize(d: Draft) {
  return JSON.stringify(
    Object.entries(d)
      .filter(([, r]) => r.externalCode.trim())
      .map(([k, r]) => [k, r.externalCode.trim(), r.externalLabel.trim(), r.exportUnit])
      .sort(),
  );
}

// Codes de paie (admin, décision #43) : pour chaque code de prestation
// CheckIn, le code correspondant chez le secrétariat social de l'entreprise
// — éventuellement différent selon le statut (ouvrier, employé, étudiant,
// flexi). L'IA peut pré-remplir depuis un document du secrétariat ; rien
// n'est enregistré sans validation de l'admin.
export function PayCodesPage() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: queryKeys.payCodes, queryFn: () => apiClient.getPayCodes() });
  const data = query.data;

  const saved = useMemo<Draft>(() => {
    const d: Draft = {};
    for (const m of data?.mappings ?? []) {
      d[key(m.code, m.status)] = { externalCode: m.externalCode, externalLabel: m.externalLabel ?? '', exportUnit: m.exportUnit };
    }
    return d;
  }, [data]);
  // Surcharges affichées par code (enregistrées ou ajoutées dans ce brouillon).
  const savedOverrides = useMemo(() => {
    const o: Record<string, PayCodeStatus[]> = {};
    for (const m of data?.mappings ?? []) if (m.status !== 'all') o[m.code] = [...(o[m.code] ?? []), m.status];
    return o;
  }, [data]);

  const [draft, setDraft] = useState<Draft>({});
  const [overrides, setOverrides] = useState<Record<string, PayCodeStatus[]>>({});
  const [suggestions, setSuggestions] = useState<Record<string, Suggestion>>({});
  const [unused, setUnused] = useState<PayCodeSuggestionResult['unusedExternalCodes']>([]);
  const [verified, setVerified] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(saved);
    setOverrides(savedOverrides);
  }, [saved, savedOverrides]);

  const dirty = normalize(draft) !== normalize(saved);
  // Une proposition de l'IA est en jeu dans ce qui sera enregistré.
  const aiInDraft = Object.values(suggestions).some(
    (s) => s.externalCode && draft[key(s.code, 'all')]?.externalCode.trim() === s.externalCode,
  );

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const rowOf = (c: PayCodeDefinition, status: PayCodeStatus): Row =>
    draft[key(c.code, status)] ?? { externalCode: '', externalLabel: '', exportUnit: defaultUnit(c.unit) };

  const patch = (c: PayCodeDefinition, status: PayCodeStatus, change: Partial<Row>) =>
    setDraft((d) => ({ ...d, [key(c.code, status)]: { ...rowOf(c, status), ...d[key(c.code, status)], ...change } }));

  const addOverride = (code: string, status: PayCodeStatus) =>
    setOverrides((o) => ({ ...o, [code]: [...(o[code] ?? []), status] }));

  const removeOverride = (code: string, status: PayCodeStatus) => {
    setOverrides((o) => ({ ...o, [code]: (o[code] ?? []).filter((s) => s !== status) }));
    setDraft((d) => {
      const next = { ...d };
      delete next[key(code, status)];
      return next;
    });
  };

  const analyze = async (file: File | undefined) => {
    if (!file || !data) return;
    setError(null);
    setNotice(null);
    setIsAnalyzing(true);
    try {
      const result = await apiClient.suggestPayCodes(file, file.name);
      const units = new Map(data.catalog.map((c) => [c.code, c.unit]));
      setDraft((d) => {
        const next = { ...d };
        for (const s of result.suggestions) {
          if (!s.externalCode) continue;
          const k = key(s.code, 'all');
          next[k] = {
            externalCode: s.externalCode,
            externalLabel: s.externalLabel ?? next[k]?.externalLabel ?? '',
            exportUnit: next[k]?.exportUnit ?? defaultUnit(units.get(s.code) ?? 'hours'),
          };
        }
        return next;
      });
      setSuggestions(Object.fromEntries(result.suggestions.map((s) => [s.code, s])));
      setUnused(result.unusedExternalCodes);
      setVerified(false);
      const proposed = result.suggestions.filter((s) => s.externalCode);
      const toCheck = proposed.filter((s) => s.confidence !== 'high').length;
      setNotice(
        `${proposed.length} correspondance(s) proposée(s), dont ${toCheck} à vérifier de près. Rien n'est enregistré : relisez chaque ligne, puis enregistrez.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "L'analyse du document a échoué");
    } finally {
      setIsAnalyzing(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const save = async () => {
    if (!data) return;
    setError(null);
    setIsSaving(true);
    try {
      await apiClient.savePayCodes({
        mappings: Object.entries(draft)
          .filter(([, r]) => r.externalCode.trim())
          .map(([k, r]) => {
            const [code, status] = k.split('|') as [string, PayCodeStatus];
            return {
              code,
              status,
              externalCode: r.externalCode.trim(),
              externalLabel: r.externalLabel.trim() || null,
              exportUnit: r.exportUnit,
            };
          }),
        aiVerified: aiInDraft ? verified : undefined,
      });
      setSuggestions({});
      setUnused([]);
      setVerified(false);
      setNotice('Codes de paie enregistrés.');
      await queryClient.invalidateQueries({ queryKey: queryKeys.payCodes });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Échec de l'enregistrement");
    } finally {
      setIsSaving(false);
    }
  };

  const reset = () => {
    setDraft(saved);
    setOverrides(savedOverrides);
    setSuggestions({});
    setUnused([]);
    setVerified(false);
    setNotice(null);
  };

  const mappedCount = data ? data.catalog.filter((c) => rowOf(c, 'all').externalCode.trim()).length : 0;

  const mappingInputs = (c: PayCodeDefinition, status: PayCodeStatus) => {
    const row = rowOf(c, status);
    const units = allowedUnits(c.unit);
    return (
      <>
        <input
          style={{ ...styles.input, ...styles.colCode }}
          value={row.externalCode}
          maxLength={40}
          placeholder="—"
          aria-label={`Code secrétariat pour ${c.code} (${STATUS_LABELS[status]})`}
          onChange={(e) => patch(c, status, { externalCode: e.target.value })}
        />
        <input
          style={{ ...styles.input, ...styles.colLabel }}
          value={row.externalLabel}
          maxLength={120}
          aria-label={`Libellé secrétariat pour ${c.code} (${STATUS_LABELS[status]})`}
          onChange={(e) => patch(c, status, { externalLabel: e.target.value })}
        />
        <select
          style={{ ...styles.input, ...styles.colUnit }}
          value={row.exportUnit}
          disabled={units.length === 1}
          aria-label="Unité d'export"
          onChange={(e) => patch(c, status, { exportUnit: e.target.value as PayCodeExportUnit })}
        >
          {units.map((u) => (
            <option key={u} value={u}>
              {UNIT_LABELS[u]}
            </option>
          ))}
        </select>
      </>
    );
  };

  return (
    <div>
      <h1 style={styles.title}>Codes de paie</h1>
      <p style={styles.intro}>
        CheckIn transmet à votre secrétariat social des heures validées, classées par code de prestation ; le calcul de
        la paie reste chez lui. Indiquez pour chaque code CheckIn le code correspondant de votre dossier — vous ne les
        connaissez pas ? Demandez à votre gestionnaire de dossier « la liste des codes de prestation de notre dossier ».
        Un code laissé vide n'est pas exporté.
      </p>

      {query.isPending ? (
        <p style={styles.muted}>Chargement…</p>
      ) : !data ? (
        <p style={styles.error}>Impossible de charger les codes de paie.</p>
      ) : (
        <>
          <div style={styles.aiCard}>
            <div style={styles.aiIcon}>
              <Sparkles size={20} color={colors.primary} />
            </div>
            <div style={{ flex: 1, minWidth: 240 }}>
              <strong style={styles.aiTitle}>Pré-remplir depuis un document de votre secrétariat social</strong>
              <p style={styles.aiText}>
                Liste de codes (PDF, CSV, TXT) ou capture d'écran. L'IA propose une correspondance pour chaque code, avec
                son niveau de confiance ; vous relisez et validez avant d'enregistrer. N'envoyez pas de fiche de paie ni de
                document contenant des données personnelles.
              </p>
              {!data.aiAvailable ? (
                <p style={styles.aiOff}>L'import par IA n'est pas activé sur ce serveur : saisie manuelle uniquement.</p>
              ) : null}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPT}
              style={{ display: 'none' }}
              onChange={(e) => void analyze(e.target.files?.[0])}
            />
            <button
              className="btn btn-gradient"
              style={styles.primaryButton}
              disabled={!data.aiAvailable || isAnalyzing}
              onClick={() => fileInput.current?.click()}
            >
              <FileUp size={16} />
              {isAnalyzing ? 'Analyse en cours…' : 'Choisir un document'}
            </button>
          </div>

          {notice ? <p style={styles.notice}>{notice}</p> : null}
          {error ? <p style={styles.error}>{error}</p> : null}

          {FAMILIES.map(({ family, title, hint }) => (
            <section key={family} style={styles.section}>
              <h2 style={styles.sectionTitle}>{title}</h2>
              <p style={styles.hint}>{hint}</p>
              <div style={styles.table}>
                <div style={styles.headRow}>
                  <span style={{ flex: 2 }}>Code CheckIn</span>
                  <span style={styles.colCode}>Votre code</span>
                  <span style={styles.colLabel}>Libellé chez le secrétariat</span>
                  <span style={styles.colUnit}>Unité d'export</span>
                </div>
                {data.catalog
                  .filter((c) => c.family === family)
                  .map((c) => {
                    const s = suggestions[c.code];
                    const toCheck = s && s.externalCode && s.confidence !== 'high';
                    const shown = overrides[c.code] ?? [];
                    const available = OVERRIDE_STATUSES.filter((st) => !shown.includes(st));
                    return (
                      <div key={c.code} style={{ ...styles.block, ...(toCheck ? styles.rowToCheck : {}) }}>
                        <div style={styles.row}>
                          <div style={{ flex: 2, minWidth: 240 }}>
                            <div style={styles.codeLine}>
                              <code style={styles.code}>{c.code}</code>
                              <strong style={styles.label}>{c.label}</strong>
                              {s ? (
                                <span
                                  style={{
                                    ...styles.badge,
                                    backgroundColor: CONFIDENCE[s.confidence].bg,
                                    color: CONFIDENCE[s.confidence].fg,
                                  }}
                                >
                                  {CONFIDENCE[s.confidence].label}
                                </span>
                              ) : null}
                            </div>
                            <span style={styles.description}>
                              Rubrique : {c.mappingHint}
                            </span>
                            <div style={styles.tags}>
                              <span style={styles.tag}>{CATALOG_UNIT[c.unit]}</span>
                              <span style={styles.tag}>Source : {c.source}</span>
                              {c.proof ? <span style={styles.tag}>Justificatif : {c.proof}</span> : null}
                              {c.requiresReason ? <span style={styles.tagStrong}>Motif exporté</span> : null}
                              {c.jointCommittee ? <span style={styles.tagStrong}>CP {c.jointCommittee} uniquement</span> : null}
                            </div>
                            {s && s.reason ? <span style={styles.reason}>IA : {s.reason}</span> : null}
                          </div>
                          {mappingInputs(c, 'all')}
                        </div>

                        {shown.map((status) => (
                          <div key={status} style={styles.overrideRow}>
                            <div style={{ flex: 2, minWidth: 240, display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={styles.statusTag}>Pour les {STATUS_LABELS[status].toLowerCase()}</span>
                              <button
                                className="btn btn-icon"
                                style={styles.iconButton}
                                title="Retirer ce code spécifique"
                                onClick={() => removeOverride(c.code, status)}
                              >
                                <X size={13} />
                              </button>
                            </div>
                            {mappingInputs(c, status)}
                          </div>
                        ))}

                        {available.length > 0 ? (
                          <select
                            style={styles.addOverride}
                            value=""
                            onChange={(e) => e.target.value && addOverride(c.code, e.target.value as PayCodeStatus)}
                          >
                            <option value="">+ Code différent pour une catégorie…</option>
                            {available.map((st) => (
                              <option key={st} value={st}>
                                {STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        ) : null}
                      </div>
                    );
                  })}
              </div>
            </section>
          ))}

          {unused.length > 0 ? (
            <section style={styles.section}>
              <h2 style={styles.sectionTitle}>Codes du document non utilisés</h2>
              <p style={styles.hint}>
                Trouvés dans le document mais rattachés à aucun code CheckIn (par exemple les codes propres à une
                catégorie : ajoutez-les avec « Code différent pour une catégorie »).
              </p>
              <div style={styles.unusedList}>
                {unused.map((u) => (
                  <span key={u.code} style={styles.unusedChip}>
                    <code>{u.code}</code>
                    {u.label ? ` · ${u.label}` : ''}
                  </span>
                ))}
              </div>
            </section>
          ) : null}

          {dirty ? (
            <div style={styles.saveBar}>
              <span style={styles.saveText}>
                {mappedCount} code{mappedCount > 1 ? 's' : ''} renseigné{mappedCount > 1 ? 's' : ''} sur {data.catalog.length}{' '}
                · modifications non enregistrées
              </span>
              {aiInDraft ? (
                <label style={styles.verify}>
                  <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
                  J'ai vérifié chaque correspondance
                </label>
              ) : null}
              <button className="btn" style={styles.secondaryButton} disabled={isSaving} onClick={reset}>
                Annuler
              </button>
              <button
                className="btn btn-gradient"
                style={styles.primaryButton}
                disabled={isSaving || (aiInDraft && !verified)}
                title={aiInDraft && !verified ? 'Cochez « J’ai vérifié chaque correspondance »' : undefined}
                onClick={() => void save()}
              >
                <Save size={15} />
                {isSaving ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  title: { fontSize: typography.sizes['2xl'], fontWeight: 700, color: colors.textPrimary, margin: 0 },
  intro: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: `${spacing.xs}px 0 ${spacing.lg}px`, maxWidth: 780, lineHeight: 1.5 },
  muted: { color: colors.textSecondary },
  error: { color: colors.danger, fontSize: typography.sizes.sm },
  notice: {
    fontSize: typography.sizes.sm,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    backgroundColor: colors.primaryTint,
    color: colors.textPrimary,
  },
  aiCard: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
    flexWrap: 'wrap',
    padding: spacing.md,
    borderRadius: radius.lg,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    boxShadow: shadows.sm,
    marginBottom: spacing.md,
  },
  aiIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.primaryTint,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiTitle: { color: colors.textPrimary, fontSize: typography.sizes.md },
  aiText: { margin: '2px 0 0', fontSize: typography.sizes.sm, color: colors.textSecondary, lineHeight: 1.45 },
  aiOff: { margin: '4px 0 0', fontSize: typography.sizes.sm, color: colors.warning, fontWeight: 600 },
  section: { marginTop: spacing.lg },
  sectionTitle: { fontSize: typography.sizes.lg, fontWeight: 700, color: colors.textPrimary, margin: 0 },
  hint: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: `2px 0 ${spacing.sm}px` },
  table: {
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  headRow: {
    display: 'flex',
    gap: spacing.md,
    padding: `${spacing.sm}px ${spacing.md}px`,
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    backgroundColor: colors.background,
  },
  block: { borderTop: `1px solid ${colors.border}`, padding: `${spacing.sm}px ${spacing.md}px` },
  row: { display: 'flex', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap' },
  overrideRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
    flexWrap: 'wrap',
    marginTop: spacing.xs,
    paddingTop: spacing.xs,
    borderTop: `1px dashed ${colors.border}`,
  },
  rowToCheck: { backgroundColor: colors.warningTint },
  codeLine: { display: 'flex', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  code: {
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.textSecondary,
    backgroundColor: colors.background,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.sm,
    padding: '1px 6px',
  },
  label: { fontSize: typography.sizes.sm, color: colors.textPrimary },
  badge: { fontSize: 11, fontWeight: 700, borderRadius: radius.full, padding: '1px 8px' },
  description: { display: 'block', fontSize: typography.sizes.xs, color: colors.textSecondary, marginTop: 2 },
  tags: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  tag: {
    fontSize: 10.5,
    color: colors.textSecondary,
    backgroundColor: colors.background,
    borderRadius: radius.full,
    padding: '1px 7px',
  },
  tagStrong: {
    fontSize: 10.5,
    fontWeight: 700,
    color: colors.primary,
    backgroundColor: colors.primaryTint,
    borderRadius: radius.full,
    padding: '1px 7px',
  },
  statusTag: {
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.accent,
    backgroundColor: colors.accentTint,
    borderRadius: radius.full,
    padding: '2px 8px',
  },
  iconButton: { border: 'none', background: 'transparent', color: colors.textSecondary, cursor: 'pointer', padding: 2 },
  addOverride: {
    marginTop: spacing.xs,
    border: 'none',
    background: 'transparent',
    color: colors.primary,
    fontWeight: 600,
    fontSize: typography.sizes.xs,
    cursor: 'pointer',
    padding: 0,
  },
  reason: { display: 'block', fontSize: typography.sizes.xs, color: colors.warning, marginTop: 4, fontStyle: 'italic' },
  colCode: { width: 120, flexShrink: 0 },
  colLabel: { flex: 1.2, minWidth: 150 },
  colUnit: { width: 130, flexShrink: 0 },
  input: {
    padding: `6px ${spacing.sm}px`,
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontSize: typography.sizes.sm,
  },
  unusedList: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  unusedChip: {
    fontSize: typography.sizes.xs,
    backgroundColor: colors.background,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.full,
    padding: '3px 10px',
    color: colors.textPrimary,
  },
  saveBar: {
    position: 'sticky',
    bottom: 0,
    marginTop: spacing.lg,
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
    flexWrap: 'wrap',
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.lg,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    boxShadow: shadows.md,
  },
  saveText: { flex: 1, fontSize: typography.sizes.sm, fontWeight: 600, color: colors.textPrimary },
  verify: { display: 'flex', alignItems: 'center', gap: 6, fontSize: typography.sizes.sm, fontWeight: 600, color: colors.warning },
  primaryButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondaryButton: {
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
};

