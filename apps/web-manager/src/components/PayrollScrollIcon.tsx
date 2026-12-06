import React from 'react';

// Icône de la page Codes de paie : feuille à puces dont le bas s'enroule
// (rouleau perforé). Dessinée au format Lucide (grille 24, trait 2, couleur
// du texte) pour s'aligner sur les autres icônes de la navigation et passer
// en vert quand la page est active.
export function PayrollScrollIcon({ size = 24, strokeWidth = 2 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {/* Feuille, dont le bord droit s'enroule en bas. */}
      <path d="M5 18V3h15v16a2.5 2.5 0 0 1-2.5 2.5" />
      {/* Bas enroulé. */}
      <path d="M17.5 21.5h-13A1.5 1.5 0 0 1 3 20v-2h12v1a2.5 2.5 0 0 0 2.5 2.5" />
      {/* Liste à puces. */}
      <path d="M9 7h.01M9 10h.01M9 13h.01M12 7h4.5M12 10h4.5M12 13h4.5" />
      {/* Perforations du rouleau. */}
      <path d="M5.5 19.75h7.5" strokeWidth={strokeWidth * 0.6} strokeDasharray="0 1.6" />
    </svg>
  );
}
