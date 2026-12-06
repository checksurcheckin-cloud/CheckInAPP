# DESIGN.md — Application de planning d'équipe

> **⚠ Couleurs, police et logo remplacés par la charte CheckIn**
> (`apps/checkin-mobile/docs/BRAND.md`, valeurs web dans `packages/ui-tokens`) :
> vert `#067647` au lieu de l'indigo, action primaire verte au lieu de noire,
> Manrope au lieu d'Inter. Ce document reste la référence pour la mise en page
> du web-manager (densité, grille, bordures fines, navigation latérale) ; en cas
> de conflit sur une valeur (couleur, police, rayon, ombre), la charte l'emporte.

> Système de design pour une application de gestion de planning du personnel (type Shyfter).
> Inspiration : **Cal.com** pour la partie calendrier (sobriété monochrome, créneaux lisibles) et **Linear / Notion** pour l'aspect tableau de bord SaaS (densité maîtrisée, bordures fines, navigation latérale calme).
> À déposer à la racine du projet : un agent de code (Claude, Cursor, Stitch…) s'en sert pour générer une interface cohérente.

---

## 1. Thème visuel et atmosphère

- **Ton général** : calme, précis, professionnel. L'interface s'efface derrière les données (horaires, équipes, absences).
- **Base monochrome** façon Cal.com : fonds blancs ou gris très clairs, texte presque noir, la couleur est réservée au sens (rôles, statuts, alertes).
- **Rigueur SaaS** façon Linear : grille stricte, bordures de 1 px, ombres quasi absentes, raccourcis clavier visibles, états de survol subtils.
- **Chaleur douce** façon Notion : un fond de page légèrement chaud, des icônes simples, des espaces généreux dans les zones de lecture.
- **Densité** : élevée dans le calendrier (beaucoup d'informations par écran), aérée dans les formulaires et les réglages.
- **Mots-clés** : sobre, lisible, rapide, fiable, sans décoration superflue.

---

## 2. Palette de couleurs

### Neutres (mode clair)

| Rôle | Token | Hex |
|---|---|---|
| Fond de page | `bg-canvas` | `#FBFBFA` |
| Surface (cartes, panneaux) | `bg-surface` | `#FFFFFF` |
| Surface secondaire (sidebar, en-têtes de colonnes) | `bg-subtle` | `#F4F4F2` |
| Survol | `bg-hover` | `#EEEEEC` |
| Bordure par défaut | `border-default` | `#E6E6E3` |
| Bordure forte | `border-strong` | `#D1D1CD` |
| Texte principal | `text-primary` | `#111111` |
| Texte secondaire | `text-secondary` | `#5F5F5B` |
| Texte tertiaire / désactivé | `text-muted` | `#9A9A95` |

### Neutres (mode sombre)

| Rôle | Token | Hex |
|---|---|---|
| Fond de page | `bg-canvas` | `#0E0E10` |
| Surface | `bg-surface` | `#151518` |
| Surface secondaire | `bg-subtle` | `#1B1B1F` |
| Survol | `bg-hover` | `#232328` |
| Bordure par défaut | `border-default` | `#2A2A30` |
| Bordure forte | `border-strong` | `#3A3A42` |
| Texte principal | `text-primary` | `#EDEDEF` |
| Texte secondaire | `text-secondary` | `#A0A0A8` |
| Texte tertiaire | `text-muted` | `#6B6B74` |

### Accent et actions

| Rôle | Token | Hex |
|---|---|---|
| Action primaire (bouton principal, sélection) | `accent` | `#111111` (clair) / `#EDEDEF` (sombre) |
| Accent interactif (liens, focus, jour courant) | `accent-brand` | `#5E6AD2` |
| Accent survol | `accent-brand-hover` | `#4F5BC4` |
| Anneau de focus | `focus-ring` | `#5E6AD2` à 40 % d'opacité |

### Couleurs sémantiques

| Statut | Token | Texte / bordure | Fond léger |
|---|---|---|---|
| Succès (shift validé, présence pointée) | `success` | `#16A34A` | `#ECFDF3` |
| Attention (shift non pourvu, heures sup.) | `warning` | `#D97706` | `#FFF7E6` |
| Erreur (conflit, double affectation) | `danger` | `#DC2626` | `#FEF2F2` |
| Information (brouillon, en attente) | `info` | `#2563EB` | `#EFF6FF` |

### Couleurs des rôles / postes (blocs de shift)

Utilisées pour colorer les shifts dans le calendrier. Toujours en **fond pastel + liseré gauche saturé** et texte foncé, jamais en aplat vif.

| Poste | Liseré | Fond |
|---|---|---|
| Salle / Service | `#5E6AD2` | `#EEF0FB` |
| Cuisine | `#E5484D` | `#FDEEEE` |
| Bar | `#D97706` | `#FFF4E5` |
| Caisse / Accueil | `#0D9488` | `#E6F6F4` |
| Logistique | `#7C3AED` | `#F3EEFE` |
| Management | `#525252` | `#F0F0EF` |

---

## 3. Typographie

- **Police d'interface** : `Inter` (repli : `system-ui, -apple-system, "Segoe UI", sans-serif`).
- **Police d'affichage** (titres de page, chiffres clés) : `Inter Display` ou `Cal Sans` si disponible, sinon `Inter` en graisse 600 avec un interlettrage serré (`-0.02em`).
- **Chiffres** : toujours en chiffres tabulaires (`font-variant-numeric: tabular-nums`) pour les heures, les totaux et les colonnes.

| Style | Taille | Interligne | Graisse | Usage |
|---|---|---|---|---|
| Display | 28 px | 34 px | 600 | Titre de page (« Planning — Semaine 49 ») |
| H1 | 22 px | 28 px | 600 | Titre de section |
| H2 | 17 px | 24 px | 600 | Titre de carte, de panneau |
| H3 | 15 px | 22 px | 600 | Sous-titre, en-tête de groupe |
| Body | 14 px | 20 px | 400 | Texte courant |
| Body strong | 14 px | 20 px | 500 | Libellés, noms d'employés |
| Small | 13 px | 18 px | 400 | Méta-données, horaires dans les shifts |
| Caption | 12 px | 16 px | 500 | Badges, en-têtes de colonnes en majuscules (`letter-spacing: 0.04em`) |

---

## 4. Mise en page

### Structure globale

```
┌───────────┬────────────────────────────────────────────────┐
│           │  Barre supérieure (56 px)                       │
│  Sidebar  │  Titre · sélecteur de période · filtres · CTA   │
│  240 px   ├────────────────────────────────────────────────┤
│ (repliable│                                                 │
│  à 56 px) │  Zone principale (calendrier / tableau)        │
│           │                                                 │
│           │                              ┌───────────────┐  │
│           │                              │ Panneau latéral│  │
│           │                              │ détail 380 px  │  │
└───────────┴──────────────────────────────┴───────────────┘
```

- **Sidebar** (style Linear/Notion) : fond `bg-subtle`, sélecteur d'établissement en haut, puis navigation : Planning, Équipe, Absences, Pointage, Rapports, Paramètres. Élément actif = fond `bg-hover` + texte `text-primary`, pas de couleur vive.
- **Barre supérieure** : titre à gauche, sélecteur de période au centre (`‹ Semaine 49 ›` + bouton « Aujourd'hui »), vues (Jour / Semaine / Mois / Par employé) en contrôle segmenté, bouton primaire « Publier le planning » à droite.
- **Panneau de détail** : s'ouvre à droite au clic sur un shift, sans quitter le calendrier (pas de modale bloquante pour l'édition courante).

### Grille et espacements

- Unité de base : **4 px**. Échelle : `4, 8, 12, 16, 20, 24, 32, 40, 48, 64`.
- Marges internes des cartes : 16 px. Espacement entre sections : 32 px.
- Largeur max. des pages de réglages / formulaires : 720 px, centrées.

### Rayons

| Élément | Rayon |
|---|---|
| Boutons, champs, badges | 6 px |
| Blocs de shift | 6 px |
| Cartes, panneaux, menus | 10 px |
| Modales | 12 px |
| Avatars | cercle |

---

## 5. Composants

### Vue calendrier semaine (cœur de l'app — inspiration Cal.com)

- **Deux modes** :
  1. **Grille horaire** (colonnes = jours, lignes = heures, pas de 30 min, hauteur 24 px par demi-heure).
  2. **Grille par employé** (lignes = employés, colonnes = jours) — vue par défaut pour le planning d'équipe.
- **En-têtes de colonnes** : jour en `Caption` majuscules + numéro en `H3`. Le jour courant a son numéro dans une pastille `accent-brand` avec texte blanc.
- **Lignes de grille** : `border-default`, 1 px. Les week-ends ont un fond `bg-subtle`.
- **Ligne « maintenant »** : trait horizontal 2 px `danger` avec une pastille à gauche.
- **Colonne employé** (vue par employé) : avatar 24 px + nom en `Body strong` + total d'heures de la semaine en `Small` `text-secondary`, avec une jauge fine sous le nom (heures planifiées / contrat). Jauge en `warning` au-delà de 100 %.
- **Cellule vide au survol** : fond `bg-hover` + icône « + » centrée → crée un shift.

### Bloc de shift

```
┌▌──────────────────────┐
│▌ 09:00 – 17:00        │  ← Small, tabular-nums, text-primary
│▌ Salle · Pause 30 min │  ← Small, text-secondary
└▌──────────────────────┘
  ↑ liseré 3 px couleur du poste, fond pastel du poste
```

- États :
  - **Brouillon** (non publié) : bordure en pointillés `border-strong`, opacité 85 %.
  - **Publié** : bordure pleine.
  - **Ouvert / non pourvu** : fond rayé diagonal léger + badge « À pourvoir » `warning`.
  - **Conflit** (chevauchement, indisponibilité, repos non respecté) : contour 1 px `danger` + icône d'alerte en haut à droite.
  - **Sélectionné** : anneau 2 px `accent-brand`.
- Glisser-déposer pour déplacer, poignée en bas pour redimensionner. Pendant le glisser : ombre `shadow-md`, la cible s'éclaire en `bg-hover`.

### Boutons

| Variante | Style |
|---|---|
| Primaire | Fond `accent` (noir en clair), texte blanc, hauteur 32 px, padding 0 12 px |
| Secondaire | Fond `bg-surface`, bordure `border-default`, texte `text-primary` |
| Fantôme | Transparent, texte `text-secondary`, fond `bg-hover` au survol |
| Danger | Fond `danger`, texte blanc (réservé aux suppressions confirmées) |

- Raccourci clavier affiché dans le bouton ou l'infobulle sous forme de touche (`kbd`) : fond `bg-subtle`, bordure `border-default`, `Caption`.

### Champs de formulaire

- Hauteur 32 px (36 px dans les formulaires longs), bordure `border-default`, rayon 6 px.
- Focus : bordure `accent-brand` + anneau `focus-ring` 3 px.
- Sélecteurs d'heure : saisie libre `09:00` avec liste déroulante par pas de 15 min.
- Libellé au-dessus en `Body strong`, aide en dessous en `Small` `text-muted`.

### Badges et statuts

- Hauteur 20 px, `Caption`, rayon 6 px, fond léger + texte de la couleur sémantique.
- Exemples : `Publié` (success), `Brouillon` (neutre), `À pourvoir` (warning), `Conflit` (danger), `Congé` (info).

### Cartes de tableau de bord (inspiration Linear / Notion)

- Fond `bg-surface`, bordure `border-default`, rayon 10 px, pas d'ombre.
- En-tête : libellé `Caption` `text-secondary` en majuscules.
- Valeur : `Display` en chiffres tabulaires.
- Variation : `Small` en `success` ou `danger` avec flèche.
- Indicateurs types : heures planifiées vs budget, coût salarial estimé, shifts non pourvus, demandes de congé en attente, taux de présence.

### Tableaux (liste des employés, pointages)

- En-tête collant, fond `bg-subtle`, `Caption` majuscules.
- Lignes de 40 px, séparées par `border-default`, survol `bg-hover`.
- Pas de zébrage. Colonnes numériques alignées à droite.

### Panneau latéral de détail

- Largeur 380 px, fond `bg-surface`, bordure gauche `border-default`, `shadow-lg` en mode superposé.
- Contenu d'un shift : employé (sélecteur avec avatar), poste, date, heure début / fin, pause, note, historique des modifications en bas en `Small`.
- Pied de panneau collant : « Supprimer » (fantôme danger) à gauche, « Annuler » / « Enregistrer » à droite.

### Palette de commandes (⌘K)

- Modale centrée 560 px, champ de recherche en haut, résultats groupés (Employés, Actions, Navigation), élément actif en `bg-hover`.
- Actions types : « Créer un shift », « Aller à la semaine prochaine », « Dupliquer la semaine », « Publier ».

### États vides

- Illustration minimale monochrome (traits fins), titre `H2`, une phrase d'explication, un seul bouton d'action.
- Ex. : « Aucun shift cette semaine — Copiez la semaine précédente ou créez un premier shift. »

### Notifications (toasts)

- En bas à droite, fond `text-primary` (inversé), texte blanc, rayon 10 px, disparition après 4 s, action « Annuler » quand elle est possible.

---

## 6. Profondeur et élévation

Ombres très discrètes : la hiérarchie passe d'abord par les bordures et les fonds.

| Token | Valeur | Usage |
|---|---|---|
| `shadow-none` | — | Cartes, tableaux, sidebar |
| `shadow-sm` | `0 1px 2px rgba(0,0,0,0.04)` | Blocs de shift au repos |
| `shadow-md` | `0 4px 12px rgba(0,0,0,0.08)` | Menus déroulants, shift en glisser |
| `shadow-lg` | `0 12px 32px rgba(0,0,0,0.12)` | Panneau latéral, modales, palette ⌘K |

- Fond des modales : `rgba(0,0,0,0.32)` en clair, `rgba(0,0,0,0.56)` en sombre.
- En mode sombre, remplacer les ombres par une bordure `border-strong` plus visible.

---

## 7. Mouvement

- Durées : 120 ms (survol, focus), 180 ms (ouverture menus, panneau), 240 ms (modales).
- Courbe : `cubic-bezier(0.2, 0, 0, 1)`.
- Le panneau latéral glisse depuis la droite (translation 16 px + fondu).
- Respecter `prefers-reduced-motion` : fondus seulement.

---

## 8. À faire / À éviter

**À faire**
- Garder la couleur pour le sens : poste, statut, alerte.
- Afficher les heures en chiffres tabulaires, au format 24 h (`09:00`).
- Montrer les totaux d'heures par employé et par jour en permanence.
- Signaler les conflits directement sur le shift, avec une explication au survol.
- Proposer des raccourcis clavier pour les actions fréquentes.
- Distinguer clairement brouillon et planning publié.

**À éviter**
- Les dégradés, les ombres fortes, les fonds colorés sur de grandes surfaces.
- Les blocs de shift en couleurs vives pleines (fatigue visuelle sur une semaine chargée).
- Les modales pour l'édition courante d'un shift (préférer le panneau latéral).
- Plus de deux niveaux de navigation.
- Les icônes décoratives sans fonction.

---

## 9. Responsive

| Point de rupture | Comportement |
|---|---|
| ≥ 1280 px | Sidebar dépliée, calendrier semaine complet, panneau latéral superposé |
| 1024–1279 px | Sidebar repliée en icônes (56 px), panneau latéral en superposition |
| 768–1023 px | Vue 3 jours par défaut, filtres dans un menu |
| < 768 px | Vue jour ou liste « Mes shifts », navigation en barre inférieure (Planning, Équipe, Pointage, Profil), édition en feuille plein écran depuis le bas |

- Cible tactile minimale : 44 × 44 px sur mobile.
- Sur mobile, l'employé voit en priorité **son** planning, ses échanges de shifts et ses demandes de congé.

---

## 10. Guide de prompt pour l'agent

Formulations prêtes à l'emploi :

- « Construis la vue planning semaine par employé selon DESIGN.md : sidebar 240 px, barre supérieure avec sélecteur de semaine, grille employés × jours, blocs de shift avec liseré couleur du poste. »
- « Ajoute le panneau latéral d'édition de shift (380 px) tel que décrit dans la section Composants. »
- « Crée le tableau de bord avec 4 cartes d'indicateurs (heures planifiées, coût estimé, shifts à pourvoir, congés en attente) dans le style cartes de DESIGN.md. »
- « Décline l'écran en mode sombre en utilisant uniquement les tokens de la palette sombre. »

Règle générale pour l'agent : **n'invente pas de nouvelles couleurs ni de nouvelles tailles** ; utilise uniquement les tokens définis ci-dessus.
