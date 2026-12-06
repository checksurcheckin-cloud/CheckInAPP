import React from 'react';
import { Image } from 'react-native';
import { useTheme } from '../theme';

// Logo complet CheckIn (BRAND.md § Logo) : version fond clair ou fond sombre
// selon le mode. Largeur minimale 96 ; proportions d'origine (1200 × 308).
const LOGO_RATIO = 308 / 1200;
const light = require('../../assets/brand/checkin-logo.png');
const dark = require('../../assets/brand/checkin-logo-dark-bg.png');

export function BrandLogo({ width = 160 }: { width?: number }) {
  const { scheme } = useTheme();
  const w = Math.max(96, width);
  return (
    <Image
      source={scheme === 'dark' ? dark : light}
      style={{ width: w, height: w * LOGO_RATIO }}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="CheckIn"
    />
  );
}
