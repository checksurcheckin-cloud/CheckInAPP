import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type { TourStep } from '../lib/tour';

type Props = {
  steps: TourStep[];
  onClose: () => void;
};

// Marge autour de l'élément éclairé, et entre lui et la bulle.
const SPOT_PADDING = 6;
const GAP = 14;
const VIEWPORT_MARGIN = 16;
const BUBBLE_WIDTH = 340;

type Rect = { top: number; left: number; width: number; height: number };

function findTarget(target: string | null): HTMLElement | null {
  if (!target) return null;
  return document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(target)}"]`);
}

function measure(el: HTMLElement): Rect {
  const r = el.getBoundingClientRect();
  return {
    top: r.top - SPOT_PADDING,
    left: r.left - SPOT_PADDING,
    width: r.width + SPOT_PADDING * 2,
    height: r.height + SPOT_PADDING * 2,
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, Math.max(min, max)));
}

// Visite « projecteur » : l'écran s'assombrit, l'onglet de l'étape s'éclaire,
// une bulle l'explique. Clavier : → / Entrée suivant, ← précédent, Échap
// fermer. Un onglet introuvable (masqué entre-temps) = bulle centrée.
export function GuidedTour({ steps, onClose }: Props) {
  const [index, setIndex] = useState(0);
  const [spot, setSpot] = useState<Rect | null>(null);
  const [bubbleHeight, setBubbleHeight] = useState(0);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const step = steps[index];
  const isLast = index === steps.length - 1;

  const next = useCallback(() => (isLast ? onClose() : setIndex((i) => i + 1)), [isLast, onClose]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  // Mesure la cible (après l'avoir fait défiler dans la barre latérale si
  // besoin), et la suit au redimensionnement / défilement.
  useLayoutEffect(() => {
    const el = findTarget(step.target);
    if (!el) {
      setSpot(null);
      return;
    }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const update = () => setSpot(measure(el));
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [step.target]);

  useLayoutEffect(() => {
    setBubbleHeight(bubbleRef.current?.offsetHeight ?? 0);
  }, [index, spot]);

  useEffect(() => {
    nextRef.current?.focus();
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, onClose]);

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(BUBBLE_WIDTH, vw - VIEWPORT_MARGIN * 2);
  let bubblePosition: React.CSSProperties;
  if (!spot) {
    // Centrée par calcul (pas de transform : l'animation d'apparition en
    // utilise un).
    bubblePosition = { left: (vw - width) / 2, top: Math.max(VIEWPORT_MARGIN, (vh - bubbleHeight) / 2) };
  } else if (spot.left + spot.width + GAP + width + VIEWPORT_MARGIN <= vw) {
    // À droite de l'onglet (barre latérale verticale).
    bubblePosition = {
      left: spot.left + spot.width + GAP,
      top: clamp(spot.top + spot.height / 2 - bubbleHeight / 2, VIEWPORT_MARGIN, vh - bubbleHeight - VIEWPORT_MARGIN),
    };
  } else {
    // Sous l'onglet (barre du haut sur petit écran).
    bubblePosition = {
      left: clamp(spot.left, VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN),
      top: clamp(spot.top + spot.height + GAP, VIEWPORT_MARGIN, vh - bubbleHeight - VIEWPORT_MARGIN),
    };
  }

  return (
    <div style={styles.layer} role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {spot ? (
        <div style={{ ...styles.spot, top: spot.top, left: spot.left, width: spot.width, height: spot.height }} />
      ) : (
        <div style={styles.backdrop} />
      )}
      <div key={index} ref={bubbleRef} style={{ ...styles.bubble, width, ...bubblePosition }}>
        <button className="btn btn-icon" style={styles.close} onClick={onClose} aria-label="Fermer la visite">
          <X size={16} strokeWidth={2} />
        </button>
        <div style={styles.progress}>
          Étape {index + 1} sur {steps.length}
        </div>
        <h2 id="tour-title" style={styles.title}>
          {step.title}
        </h2>
        <p style={styles.body}>{step.body}</p>
        <div style={styles.dots} aria-hidden="true">
          {steps.map((_, i) => (
            <span key={i} style={{ ...styles.dot, ...(i === index ? styles.dotActive : {}) }} />
          ))}
        </div>
        <div style={styles.actions}>
          {isLast ? (
            <span />
          ) : (
            <button className="btn" style={styles.skip} onClick={onClose}>
              Passer la visite
            </button>
          )}
          <div style={styles.navButtons}>
            {index > 0 ? (
              <button className="btn" style={styles.secondary} onClick={prev}>
                Précédent
              </button>
            ) : null}
            <button ref={nextRef} className="btn" style={styles.primary} onClick={next}>
              {isLast ? 'Terminer' : index === 0 ? 'Commencer' : 'Suivant'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  // Bloque les clics sur l'app pendant la visite.
  layer: { position: 'fixed', inset: 0, zIndex: 200 },
  backdrop: { position: 'absolute', inset: 0, backgroundColor: colors.overlay, animation: 'fade-in 0.15s ease' },
  // Le « trou » du projecteur : une ombre immense autour de la cible fait
  // office de fond assombri.
  spot: {
    position: 'fixed',
    borderRadius: radius.md,
    boxShadow: `0 0 0 9999px ${colors.overlay}`,
    outline: `2px solid ${colors.primary}`,
    outlineOffset: 2,
    transition: 'top 0.2s ease, left 0.2s ease, width 0.2s ease, height 0.2s ease',
    pointerEvents: 'none',
  },
  bubble: {
    position: 'fixed',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    boxShadow: shadows.lg,
    animation: 'scale-in 0.15s ease',
  },
  close: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    border: 'none',
    background: 'transparent',
    color: colors.textSecondary,
    padding: spacing.xs,
    borderRadius: radius.md,
    cursor: 'pointer',
    display: 'flex',
  },
  progress: {
    fontSize: typography.sizes.xs,
    fontWeight: 600,
    color: colors.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: spacing.xs,
  },
  title: {
    fontFamily: typography.fontFamilyDisplay,
    fontSize: typography.sizes.lg,
    fontWeight: 700,
    color: colors.textPrimary,
    margin: 0,
    marginBottom: spacing.sm,
    paddingRight: spacing.lg,
  },
  body: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: 0, lineHeight: 1.5 },
  dots: { display: 'flex', gap: spacing.xs, marginTop: spacing.lg, flexWrap: 'wrap' },
  dot: { width: 6, height: 6, borderRadius: radius.full, backgroundColor: colors.border },
  dotActive: { backgroundColor: colors.primary, width: 16 },
  actions: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: spacing.lg },
  navButtons: { display: 'flex', gap: spacing.sm },
  skip: {
    border: 'none',
    background: 'transparent',
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
    padding: 0,
    cursor: 'pointer',
  },
  secondary: {
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  primary: {
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: colors.primary,
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
};
