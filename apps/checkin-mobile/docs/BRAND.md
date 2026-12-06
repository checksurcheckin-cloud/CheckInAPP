# Charte graphique CheckIn

> Pour Claude Code et toute personne qui touche à l'UI.
> Les valeurs vivent dans `src/theme.ts`. Ce fichier explique **comment** les utiliser.

## Règles pour Claude Code

1. **Jamais de valeur en dur** dans un composant (couleur hex, taille de police, padding). Toujours `theme.*`.
2. Une valeur manque dans `theme.ts` ? L'ajouter dans `theme.ts` d'abord, puis l'utiliser. Ne pas inventer une nouvelle couleur sans le signaler.
3. Toujours gérer le **mode clair et sombre** via `useTheme()` / `colors[scheme]`.
4. Police : **Manrope uniquement**. Jamais la police système, jamais une autre famille.
5. Icônes : **lucide-react-native**, `strokeWidth={2}`. Pas d'emoji dans l'UI.
6. Zones tactiles : **44 × 44 px minimum** (utiliser `hitSlop` si l'élément visible est plus petit).
7. Texte de l'UI en **français**.

## Logo

Fichiers dans `assets/brand/`.

| Fichier | Usage |
|---|---|
| `checkin-logo.svg` | Logo complet, fond clair |
| `checkin-logo-dark-bg.svg` | Logo complet, fond sombre |
| `checkin-logo-white.svg` | Sur fond vert ou photo |
| `checkin-mark*.svg` | Symbole seul (header compact, avatar, loader) |
| `icon.png`, `adaptive-icon.png`, `splash-icon.png`, `favicon.png` | Expo (`app.json`) |

- **Tailles minimum** : symbole 24 px, logo complet 96 px de large.
- **Zone de protection** : laisser autour du logo un vide égal à la moitié de la hauteur du symbole.
- **Interdit** : déformer, recolorer (hors versions fournies), ajouter une ombre ou un contour, poser la version claire sur fond sombre, réécrire « checkin » en police live à côté du symbole.

## Couleurs

Deux verts, deux rôles :

- `brand` **#079455** : logo, icônes, illustrations, éléments graphiques. **Pas pour du texte ni un fond de bouton avec texte blanc** (contraste 3,9:1, insuffisant).
- `primary` **#067647** : boutons, liens, texte vert, états actifs (5,7:1 avec le blanc).

### Mode clair

| Token | Valeur | Usage |
|---|---|---|
| `background` | #FFFFFF | Fond des écrans |
| `surface` | #F4F5F7 | Cartes, zones groupées |
| `border` | #E4E7EC | Séparateurs, contours d'input |
| `text` | #0B1220 | Texte principal |
| `textSecondary` | #475467 | Texte secondaire, labels |
| `textTertiary` | #667085 | Placeholders, métadonnées |
| `primary` | #067647 | Boutons, liens |
| `onPrimary` | #FFFFFF | Texte sur `primary` |
| `primarySoft` | #ECFDF3 | Fond de badge / sélection |
| `brand` | #079455 | Logo, icônes décoratives |

### Mode sombre

| Token | Valeur |
|---|---|
| `background` | #0B1220 |
| `surface` | #151D2E |
| `border` | #263044 |
| `text` | #F4F5F7 |
| `textSecondary` | #98A2B3 |
| `textTertiary` | #7D8798 |
| `primary` | #47CD89 |
| `onPrimary` | #0B1220 (texte foncé sur bouton vert clair) |
| `primarySoft` | #0F2E22 |
| `brand` | #47CD89 |

### Statuts de pointage

Toujours **couleur + texte ou icône**, jamais la couleur seule.

| Statut | Token | Texte / fond (clair) | Icône lucide |
|---|---|---|---|
| Pointé / présent | `success` | #067647 / #ECFDF3 | `check-circle` |
| En retard | `warning` | #B54708 / #FFFAEB | `clock-alert` |
| Absent / refusé | `danger` | #B42318 / #FEF3F2 | `x-circle` |
| En pause / neutre | `neutral` | #475467 / #F2F4F7 | `pause-circle` |

## Typographie

Manrope via `@expo-google-fonts/manrope`. Graisses chargées : 500, 600, 700, 800.

| Style | Taille / interligne | Graisse | Usage |
|---|---|---|---|
| `display` | 32 / 40 | 800 | Heure de pointage, gros chiffres |
| `title` | 24 / 32 | 700 | Titre d'écran |
| `heading` | 18 / 24 | 700 | Titre de section, de carte |
| `body` | 16 / 24 | 500 | Texte courant |
| `bodyStrong` | 16 / 24 | 600 | Labels de bouton, valeurs |
| `small` | 14 / 20 | 500 | Texte secondaire |
| `caption` | 12 / 16 | 600 | Badges, métadonnées |

- Titres (`display`, `title`) : `letterSpacing` légèrement négatif (déjà dans le thème).
- Heures et durées : `fontVariant: ['tabular-nums']` pour que les chiffres ne bougent pas.
- Pas de texte en dessous de 12 px.

## Espacement, rayons, ombres

- **Espacement** (base 4) : `xs 4 · sm 8 · md 12 · lg 16 · xl 24 · xxl 32 · xxxl 48`.
- Marge horizontale des écrans : `lg` (16). Espace entre cartes : `md` (12).
- **Rayons** : `sm 8` (inputs, petits boutons) · `md 12` (boutons, cartes) · `lg 16` (bottom sheets, modales) · `full` (badges, avatars).
- **Ombres** : à éviter. Préférer `surface` + `border`. Seule exception : bottom sheet et bouton flottant.

## Composants de base

- **Bouton principal** : fond `primary`, texte `onPrimary` `bodyStrong`, hauteur 52, rayon `md`, pleine largeur sur mobile. Un seul par écran.
- **Bouton secondaire** : fond transparent, bordure `border`, texte `text`.
- **Bouton destructif** : texte `danger`, pas de fond plein sauf confirmation finale.
- **Input** : hauteur 48, bordure `border`, rayon `sm`, focus = bordure `primary` 2 px. Label au-dessus en `small` `textSecondary`.
- **Carte** : fond `surface` (ou `background` + `border`), rayon `md`, padding `lg`.
- **Badge statut** : rayon `full`, padding `4 × 10`, `caption`, couleurs du tableau Statuts.
- **États** : désactivé = opacité 0.4 ; pressé = opacité 0.8 (ou `primaryPressed`).

## Ton

Court et direct. Verbes d'action sur les boutons (« Pointer mon arrivée », pas « Valider »). Pas de jargon technique dans les messages d'erreur : dire ce qui s'est passé et quoi faire.
