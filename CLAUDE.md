# Horaires App — Contexte projet pour Claude Code

## Quoi

SaaS multi-entreprises de gestion des horaires et pointage, pour le marché belge.
Conformité avec l'obligation belge de pointage objectif/fiable/accessible (effective
au 1er janvier 2027, découlant de la jurisprudence CJUE CCOO 2019).

Cible : PME de 20-100 employés par site.

## Les 3 clients front + le backend

- **`apps/backend`** — API NestJS + PostgreSQL (Prisma), sert les 3 clients.
- **`apps/checkin-mobile`** — App mobile (Expo/React Native) unique pour staff ET
  managers, **identique pour tous les rôles** : un manager y a exactement l'app
  d'un employé (son planning, ses dispos, le marché, le pointage). Tout l'espace
  manager est exclusivement sur web-manager (décision #31). Ne permet PAS la
  création d'horaires (lecture seule des plannings).
- **`apps/checkin-pos`** — App tablette (Expo/React Native), mode kiosk, fixée sur
  le lieu de travail (caisse, vestiaire). C'est le terminal de pointage physique.
  **Ne s'authentifie PAS comme un utilisateur** — s'authentifie comme un
  `SiteDevice` (voir plus bas). Permet : scan (par la caméra de la tablette) du
  QR rotatif affiché sur le téléphone de l'employé, identification par
  badge/NFC, PIN code, enrôlement de nouveaux badges, pairing initial de
  l'appareil et rotation de son `qrSecret`.
- **`apps/web-manager`** — App web (React/Vite), managers uniquement. Seul endroit
  où on peut créer/éditer des horaires (Planning en drag-drop). Propose aussi :
  validation des échanges de shifts (Approvals), présence en direct, gestion de
  l'équipe (dont l'override GPS par employé), gestion des sites (avec
  géocodage d'adresse), réglages entreprise (toggle GPS).
- **`apps/platform-dashboard`** — Console interne de l'équipe CheckInApp
  (React/Vite, port 5174), PAS un client des entreprises : vue de toutes les
  entreprises, abonnements, tablettes, santé du backend, journal. Parle
  uniquement à `/platform/*`, avec sa propre authentification (décision #41).

## Décisions d'architecture déjà prises (ne pas reproposer sans raison forte)

1. **Multi-tenant shared-schema** : toutes les tables métier ont un `companyId`.
   Isolation gérée en code (guard + filtrage systématique dans les requêtes
   Prisma), pas par schema Postgres séparé par client. Voir
   `apps/backend/src/auth/tenant-scope.guard.ts` — **RÈGLE CRITIQUE** : toute
   requête Prisma sur une table qui a un `companyId` DOIT filtrer dessus.
   Ne jamais faire `prisma.site.findUnique({ where: { id } })`, toujours
   `prisma.site.findFirst({ where: { id, companyId: user.companyId } })`.

2. **Pointage à 3 modes** (voir enum `TimeEntrySource` dans le schema Prisma) :
   `qr_scan_own_phone`, `badge_scan`, `pin_code`, `gps`, `manual_by_manager`.
   Le pointage ne doit jamais dépendre uniquement du téléphone de l'employé
   (batterie/casse) — badge physique et PIN sont les vrais filets de sécurité,
   pas des options annexes.

3. **Auth à deux modèles différents** :
   - `checkin-mobile` et `web-manager` : auth utilisateur classique (JWT avec
     payload `{ sub: userId, companyId, role }`)
   - `checkin-pos` : auth **appareil**, via `SiteDevice.qrSecret` (rotatif). Pas
     de notion d'utilisateur connecté sur cette app — l'employé s'identifie
     ponctuellement pour créer une entrée dans `time_entries`, sans session.

4. **Horodatage toujours côté serveur**, jamais confiance dans l'heure envoyée
   par le client (exigence légale de fiabilité).

5. **Restriction "création d'horaires = web only"** traitée comme choix produit
   (l'écran n'existe pas côté mobile), pas comme un blocage API — un manager
   reste autorisé par son rôle à créer des shifts, quel que soit le client
   utilisé. Ne pas ajouter de détection "client mobile vs web" côté backend
   sauf décision explicite contraire.

6. **QR rotatif = TOTP (RFC 6238, `otplib`), pas un QR statique.** Le secret
   (`User.qrSecret`) est généré une seule fois côté serveur, à la première
   activation, et n'est jamais transmis au client — seul le code à 6 chiffres
   dérivé l'est. Le téléphone de l'employé (checkin-mobile) affiche ce code
   sous forme de QR qui se régénère toutes les 30s (`PersonalQrCode` +
   `RotatingQrService.generateCode`) ; la tablette (checkin-pos) le scanne et
   renvoie `{ userId, code }` au backend pour vérification
   (`RotatingQrService.verifyCode`), avec une fenêtre de tolérance d'une étape
   pour absorber le décalage d'horloge entre les deux appareils.

7. **Échange de shifts (marché) modélisé par `ShiftOffer`**, distinct de
   `ShiftAssignment` : un employé propose son shift assigné (`offeredBy`), un
   collègue l'accepte (`acceptedBy`), puis un manager valide ou refuse
   (`requiresManagerApproval`, `true` par défaut). Avant toute validation,
   revérifier que le collègue acceptant n'a pas un conflit d'horaire sur ce
   créneau (`ensureNoOverlap`) — c'est un cas légitime de 409, pas un bug, et
   l'UI doit l'afficher clairement plutôt que d'échouer silencieusement (voir
   historique : `ShiftApprovalPage` catchait déjà ce cas correctement une
   fois corrigé).

8. **`ShiftsService.assign()` vérifie la disponibilité déclarée avant
   d'assigner.** Une entrée `Availability` sur une date précise (`specificDate`)
   prime sur une entrée récurrente (`dayOfWeek`) pour ce même jour ; absence
   totale de disponibilité déclarée → **disponible par défaut** (règle
   révisée — voir en fin de décision, l'ancien comportement était
   l'inverse). Si une entrée existe :
   - `isAvailable: true` → le shift doit rentrer entièrement dans
     `startTime`/`endTime` (comportement backend inchangé). Côté écran
     Disponibilités (checkin-mobile), un employé ne peut plus saisir
     d'heures pour "Disponible" — l'écran envoie toujours la sentinelle
     "toute la journée" (`FULL_DAY_START`/`FULL_DAY_END` = `00:00`/`23:59`)
     pour toute nouvelle déclaration. Le check d'heures ci-dessus reste dans
     le backend (générique, pas mort : une ligne existante avec une fenêtre
     plus étroite, ex. import ou ancien jeu de données, doit continuer à
     être respectée) mais n'est plus atteignable via l'app pour un nouveau
     "Disponible" — ne pas réintroduire de saisie d'heures ici sans
     décision produit explicite contraire.
   - `isAvailable: false` → bloque **toute la journée par défaut**. Mais
     `startTime`/`endTime` ne sont plus ignorés : l'employé peut "préciser
     une plage" (écran Disponibilités) au lieu de la sentinelle "toute la
     journée" — mais seulement l'un des deux bords à la fois, pas les
     deux : soit *« à partir de X »* (`startTime: X`, `endTime` = sentinelle
     de fin `23:59`), soit *« jusqu'à Y »* (`startTime` = sentinelle de
     début `00:00`, `endTime: Y`). Un seul champ horaire à saisir, jamais un
     intervalle fermé au milieu de la journée avec les deux bords
     personnalisés — c'est un choix produit (simplicité de saisie), pas une
     limite technique : `ensureAvailable` teste un chevauchement générique
     et accepterait tout aussi bien un intervalle fermé arbitraire. Seul un
     shift qui chevauche la plage ainsi bloquée est rejeté, le reste du jour
     reste assignable. Ne pas contourner cette vérification pour un ajout
     "rapide" de shift, et ne jamais réinterpréter `startTime`/`endTime` sur
     une ligne `isAvailable: true` comme une plage d'indisponibilité (deux
     sens opposés du même champ selon `isAvailable` — voulu, pas une
     incohérence à "corriger").
   - **Révision du défaut "absence de déclaration"** (2026-09-25) : c'était
     à l'origine `bloqué par défaut` (rejet en 409 si aucune ligne
     `Availability` n'existe pour ce jour, ni `specificDate` ni `dayOfWeek`).
     Renversé en `disponible par défaut` (le `if (!availability)` de
     `ensureAvailable` fait maintenant `return` au lieu de `throw`) suite à
     plusieurs incidents en prod (Sophie/Nabil/Eric puis Lucas Petit/dustin
     Mupenda) : la grille planning affiche déjà l'absence de déclaration
     comme `'none'`, une case visuellement libre (décision #14) — avec
     l'ancien défaut, cette case refusait pourtant silencieusement toute
     dépose, sans le moindre indice pour le manager. Un vrai onboarding
     (employé qui ouvre son écran Disponibilités, qui affiche déjà chaque
     jour comme un toggle Disponible/Indisponible) ne reste jamais longtemps
     dans cet état "rien de déclaré" ; le seul cas où ça persiste est un
     compte jamais activé (ex. `status: invited` sans flow d'acceptation
     d'invitation, voir "Connu manquant") ou un jeu de démo incomplet — dans
     les deux cas, bloquer silencieusement n'aidait pas plus qu'être
     assignable par défaut. Ce qui bloque désormais, c'est l'indisponibilité
     *déclarée* (`isAvailable: false`), jamais son absence. Miroir côté
     frontend : `isEmployeeAvailableForShift` (web-manager,
     `lib/availability.ts`) et l'état vide d'`AvailabilitiesScreen`
     (checkin-mobile — un jour jamais déclaré s'affiche maintenant
     "Disponible", pas "Indisponible") ont été alignés sur ce même défaut ;
     l'ancienne logique de `toggleDay` qui "bootstrappait" une disponibilité
     récurrente au premier passage à Disponible sur un jour jamais déclaré
     (pour éviter qu'il reste bloqué indéfiniment) a été supprimée — devenue
     inutile puisque ce jour est déjà disponible par défaut.

9. **GPS clock-in désactivable, à deux niveaux** : `Company.gpsClockInEnabled`
   (réglage par défaut de l'entreprise) et `User.gpsClockInEnabled` nullable
   (override par employé — `null` = hérite du réglage entreprise). Le réglage
   résolu (override employé ?? défaut entreprise) doit être vérifié par
   `TimeEntriesService.createSelf` avant d'accepter un pointage `source: gps` ;
   sinon 403.
   L'employé ne choisit plus le site d'un pointage GPS (sélecteur retiré de
   checkin-mobile) : sans `siteId`, `createSelf` le déduit
   (`resolveGpsSite`), du plus fiable au moins fiable : (1) pause/départ =
   site du dernier pointage ; (2) site du shift de l'employé en cours ou qui
   commence dans les 2 h ; (3) son site de rattachement (`User.siteId`) ;
   (4) le site géolocalisé le plus proche de sa position (haversine) ; (5)
   l'unique site de l'entreprise ; sinon 400. La proximité n'arrive qu'en 4e
   car beaucoup de sites n'ont pas de coordonnées (en prod, un seul sur
   trois) : en premier, elle aurait tout attribué à ce seul site. Un `siteId` explicite reste accepté (anciennes
   versions de l'app) et toujours revalidé dans l'entreprise.

10. **Géocodage via Nominatim/OpenStreetMap (pas de clé API), réservé
    admin/manager.** `/geocoding/search` (adresse → coordonnées, utilisé à la
    création/édition d'un site) et `/geocoding/reverse` (coordonnées → adresse
    lisible, utilisé sur les écrans de présence en direct quand un pointage
    GPS existe mais que le site n'a pas de coordonnées déclarées). Le reverse
    geocoding doit rester fail-soft (ne jamais casser l'écran de présence) et
    est mis en cache mémoire (clé = coordonnées arrondies, TTL 1h) pour
    respecter le rate-limit de Nominatim.

11. **Scoping par rôle sur la lecture, pas seulement sur l'écriture** :
    `GET /shifts` ne renvoie à un employé que les shifts où il est assigné
    (filtré dans la requête Prisma elle-même, jamais côté client) ; manager/
    admin voient tout le planning du site. `GET /sites/:id/presence` est
    réservé admin/manager (il expose les coordonnées GPS exactes des collègues)
    et renvoie en plus `source` (méthode de pointage) et
    `distanceFromSiteMeters` (haversine, uniquement pour `source: gps` et un
    site avec coordonnées).
    **Arrivée sans départ depuis plus de 16 h = départ oublié, pas une
    présence** (`MAX_OPEN_SESSION_HOURS`, `TimeEntriesService`) : la présence
    l'affiche « Départ non pointé » (`missingClockOut`, status `left`) tant
    qu'elle touche la journée, puis ne la montre plus ; la requête ne charge
    que depuis minuit local moins 16 h. Même règle pour la tablette
    (`nextClockType`) : le pointage suivant est une nouvelle arrivée, pas le
    départ de cette vieille session. Bug d'origine : un clock_in jamais
    refermé affichait l'employé « en poste » depuis 910 h.

12. **Grille du planning (web-manager, `PlanningPage`) = tableau
    employés x jours, pas une colonne par jour avec les shifts empilés.**
    Structure exacte (voir `PlanningGridCell`, `EmployeeRowHeader`) :
    - 1ère colonne : sélecteur « Semaine »/« Jour » (bascule le nombre de
      colonnes jour affichées, 7 ou 1 — indépendant du toggle Semaine/Mois
      qui reste au-dessus et gère la vue mois séparée) puis une ligne par
      employé (photo ronde = initiales tant qu'il n'y a pas de vraie photo
      de profil dans `User`, nom, total d'heures assignées sur la semaine).
    - Colonnes suivantes : Lundi → Dimanche (`WEEKDAY_LABELS_FR` dans
      `lib/date.ts` — respecter cet ordre, pas celui de `Date.getDay()`).
    - 1ère ligne du corps : « Shifts disponibles », fond vert menthe très
      pâle (`colors.accentTint`), affiche les shifts sans assignation du
      jour concerné.
    - Une carte de shift (`ShiftCard`) = horaire en gras + durée en dessous
      (`formatDurationLabel`), fond pastel très léger et texte assorti,
      couleur parmi 8 teintes (`shiftPalette` dans `ui-tokens`) — voir
      décision #26 pour comment cette couleur est attribuée et pourquoi
      elle n'est plus un simple hash de l'id. Séparations de grille fines,
      gris clair (`colors.border`).
    - Glisser-déposer : toute la carte est la poignée ; on la lâche sur une
      cellule (employé x jour) pour assigner (uniquement si le shift n'a
      pas déjà un titulaire différent — pas de ré-assignation, le backend
      ne l'expose pas) et/ou changer son jour, en une seule dépose
      (`PlanningPage.moveShift`, combine `PATCH /shifts/:id` et
      `POST /shifts/:id/assign`).
    - **X d'un shift venu du Shift market** : `ShiftAssignment.fromMarket`
      (vrai pour une assignation obtenue sur le marché — créneau libre publié
      pris par candidature validée ou par dépose du manager, ou échange
      validé). Sur un shift publié avec une telle assignation, le X propose
      d'abord de le **remettre sur le Shift market** (`POST
      /shifts/:id/unassign`, `keepOnMarket: true` : l'assignation est
      supprimée avec ses offres d'échange, le créneau redevient libre avec
      son public d'avant, notification `shift_available`), sinon « Non,
      supprimer le shift » (confirmation habituelle). Tout autre shift : X =
      suppression, comme avant. Pas d'autre moyen de retirer un titulaire
      (choix produit : pas de bouton dédié ni de dépose sur « Shifts
      disponibles »).

13. **Création de shift = modèle sans date d'abord, date au moment de la
    dépose.** Le formulaire « Nouveau shift » ne prend plus que des heures
    (`type="time"`, ex. 16h-20h) : il ne crée pas de `Shift` en base, il
    ajoute un `ShiftTemplate` (`lib/shiftTemplates.ts` — id, startTime,
    endTime, roleNeeded), un concept **purement client**, persisté en
    `localStorage`, jamais envoyé au backend tel quel (le `Shift` Prisma
    exige `startsAt`/`endsAt`, voir schema). Le modèle s'affiche sous le
    formulaire comme une carte réutilisable (`ShiftTemplateCard`, même
    palette pastel que `ShiftCard`) qu'on glisse sur une cellule de la
    grille : `PlanningPage.placeTemplate` combine alors la date de la
    cellule avec les heures du modèle (`combineDateAndTime`,
    `durationMinutesFromTimeRange` — gère le passage à minuit pour un
    shift de nuit) et appelle `POST /shifts` (**`status: 'draft'`**, voir
    décision #15) puis, si déposé sur la ligne d'un employé,
    `POST /shifts/:id/assign`. Le modèle n'est pas consommé par la dépose :
    il reste dans la bibliothèque pour être réutilisé (suppression
    manuelle via le bouton sur la carte).

14. **Indisponibilités affichées dans la grille = seulement les
    déclarations explicites (`Availability.isAvailable: false`), pas
    l'absence de déclaration — et distinguées visuellement selon qu'elles
    couvrent toute la journée ou juste une plage.** Depuis la révision de
    décision #8, l'absence de déclaration est aussi disponible côté backend
    (plus seulement à l'affichage) : `getUnavailabilityInfo` (`'none' |
    'full' | 'from' | 'until'`) et `ShiftsService.ensureAvailable`
    s'accordent enfin sur ce cas, ce qui élimine la classe de bug où une
    case avait l'air libre mais refusait pourtant toute dépose en silence
    (incidents Sophie/Nabil/Eric, Lucas Petit/dustin Mupenda). "Pas encore
    renseigné" continue de ne rien afficher (pas la même chose qu'un refus
    déclaré, et tout marquer pareil noierait la grille — beaucoup de
    créneaux ne sont jamais déclarés dans les données de démo), mais
    maintenant cette case affichée comme libre l'est vraiment.
    - `'full'` (journée entière) : fond plein rose très pâle (`#FEF2F2`) +
      étiquette « Indisponible ».
    - `'from'`/`'until'` (plage partielle, décision #8) : même teinte mais
      en **dégradé horizontal proportionnel** à la portion bloquée de la
      journée (`PlanningGridCell` → `partialGradient`, `lib/date.ts` →
      `fractionOfDay` ; gauche = 00:00, droite = 24:00 — ex. « à partir de
      18h » teinte les 25% de droite de la cellule) + étiquette « Indisponible
      dès/jusqu'à HH:mm » plutôt que le texte générique. Cette mini-timeline
      dans la cellule est le seul indice visuel de la portion bloquée — pas
      de découpage réel de la cellule par créneau.
    - La dépose n'est bloquée que si l'élément réellement glissé chevauche
      la plage indisponible ce jour-là (`PlanningGridCell` recombine
      l'heure de l'élément glissé — `draggedTimeRange`, indépendante de sa
      date d'origine — avec la date de la cellule via
      `isEmployeeAvailableForShift`, décision #16) : une indisponibilité
      partielle ne bloque plus toute la ligne, contrairement à avant. Le
      menu déroulant de secours sur `ShiftCard` applique la même
      vérification précise, voir décision #16.

15. **Workflow brouillon -> assignation -> publication, appliqué côté
    backend et pas juste côté écran.** `Shift.status` par défaut à
    `'draft'` à la création (`CreateShiftDto.status`, déjà le cas côté
    Prisma) ; le manager peut travailler et assigner un brouillon
    librement (il le voit toujours, voir `ShiftsService.findAll`), mais
    **un employé ne voit un shift que s'il est à la fois assigné à lui ET
    `status: 'published'`** — sinon publier ne changerait rien à ce qu'il
    voit sur checkin-mobile. C'est un filtre Prisma dans la requête, pas un
    masquage à l'affichage (même logique que le scoping companyId/rôle,
    décision #11). Côté web-manager : `ShiftCard` affiche une bordure en
    tirets + étiquette « Brouillon » et une action rapide *Publier* par
    carte (icône `Send`) ; `PlanningPage` a en plus un bouton « Publier N
    brouillons » qui publie en une fois tous les brouillons de la semaine
    chargée (`publishAllDrafts`, confirmation via `Dialog`). Ne jamais
    faire dépendre cette visibilité d'une vérification côté client — le
    filtre `status: 'published'` doit rester dans la requête Prisma de
    `findAll`.

16. **Le sélecteur d'assignation d'une carte de shift (`ShiftCard`, repli
    sans glisser-déposer) filtre les employés proposés par disponibilité
    réelle sur l'HEURE du shift, pas juste sur le jour.** Un employé
    indisponible seulement 12h-14h doit rester proposable pour un shift
    16h-20h le même jour — filtrer au jour près (comme le fait la grille
    pour son étiquette « Indisponible », décision #14) aurait exclu à tort
    tous les employés partiellement indisponibles ce jour-là. Voir
    `lib/availability.ts` → `isEmployeeAvailableForShift`, un miroir client
    exact de `ShiftsService.ensureAvailable` (décision #8) : recalculer
    cette règle côté frontend est fragile (double maintenance), mais
    nécessaire ici pour éviter de proposer un choix que le backend
    refuserait de toute façon en 409.

17. **Ce même sélecteur exclut aussi tout employé déjà occupé ce jour-là,
    même sans chevauchement horaire avec CE shift précis** — contrairement
    à la décision #16 (qui ne regarde que la disponibilité déclarée), ici
    c'est un choix produit délibéré : on ne veut pas encourager à donner un
    second shift le même jour à quelqu'un qui en a déjà un, même si les
    horaires ne se chevauchent pas (ex: un shift 08h-12h ne bloque pas pour
    12h-14h côté `ensureNoOverlap`, mais on ne le propose plus quand même
    dans ce sélecteur). `PlanningGridCell` fournit `dayShifts` (tous les
    shifts du jour de la cellule, tous employés, assignés ou non) à chaque
    `ShiftCard`, qui exclut les employés y ayant une assignation active
    (`status !== 'cancelled'`) de la liste proposée. Ne pas confondre avec
    `ensureNoOverlap` côté backend (décision #8), qui reste, lui, au
    chevauchement horaire strict — cette restriction-ci n'existe que côté
    web-manager, pour guider vers de meilleures assignations, pas pour
    empêcher techniquement un second shift le même jour (le glisser-déposer
    direct sur une cellule employé, ou l'API, restent possibles).

18. **La simple bascule Disponible/Indisponible (checkin-mobile,
    `AvailabilitiesScreen`) n'engage QUE le jour affiché — jamais les
    semaines suivantes.** Poser une indisponibilité récurrente (qui vaut
    pour toutes les semaines suivantes) est une action **explicite**,
    réservée au bouton dédié « Rendre récurrente » / « Indisponibilité
    récurrente (toute la journée) » (`applyRecurringFullDayBlock`) —
    jamais une conséquence du toggle. C'est une distinction volontaire de
    mécanisme, pas seulement de mot : plutôt que "permanente" (mot choisi
    par le demandeur, mais ambigu — suggère l'irrévocable), l'écran et ce
    document parlent d'indisponibilité **récurrente**, le terme standard en
    planification pour "se répète chaque semaine".
    - **Bascule (`toggleDay`)** : crée/édite toujours une exception
      ponctuelle (`Availability` avec `specificDate` = la date exacte de
      cette occurrence dans la semaine affichée), jamais l'enregistrement
      `dayOfWeek`. Depuis la révision de décision #8 (absence de déclaration
      = disponible par défaut, plus bloqué), un jour de semaine qui n'a
      jamais rien de déclaré s'affiche déjà "Disponible" sans qu'il faille
      rien créer : l'ancien "bootstrap" (première bascule vers Disponible ->
      création d'un enregistrement `dayOfWeek` récurrent, pour éviter que le
      jour reste bloqué indéfiniment) a été supprimé, devenu inutile. Ne
      recréer QUE l'exception ponctuelle pour marquer Indisponible reste la
      règle ; il n'y a plus de cas particulier au premier passage.
    - **« Rendre récurrente » / « Indisponibilité récurrente (toute la
      journée) »** (`applyRecurringFullDayBlock`) — seul point d'entrée qui
      pose ou renforce un blocage `dayOfWeek` (`isAvailable: false`, journée
      entière). Supprime l'exception ponctuelle du jour affiché si elle
      existait (devenue redondante, la récurrence couvre désormais ce jour
      de toute façon). Visible directement sur l'état « Indisponible »
      plein-jour (à côté de « Préciser une plage horaire »), et comme
      filet de secours dans l'éditeur de plage.
    - **Remettre disponible un jour bloqué par une récurrence ACTIVE**
      (aucune exception ponctuelle en dessous) déclenche une boîte de
      dialogue plutôt qu'une bascule directe, puisque l'action a un impact
      au-delà du jour affiché :
      - **« Garder la récurrence, libérer cette semaine »** — crée une
        exception ponctuelle (`specificDate`, `isAvailable: true`) pour la
        semaine affichée, sans toucher à l'enregistrement `dayOfWeek` :
        repose entièrement sur la précédence déjà existante specificDate >
        dayOfWeek de `resolveAvailability` (frontend) /
        `ShiftsService.ensureAvailable` (backend, décision #8) — **aucun
        changement backend n'a été nécessaire**.
      - **« Annuler la récurrence définitivement »** — repasse directement
        l'enregistrement `dayOfWeek` à `isAvailable: true`, pour toutes les
        semaines.
      Si la bascule touche un jour bloqué par une exception ponctuelle
      seule (pas de récurrence active), c'est un cas simple et scopé au
      jour affiché : la supprimer suffit, pas de dialogue.
    L'éditeur de plage (« Préciser une plage horaire ») et sa sauvegarde
    (`saveEditing`) opèrent sur le même enregistrement que celui qui produit
    l'affichage courant — l'exception ponctuelle si elle existe, sinon la
    récurrence active — jamais l'un à la place de l'autre.

19. **`AvailabilitiesScreen` (checkin-mobile) navigue entre semaines**
    (flèches sous le titre, `weekStart` en state au lieu d'un `useMemo` figé
    au montage) — nécessaire pour que la décision #18 ait un sens : sans
    navigation, il n'y avait qu'une seule semaine à voir, donc rien à
    distinguer entre "ce jour est indisponible cette semaine" et "il l'est
    de façon récurrente". `weekDates` (7 jours dérivés de `weekStart`) et
    `overrideForDay` (exceptions ponctuelles de la semaine affichée) se
    recalculent avec la semaine courante — `toggleDay` et
    `keepRecurringButFreeThisWeek` (décision #18) opèrent donc sur la
    semaine *affichée*, pas nécessairement la semaine réelle actuelle.
    Deux signes distinctifs accompagnent cette navigation, pour qu'un
    employé qui parcourt les semaines suivantes comprenne d'où vient ce
    qu'il voit sans avoir à deviner :
    - **Badge répétition** (icône `repeat`, à côté de « Indisponible ») —
      affiché quand l'indisponibilité vient de la récurrence et s'applique
      bien cette semaine (pas masquée par une exception ponctuelle).
      Répond directement au besoin : confirmer que « l'indisponibilité
      récurrente a bien été appliquée » — par opposition à une
      indisponibilité qui ne concerne que le jour affiché (pas de badge).
    - **« Exception cette semaine »** (sous « Disponible ») — cas inverse :
      une récurrence existe mais est mise en pause cette semaine par une
      exception ponctuelle active ; sans ce texte, « Disponible » seul
      aurait pu laisser croire que la récurrence avait été annulée pour de
      bon.
    Aucun changement backend : ces deux indicateurs ne font que lire l'état
    déjà renvoyé par `GET /availabilities` (recurring vs override), calculé
    côté client (`isRecurringApplied` / `isRecurringPaused`).

20. **`GET /shift-offers` est le SEUL endroit où un employé voit des shifts
    qui ne sont pas les siens.** `GET /shifts` ne renvoie jamais que les
    shifts de l'appelant pour un employé (`assignments: { some: { userId }
    }`, décision #11) — dériver les offres ouvertes des collègues à partir
    de `getShifts()` (comme le faisait initialement l'écran
    `ShiftMarketplaceScreen`) ne pouvait donc structurellement jamais rien
    trouver : un employé ne recevait toujours que *ses propres* offres.
    `ShiftsService.listOpenOffers(companyId, requesterId)` interroge
    directement `ShiftOffer` (`status: 'open'`, `offeredBy: { not:
    requesterId }`, scopé à l'entreprise via `shiftAssignment.shift.site`)
    et renvoie une forme aplatie dédiée (`OpenShiftOffer` dans
    `shared-types` : `{ id, shiftId, shift, offeredBy, createdAt }`) plutôt
    que des `Shift[]` imbriqués — plus simple à consommer côté écran que de
    refouiller des `assignments[].offers[]`. Portée volontairement étroite :
    uniquement les offres encore ouvertes, jamais le planning complet d'un
    collègue — ne pas élargir ce filtre sans décision produit explicite.
    L'écran fait deux appels distincts : `getShifts()` pour « Mes
    échanges » (shifts propres, inchangé), `getOpenShiftOffers()`
    (`GET /shift-offers`) pour « Disponibles ».
    *Note historique* : ce bug a été corrigé indépendamment par deux
    sessions Claude Code en parallèle sur ce dépôt (deux implémentations
    quasi identiques poussées à quelques minutes d'écart) — la seconde à
    pousser a dû fusionner manuellement les deux ; c'est la version
    `listOpenOffers`/`OpenShiftOffer` ci-dessus qui a été retenue.

21. **`ShiftsService.ensureAvailable` compare les horaires dans le fuseau du
    SITE, jamais en UTC brut.** Un `Shift` est stocké en UTC, mais les
    heures `HH:mm` d'une `Availability` et son `dayOfWeek` sont déclarés en
    heure locale du site — les comparer sans conversion décale tout d'1 à 2h
    selon l'heure d'été/hiver (un shift 09:00 locale à Bruxelles est 07:00Z
    l'été : comparé tel quel à une dispo "08:00-16:00", il semblait
    commencer AVANT l'ouverture). `assign()` charge le fuseau du site
    (`Site.timezone`, défaut `Europe/Brussels`) et `ensureAvailable`
    décompose chaque borne via `Intl.DateTimeFormat` (`zonedParts`) en
    année/mois/jour/jour-de-semaine/minutes-du-jour LOCAUX avant toute
    comparaison — jamais de `Date` UTC comparées directement à une chaîne
    `HH:mm`. Un shift de nuit dont la fin tombe le lendemain en heure locale
    voit sa fin exprimée sur une échelle > 24h (`shiftEndMinutes = fin +
    joursDeDécalage × 1440`) plutôt que rembobinée à minuit — sans ça, un
    22h-06h locale se ferait comparer une fin "avant" son propre début.
    Cette conversion est partagée par les deux branches de la fonction
    (fenêtre disponible ET plage d'indisponibilité partielle, décision #8) :
    ne jamais réintroduire une comparaison sur les `Date` UTC brutes du
    shift dans l'une des deux sans l'autre, elles doivent rester cohérentes.

22. **Le marché de shifts accepte plusieurs candidats par offre — le manager
    choisit lequel approuver, le shift ne quitte le planning de son
    propriétaire d'origine qu'à ce moment-là.** Avant cette décision, une
    seule personne pouvait "accepter" une offre (`ShiftOffer.acceptedBy`,
    champ unique) : la première à cliquer verrouillait l'offre pour tout le
    monde. Nouveau modèle :
    - `ShiftOfferCandidate` (nouvelle table, `@@unique([offerId, userId])`)
      enregistre chaque candidature — plusieurs lignes possibles pour la
      même offre. `ShiftsService.acceptOffer` (endpoint
      `POST /shift-offers/:id/accept`, toujours ce nom pour l'API, mais
      c'est désormais une candidature, pas une finalisation) se contente d'y
      ajouter une ligne : **ni `ShiftOffer.status` ni
      `ShiftAssignment.status` ne changent tant qu'aucun choix n'est fait**
      — le shift reste `offered`, visible et attribué à son propriétaire
      d'origine dans son planning (`GET /shifts`, web-manager comme
      checkin-mobile) exactement comme avant qu'il ne le propose. Les
      statuts `swap_pending` (assignation) et `accepted` (offre) de l'ancien
      flux à candidat unique restent dans les enums Prisma/TS pour ne pas
      casser une migration à froid, mais **le nouveau code ne les produit
      plus jamais** — ne pas s'étonner qu'ils soient orphelins.
    - `ShiftsService.approveOffer(companyId, offerId, { userId })` prend
      maintenant l'id du candidat choisi (nouveau `ApproveShiftOfferDto`) :
      transfère l'assignation à CE candidat précis, revérifie son absence de
      chevauchement (l'état a pu changer depuis sa candidature), clôt
      l'offre, et **supprime les autres candidatures** (`deleteMany`,
      devenues sans objet). `rejectOffer` fait de même sans choisir
      personne : l'assignation revient au propriétaire d'origine, toutes
      les candidatures sont effacées.
    - `GET /shift-offers/pending` (nouveau, `listPendingOffersForManager`,
      admin/manager) alimente la page "Échanges à valider"
      (web-manager `ShiftApprovalPage` ; l'écran mobile équivalent a été
      retiré, décision #31) : **toutes** les offres encore ouvertes de
      l'entreprise, candidatures comprises — y compris celles à zéro
      candidat, pour que le manager voie ce qui traîne sans preneur sur le
      marché, pas seulement ce qui est prêt à valider. Le manager choisit
      parmi les candidats (menu déroulant web, chips tapables mobile) avant
      de valider ; sans candidat, seul "Retirer" (rejectOffer) est possible.
    - `GET /shift-offers` (marché employé, `listOpenOffers`) renvoie en
      plus `hasApplied` (l'appelant a-t-il déjà candidaté sur cette offre)
      pour que le bouton "Candidater" du marché (checkin-mobile
      `ShiftMarketplaceScreen`, renommé — "Accepter" n'était plus honnête,
      candidater ne finalise plus rien) se désactive après une candidature
      plutôt que de proposer un second clic sans effet visible.

23. **Mises à jour en temps réel via un unique gateway WebSocket
    (`apps/backend/src/realtime`), pas de payload fusionné côté client.**
    - `RealtimeGateway` (socket.io, `@nestjs/websockets` +
      `@nestjs/platform-socket.io`) authentifie chaque connexion au handshake
      avec le même JWT que les requêtes HTTP (`socket.auth.token`), puis
      rejoint le client à une room `company:${companyId}` — aucune autre
      room, même isolement multi-tenant que le reste de l'API (décision #1).
      Un token absent/invalide déconnecte immédiatement le socket.
      `RealtimeModule` est `@Global()` : n'importe quel service injecte
      `RealtimeGateway` sans réimport, un seul canal pour toute l'app.
    - **checkin-pos n'y participe pas** : c'est un terminal mono-tâche
      (pointage), sans écran multi-viewer à tenir à jour en direct.
    - Événements volontairement grossiers — `shifts:changed`,
      `time-entries:changed`, `availabilities:changed`, `settings:changed`
      (réglages de pointage, décision #35) — sans payload
      exploitable (`{}`). Chaque écran réagit en rappelant sa fonction
      `load()` existante (le même chemin que le pull-to-refresh) plutôt que
      de fusionner un état partiel : plus simple, et chaque écran consomme
      déjà ces données sous une forme différente (shift imbriqué dans une
      grille, présence aplatie, etc.) — fusionner aurait dupliqué cette
      logique de mise en forme à chaque écran.
    - **Signaux regroupés** (`emitGrouped`) : le premier part tout de suite,
      les mêmes signaux au même destinataire dans les 2 s suivantes n'en font
      qu'un, envoyé à la fin. Sans ça, « Publier 40 brouillons » faisait
      recharger 40 fois les listes de chaque app ouverte. Conséquence : un
      signal ne porte jamais de contenu (`{}` toujours).
    - Émis par `ShiftsService` (`offerAssignment`, `acceptOffer`,
      `approveOffer`, `rejectOffer`), `TimeEntriesService` (les 4 chemins de
      pointage + update), `AvailabilitiesService` (create, update, remove) —
      toujours juste avant le `return`, jamais avant que la transaction
      Prisma ait committé.
    - **Exception délibérée dans `ShiftsService` : `create`, `update` (sauf
      passage à `published`), `remove` et `assign` n'émettent PAS
      `shifts:changed`.** Construire le planning (créer un brouillon,
      l'assigner en glisser-déposer, ajuster ses horaires, le supprimer) est
      un travail de préparation, invisible de toute façon pour un employé
      tant que le shift reste `draft` (décision #15) — rafraîchir en direct
      l'écran des AUTRES managers à chaque geste de préparation ne fait que
      perturber leur propre glisser-déposer en cours, pour un bénéfice nul
      tant que rien n'est publié. Seul le vrai passage à `status:
      'published'` dans `update()` (bouton *Publier* d'une carte, "Publier N
      brouillons", ou l'éditeur générique de shift) déclenche l'émission :
      c'est le seul moment où le contenu change réellement pour quelqu'un
      d'autre. Ne pas réintroduire d'émission sur les autres branches de ces
      méthodes sans revenir sur ce choix produit explicite. Les mutations du
      marché d'échange (`offerAssignment`/`acceptOffer`/`approveOffer`/
      `rejectOffer`) restent inchangées : ce n'est pas de la préparation de
      planning, la page "Échanges à valider" doit rester réactive en direct.
    - Côté front, `packages/api-client/src/realtime.ts` expose
      `connectRealtime(baseUrl, token)` (force `transports: ['websocket']`,
      plus fiable que le long-polling XHR sur React Native). Les deux
      `AuthService.tsx` (web-manager, checkin-mobile) ouvrent la connexion
      dès qu'un `user` est authentifié (login ou session restaurée) et la
      ferment au logout ; le socket est exposé via `useAuth().socket`.
    - `PresenceLivePage` garde son polling existant (30s) **en filet de
      sécurité** (l'écran mobile équivalent a été retiré, décision #31) — le
      websocket accélère juste le rafraîchissement, il ne le remplace pas.

24. **Une ligne `Availability` avec `isAvailable: true` doit toujours être
    "toute la journée" (`00:00`/`23:59`) en pratique — ne plus jamais générer
    de fenêtre restreinte pour `isAvailable: true`, y compris dans le seed.**
    Bug remonté en prod (Nabil Amrani mardi, Eric Employé jeudi) : le jeu de
    données seed créait des lignes `isAvailable: true` avec de vraies heures
    (ex. `08:00-17:00`, avant la simplification de décision #8) ; côté
    mobile, `AvailabilitiesScreen` affiche `isAvailable: true` comme
    "Disponible" plein et simple, **sans jamais montrer ni permettre
    d'éditer ces heures** — donc rien sur le téléphone n'indiquait la
    restriction. Mais `ShiftsService.assign`/`isEmployeeAvailableForShift`
    (décision #8) continuaient à l'appliquer à la lettre, rejetant en
    silence toute dépose qui dépassait cette fenêtre invisible : une case
    visuellement libre (aucune étiquette dans la grille, décision #14) qui
    refusait pourtant l'assignation, sans le moindre message. Un premier
    correctif purement visuel (afficher la fenêtre dans la grille) a été
    tenté puis **annulé** : le seed générait une fenêtre restreinte sur
    quasi tous les jours "Disponible" des 5 premiers employés, donc l'ajout
    aurait couvert la majorité de la grille de dégradés rouges — bruyant, et
    ça ne réglait pas le vrai problème (le mobile continuait de ne rien
    montrer de cohérent avec ça).
    - **Correction appliquée** : toutes les lignes `isAvailable: true`
      existantes en base (prod comprise) ont été normalisées à
      `startTime: '00:00'`/`endTime: '23:59'` — un nettoyage de données, pas
      un changement de logique. Les lignes `isAvailable: false` n'ont pas
      été touchées (leurs plages, pleines ou à un bord, restent des
      indisponibilités réellement déclarables et affichées, décision #14).
    - **`seed.ts` corrigé en conséquence** : les lignes générées avec
      `isAvailable: true` sont désormais toujours `00:00`-`23:59` ; seules
      les lignes `isAvailable: false` gardent de la variété (journée entière,
      ou un seul bord personnalisé — `'from'`/`'until'`, jamais les deux,
      voir décision #8) pour continuer à exercer l'affichage partiel de la
      grille. Ne pas réintroduire d'heures précises pour `isAvailable: true`
      dans le seed sans revenir sur ce choix.
    - Le check d'heures dans `ensureAvailable`/`isEmployeeAvailableForShift`
      pour la branche `isAvailable: true` (décision #8) reste dans le code —
      ce n'est pas mort, une ligne créée hors de l'app (import, appel API
      direct) pourrait encore l'exercer légitimement — mais aucune donnée
      vivante générée par l'app ou le seed ne doit plus jamais en produire.

25. **`User.siteId` (nullable) rattache un employé à UN site — scoping
    affichage seulement, pas d'application backend stricte pour l'instant.**
    Avant cette décision, `User` n'avait aucun lien vers `Site` : `GET
    /users` renvoyait tout l'annuaire de l'entreprise sans distinction, donc
    le même employé apparaissait sur la grille planning de TOUS les sites,
    assignable n'importe où — signalé par l'utilisateur ("comment se fait-il
    que tous les employés soient liés aux deux sites").
    - **Nullable, jamais obligatoire** : `siteId: null` = pas encore
      rattaché, reste visible sur TOUS les sites (même philosophie que
      l'absence de déclaration de disponibilité, décision #14 — ne pas
      confondre "pas assigné" avec "exclu partout"). Pas de backfill sur les
      employés existants : ils restent `null` jusqu'à assignation manuelle
      via la page Équipe.
    - **`onDelete: SetNull`** sur `User.site` : supprimer un site libère ses
      employés plutôt que de bloquer la suppression (contrairement à
      `Shift`/`TimeEntry`/`SiteDevice`, qui sont les données opérationnelles
      réelles du site et n'ont pas cette clause).
    - **Scoping affichage seulement, choix produit explicite** :
      `UsersService.findAll(companyId, siteId?)` filtre l'annuaire quand
      `GET /users?siteId=` est fourni (`OR: [{siteId}, {siteId: null},
      {role: {not: 'employee'}}]` — un employé sans site OU un manager/admin
      passe toujours le filtre, les managers supervisant tous les sites de
      l'entreprise sans notion de rattachement). `ShiftsService.assign()`
      **n'a pas changé** : un manager reste techniquement libre d'assigner
      un employé à un shift d'un site qui n'est pas le sien — pas de 409 sur
      un mismatch site/employé. web-manager `PlanningPage` filtre
      `employees` côté client avec la même règle (pas de nouvel appel réseau
      au changement de site sélectionné, la liste complète est déjà chargée).
      Exception : un employé d'un autre site qui a un shift sur le site
      affiché cette semaine (renfort) a aussi sa ligne, après les autres,
      étiquetée « Renfort · <son site> » — sinon son shift et ses alertes de
      conformité seraient comptés sur ce site sans être visibles.
      Si un vrai cloisonnement métier devient nécessaire (ex. présence,
      assignation), ce sera une décision produit séparée et explicite — ne
      pas l'ajouter par extension silencieuse de cette décision-ci.
    - **`UsersService.ensureSiteInCompany`** revalide systématiquement
      qu'un `siteId` fourni par le client (invite, `PATCH
      /users/:id/settings`) appartient bien à `companyId` avant de l'écrire
      — règle critique décision #1, jamais faire confiance à un id de site
      fourni tel quel.
    - Page Équipe (web-manager `TeamPage`) : nouveau sélecteur "Site" par
      ligne employé (même pattern que la surcharge GPS existante — valeur
      vide = aucun site), + sélecteur de magasin dans la fenêtre « Ajouter un employé ».
      Les rôles manager/admin n'ont pas de sélecteur (juste "Tous les
      sites") puisque le filtre ne les exclut jamais de toute façon.
    - Seed : les 8 employés de démo sont répartis en alternance entre les 2
      sites, un sur trois laissé `null`, pour que la démo illustre les deux
      cas (rattaché / pas encore rattaché) sans configuration manuelle.
      `upsert(... update: {})` : un reseed ne réécrase jamais le site d'un
      employé déjà en base.
    - *Bug latent corrigé au passage* : le nettoyage du seed
      (`shiftOffer.deleteMany`) ne supprimait pas d'abord les
      `ShiftOfferCandidate` qui référencent l'offre (modèle ajouté par la
      décision #22, après l'écriture de cette section du seed) — un reseed
      sur une base ayant déjà des candidatures plantait sur une violation de
      contrainte FK. `shiftOfferCandidate.deleteMany` ajouté juste avant.

26. **Couleur d'un shift = mémorisée par id (localStorage), jamais un hash
    recalculé — web-manager uniquement.** Avant cette décision,
    `getShiftPalette(shift.id)` dérivait la couleur d'un hash déterministe
    de l'id parmi 4 teintes : stable dans le temps, mais deux shifts du
    même jour pouvaient coïncider sur la même couleur même à faible nombre
    (peu de teintes, hash non garanti sans collision). `shiftPalette`
    (`ui-tokens`) est passé à 8 teintes (ajout vert/ambre/cyan/indigo, même
    famille de ton que les 4 d'origine) et `lib/shiftColor.ts`
    (`resolveShiftColors`) remplace le hash par un index mémorisé en
    `localStorage` (`horaires:shift-colors`, id -> index) :
    - Un shift déjà vu garde exactement le même index pour toujours (pas de
      recalcul au reload, ni s'il change de jour ensuite).
    - Un shift jamais vu reçoit la plus petite teinte encore libre PARMI LES
      AUTRES SHIFTS DU MÊME JOUR (regroupement par `toDateString()`) —
      garanti sans collision tant qu'il y a moins de 9 shifts ce jour-là.
      Au-delà, une répétition devient inévitable (8 teintes, nombre fini).
    - Un shift créé depuis un modèle (`PlanningPage.placeTemplate`) hérite
      directement de la couleur DE CE MODÈLE (`assignInheritedShiftColor`,
      appelé juste après la création) au lieu de se voir attribuer une
      teinte via la règle ci-dessus — la carte du planning et la carte du
      modèle dont elle vient restent visuellement la même dès le dépôt.
    - `ShiftCard`/`PlanningGridCell` reçoivent la couleur déjà résolue en
      prop (`getShiftPalette`, calculé une fois dans `PlanningPage` via
      `useMemo`/`useCallback`) plutôt que de la recalculer chacun de leur
      côté.
    - Modèles (`ShiftTemplate`, décision #13) : même principe mais encodé
      directement sur l'objet (`paletteIndex`, choisi à la création par
      `nextAvailablePaletteIndex` — plus petite teinte libre parmi les
      autres modèles de la bibliothèque, recyclée quand un modèle est
      supprimé) plutôt qu'en `localStorage` séparé, puisque `ShiftTemplate`
      est déjà lui-même persisté en `localStorage` en entier (décision #13).
    - La bibliothèque de modèles (`PlanningPage`, sous le formulaire
      « Nouveau shift ») est triée par heure de début à l'affichage
      (`sortedTemplates`, ne change ni l'ordre stocké ni l'attribution des
      couleurs) et défile horizontalement au lieu de s'empiler sur
      plusieurs lignes passé un certain nombre de modèles
      (`templateRow` : `flexWrap: 'nowrap'`, `overflowX: 'auto'`,
      `ShiftTemplateCard` en `flexShrink: 0`). Elle vit dans sa propre barre
      (`templateTray`, hors de la carte du formulaire) en `position: sticky;
      top: 0` dans `main` : elle reste collée en haut pendant le défilement
      de la grille pour pouvoir glisser un modèle sur n'importe quelle ligne
      sans remonter. Une sentinelle + `IntersectionObserver` (root = `main`)
      ajoute l'ombre et aplatit les coins du haut seulement une fois collée.

27. **Sidebar (`AppShell`, web-manager) repliable en icônes seules, et fixe
    à l'écran — jamais emportée par le scroll d'une page.** Repliable :
    bouton dédié en bas de la sidebar (`toggleCollapsed`), état persisté en
    `localStorage` (`horaires_sidebar_collapsed`) pour ne pas revenir
    dépliée à chaque navigation/rechargement ; replié, la sidebar passe de
    220px à 72px, les libellés de nav disparaissent (icônes seules,
    `title` HTML en secours) et le nom de l'utilisateur/le texte
    "Déconnexion" se masquent. Pensé pour la page Planning (grille large,
    décision #12), mais s'applique à toutes les pages puisque `AppShell`
    est commun. Fixe : `root` (conteneur racine) est passé de
    `minHeight: 100vh` à `height: 100vh` et `main` a `minHeight: 0` en plus
    de son `overflowY: auto` existant — avant ce correctif, `root`
    grandissait avec le contenu de la page et c'est TOUTE LA PAGE (sidebar
    comprise) qui défilait avec le scroll du navigateur ; désormais seul
    `main` défile en interne, la sidebar reste plantée à l'écran quelle que
    soit la hauteur de la page affichée.

28. **checkin-mobile `PlanningScreen` (planning en lecture seule de
    l'employé) : vue mois en principal, plus vue semaine.** Remplace
    l'ancienne bande de 7 jours + liste des shifts de la semaine par un
    calendrier mensuel façon app d'agenda classique :
    - Grille de 42 cases (6 semaines, lundi en premier), jours hors mois
      estompés, navigation par mois (chevrons). Aujourd'hui repéré par un
      rond plein bleu ; un point sous le numéro signale un jour avec shift.
    - En dessous : TOUS les shifts du mois affiché (pas un seul jour à la
      fois), triés chronologiquement — la carte du jour courant ressort
      par sa couleur (fond `primaryTint` + bordure `primary`) plutôt qu'un
      simple libellé "Aujourd'hui" en texte.
    - La barre du mois (chevrons + libellé) est fixe, HORS de la liste ; la
      grille des jours est l'**en-tête de la `FlatList`** (`ListHeaderComponent`) :
      elle défile avec les cartes et s'estompe en sortant (opacité animée par
      le driver natif, `useNativeDriver: true`), un filet apparaît alors sous
      la barre du mois. Changer de mois remonte la liste (grille visible).
      **Ne pas revenir** à une grille hors de la liste dont on anime la
      HAUTEUR au scroll (première version) : la liste grandissait et
      remontait pendant le geste, ce qui modifiait son propre décalage de
      scroll — boucle de rétroaction, scroll saccadé (signalé « glitchy »).
      Pendant le scroll, n'animer que des propriétés compatibles avec le
      driver natif (opacité, transform), jamais de mise en page.
    - Liste sans rebond élastique (`bounces={false}`,
      `alwaysBounceVertical={false}`, `overScrollMode="never"`) — voulu à
      l'usage ; le pull-to-refresh (`RefreshControl`) fonctionne quand même,
      son geste ne dépend pas du rebond général de la liste.
    - Deux tentatives explorées et abandonnées sur cet écran (à ne pas
      reproduire sans nouvelle demande explicite) : (1) une pile/éventail
      en bas à droite regroupant les cartes sorties par le haut de l'écran
      au scroll (jugée pas voulue telle quelle) ; (2) des cartes en
      `position: sticky` pour qu'elles ne quittent jamais l'écran (mise de
      côté sans suite donnée). L'écran actuel n'a ni l'un ni l'autre.

29. **Pointage par PIN sur la tablette = login classique : choix du nom, puis
    PIN à 4 chiffres généré automatiquement et relisible.**
    - checkin-pos `PinEntryScreen` : l'employé choisit son nom dans
      l'annuaire du site (`GET /site-devices/employees`, device authentifié —
      rattachés au site du device ou sans site, non désactivés, avec un PIN ;
      jamais d'email ni de PIN dans la réponse), puis tape son PIN, validé au
      4e chiffre. `POST /time-entries/device` (`source: 'pin_code'`) exige
      désormais `userId` + `pin` ; `UsersService.verifyPin` rescope le
      `userId` par `companyId` (règle #1) et bloque l'employé 5 min après 5
      échecs consécutifs (compteur en mémoire du process — à revoir si le
      backend passe à plusieurs instances).
    - PIN généré à l'invitation (`randomInt`, unique dans l'entreprise),
      stocké deux fois : `pinCodeHash` (bcrypt, seule source de vérification)
      et `pinCodeEncrypted` (AES-256-GCM, clé `PIN_ENCRYPTION_KEY`, voir
      `users/pin-cipher.ts`). **Choix produit explicite : PIN consultable à
      tout moment** — par manager/admin (page Équipe, `GET /users/:id/pin`,
      bouton « Nouveau » = `POST /users/:id/pin/regenerate`) et par
      l'employé lui-même (profil checkin-mobile, `GET /users/me/pin`). Ne
      jamais remplacer la vérification bcrypt par une comparaison du PIN
      déchiffré.
    - Le PIN reste unique dans l'entreprise. Plus rien n'identifie par le
      PIN seul : l'enrôlement de badge passe aussi par nom + PIN
      (`verifyPin`, décision #55).
    - Comptes antérieurs (PIN seulement haché, donc illisible) : un nouveau
      PIN leur est attribué au démarrage du backend
      (`UsersService.onApplicationBootstrap` → `backfillMissingPins`,
      idempotent, jamais bloquant si la clé manque). Changer
      `PIN_ENCRYPTION_KEY` en prod rendrait tous les PIN illisibles.

30. **Les shifts publiés sans titulaire (ligne « Shifts disponibles » du
    planning) apparaissent dans le marché de shifts des employés du magasin,
    avec la même mécanique que les échanges (décision #22) : candidatures
    multiples, le manager choisit.**
    - `GET /shift-offers` renvoie deux sortes d'entrées, distinguées par
      `kind` : `'swap'` (ShiftOffer, inchangé) et `'open_shift'` (shift
      `published`, à venir, sans assignation active — `openShiftWhere` dans
      `shifts.service.ts`). Pour `'open_shift'`, `id` = id du shift,
      `offeredBy`/`createdAt` = `null`. Un brouillon n'y apparaît jamais
      (décision #15) : c'est bien la publication qui le met sur le marché.
    - Portée « magasin » : un employé rattaché à un site (`User.siteId`) ne
      voit et ne peut candidater que sur les créneaux libres de ce site
      (403 sinon) ; sans site, il voit tous les sites (même règle que
      décision #25). Les offres `'swap'` restent, elles, à l'échelle de
      l'entreprise comme avant.
    - Candidatures dans une table dédiée `ShiftApplication` (`shiftId`,
      `userId`, unique par paire) plutôt que dans `ShiftOffer`, qui exige une
      assignation existante à céder. `POST /shifts/:id/apply` vérifie tout de
      suite disponibilité déclarée et chevauchement (retour immédiat) ;
      `POST /shifts/:id/applications/approve` passe par `assign()`, qui
      revérifie tout ; `POST /shifts/:id/applications/reject` efface les
      candidatures mais laisse le créneau sur le marché.
    - `assign()` efface les candidatures du shift dès qu'il est pourvu, quelle
      que soit la voie (validation d'un candidat ou glisser-déposer sur le
      planning) ; `remove()` les supprime avant le shift (contrainte FK) ;
      changer le site d'un employé efface ses candidatures à venir.
    - La page **« Shift market »** de web-manager (ex « Échanges à valider »,
      route `/approvals`, `ShiftApprovalPage`) montre deux blocs : **Shifts
      ouverts** (tous les créneaux libres publiés à venir, avec ou sans
      candidat — `listPendingOffersForManager` ne filtre plus sur les
      candidatures —, leur public modifiable via `MarketProposalDialog`,
      décision #33) et **Échanges entre employés** (offres `swap`, y compris
      sans preneur). Le client API choisit la bonne route selon `kind`
      (`applyToMarketEntry`, `approveMarketEntry`, `rejectMarketEntry`).

31. **checkin-mobile est identique pour tous les rôles : un manager n'y a
    PAS d'espace manager.** Plus d'onglets Présence ni Échanges conditionnés
    au rôle (`PresenceLiveScreen`, `ShiftApprovalScreen` supprimés) — toute
    la gestion (présence en direct, validation des échanges et candidatures,
    planning, équipe…) se fait uniquement dans web-manager. Ne pas
    réintroduire d'écran ou d'onglet conditionné à `user.role` dans l'app
    mobile sans décision produit explicite.
    - Conséquence côté données : le serveur scope par rôle (un manager reçoit
      tout le site), donc l'app mobile demande explicitement « les miennes »
      pour se comporter comme pour un employé : `GET /shifts?mine=true`
      (shifts publiés assignés à l'appelant, même filtre qu'un employé —
      Planning et Marché) et `GET /availabilities?userId=<moi>` (écran
      Dispos). Sans ce dernier, un manager recevait les dispos de toute
      l'entreprise mélangées aux siennes, et une bascule pouvait modifier la
      ligne d'un autre employé.
    - Pas de blocage API par client (décision #5 inchangée) : un manager
      garde tous ses droits via l'API, c'est seulement l'app mobile qui ne
      les expose plus.

32. **Shift terminé = verrouillé : ni création, ni assignation, ni
    modification, ni suppression, ni échange.** Règle appliquée côté
    backend (`ensureNotEnded` dans `ShiftsService`, 409, heure serveur —
    décision #4) et reflétée à l'écran. Le critère est l'heure de **fin**,
    pas de début : un shift **en cours** reste assignable (remplacement de
    dernière minute d'un malade à 8h05 sur un 8h-16h).
    - Bloqués : `create` (créneau déjà terminé, ex. modèle déposé sur un
      jour passé), `update` (shift déjà terminé, OU déplacé vers un créneau
      terminé — publication comprise), `remove`, `assign` (donc aussi
      `approveOpenShift`), `offerAssignment`, `acceptOffer`, `approveOffer`.
    - **Restent permis** : `rejectOffer` (seul moyen de nettoyer une offre
      d'échange restée ouverte sur un shift passé) ; le marché employé
      (`listOpenOffers`) n'affiche plus les échanges sur un shift terminé.
    - Pourquoi : un shift passé est l'historique confronté aux pointages
      réels ; la régularisation d'un travail non planifié passe par un
      pointage `manual_by_manager` (tracé, motif obligatoire), jamais par
      une réécriture du planning. Supprimer un shift terminé est aussi
      interdit (choix produit explicite), même pour corriger une ancienne
      erreur de saisie.
    - web-manager : `ShiftCard` d'un shift terminé = estompée, étiquette
      « Terminé » (cadenas), non glissable, sans actions ni sélecteur ;
      `PlanningGridCell` grise les jours écoulés et refuse la dépose si le
      créneau glissé serait déjà terminé à cette date ; « Publier N
      brouillons » ignore les brouillons terminés (`isEnded`,
      `lib/date.ts`). checkin-mobile : « Mes échanges » ne propose plus un
      shift terminé.

33. **Le manager choisit à qui un créneau libre est proposé sur le marché :
    son magasin (défaut), tous les sites, des sites précis ou des employés
    précis.** Sur la ligne « Shifts disponibles », la liste déroulante
    « + Assigner… » de `ShiftCard` est remplacée par un bouton
    « Proposer » / « Marché : <public> » qui ouvre `MarketProposalDialog`
    (l'assignation directe reste le glisser-déposer sur la ligne d'un
    employé — les décisions #16/#17 ne concernent donc plus que la dépose,
    le sélecteur qu'elles décrivaient n'existe plus).
    - Stockage sur `Shift` : `marketScope` (`site` | `all_sites` | `sites` |
      `employees`, défaut `site`), `marketSiteIds`, `marketUserIds`
      (tableaux Postgres, sans FK — revalidés dans l'entreprise à
      l'écriture, règle #1). `POST /shifts/:id/market` (admin/manager,
      `ProposeShiftOnMarketDto`, `ShiftsService.proposeOnMarket`).
    - **Choix produit : l'apparition automatique reste** (décision #30) —
      un shift publié sans titulaire est toujours sur le marché de son
      magasin (`site`) sans rien faire ; la proposition sert à élargir ou
      restreindre ce public. Proposer un **brouillon le publie** dans le
      même geste (sinon personne ne le verrait).
    - Règle de visibilité en deux versions qui doivent rester identiques :
      `marketAudienceWhere` (filtre Prisma de `listOpenOffers`) et
      `isInMarketAudience` (contrôle de `applyToOpenShift`, 403). Un employé
      sans site voit les portées `site` et `sites` de tous les sites
      (cohérent avec décision #25) ; `employees` ne montre le créneau qu'aux
      personnes choisies, quel que soit leur site.
    - Changer le public efface les candidatures des personnes qui n'en font
      plus partie. Refusé (409) sur un shift déjà pourvu ou terminé
      (décision #32). Émet `shifts:changed`. Les échanges (`kind: 'swap'`)
      ne sont pas concernés.
    - **Jamais proposé à quelqu'un qui travaille déjà à ce moment-là** (tous
      sites confondus, même chevauchement strict qu'`ensureNoOverlap`) :
      `listOpenOffers` retire du marché de l'appelant toute entrée — créneau
      libre comme échange — qui chevauche une de ses assignations actives ;
      `MarketProposalDialog` masque ces employés de la liste « Employés
      spécifiques » (calcul client via `GET /shifts` sur la fenêtre du
      créneau, tous sites) et les retire de la sélection envoyée.

34. **Prendre un shift sur le marché un jour déclaré indisponible propose de
    lever l'indisponibilité pour ce jour-là, au lieu d'échouer en 409.**
    checkin-mobile `ShiftMarketplaceScreen` : avant de candidater,
    `findBlockingUnavailability` (`src/lib/unavailability.ts`, miroir client
    d'`ensureAvailable` — exception `specificDate` prioritaire sur la
    récurrence `dayOfWeek`, seule une ligne `isAvailable: false` qui
    chevauche l'horaire du shift bloque) détecte le conflit et ouvre une
    fenêtre « Vous êtes indisponible ce jour-là ».
    - Oui → l'indisponibilité est levée pour **ce jour seulement**, puis la
      candidature part. Exception ponctuelle existante : repassée à
      `isAvailable: true` journée entière. Indisponibilité **récurrente** :
      jamais modifiée — on crée une exception `specificDate` disponible sur
      ce jour (même mécanisme que « Garder la récurrence, libérer cette
      semaine », décision #18), la récurrence reste pour les autres semaines.
    - Non → rien n'est envoyé. Aucun changement backend : `ensureAvailable`
      revérifie toujours à la candidature et à l'assignation.

35. **Pointage par QR sur le téléphone désactivable, à deux niveaux comme
    le GPS (décision #9) et indépendamment de lui — si QR ET GPS sont
    coupés, l'onglet Pointage disparaît et le Planning devient l'écran
    d'accueil de checkin-mobile.**
    - `Company.mobileClockInEnabled` (défaut `true`) + `User.mobileClockInEnabled`
      nullable (surcharge, `null` = hérite) — couvre le **QR rotatif**
      affiché sur le téléphone. Résolution unique dans
      `users/clock-in-settings.ts` (`resolveClockInSettings`) : surcharge >
      entreprise, pour chacun des deux réglages. **Les deux sont
      indépendants** (demande explicite) : GPS seul, QR seul, les deux ou
      aucun.
    - Appliqué côté backend, pas seulement masqué : QR coupé => 403 sur
      `GET /users/me/rotating-qr` et sur `POST /time-entries/scan-rotating-qr`
      (la tablette refuse le QR de cet employé) ; `POST /time-entries/self`
      vérifie le réglage de la méthode utilisée (`gps` -> GPS, sinon QR).
      **PIN et badge sur la tablette restent toujours ouverts** — ce sont les
      filets de sécurité (décision #2).
    - checkin-mobile : `GET /users/me/clock-in-settings` chargé au démarrage
      (`ClockInSettingsProvider`), rechargé au retour au premier plan, à
      chaque reconnexion du websocket et sur l'événement `settings:changed`
      (émis par `CompaniesService.updateSettings` et
      `UsersService.updateSettings` quand un réglage de pointage change) ; en
      cas d'échec, l'app complète reste affichée et la lecture est retentée
      toutes les 15 s (le backend reste l'arbitre). Onglet `ClockIn` présent
      si QR **ou** GPS ; sinon `initialRouteName: 'Planning'` et
      `FloatingTabBar` retire le bouton central (icône QR, ou épingle de
      localisation en GPS seul). Écran Pointage : QR seul = QR sans section
      GPS ; GPS seul = formulaire GPS affiché d'emblée, sans QR ; les deux =
      QR + GPS repliable dans « Autres méthodes de pointage ».
    - web-manager : deux interrupteurs dans Réglages (`SettingsPage`,
      `updateCompanySettings` accepte des champs partiels) et une colonne
      « Pointage QR » à côté de « Pointage GPS » dans Équipe (même sélecteur
      tri-state hériter/activé/désactivé).

36. **Manager par magasin : un manager peut être limité à un ou plusieurs
    magasins ; sans magasin coché, il gère tous les magasins (comme avant).**
    L'admin gère toujours tout. Appliqué côté backend, route par route.
    - Modèle `ManagedSite` (`userId`, `siteId`, clé composite, `onDelete:
      Cascade` des deux côtés). Aucune ligne = tous les magasins : tous les
      comptes manager existants gardent exactement leurs droits. Attribué
      par l'admin seul dans Équipe (`PATCH /users/:id/managed-sites`,
      `ManagedSitesDialog`, sites revalidés dans l'entreprise) ; passer un
      manager à un autre rôle efface ses magasins gérés.
    - `SiteScopeService` (`src/site-scope`, module `@Global`) : les
      **contrôleurs** vérifient le périmètre avant de déléguer au service
      métier, sur l'entité réellement ciblée rechargée et rescopée par
      `companyId` (`ensureShift`, `ensureOffer`, `ensureTimeEntry`,
      `ensureDevice`, `ensureUser`, `ensureSite`) — jamais sur un `siteId`
      client seul. Hors périmètre = 403. **Seules les modifications sont
      limitées** : un manager limité consulte librement le planning
      (`GET /shifts`) et l'équipe des autres magasins (demande explicite).
      Restent filtrés à ses magasins : `GET /shift-offers/pending` (échanges
      à valider) et la présence en direct (`GET /sites/:id/presence`).
    - Manager limité : agit seulement sur les employés de ses magasins ou
      pas encore rattachés, jamais sur un autre manager/admin ; n'invite que
      des employés rattachés à un de ses magasins ; ne change aucun rôle (promouvoir
      quelqu'un manager lui donnerait tous les magasins, `ensureAllSites`).
      La gestion des sites est de toute façon réservée à l'admin
      (décision #37).
    - Restent volontairement non filtrés (lecture d'annuaire, aussi utilisés
      par l'app mobile pour afficher des noms) : `GET /sites`, `GET /users`
      (réduit aux noms pour un employé, décision #55),
      `GET /availabilities`. web-manager filtre ses listes déroulantes via
      `GET /users/me/scope` (`lib/siteScope.ts` → `loadManagedSites`, qui
      renvoie tous les sites + ceux gérés) : un manager limité **arrive sur
      son magasin** (Planning, filtre de l'Équipe) mais peut en choisir un
      autre, affiché en lecture seule — Planning : bandeau « Lecture seule »,
      ni modèles ni bouton Publier, cartes figées (`readOnly` sur
      `PlanningGridCell`/`ShiftCard`) ; Équipe : contrôles désactivés sur les
      lignes hors périmètre (`canManage`, même règle que `ensureUser`), rôles
      jamais modifiables. Présence : seulement ses magasins dans la liste.
    - checkin-mobile n'est pas concerné (décision #31).

37. **Sites et Réglages = admin uniquement.** Un manager (limité ou non) ne
    crée, ne modifie ni ne supprime de site, et ne touche pas aux réglages
    de l'entreprise : `POST`/`PATCH`/`DELETE /sites` et
    `PATCH /companies/me(/settings)` sont `@Roles('admin')`. web-manager
    masque les onglets Sites et Réglages pour un manager (`AppShell`,
    `adminOnly`) et ne déclare même pas ces routes (`App.tsx`) : l'URL tapée
    à la main retombe sur l'accueil (décision #41). Restent ouverts aux managers :
    `GET /sites` (annuaire), la présence de leurs magasins et l'appairage
    des tablettes (`/site-devices`, dans leur périmètre, décision #36).

38. **Un manager peut couper le pointage (QR/GPS) d'un employé, jamais le
    réactiver.** Dans Équipe, ses seuls choix sont « Désactivé (surcharge) »
    ; « Activé » et « Suit le réglage entreprise » sont réservés à l'admin
    — revenir au réglage entreprise pourrait annuler une désactivation
    posée par l'admin, et l'origine d'une surcharge n'est pas mémorisée.
    Appliqué côté backend : `PATCH /users/:id/settings` par un non-admin
    avec `gpsClockInEnabled`/`mobileClockInEnabled` à `true` ou `null` =>
    403 (`enablesClockIn`, `users/clock-in-settings.ts`). Les réglages
    entreprise restent admin uniquement (décision #37).

39. **Contrôle de conformité du planning au droit du travail belge, par
    commission paritaire — AVERTISSEMENTS uniquement, jamais bloquants.**
    Choix produit explicite : le planning ne connaît ni le règlement de
    travail ni les dérogations de chaque entreprise ; un blocage empêcherait
    de travailler. Secteurs visés : horeca, bars et discothèques (CP 302),
    commerce de détail (CP 201, 202, 311) et livreurs (SCP 140.03).
    - **Données** : `Company.jointCommittee` (Réglages, admin), surchargeable
      par `Site.jointCommittee` (page Sites — ex. service de livraison d'un
      restaurant) ; par employé `contractType` (temps plein / partiel /
      étudiant / flexi-job), `weeklyContractHours`, `birthDate` (page Équipe :
      dès l'ajout, dans la fenêtre « Ajouter un employé » — `InviteUserDialog`,
      invitation + contrat facultatif en une requête `POST /users/invite`,
      mêmes champs que la fiche via `ContractFields` —, puis colonne Contrat,
      ou import CSV `ContractImportDialog` — email, contrat,
      heures, naissance ; `PATCH /users/:id/contract`, même périmètre que les
      autres réglages d'un employé, décision #36). Non renseigné = contrôlé
      comme un temps plein majeur, et signalé (« contrat ? »).
    - **Backend arbitre** (`src/compliance`) : `rule-packs.ts` = socle légal
      (loi du 16 mars 1971) + paramètres par CP, chaque valeur avec sa source,
      celles non confirmées listées dans `toValidate` ; `compliance.engine.ts`
      = fonctions pures, à l'heure LOCALE du site (décision #21), sur TOUS les
      shifts de l'employé tous sites confondus (limites personnelles), avec
      une marge de 8 jours autour de la période (repos) et toute l'année pour
      un étudiant (contingent). `GET /compliance?siteId&from&to` (45 jours
      max, admin/manager, lecture libre comme le planning) — calculé sur tous
      les sites mais affiché par site : seules les alertes qui touchent au
      moins un shift du site demandé sont renvoyées.
    - **Règles** : 8 h/j et 40 h/sem (avertissement : seulement avec un régime
      flexible au règlement de travail), 11 h/j et 50 h/sem (infraction),
      11 h de repos entre deux journées (une coupure le même jour n'en est pas
      une), 35 h de repos hebdomadaire, prestation minimale 3 h (2 h temps
      partiel CP 302), pause au-delà de 6 h (rappel), dimanche (commerce :
      8 h – midi sauf dérogation ; horeca/transport : repos compensatoire dans
      les 6 jours), nuit (commerce : avertissement seulement si le shift passe minuit ou commence avant 5 h — des prestations entre 6 h et 24 h ne sont pas du travail de nuit ; une fin entre 20 h et minuit n'est qu'un rappel `info` ; à vérifier ; les mineurs gardent l'interdiction stricte 20 h – 6 h), mineurs (8 h,
      40 h, 12 h de repos, ni nuit ni dimanche), délai de communication d'un
      temps partiel (7 jours ouvrables, 3 en CP 302 — seulement pour un
      brouillon, « si publié maintenant »), heures complémentaires (rappel),
      contingent étudiant (650 h, à valider). Durées = durée du shift, pauses
      non déduites (le planning ne les connaît pas).
    - **web-manager** : pastille sur les cartes et compteur par employé
      (`ComplianceBadge`), bouton « N alertes » / « Conformité » qui ouvre
      `CompliancePanel`, bandeau juste après une dépose qui déclenche une
      alerte, et « Publier N brouillons » liste les alertes puis propose
      « Publier quand même » — tracé dans l'`AuditLog`
      (`compliance_warnings_acknowledged`, `POST /compliance/acknowledge`,
      première écriture de cette table). Les `info` ne s'affichent que dans
      le panneau.
    - **Shift market** (`ShiftApprovalPage`) : chaque candidat est contrôlé
      « comme s'il avait le shift » (`POST /compliance/preview`, rien
      n'est écrit ; seules les alertes `error`/`warning` qui touchent CE
      shift) — ⚠ dans la liste des candidats, pastille pour celui choisi, et
      « Valider » ouvre « Valider quand même » s'il y a des alertes, tracé
      comme la publication (`context: 'market_approval'`).
    - **À faire valider** par un secrétariat social avant de présenter ces
      contrôles comme « conformes » ; les règles propres à chaque CP (CCT
      sectorielles) restent partielles. Pas de jours fériés, ni de
      dérogations individuelles, ni de calcul sur la période de référence
      (moyenne de 38 h).

40. **Planification « libre » ou « selon les besoins » — choix de l'admin
    (Réglages, `Company.planningMode`, défaut `free` = comportement
    historique).** En mode `needs`, le planning ne propose plus que les
    besoins journaliers définis par l'admin ; aucun shift ne peut être créé
    en dehors, ni au-delà du nombre demandé.
    - **Besoins** (page Besoins, admin uniquement, `NeedsPage`, route
      `/needs`) : par magasin, une **semaine type** (`StaffingNeed.dayOfWeek`,
      lundi = 0) et des **exceptions** à une date (`StaffingNeedDate` marque
      la date, `StaffingNeed.specificDate` ses lignes ; exception vide = jour
      fermé). L'exception remplace entièrement la semaine type pour cette
      date. Les exceptions se gèrent dans un **calendrier mensuel**
      (`NeedsCalendar`) qui affiche déjà les besoins de la semaine type de
      chaque date (en discret ; ce qui diffère de la semaine type ressort en
      bleu, étiquette « Exception ») : on y glisse une carte d'horaire (même
      bibliothèque de modèles `ShiftTemplate` que le planning, décision #13)
      pour ajouter un besoin — une personne de plus si le même créneau existe
      déjà —, la croix retire un besoin pour cette date seulement, le crayon
      ouvre l'éditeur complet, la flèche revient à la semaine type. Le premier
      changement d'une date crée son exception à partir de la semaine type.
      Ces changements restent un **brouillon** (affiché tout de suite, date
      marquée d'un point orange) jusqu'au bouton « Enregistrer » de la barre,
      qui envoie chaque date modifiée ; « Annuler » les abandonne, quitter la
      page ou changer de magasin demande confirmation. Dates passées en
      lecture seule. Une ligne = « N personnes de HH:mm à HH:mm, rôle X » — le même
      créneau (heures + rôle) donné deux fois pour un jour fusionne en une
      ligne « 2 × » (`cleanLines` backend, `mergeNeedLines` web), heures
      locales du site (fin < début = nuit). Chaque jour s'édite en brouillon
      et s'enregistre d'un coup (`PUT /staffing-needs/weekly`,
      `PUT|DELETE /staffing-needs/dates/:date`, admin) ; événement
      `staffing-needs:changed`. `GET /staffing-needs/resolved` (admin/manager)
      donne les besoins effectifs jour par jour.
    - **Backend arbitre** : `StaffingNeedsService.ensureShiftMatchesNeed`,
      appelé par `ShiftsService.create` et `update` (quand le créneau, le site
      ou le rôle change) — ne fait rien en mode libre. Un shift correspond à
      un besoin s'il a la même date locale, les mêmes heures locales et le
      même rôle (vide = sans rôle) ; refus (409) si aucun besoin ne correspond
      (« Hors besoins ») ou si le nombre de shifts déjà planifiés sur ce
      besoin atteint le nombre demandé (« Besoin déjà couvert »). Pas de lien
      en base entre shift et besoin : modifier un besoin ne touche pas aux
      shifts déjà planifiés.
    - **Planning** (mode besoins, vue semaine) : le formulaire « Nouveau
      shift » et les modèles libres disparaissent ; cliquer sur l'en-tête d'un
      jour affiche ses besoins dans la barre collante (`NeedCard`, « N
      restants sur M », grisée une fois complète), à glisser sur un employé
      ou sur « Shifts disponibles » — uniquement dans la colonne de cette
      date. Le restant est calculé côté client sur les shifts chargés (même
      règle que le backend, qui fait foi).
41. **Console plateforme (équipe CheckInApp) : seule exception au
    cloisonnement multi-tenant, avec une authentification totalement
    séparée.** `apps/backend/src/platform` + `apps/platform-dashboard`.
    - Comptes à part (`PlatformAdmin`, rôles `owner` / `admin` /
      `readonly`), sans lien avec `User` ; aucune inscription, création
      uniquement par script :
      `pnpm --filter @horaires/backend create:platform-admin -- <email> "<Nom>" "<MotDePasse>" [owner|admin|readonly]`.
    - Token signé avec `JWT_PLATFORM_SECRET` + audience `checkinapp-platform`
      + `typ: 'platform'` ; le secret doit différer de `JWT_ACCESS_SECRET` et
      `JWT_DEVICE_SECRET`, sinon `/platform/*` répond 503. Routes protégées
      UNIQUEMENT par `PlatformAuthGuard` (jamais `JwtAuthGuard` /
      `TenantScopeGuard`), qui relit l'admin en base à chaque requête (un
      compte désactivé ou rétrogradé perd l'accès immédiatement). Un token
      d'entreprise est refusé sur `/platform/*`, un token plateforme sur les
      routes d'entreprise (prouvé par `platform.guard.spec.ts`).
    - Réponses construites champ par champ (`platform.service.ts`) : jamais
      d'objet Prisma renvoyé tel quel, aucun secret (`qrSecret`,
      `passwordHash`, `pinCodeHash`, `pinCodeEncrypted`, `badgeCode`) ne sort.
    - `readonly` lit tout ; modifier un abonnement exige `owner` ou `admin`.
      Toute écriture est tracée dans `PlatformAuditLog` (avant/après).
    - `Subscription` (une par entreprise, absente = essai non configuré) est
      gérée à la main : pas de paiement en ligne, et `suspended` / `canceled`
      ne bloquent pas encore le login des entreprises. Pas d'impersonation.
    - **Nouvelle entreprise depuis la console** (en attendant l'inscription
      en ligne ; `POST /auth/register` est fermé, décision #56) : bouton
      « Nouvelle entreprise » (owner / admin, page `/companies/new`),
      `POST /platform/companies` (`PlatformCompaniesService`) — l'entreprise,
      son abonnement (essai par défaut) et son premier admin en compte
      « invité », créé par `UsersService.invite` comme depuis web-manager
      (PIN compris). L'équipe ne connaît jamais son mot de passe : il le
      choisit par l'invitation, envoyée par email ; si l'email ne part pas
      (Resend absent), la console affiche à la place un lien à transmettre
      soi-même. Email déjà pris = 409 avant toute création. Tracé
      (`company.create`).
    - **Nouveau lien pour un admin encore « invité »** (fiche entreprise,
      bouton « Nouveau lien », owner / admin) :
      `POST /platform/companies/:id/admins/:userId/invitation-link` — lien de
      la création perdu ou expiré. Aucun email envoyé, l'ancien lien ne marche
      plus, tracé (`company.admin_invitation_link`, sans le lien). **Refusé
      (409) pour un admin actif** : un lien de réinitialisation donnerait à
      l'équipe la main sur un compte client (pas d'impersonation) — il passe
      par « Mot de passe oublié ».
    - `SiteDevice.lastSeenAt` : mis à jour par `DeviceJwtStrategy` (au plus une
      fois par minute) ; « en ligne » = activité dans les 10 dernières minutes.
    - La migration s'applique comme les autres au démarrage du backend sur
      Railway (`applyMigrationsOnRailway`), rien à lancer à la main.

41. **Tableau de bord = page d'accueil de web-manager** (`/dashboard`,
    `DashboardPage` ; `/` et les URL inconnues y mènent, plus le planning).
    Une seule route backend, `GET /dashboard?siteId=` (admin/manager,
    `src/dashboard`), calculée à la demande — pas de table ni de cache.
    - **Périmètre** : sans `siteId`, tous les magasins de l'utilisateur
      (tous pour un admin ou un manager non limité, ses magasins gérés
      sinon, décision #36) ; un `siteId` hors périmètre = 403, d'une autre
      entreprise = 404. Contrairement au planning, aucune lecture des autres
      magasins pour un manager limité : le tableau de bord mélange présence
      et échanges à valider, déjà filtrés à ses magasins.
    - **Aujourd'hui** : en poste / en pause / départs non pointés (même
      calcul que la présence, `TimeEntriesService.getPresence`), attendus plus
      tard, **retards** (shift publié et assigné commencé depuis plus de
      10 min, sans arrivée pointée sur ce site depuis 3 h avant le début),
      créneaux libres aujourd'hui et demain — en mode « selon les besoins »,
      personnes assignées / demandées (même correspondance que
      `ensureShiftMatchesNeed`).
    - **À traiter** : échanges et créneaux libres avec candidats, échanges
      sans preneur, brouillons pas terminés (cette semaine / la suivante),
      alertes de conformité des 7 prochains jours (`ComplianceService.check`,
      sans les `info`), créneaux libres sans candidat qui commencent dans les
      72 h. Chaque tuile mène à la page où agir — rien ne se publie ni ne se
      valide depuis le tableau de bord (la publication garde sa confirmation
      des alertes, décision #39).
    - **Semaine** (lundi–dimanche, heure du site) : heures planifiées
      (brouillons compris) et pointées par jour (arrivée → départ, pauses
      déduites, jour de l'arrivée ; session ouverte comptée jusqu'à
      maintenant sauf départ oublié > 16 h), créneaux libres ou besoins
      manquants par jour, heures par employé face au contrat (temps partiel :
      ses heures ; temps plein ou non renseigné : 40 h ; étudiant/flexi : pas
      de plafond hebdomadaire), indisponibilités déclarées des 7 prochains
      jours (exception à la date > récurrence, décision #8).
    - Rafraîchi chaque minute (les retards dépendent de l'heure, et la
      préparation du planning n'émet pas de signal, décision #23) et sur les
      signaux temps réel (`queryKeys.dashboard` dans `INVALIDATIONS`).

42. **Absences (maladie, congés…) : maladie et accident encodés par le
    manager seul, congés demandés par l'employé et validés par un manager.**
    Table `Absence` (`src/absences`) : type (`sick`, `work_accident`,
    `annual_leave`, `family_leave` = petit chômage, `unpaid_leave`,
    `training`, `other`), journées entières (`startDate`..`endDate` inclus,
    dates locales à minuit UTC comme `Availability.specificDate`), statut
    `requested` / `approved` / `rejected` / `cancelled`.
    - **Circuits** : un manager/admin qui désigne un employé
      (`POST /absences` avec `userId`) encode une absence **acceptée tout de
      suite** — seul moyen pour une maladie ou un accident (choix produit :
      l'employé prévient son manager, il ne se déclare pas malade dans
      l'app). Sans `userId` (employé, ou manager depuis l'app mobile,
      décision #31) : **demande** `requested`, jamais maladie/accident (403),
      jamais dans le passé ; décision par un autre manager
      (`/approve`, `/reject` — personne ne valide sa propre demande),
      notification `absence_approved` / `absence_rejected`. L'employé
      n'annule que sa demande encore en attente ; le manager, toute absence.
      Pas de chevauchement entre deux absences en cours (409). Périmètre
      manager limité : `SiteScopeService.ensureUser` (décision #36).
    - **Effets d'une absence acceptée** (jour local du DÉBUT du shift, fuseau
      du site) : `ShiftsService.ensureNotAbsent` refuse d'assigner (409, comme
      une indisponibilité), de candidater ou de valider un échange vers
      l'absent ; `listOpenOffers` ne lui propose rien ces jours-là. Les shifts
      déjà planifiés **restent** et deviennent « à couvrir » : **le manager
      décide** — réassigner sur le planning, ou « Tout remettre sur le Shift
      market » (`POST /absences/:id/release-shifts`, `ShiftsService.unassign`
      `keepOnMarket: true` shift par shift ; un brouillon reste brouillon,
      sans titulaire).
    - **Certificat** : simple case « Certificat reçu » (maladie/accident),
      « Certificat attendu » tant qu'elle n'est pas cochée. Pas de fichier
      stocké pour l'instant (données médicales : stockage chiffré à prévoir).
    - **web-manager** : page **Absences** (`/absences`, `AbsencesPage`) —
      demandes à traiter (avec les shifts déjà planifiés sur la période),
      absences en cours et à venir (certificat, shifts à couvrir, modifier,
      annuler), « Encoder une absence » (`AbsenceDialog`). **Planning** : case
      teintée + étiquette du type (violet maladie/accident, bleu congés),
      dépose refusée, cartes « Absent · à couvrir ». **Accueil** (décision
      #41) : « Absents aujourd'hui » (jamais comptés en retard), tuile
      Absences (demandes + shifts à couvrir).
    - **checkin-mobile** : écran **Mes congés** (`AbsencesScreen`, pile,
      ouvert depuis l'onglet Dispos ou une notification de décision) —
      demander, suivre, annuler une demande en attente.
    - Hors périmètre : paie (salaire garanti, pécule…), soldes de congés,
      demi-journées, export vers le secrétariat social.
    - Temps réel : `absences:changed`.

43. **Codes de paie : CheckIn s'arrête aux prestations codées, jamais au
    calcul de la paie** (brut, net, ONSS, précompte, Dimona = métier du
    secrétariat social). Référence : spec « CheckIn — Codes de prestation &
    modèle de données paie » (Claude Docs, 2 déc. 2026).
    - **Codes CheckIn internes et stables** (`pay-codes/pay-code-catalog.ts`,
      les 21 codes de la spec) : heures prestées (`PREST_NORM`,
      `PREST_FORM`, `HCOMP`, `HS`, `HS_VOL`, `HS_HORECA` — CP 302), suppléments
      qui s'ajoutent sans remplacer (`SUPP_NUIT`, `SUPP_DIM`, `SUPP_FERIE`,
      `SUPP_SAM`), absences (`CONGE_LEGAL`, `CONGE_EXTRA`, `FERIE`,
      `REPOS_COMP`, `MALADIE`, `ACC_TRAV`, `PETIT_CHOM`, `CONGE_NAISS`,
      `CHOM_TEMP`, `ABS_NON_REM`, `ABS_INJ`). Chaque code porte son unité,
      sa source, la rubrique à chercher chez le secrétariat, le justificatif,
      « motif exporté » (`PETIT_CHOM`, `CHOM_TEMP`, `ABS_NON_REM`) et le lien
      avec les types d'absence (décision #42 ; `training` = `PREST_FORM`,
      une formation est prestée). `MALADIE` est unique : le secrétariat
      décide salaire garanti ou mutuelle.
    - **Correspondance par entreprise, saisie par l'employeur, jamais en dur
      dans le code** (choix produit : aucune spec de secrétariat nécessaire
      pour démarrer). Table `PayCodeMapping` (`companyId`, `code`, `status`,
      `externalCode`, `externalLabel`, `exportUnit`, unique par entreprise +
      code + statut) : `status` `all` par défaut, ou un code différent pour
      ouvriers / employés / étudiants / flexi-jobs ; `exportUnit` heures
      décimales (7,50), heures:minutes (7:30) ou jours — jamais de
      conversion heures ↔ jours (400). Côté employé : `User.payrollStatus`
      (ouvrier / employé ; étudiant et flexi viennent de `contractType`) et
      `User.externalPayrollId` (matricule chez le secrétariat), dans la
      fiche Contrat et l'import CSV des contrats (colonnes `statut`,
      `matricule`).
    - Page **Codes de paie** (`/pay-codes`, `PayCodesPage`, admin uniquement
      comme les autres réglages, décision #37) ; `PUT /pay-codes` remplace
      tout (code vide = non exporté), tracé dans l'`AuditLog`
      (`pay_codes_updated`, avant / après).
    - **Pré-remplissage par IA** (`POST /pay-codes/suggest`, PDF, CSV, TXT ou
      image ; Excel refusé avec un message) : l'API Anthropic
      (`ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` facultatif) lit le document du
      secrétariat et propose, via un outil forcé (sortie JSON structurée),
      le code général de chaque code CheckIn avec sa confiance (Sûr /
      Probable / À vérifier / Non trouvé) et sa raison, plus les codes du
      document non utilisés (dont ceux propres à une catégorie, à ajouter en
      surcharge). **L'IA propose, l'admin valide** : rien n'est enregistré
      par l'analyse, les lignes non sûres sont surlignées, et enregistrer des
      propositions exige « J'ai vérifié chaque correspondance ». Garde-fous
      (`sanitizeSuggestions`) : codes inconnus et doublons ignorés, code
      introuvable tel quel dans un document texte = « À vérifier »,
      document traité comme une donnée. Le document n'est ni stocké ni
      journalisé (nom, taille, nombre de propositions — `pay_codes_ai_import`).
      RGPD : Anthropic = sous-traitant à déclarer. Sans clé : saisie manuelle.
    - Prestations validées (décision #44), clôture (#45), export (#46).
      Pointage brut jamais modifié, corrections dans une couche à part :
      décision #52.

44. **Prestations : la couche entre le pointage brut et la paie — calculée,
    corrigée (motif obligatoire), validée, jamais en modifiant le pointage.**
    `WorkEntry` (`src/work-entries`) = « X heures (ou jours) sous un code de
    prestation (décision #43), tel jour, pour tel employé » ;
    `WorkEntryAudit` garde chaque création, correction, validation,
    dévalidation, mise à l'écart ou retrait (avant / après, qui, quand,
    motif), sans clé étrangère.
    - **Calcul** (`POST /work-entries/recompute`, bouton « Calculer depuis
      le pointage » ; `work-compute.ts`, fonctions pures) : arrivée → départ
      par employé et par site, pauses déduites, rattaché au jour local de
      l'arrivée ; `PREST_NORM` + suppléments `SUPP_NUIT` (20 h – 6 h),
      `SUPP_SAM`, `SUPP_DIM`, `SUPP_FERIE` (10 jours fériés légaux belges,
      Pâques calculée) qui s'ajoutent sans remplacer. Absences acceptées
      (décision #42) → leur code, 1 jour par jour ouvrable (lun.–ven.) ou par
      jour avec un shift prévu ; formation → `PREST_FORM` en heures prévues.
      Une arrivée sans départ depuis plus de 16 h ne produit rien : c'est
      une anomalie. Le recalcul ne touche qu'aux lignes **calculées en
      brouillon** (clé `employé:jour:code`) : une ligne validée, corrigée à
      la main (devient `manual`) ou écartée (`dismissed`, gardée pour ne pas
      être recréée) reste telle quelle ; une ligne calculée qui ne
      correspond plus à rien est retirée. Le décalage horaire est celui de
      l'arrivée (faux d'une heure si l'heure change pendant la session).
    - **Heures sup : jamais déduites** (choix produit, spec). Au-delà de
      15 min de plus que le prévu, la ligne `PREST_NORM` est signalée ; le
      manager choisit « Reconnaître des heures sup » : `HS`, `HS_VOL` ou
      `HS_HORECA` (CP 302), les heures choisies sortent de `PREST_NORM`.
      Une ligne `HS`/`HS_VOL`/`HS_HORECA` (non écartée) ce jour-là règle
      l'anomalie « heures sup possibles » : elle disparaît, pour qu'on ne
      puisse pas reconnaître deux fois les mêmes heures.
    - **Anomalies** (`GET /work-entries/anomalies`, calculées à la volée,
      non stockées) : départ non pointé, shift prévu (publié, terminé) sans
      pointage ni absence, pointage sans shift prévu, heures sup possibles.
    - **Régulariser une anomalie de pointage** (`POST
      /work-entries/regularize`, `RegularizeDialog`) plutôt que seulement la
      marquer traitée : départ oublié → l'heure de départ réelle ; shift sans
      pointage → il a travaillé (arrivée + départ, pré-remplis avec
      l'horaire du shift), il était absent (absence encodée, décision #42) ou
      absence injustifiée (`ABS_INJ`, heures prévues). On **ajoute** des
      pointages `manual_by_manager` (auteur `createdBy`, motif
      `creationReason`, heure d'enregistrement serveur `createdAt`) — le
      pointage d'origine n'est jamais modifié —, puis le jour est recalculé
      et l'anomalie disparaît d'elle-même. Seule exception à la décision #4
      (horodatage serveur) : l'heure d'une régularisation est déclarée par
      le manager, mais tracée comme telle.
    - **Validation** : brouillon → validé (`/validate`, par lot ou par
      employé) ; une ligne validée se dévalide avec motif avant d'être
      corrigée. Création, correction, mise à l'écart et dévalidation exigent
      un motif (DTO).
    - Page **Prestations** (`/prestations`, admin + manager) : par mois et
      par magasin, anomalies en tête, lignes par employé. Périmètre manager
      limité (décision #36) : lecture sur ses magasins, écritures vérifiées
      sur l'employé (`ensureUser`). `GET /work-entries/codes` donne le
      catalogue aux managers (la page Codes de paie est admin). Temps réel :
      `work-entries:changed` ; les pointages et absences rechargent aussi
      les anomalies.
    - Clôture des mois : décision #45 ; export : décision #46.

45. **Clôture des périodes de paie : PAR MAGASIN, c'est le mois du magasin
    qui porte le verrou.** `PayPeriod` (`companyId`, `siteId`, `month`
    "2026-11", unique sur les trois) : `open` (aucune ligne) → `in_review`
    (l'admin annonce la clôture) → `closed` → `reopened`. Chaque magasin
    clôture à son rythme (demande explicite). `src/pay-periods`, lecture
    admin/manager (`GET /pay-periods/:month` = un objet par magasin, ses
    magasins pour un manager limité), actions **admin uniquement**
    (`POST /pay-periods/:month/sites/:siteId/review|close|reopen`). Migration :
    une ancienne période d'entreprise a été recopiée pour chaque magasin.
    - **Clôture refusée (409, message détaillé)** tant que le mois n'est pas
      terminé, ou que la liste de contrôle du magasin n'est pas vide
      (`WorkEntriesService.closingChecklist`, calculée une fois pour toute
      l'entreprise puis lue par magasin — `bySite`) : prestations que le
      calcul produirait mais pas encore calculées, brouillons, anomalies ni
      résolues ni **marquées traitées**. Plus les prestations **sans
      magasin** (employé rattaché à aucun) : elles ne seraient dans aucune
      clôture ni aucun export, donc elles bloquent tous les magasins jusqu'à
      ce que l'employé soit rattaché dans Équipe et le mois recalculé (le
      recalcul met à jour le magasin d'une ligne calculée). Une prestation
      manuelle exige un magasin (celui de l'employé par défaut, sinon 400).
    - **Anomalie « traitée »** (`WorkAnomalyAck`, clé `type:employé:jour`,
      `POST /work-entries/anomalies/ack` avec le `siteId` de l'anomalie,
      motif obligatoire, périmètre manager vérifié) : pour une anomalie
      légitime (renfort sans shift, heures sup refusées…) — elle reste
      affichée, grisée, avec son motif.
    - **Verrou côté serveur** (`WorkEntriesService.ensureOpen`, par
      `{date, siteId}`) : une prestation d'un magasin clôturé ce mois-là ne
      bouge plus (ajout, correction, mise à l'écart, validation,
      dévalidation, régularisation, acquittement — 409) ; une prestation
      sans magasin est figée dès qu'un magasin a clôturé ce mois. Le recalcul
      « tous les magasins » **saute** les magasins clôturés
      (`skippedSites`) ; un seul magasin demandé et clôturé = 409. Les
      pointages et absences bruts restent saisissables, mais ne changent plus
      aucune prestation du magasin clôturé.
    - **Réouverture** : admin, motif obligatoire, tracée (`AuditLog`
      `pay_period_reopened` ; la clôture aussi : `pay_period_closed`, avec
      `siteId`) ; les corrections suivantes passent par l'historique des
      prestations, et le prochain export du magasin sera rectificatif.
    - web-manager : un bandeau « Période de paie · <magasin> » par magasin
      affiché en haut de Prestations (statut, liste de contrôle, Calculer ce
      magasin / Mettre en revue / Clôturer <magasin> / Rouvrir) ; les lignes
      d'un magasin clôturé n'ont plus d'actions, celles des autres oui.

46. **Export vers le secrétariat social : CSV générique, mois clôturé
    seulement, rien ne part en silence — par magasin.** `src/payroll-exports`,
    admin uniquement, `…/payroll-exports/month/:month/sites/:siteId`
    (`PayrollExport.siteId`, null pour les exports d'entreprise d'avant la
    clôture par magasin ; fichier `checkin-prestations-<magasin>-<mois>.csv`). Format de la spec (`checkin-csv-v1`,
    `payroll-export-builder.ts`, fonctions pures) : une ligne par salarié,
    jour et code — `matricule_externe, nom, statut, date, code_checkin,
    code_externe, quantite, unite, motif` —, CSV UTF-8 avec BOM (Excel),
    virgule, décimales avec un point. Seules les prestations **validées**
    d'un mois **clôturé** (décision #45). Le code externe vient de la
    correspondance de la catégorie de l'employé (étudiant / flexi depuis
    `contractType`, sinon `payrollStatus`), à défaut de la correspondance
    générale ; l'unité suit l'`exportUnit` (7.50, 7:30 ou jours).
    - **Export refusé (409)** tant qu'un code utilisé n'a pas de
      correspondance pour la catégorie concernée, qu'un employé exporté n'a
      pas de matricule (`externalPayrollId`), ou qu'une unité est
      incompatible (jamais de conversion heures ↔ jours) — l'aperçu
      (`GET /payroll-exports/month/:month`) liste ces points avec un lien
      pour les corriger.
    - **Trace** : `PayrollExport` (jamais modifié) garde le fichier, son
      empreinte SHA-256, le nombre de lignes, qui et quand ; un second
      export du même mois (période rouverte puis reclôturée) est marqué
      `isCorrection` et nommé « rectificatif ». Re-téléchargeable à
      l'identique. `AuditLog` `payroll_exported`.
    - web-manager : bouton « Exporter pour le secrétariat social » sur le
      bandeau d'un mois clôturé (Prestations) → aperçu, points bloquants,
      génération et téléchargement, exports précédents.
    - Pas encore : formats propres à chaque secrétariat (adaptateurs),
      envoi automatique (SFTP / API).

47. **Prestations calculées depuis le pointage OU depuis l'horaire publié —
    réglage par magasin** (`Site.workSource`, `clock` par défaut = comportement
    de la décision #44 ; choisi par l'admin sur la page Sites, avec les autres
    réglages de site, décision #37).
    - **Mode horaire** (`schedule`, `WorkEntriesService.analyze`) : chaque shift
      **publié, assigné et terminé** du magasin compte comme presté à ses heures
      prévues, sans pause (le planning n'en connaît pas) — `PREST_NORM` + les
      mêmes suppléments nuit / samedi / dimanche / férié, calculés par
      `sessionMinutes` comme une session pointée. Le pointage de ce magasin est
      ignoré. Un jour d'**absence acceptée**, le shift n'est pas compté : seule
      l'absence l'est (décision #42), le shift reste « à couvrir ».
    - **Aucune anomalie de pointage** pour un magasin en mode horaire (départ
      oublié, shift sans pointage, pointage sans shift, heures sup possibles) :
      elles n'ont pas de sens sans pointage, donc elles ne bloquent pas sa
      clôture (décision #45). Revers assumé (choix produit) : une absence non
      encodée est payée — c'est au manager de l'encoder dans Absences.
    - Le recalcul, la liste de contrôle de clôture (`closingChecklist`) et
      l'export suivent la source de chaque magasin, d'où un réglage permanent
      plutôt qu'un bouton ponctuel : un calcul depuis l'horaire contredit par
      une vérification depuis le pointage bloquerait la clôture. Un même jour
      sur deux magasins de sources différentes : les heures s'additionnent sur
      la ligne du jour (une seule ligne par employé, jour et code).
    - web-manager : le bouton de la page Prestations dit « Calculer depuis
      l'horaire », « … depuis le pointage » ou « Calculer les prestations »
      (magasins mélangés) ; le bandeau de période indique la source. Signal
      `sites:changed` (et `shifts:changed`) recharge aussi les prestations.
    - **Un magasin en mode horaire est traité comme « sans pointage »** :
      le tableau de bord n'y compte aucun retard (`lateCandidates`, sinon tout
      shift commencé y serait « en retard ») et le signale (« Sans pointage… »,
      `ManagerDashboard.sites[].workSource`) ; la présence en direct ne le
      propose plus dans son sélecteur (`clockingSites`, `lib/siteScope.ts`), et
      l'onglet Présence (avec le lien « Présence en direct » de l'Accueil)
      disparaît quand aucun magasin de l'utilisateur ne pointe — choix produit :
      en pratique, soit tous les magasins d'une entreprise pointent, soit aucun.
      Un pointage fait malgré tout dans ce magasin reste en base mais n'est
      plus visible en direct. Le pointage n'y est pas coupé pour autant : le QR
      et le GPS du téléphone restent réglés par entreprise / employé
      (décision #35), PIN et badge toujours ouverts (décision #2).

48. **Tablettes de pointage gérées dans web-manager** (page **Tablettes**,
    `/devices`, `DevicesPage`, admin + managers dans leur périmètre, décision
    #36). Ajouter une tablette (nom + magasin, `POST /site-devices`) affiche
    son QR d'appairage (`{ deviceId, qrSecret }`, lu par `DevicePairingScreen`
    de checkin-pos) et la saisie manuelle de secours ; « Réappairer »
    (`POST /site-devices/:id/rotate-secret`) en génère un autre — seul moyen
    de ré-appairer (le QR n'est affiché qu'une fois : app réinstallée,
    tablette remplacée) et de couper une tablette perdue ou volée.
    - **Le `qrSecret` n'est renvoyé qu'à la création et au changement de
      code**, jamais par `GET /site-devices` (qui est en plus réservé
      admin/manager — avant, n'importe quel compte connecté, employé compris,
      lisait les secrets de toutes les tablettes). Perdu = nouveau code.
    - **Réappairer déconnecte l'ancienne tablette tout de suite** :
      `DeviceJwtStrategy` refuse un jeton émis avant `qrRotatedAt` (et celui
      d'une tablette supprimée), `lastSeenAt` repasse à `null`, et checkin-pos
      ré-authentifie au premier 401 (`onUnauthorized`), ce qui la renvoie à
      l'écran d'appairage. Pour une tablette perdue, volée ou remplacée.
    - **Signal de vie chaque minute** (`GET /site-devices/me`, appelé par
      checkin-pos même au repos) : sans lui, une tablette sur son écran
      d'accueil n'appelait jamais l'API — elle ne voyait le changement de code
      qu'au pointage suivant (il fallait relancer l'app) et n'apparaissait
      jamais « En ligne ».
    - État « En ligne » = activité dans les 10 dernières minutes (comme la
      console plateforme), liste rechargée chaque minute (pas de signal temps
      réel). Pas de suppression : les pointages référencent la tablette.

49. **Invitation et mot de passe oublié par email (Resend), lien à usage
    unique vers une page servie par l'API.** Avant, inviter créait un compte
    `invited` avec un mot de passe aléatoire jamais communiqué : personne ne
    pouvait jamais s'y connecter.
    - `src/account` (`AccountModule`, `@Global`) : `MailService` (API HTTP de
      Resend, `RESEND_API_KEY` / `MAIL_FROM`, ne lève jamais d'exception ; sans
      clé, l'email est écrit dans les logs hors production) et
      `AccountService`. Table `AccountToken` (`invitation` 7 jours,
      `password_reset` 1 h) : seule l'empreinte SHA-256 du jeton est stockée ;
      un nouveau lien efface les précédents inutilisés du même type ; choisir
      le mot de passe consomme le lien de façon atomique (`updateMany` sur
      `usedAt: null`) et efface les autres liens du compte.
    - Routes publiques : `GET /auth/set-password?token=` (page HTML autonome
      aux couleurs de la charte, `set-password-page.ts` — l'employé n'a pas
      d'autre endroit où choisir son mot de passe, et web-manager n'est pas
      forcément hébergé), `POST /auth/set-password` (une invitation active
      le compte), `POST /auth/forgot-password` (toujours `{ ok: true }`, que
      l'adresse existe ou non ; une demande par adresse et par minute ; un
      compte encore invité reçoit à nouveau son invitation, un compte
      désactivé rien). Liens construits sur `PUBLIC_API_URL`, sinon
      `RAILWAY_PUBLIC_DOMAIN`.
    - `POST /users/invite` envoie l'invitation après la création et renvoie
      `invitationEmailSent` ; `POST /users/:id/resend-invitation`
      (admin/manager, `ensureUser`, 409 si déjà actif). web-manager Équipe :
      message après l'invitation, bouton « Renvoyer l'invitation » sur les
      comptes invités. « Mot de passe oublié ? » sur la connexion de
      web-manager et de checkin-mobile.
    - **Sans service d'emails** (pas encore de domaine vérifié chez Resend) :
      « Nouveau lien à copier » sur un compte invité (Équipe,
      `POST /users/:id/invitation-link`, admin/manager, `ensureUser`) donne un
      lien neuf que le manager transmet lui-même (WhatsApp, SMS) ; aucun email,
      l'ancien lien ne marche plus. Sans clé, le texte de l'email (lien
      compris) n'est écrit dans les logs qu'en local, jamais sur Railway ni
      avec `NODE_ENV=production`.
    - Compte **actif** qui a oublié son mot de passe, sans emails : le
      manager le repasse en « Invité » puis utilise « Nouveau lien à copier »
      (le choix du mot de passe le réactive). Pas de bouton dédié, choix
      explicite : ces liens remis à la main sont temporaires et seront
      retirés une fois Resend configuré.
    - Pas de session ouverte par le lien : on se connecte ensuite normalement.

50. **Badges physiques masqués au lancement** (`FEATURES.badges = false`,
    web-manager `lib/features.ts`) : pas de colonne Badge dans Équipe, plus de
    mention du badge dans les textes (Tablettes, avis hors connexion de
    checkin-mobile). Le pointage `badge_scan` reste entièrement géré par le
    backend (décision #2) : repasser l'interrupteur à `true` suffit à le
    réafficher quand des badges seront distribués.

51. **Limites de tentatives et CORS restreint** (`src/security`).
    - **Par adresse IP** (`RateLimitGuard` + `@RateLimit(RATE_LIMITS.x)`,
      429 + `Retry-After`) sur les routes publiques : connexion 50 / 15 min,
      création d'entreprise 5 / h, mot de passe oublié 10 / 15 min, page et
      choix du mot de passe 30 / 15 min, connexion console plateforme
      10 / 15 min, authentification tablette 60 / 15 min. Limites larges
      exprès : tous les employés d'un magasin partagent souvent la même IP.
    - **Par compte** (`LoginAttempts`, `AuthService.login`) : 10 mots de
      passe faux en 15 min bloquent le compte 15 min, toutes IP confondues,
      vérifié avant bcrypt ; une connexion réussie efface le compteur. Un
      email inconnu passe aussi par bcrypt (`DUMMY_HASH`) : même temps de
      réponse qu'un mauvais mot de passe. La console plateforme avait déjà
      son propre blocage (5 échecs).
    - Compteurs **en mémoire du processus** (comme le PIN, décision #29) : à
      déplacer dans un stockage partagé avec plusieurs instances.
    - `trust proxy` (`main.ts`) : 1 proxy sur Railway (`TRUST_PROXY_HOPS`),
      sinon toutes les requêtes auraient l'IP du proxy et une seule limite
      bloquerait tout le monde.
    - **Par compte connecté** (`ensureAccountWithinLimit`, appelé par
      `JwtStrategy` avant toute lecture en base) : 600 requêtes / minute,
      toutes routes confondues, 429 au-delà — invisible en usage normal,
      arrête une app qui boucle. **Pas de limite pour les tablettes** : un
      pointage ne doit jamais être refusé pour ça. L'analyse IA des codes de
      paie (décision #43, appel payant) : 20 / h **par entreprise**
      (`per: 'company'`).
    - **CORS** (`security/cors.ts`, HTTP et websocket) : seuls `CORS_ORIGINS`
      et localhost (tant que `CORS_ALLOW_LOCALHOST` n'est pas `false` —
      web-manager et la console tournent encore en local contre l'API
      déployée) ; une requête sans en-tête Origin (apps mobiles, tablette)
      passe toujours. À la mise en ligne des apps web : poser `CORS_ORIGINS`
      puis couper localhost.

52. **Pointage brut inaltérable, corrections dans une couche à part (spec
    paie).** `time_entries` est en ajout seul, garanti par la base : un
    trigger Postgres (`time_entries_append_only`, migration
    `20261207140000_time_entry_corrections`) refuse tout `UPDATE`/`DELETE`.
    Seule exception, la purge du seed de démo, qui pose
    `SET LOCAL checkin.allow_time_entry_purge = 'on'` dans sa transaction
    (tout script qui supprime des pointages doit faire de même).
    - **`TimeEntryCorrection`** (`time_entry_corrections`, une au plus par
      pointage) : `void` (pointage écarté — double scan, erreur) ou `replace`
      (un nouveau pointage `manual_by_manager` à la bonne heure le remplace,
      `replacementEntryId`). Motif obligatoire, auteur, date.
      `TimeEntryCorrectionsService` : `POST /time-entries/:id/correct`
      (heure locale du site sur le jour du pointage, « le lendemain » pour une
      nuit, type modifiable ; refus d'une heure future ou d'une correction
      qui ne change rien), `/void`, `/restore` (supprime la correction et
      écarte le remplaçant ; 409 si le remplaçant a lui-même été corrigé),
      `GET /time-entries/day` (tous les pointages d'un employé un jour, avec
      leurs corrections). Admin/manager, périmètre `ensureTimeEntry` /
      `ensureSite` (décision #36). L'ancien `PATCH /time-entries/:id`
      (`isEdited`, `editReason`) est supprimé ; ces colonnes restent pour
      les données historiques.
    - **Tout calcul ignore un pointage corrigé** : `ACTIVE_ENTRY`
      (`time-entries/active-entry.ts`, `correction: { is: null }`) dans
      chaque lecture de pointages qui alimente un calcul (présence, prochain
      type de la tablette, site GPS, historique employé, tableau de bord,
      prestations et anomalies). Un remplaçant est un pointage normal.
    - **`AuditLog` sur chaque geste manager sur le pointage** :
      `time_entry_corrected` / `_voided` / `_restored` (avant / après),
      `time_entry_manual_created`, `time_entry_regularized` (décision #44) —
      dans la même transaction que l'écriture.
    - web-manager : dialogue **Pointages** (`TimeEntriesDialog`) depuis
      Prestations (« Voir les pointages » sur une anomalie, icône horloge sur
      une ligne prestée d'un magasin au pointage) : pointages du jour,
      corrigés barrés avec leur motif, Corriger / Écarter / Restaurer, puis
      recalcul du jour. Lecture seule si le mois du magasin est clôturé
      (décision #45). checkin-mobile : « corrigé par votre manager » dans
      l'historique de l'employé (`isCorrection`).

53. **Pointage hors connexion sur la tablette : file d'attente, envoyée au
    retour du réseau, revérifiée par le serveur.** checkin-pos
    (`services/OfflineQueue.tsx`) garde un pointage qui ne peut pas partir
    (réseau coupé, pas de réponse en 8 s — `timeoutMs` de l'`ApiClient` —,
    erreur 5xx, jeton de la tablette expiré, démarrage sans réseau) et
    l'envoie dans l'ordre des scans (`POST /time-entries/device/offline`,
    un par un) dès la reconnexion (essai toutes les 30 s hors connexion).
    - **Heure** : la tablette envoie l'heure du scan et celle de l'envoi,
      toutes deux de SON horloge ; le serveur n'en garde que l'écart et le
      retranche de sa propre heure (décision #4 : jamais l'heure absolue du
      client — une tablette à l'heure fausse ne fausse pas le pointage).
      Envoyé plus de 72 h après le scan, ou écart négatif = refusé.
      `TimeEntry.capturedOffline` marque ces pointages (`createdAt` = réception).
    - **Vérifications à l'envoi, à l'heure du scan** : QR rotatif vérifié à
      cette heure-là (`RotatingQrService.verifyCode(…, at)`, fenêtre ± 2 pas
      puisque l'heure est reconstituée), PIN (bcrypt, blocage après 5 échecs
      comme en direct), réglage QR de l'employé (décision #35) ; arrivée ou
      départ déduit des pointages qui le précèdent (`nextClockType(…, at)`).
    - **Un refus n'est pas une erreur HTTP** (`{ status: 'rejected', reason }`)
      : le pointage sort de la file, et l'employé — parti depuis — reçoit la
      notification `offline_clock_rejected` (« Pointage non enregistré… Prévenez
      votre manager », ouvre son Profil). Le manager voit ensuite l'anomalie
      « shift sans pointage » dans Prestations et régularise (décision #44).
      Seule une panne (5xx, réseau, 401 du jeton) laisse le pointage en file.
    - **Jamais deux fois** : chaque pointage de la tablette porte un
      `clientEntryId` (UUID choisi avant l'envoi, en direct comme en file,
      unique avec `deviceId`) ; un renvoi renvoie le pointage déjà enregistré
      — utile quand la réponse s'est perdue alors que le serveur avait reçu.
    - **Sur la tablette** : file dans AsyncStorage (sans secret), PIN d'un
      pointage en attente dans SecureStore, effacé à l'envoi ; un pointage
      n'est jamais envoyé par une autre tablette que celle qui l'a pris.
      Dernière session (site, nom) et annuaire du site (noms seulement,
      `lib/employeeCache.ts`, rafraîchi toutes les heures) gardés pour
      démarrer et choisir son nom au PIN sans réseau. Écran « Pointage
      enregistré » gris (heure du scan, « sera envoyé dès le retour du
      réseau », « votre PIN sera vérifié » pour un PIN — arrivée/départ et
      validité inconnus à ce moment), bandeau « Hors connexion · N pointages
      en attente d'envoi ». Tant que la file n'est pas vide, les nouveaux
      pointages passent derrière (sinon arrivée/départ seraient déduits dans
      le désordre).
    - web-manager : « Pointé sur la tablette hors connexion, reçu à … » dans
      la fenêtre Pointages (décision #52).
    - Limites assumées : une horloge de tablette modifiée PENDANT la coupure
      décale l'heure reconstituée ; un PIN faux n'est découvert qu'à l'envoi.

54. **Tablette hors ligne : les managers du magasin sont prévenus — push +
    cloche, et alerte sur l'Accueil de web-manager.**
    - `DeviceMonitorService` (`site-devices`, toutes les minutes) : une
      tablette déjà vue (`lastSeenAt` non nul) et muette depuis plus de 10 min
      (`DEVICE_OFFLINE_AFTER_MS`, même seuil que la page Tablettes) déclenche
      `device_offline` **seulement si quelqu'un doit pointer** : shift publié
      et assigné en cours ou qui commence dans l'heure sur ce magasin. Pas
      d'alerte la nuit ni magasin fermé (tablette éteinte = normal), ni pour
      un magasin sans pointage (décision #47). Si un shift commence plus tard
      pendant la coupure, l'alerte part à ce moment-là.
    - Une seule alerte par coupure : `SiteDevice.offlineAlertedAt`, posé par
      un `updateMany` conditionnel (jamais deux alertes, même avec plusieurs
      instances). Au retour du signal de vie : `device_online` (« les
      pointages gardés pendant la coupure sont envoyés », décision #53) et
      remise à null.
    - **Destinataires = les managers de CE magasin, ceux qui y travaillent en
      priorité** (`recipientsFor`) : d'abord ceux qui y sont en shift en ce
      moment ; sinon ceux qui y ont un shift plus tard dans la journée (heure
      du site) ; sinon — aucun ne travaille ce jour-là — tous ses managers,
      pour que l'alerte ne se perde pas. « Managers du magasin » = managers
      cochés pour lui, managers sans magasin coché (tous) et admins
      (décision #36), comptes actifs. Le « de nouveau en ligne » va aux mêmes
      personnes que l'alerte (`SiteDevice.offlineAlertedUserIds`), à
      personne d'autre. Notification de la cloche +
      push de checkin-mobile — seul contenu propre aux managers dans l'app
      mobile, sans écran ni onglet en plus (décision #31) ; pas de lien
      (`NOTIFICATION_TARGET_TAB` = null).
    - web-manager, Accueil (`today.devicesOffline` de `GET /dashboard`) :
      bandeau « Tablette de pointage hors ligne » avec chaque tablette muette
      des magasins qui pointent et depuis quand, lien vers Tablettes —
      affiché à toute heure (consultation, pas d'interruption).

55. **Durcissement après l'audit de sécurité du 7 déc. 2026.**
    - **Sessions** : `JwtStrategy` relit le compte à chaque requête
      (`auth/session.ts`, `loadActiveSession`) — désactivé = 401 tout de
      suite, rôle et entreprise pris en base, pas dans le jeton.
      `User.sessionsRevokedAt` : tout jeton (accès, refresh, websocket) émis
      avant est refusé ; posé quand le mot de passe est choisi
      (`AccountService.setPassword`). Les websockets d'un compte désactivé ou
      révoqué sont coupés (`RealtimeGateway.disconnectUser`).
    - **Secrets JWT** vérifiés au démarrage (`security/jwt-secrets.ts`) :
      accès, refresh et tablette présents et tous différents, sinon le
      backend refuse de démarrer ; le secret plateforme doit aussi différer
      du refresh.
    - **Annuaire** : pour un employé, `GET /users` et `GET /users/:id` (sauf
      sa propre fiche) ne renvoient que id, nom, rôle, statut et site —
      jamais email, naissance, contrat, matricule ni `badgeCode` (RGPD ; un
      badge sert à pointer).
    - **`GET /shifts/:id`** : même filtre que la liste pour un employé (ses
      shifts publiés, ses assignations) — `ShiftsService.findOneFor`.
    - **Pointage depuis le téléphone = GPS seulement** : l'ancien
      `POST /time-entries/self` `qr_scan_own_phone` + `deviceId` est
      supprimé (un `deviceId` suffisait, l'employé pouvait pointer de chez
      lui comme s'il avait scanné sur place). Le QR passe par la tablette.
    - **Enrôlement de badge** (`POST /site-devices/enroll-badge`) : nom +
      PIN (`userId` + `pin`, `verifyPin`, blocage après 5 échecs) au lieu du
      PIN seul, qui se devinait sans limite. `resolveByPin` supprimé.
    - **`/api-docs`** (Swagger) seulement hors production, ou avec
      `API_DOCS=true`.
    - Reste à faire (attend Resend, voir décision #49) : un manager peut
      encore repasser un autre manager en « Invité » et prendre son compte via
      « Nouveau lien à copier ».

56. **Inscription publique (`POST /auth/register`) fermée tant que le site
    d'inscription n'existe pas.** La route crée une entreprise et un admin
    actif, sans vérifier l'email ni rien facturer, et aucune app ne
    l'appelait : une porte ouverte (comptes squattés au nom d'autres
    adresses, fausses entreprises, usage gratuit sans abonnement, création
    en masse en changeant d'IP). `AuthService.register` répond 403 tant que
    `REGISTRATION_ENABLED` n'est pas `"true"` (absent = fermé). Les
    entreprises se créent d'ici là depuis la console plateforme
    (« Nouvelle entreprise », décision #41).
    - **Quand le site d'inscription sera fait, c'est lui — et lui seul —
      qui utilisera cette inscription, avec un accès sécurisé.** On ne
      rouvre pas la route telle quelle (`REGISTRATION_ENABLED=true` seul ne
      suffit pas) : avant de l'ouvrir, au minimum
      - vérifier l'email avant d'activer le compte (créer l'admin
        « invité » et lui envoyer un lien, comme l'invitation, décision
        #49 — jamais de jetons de connexion renvoyés à l'inscription) ;
      - protection anti-robots (captcha type Turnstile / hCaptcha, vérifié
        côté backend) en plus de la limite par IP (#51) ;
      - créer l'abonnement d'essai à l'inscription (`Subscription`), pour
        que la console voie chaque nouvelle entreprise ;
      - même réponse que l'email existe déjà ou non (sinon la route révèle
        qui a un compte) ;
      - le domaine du site dans `CORS_ORIGINS` (#51).

57. **Premier magasin obligatoire à la première connexion (web-manager).**
    Tout se travaille magasin par magasin : sans aucun magasin, le planning
    restait sur « Chargement… » (sa requête attend un magasin choisi). Tant
    que l'entreprise n'a aucun site (`useSiteScope`, tous les sites de
    l'entreprise), `App.tsx` (`AuthenticatedApp`) n'ouvre pas l'app : l'admin
    voit `FirstSiteSetupPage` (« Créez votre premier magasin », même
    formulaire que la page Sites — `components/SiteForm.tsx`) ; un manager
    voit une attente (seul l'admin crée les sites, décision #37), qui
    s'ouvre d'elle-même au signal `sites:changed`. Supprimer le dernier
    magasin y ramène. Si la liste des sites ne se charge pas, l'app s'ouvre
    normalement (personne n'est enfermé par une panne).

58. **Visite guidée de web-manager à la première connexion.** Visite
    « projecteur » (`components/GuidedTour.tsx`, étapes dans `lib/tour.ts`) :
    l'écran s'assombrit, chaque onglet de la barre latérale s'éclaire
    (`data-tour` = chemin de l'onglet, posé par `AppShell`) avec une bulle
    qui l'explique — bienvenue, Accueil, Équipe (« commencez ici »),
    Planning, Shift market, Absences, Présence, Tablettes, Prestations, et
    pour l'admin Besoins, Sites, Codes de paie, Réglages. Les étapes suivent
    le rôle et les onglets réellement affichés (Présence absente sans
    magasin qui pointe, décision #47). Lancée d'elle-même une fois par compte
    et par navigateur (`localStorage` `horaires_tour_seen:<userId>`, après le
    premier magasin, décision #57), relançable par « Visite guidée » en bas de
    la barre latérale. Purement client, rien côté backend. Une nouvelle page
    dans la barre latérale = penser à son étape.

59. **Collègues de shift visibles dans checkin-mobile : ceux qui travaillent
    en même temps que moi, rien de plus.** Planning : « Avec vous » + initiales
    sur chaque carte (3 au plus, puis « +N »), et la liste complète (nom, rôle,
    horaire) en touchant la carte (`components/ShiftCoworkers.tsx`).
    - `GET /shifts/coworkers?from&to` (62 jours max, `ShiftCoworkersService`) :
      pour chaque shift publié de l'appelant, les collègues du même magasin
      dont le shift publié chevauche strictement le sien. Même réponse pour
      tous les rôles (décision #31). `GET /shifts` ne change pas (décision
      #11) : un employé ne reçoit toujours que ses propres shifts.
    - Jamais d'email, de contrat ni de motif d'absence ; un collègue en absence
      acceptée ce jour-là (décision #42) ou au compte désactivé n'apparaît pas,
      sans mention.
    - Réglage entreprise `Company.coworkersVisible` (Réglages, admin, activé
      par défaut), appliqué côté backend : coupé, la réponse est vide et les
      cartes ne s'ouvrent plus.
    - Pas gardé sur le téléphone hors connexion (noms des collègues, hors de
      `PERSISTED_KEYS`). Pas de vue du planning complet du magasin ni de « qui
      est en poste » pour les employés : à décider séparément.

## Design

Avant toute modification d'UI, lis `docs/BRAND.md`.
Toutes les valeurs de design viennent de `src/theme.ts` (`useTheme()`) — aucune couleur, taille ou espacement en dur.

(Chemins relatifs à l'app mobile : `apps/checkin-mobile/docs/BRAND.md` et
`apps/checkin-mobile/src/theme.ts`.)

La charte vaut pour tout le monorepo, chaque app avec sa source de valeurs :
- **checkin-mobile** : `src/theme.ts` (`useTheme()`, clair + sombre).
- **web-manager** : `@horaires/ui-tokens`, redirigé par Vite vers
  `src/theme/tokens.ts` (échelle de texte et rayons plus denses pour le
  bureau) + variables CSS de `src/index.css` (mêmes valeurs). Sur le web,
  `background` = fond de page (gris clair), `surface` = cartes blanches +
  bordure. `DESIGN.md` (racine) ne vaut plus que pour la mise en page.
- **checkin-pos** : `@horaires/ui-tokens` (`fonts` pour Manrope).
- **platform-dashboard** : variables de `src/index.css` (barre latérale aux
  couleurs du mode sombre de la charte).
Logos : `apps/checkin-mobile/assets/brand/`, copiés dans `public/` des apps web
(logo complet de web-manager : `src/assets/`, importé pour avoir une empreinte
dans son nom — sinon l'ancien reste dans le cache des navigateurs)
et `assets/brand/` de checkin-pos — jamais le nom réécrit en texte à côté du
symbole.

## Stack

- Backend : NestJS + PostgreSQL + Prisma + Passport/JWT
- Mobile (checkin-mobile, checkin-pos) : React Native + Expo
- Web (web-manager) : React + Vite
- Monorepo : pnpm workspaces + Turborepo
- Types partagés : `packages/shared-types`
- Client API partagé : `packages/api-client` (utilisé par les 3 clients front,
  évite de dupliquer la logique d'appel)
- Design tokens partagés : `packages/ui-tokens`

## État actuel du repo

Le projet a dépassé le stade du squelette : les 3 apps front ont des écrans
réels et fonctionnels, le backend a sa logique métier implémentée (pas
seulement les routes), et il tourne en démo (seed réaliste, déploiement
Railway). Ce n'est plus une base à construire mais un produit existant à
faire évoluer — vérifier l'état réel du code avant de supposer qu'une brique
reste "à faire".

**Fait** :
- Schéma Prisma complet (`apps/backend/prisma/schema.prisma`) — 10 tables,
  incluant `ShiftOffer` (marché d'échange) et `AuditLog` (traçabilité —
  table présente mais **non encore alimentée par aucun service**, voir
  "Connu manquant" ci-dessous)
- `AuthModule` fonctionnel : login, refresh, stratégie JWT (register
  fermé par défaut, décision #56).
  Le logout (checkin-mobile) est **purement client** (vide le stockage local)
  — pas d'endpoint de déconnexion ; les sessions sont révoquées au changement
  de mot de passe et coupées à la désactivation (décision #55)
- `TenantScopeGuard` et `JwtAuthGuard` (+ `DeviceAuthGuard`/`DeviceJwtStrategy`
  pour l'auth appareil de checkin-pos)
- Tous les modules backend ont leur logique métier écrite, avec test unitaire
  associé (8 fichiers `*.spec.ts`) : companies, sites, users, site-devices,
  time-entries, shifts, availabilities, geocoding
- Les 3 modes de pointage physiques sont opérationnels : QR rotatif TOTP
  (téléphone → tablette), badge/NFC, PIN — plus `gps` (activable/désactivable
  par entreprise et par employé, voir décision #9) et `manual_by_manager`
- Marché d'échange de shifts (`ShiftOffer`) avec validation manager et
  vérification anti-conflit (décision #7)
- Disponibilités (`Availability`) + vérification automatique avant
  assignation d'un shift (décision #8)
- Géocodage d'adresses (Nominatim) pour la création de sites et la résolution
  d'adresse en présence en direct (décision #10)
- Présence en direct (web-manager `PresenceLivePage`) avec badge de source de pointage et distance GPS
  colorée par seuil
- Écrans réels sur les 3 apps :
  - **checkin-mobile** : Login, Pointage (QR rotatif + fallback badge/PIN),
    Planning (lecture seule, scopé employé, vue mois en principal — voir
    décision #28), Disponibilités (bascule
    Disponible/Indisponible par jour, sans heures à saisir ; en option, une
    indisponibilité peut être restreinte à un seul bord — « à partir de » OU
    « jusqu'à », pas les deux — via « Préciser une plage horaire », voir
    décision #8 ; rebasculer un jour récurrent vers Disponible ouvre un
    choix garder-la-récurrence/annuler, décision #18), Marché de shifts,
    Profil (PIN, historique de ses pointages du mois, logout) — les mêmes écrans pour tous les rôles (décision #31)
  - **checkin-pos** : Pairing d'appareil, Accueil kiosk (scan QR), Saisie PIN,
    Enrôlement badge, Écran hors-ligne
  - **web-manager** : Login, Planning (grille employés x jours, création/
    édition/assignation en drag-drop — voir décision #12), Approvals
    (validation d'échanges), Présence en direct, Équipe (override GPS par
    employé), Sites (CRUD + géocodage), Réglages (toggle GPS entreprise)
- Seed de démo réaliste : 6 semaines d'activité sur 8 employés
- `packages/shared-types` et `packages/api-client` à jour avec toutes les
  routes ci-dessus (évite la duplication de logique d'appel entre les 3 apps)
- Déploiement configuré sur Railway. **Les migrations Prisma sont appliquées
  par le backend lui-même au démarrage** (`main.ts` →
  `applyMigrationsOnRailway`, `prisma migrate deploy` avant d'ouvrir le
  serveur, seulement quand les variables `RAILWAY_*` sont présentes).
  Raison : Railway **ignore `railway.json`** pour ce service (« Config as
  Code » abandonné, plus activable pour un service qui ne l'utilisait pas) —
  son `preDeployCommand` n'a jamais tourné, une migration n'a jamais été
  appliquée et toute lecture de `users` plantait en 500 (colonne
  `pin_code_encrypted` manquante). La vraie config (build, start, health
  check) est celle saisie dans l'interface Railway ; `railway.json` a été
  supprimé du repo pour ne pas laisser croire qu'elle est versionnée. `prisma` est une dépendance de production du backend
  pour que la CLI soit présente à l'exécution.
- **web-manager en production** : service Railway séparé, construit par
  `apps/web-manager/Dockerfile` (contexte = racine du monorepo, variable
  `RAILWAY_DOCKERFILE_PATH`), fichiers statiques servis par Caddy
  (`Caddyfile` : renvoi vers `index.html` pour les routes, `index.html` jamais
  en cache, `/assets` en cache long). `VITE_API_URL` est lue au **build** :
  changer d'API = redéployer. Le domaine du service doit figurer dans
  `CORS_ORIGINS` du backend (décision #51). Le `tsconfig.json` racine (qui
  hérite d'Expo) n'est volontairement pas copié dans l'image.
- **checkin-pos compilé avec EAS** (projet
  `@checksurcheckins-team/checkin-pos`, `apps/checkin-pos/eas.json`) : APK
  Android installé directement sur les tablettes (profils `preview` et
  `production`, tous deux en APK). iPad : en attente du compte Apple
  Developer. Identifiant `com.horaires.checkinpos` gardé tant qu'il n'y a pas
  de domaine — à trancher avant d'équiper les clients (il devient définitif).
- **Cache côté client dans web-manager (TanStack Query)** : toutes les
  lectures passent par les hooks de `apps/web-manager/src/lib/queries.ts`
  (`useShifts`, `useUsers`, `useSiteScope`, `usePresence`…), jamais par un
  `useEffect` + `apiClient` dans une page. Données fraîches 30s, affichées
  depuis le cache au-delà et rechargées en arrière-plan. Après une action, une
  page invalide la clé concernée (`queryClient.invalidateQueries`) au lieu de
  recharger à la main. Les signaux temps réel sont branchés une seule fois
  (`useRealtimeInvalidation`, table `INVALIDATIONS`) : toute nouvelle donnée
  affichée doit y avoir son signal, et le backend doit émettre ce signal à
  chaque écriture (`sites:changed`, `users:changed` ajoutés pour ça). Le cache
  est vidé à la connexion et à la déconnexion (jamais de données d'un compte
  précédent). Pas de cache serveur (Redis) : inutile à cette échelle, risque
  de données périmées sur le pointage ; à reconsidérer avec plusieurs
  instances du backend.
- **Même cache dans checkin-mobile** : hooks de
  `apps/checkin-mobile/src/lib/queries.ts` pour Planning, Marché et Dispos
  (`useRefreshOnFocus` au retour sur un onglet, `useManualRefresh` pour le
  tire-pour-rafraîchir, signaux branchés une fois dans App.tsx). Consultation
  hors ligne : `my-shifts`, `sites` et `my-availabilities` sont aussi
  sauvegardés sur le téléphone (AsyncStorage, 7 jours, liste
  `PERSISTED_KEYS` de `lib/queryClient.ts`) — jamais l'annuaire des
  collègues, le PIN ni le pointage, qui restent en direct. Cache mémoire ET
  téléphone vidés à la connexion et à la déconnexion (`clearQueryCache`).
- **Notifications (cloche de checkin-mobile)** : table `notifications`,
  `NotificationsModule` (`GET /notifications`, `POST /notifications/:id/read`,
  `POST /notifications/read-all`, toujours sur l'appelant). Trois types,
  déclenchés par `ShiftsService` APRÈS l'action : `shift_assigned` (assignation
  d'un shift déjà publié, ou publication d'un brouillon déjà assigné — jamais
  pendant le travail sur un brouillon), `application_accepted` (validation d'un
  échange ou d'une candidature sur créneau libre — remplace `shift_assigned`,
  pas les deux), `shift_available` (créneau libre publié / reproposé : son
  public de marché via `market-audience.ts` ; offre d'échange : toute
  l'entreprise sauf celui qui cède). Destinataires : employés actifs seulement,
  sans ceux qui travaillent déjà sur ce créneau. Les `notify*` ne lèvent jamais
  d'exception (une notification ratée ne fait pas échouer l'action). Titre et
  texte rédigés côté backend en français, à l'heure du site. Temps réel :
  room `user:<id>` (RealtimeGateway.emitToUser), événement
  `notifications:changed` reçu seulement par le destinataire.
  **`shift_assigned` est regroupé par semaine ISO du shift** (heure du site,
  `shiftWeek`) : tant qu'elle n'est pas lue, une seule notification par
  employé et par semaine (`groupKey` = `"2026-W47"`, `groupCount`), titrée
  « Vous avez N nouveaux shifts pour la S47 » ; chaque shift suivant de la
  même semaine incrémente le compteur et la remonte en tête (texte = plage
  de la semaine dès 2 shifts). Une fois lue, le shift suivant en ouvre une
  nouvelle (elle ne compte que les shifts pas encore vus). Les mises à jour
  d'un même groupe sont sérialisées en mémoire (« Publier N brouillons »
  publie en parallèle) et **un seul push par lot**, envoyé
  `WEEKLY_PUSH_DELAY_MS` (4 s) après le dernier shift, avec le texte final —
  pas de push si la notification a été lue entre-temps. Les autres types
  restent une notification par événement.
- **Notifications push** : chaque notification de la cloche part aussi en
  push via l'API Expo (`ExpoPushService`, table `push_tokens`, un token par
  téléphone, rattaché au dernier compte connecté dessus). checkin-mobile
  enregistre son token à chaque session (`services/PushNotifications.ts`,
  `POST /notifications/push-tokens`) et le retire à la déconnexion AVANT
  d'effacer la session. Ne marche que dans l'app compilée avec EAS Build
  (projet `@checksurcheckins-team/checkin-mobile`, `eas.json`) : Expo Go et
  les simulateurs sont ignorés sans erreur. Android exige la clé FCM V1
  (Firebase) déposée dans les credentials EAS ; iOS un compte Apple
  Developer. `EXPO_ACCESS_TOKEN` (facultatif, côté backend) si « Enhanced
  Push Security » est activé sur le projet Expo.

**Connu manquant / dette identifiée** :
1. Révocation de session partielle (décision #55) : changement de mot de
   passe et désactivation. Pas encore de « déconnecter tous mes appareils »
   ni de déconnexion à distance par un manager
2. `AuditLog` : écrit pour la conformité (#39), les codes de paie (#43), la
   clôture et l'export (#45, #46) et chaque geste manager sur le pointage
   (#52) — pas encore pour les autres actions (planning, équipe, réglages)
3. Consultation par l'employé de ses propres pointages : faite (Profil de
   checkin-mobile, carte « Mes pointages » — `TimeEntryHistory`, mois par
   mois, heures travaillées par jour pauses déduites, `lib/timeEntryHistory.ts`).
   Reste l'**export** (PDF/CSV) — à vérifier au regard de l'exigence
   "accessible" de la conformité belge

## Conventions de code

- Code (variables, fonctions, commentaires de code) en anglais
- Commentaires métier/documentation (comme ce fichier) peuvent rester en français
- DTOs validés avec `class-validator` sur chaque endpoint
- Toujours un test unitaire minimal sur les services touchant à l'auth ou au
  scoping multi-tenant (zone la plus sensible du projet)
