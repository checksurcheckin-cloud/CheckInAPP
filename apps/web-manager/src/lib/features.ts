// Fonctions masquées pour le lancement, mais gardées dans le code (backend et
// tablette les gèrent toujours) : il suffit de repasser l'interrupteur à true.
export const FEATURES = {
  // Badges physiques (NFC) : pas distribués au début, le pointage se fait par
  // PIN ou par le QR du téléphone.
  badges: false,
} as const;
