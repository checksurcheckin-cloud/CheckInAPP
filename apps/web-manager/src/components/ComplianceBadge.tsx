import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import { colors, radius, shadows, typography } from '@horaires/ui-tokens';
import type { ComplianceViolation } from '@horaires/shared-types';
import { worstSeverity } from '../lib/compliance';

type Props = {
  violations: ComplianceViolation[];
  // Avec le nombre d'alertes (ligne employé) ou icône seule (carte de shift).
  showCount?: boolean;
};

const TOOLTIP_WIDTH = 300;

// Pastille d'alerte de conformité — rouge pour une infraction, ambre pour un
// point à vérifier. Le détail s'affiche dans une infobulle au survol, rendue
// dans <body> (portail) pour ne pas être coupée par un tableau ou une grille
// qui défile.
export function ComplianceBadge({ violations, showCount = false }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  if (violations.length === 0) return null;
  const severity = worstSeverity(violations);
  const color = severity === 'error' ? colors.danger : colors.warning;
  const unique = [...new Map(violations.map((v) => [v.message, v])).values()];

  const show = () => setAnchor(ref.current?.getBoundingClientRect() ?? null);
  const hide = () => setAnchor(null);

  // Sous la pastille, recalée dans l'écran ; au-dessus s'il n'y a pas la
  // place en bas.
  const left = anchor ? Math.max(8, Math.min(anchor.left, window.innerWidth - TOOLTIP_WIDTH - 8)) : 0;
  const below = anchor ? anchor.bottom + 6 + 160 < window.innerHeight : true;

  return (
    <>
      <span
        ref={ref}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        tabIndex={0}
        style={{
          ...styles.badge,
          color,
          backgroundColor: severity === 'error' ? colors.dangerTint : colors.warningTint,
        }}
        aria-label={`${unique.length} alerte${unique.length > 1 ? 's' : ''} de conformité : ${unique
          .map((v) => v.message)
          .join(' ; ')}`}
      >
        <AlertTriangle size={10} strokeWidth={2.5} />
        {showCount ? <span>{unique.length}</span> : null}
      </span>
      {anchor
        ? createPortal(
            <div
              role="tooltip"
              style={{
                ...styles.tooltip,
                left,
                ...(below ? { top: anchor.bottom + 6 } : { bottom: window.innerHeight - anchor.top + 6 }),
              }}
            >
              <div style={styles.tooltipTitle}>
                {unique.length} alerte{unique.length > 1 ? 's' : ''} de conformité
              </div>
              {unique.map((v) => (
                <div key={v.message} style={styles.item}>
                  <span
                    style={{
                      ...styles.dot,
                      backgroundColor: v.severity === 'error' ? colors.danger : colors.warning,
                    }}
                  />
                  <span>
                    {v.message}
                    <span style={styles.severity}>{v.severity === 'error' ? ' · infraction' : ' · à vérifier'}</span>
                  </span>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

const styles: Record<string, React.CSSProperties> = {
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    padding: '1px 5px',
    borderRadius: radius.full,
    fontSize: 10,
    fontWeight: 700,
    lineHeight: '14px',
    flexShrink: 0,
    cursor: 'help',
    outline: 'none',
  },
  tooltip: {
    position: 'fixed',
    zIndex: 1000,
    width: TOOLTIP_WIDTH,
    padding: '10px 12px',
    borderRadius: radius.md,
    backgroundColor: colors.textPrimary,
    color: colors.onPrimary,
    boxShadow: shadows.md,
    fontSize: typography.sizes.sm,
    lineHeight: 1.45,
    pointerEvents: 'none',
  },
  tooltipTitle: { fontWeight: 700, marginBottom: 6, fontSize: typography.sizes.xs, opacity: 0.75, textTransform: 'uppercase' },
  item: { display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 4 },
  dot: { width: 8, height: 8, borderRadius: radius.full, flexShrink: 0, marginTop: 6 },
  severity: { opacity: 0.65, fontSize: typography.sizes.xs },
};
