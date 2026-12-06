import type { StyleProp, ViewStyle } from 'react-native';
import { opacity } from '../theme';

// Aucun Pressable de l'app n'avait de retour visuel à l'appui (style
// statique) — ce helper compose n'importe quel style existant avec un léger
// effet d'enfoncement (opacité + échelle), sans devoir définir une variante
// "Pressed" par bouton.
export function withPressedFeedback(
  ...baseStyles: (StyleProp<ViewStyle> | false | null | undefined)[]
) {
  return ({ pressed }: { pressed: boolean }): StyleProp<ViewStyle> => [
    ...baseStyles,
    pressed ? { opacity: opacity.pressed, transform: [{ scale: 0.97 }] } : null,
  ];
}
