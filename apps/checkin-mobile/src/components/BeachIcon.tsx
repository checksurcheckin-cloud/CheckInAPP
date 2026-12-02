import React from 'react';
import { Image } from 'react-native';

const SOURCE = require('../../assets/icons/beach.png');

// Parasol de plage (« Mes congés », décision #42) — pas d'équivalent dans
// Ionicons. Image noire sur fond transparent, recolorée par tintColor.
export function BeachIcon({ size, color }: { size: number; color: string }) {
  return <Image source={SOURCE} style={{ width: size, height: size, tintColor: color }} resizeMode="contain" />;
}
