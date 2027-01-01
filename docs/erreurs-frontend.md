# Messages d'erreur des frontends

**Règle** : le texte affiché vient toujours du dictionnaire
`packages/api-client/src/messages.ts` (`toUserMessage(erreur, contexte)`), jamais
du serveur ni du code HTTP. Les détails techniques vont dans la console, en
développement seulement (`logError`, dans `src/lib/errors.ts` de chaque app).

- `packages/api-client/src/errors.ts` : `ApiError` et ses catégories.
- `packages/api-client/src/http.ts` : requête commune (15 s maximum, 120 s pour
  l'analyse des codes de paie, le calcul des prestations et l'export de paie).
- `src/components/ErrorNotice.tsx` et `ErrorBoundary.tsx` dans chaque app.

Changer un texte : modifier `messages.ts`. Nouvel écran : ajouter un contexte
dans `CONTEXTS`, puis `failure(err, 'contexte')` ou `loadError('contexte', query)`.

## Inventaire

### web-manager (`apps/web-manager/src`)

| Fichier | Situation | Contextes |
|---|---|---|
| `pages/LoginPage.tsx` | connexion, compte employé, mot de passe oublié, session expirée | `loginManager`, `passwordReset`, `sessionExpired` |
| `pages/DashboardPage.tsx` | chargement | `loadDashboard` |
| `pages/PlanningPage.tsx` | chargement, création, déplacement, assignation, retrait, suppression, publication | `loadPlanning`, `createShift`, `saveShift`, `assignShift`, `unassignShift`, `deleteShift`, `publishShift` |
| `components/EditShiftDialog.tsx` | modification d'un horaire | `saveShift` |
| `components/MarketProposalDialog.tsx` | mise sur le Shift market | `proposeOnMarket` |
| `pages/NeedsPage.tsx`, `components/NeedsCalendar.tsx` | besoins | `loadNeeds`, `saveNeeds` |
| `pages/ShiftApprovalPage.tsx` | échanges | `loadSwaps`, `approveSwap`, `rejectSwap` |
| `pages/PresenceLivePage.tsx` | présences | `loadPresence` |
| `pages/AbsencesPage.tsx`, `components/AbsenceDialog.tsx` | absences | `loadAbsences`, `saveAbsence`, `handleAbsence`, `releaseShifts` |
| `pages/TeamPage.tsx` | équipe, invitations, rôle, statut, PIN | `loadTeam`, `sendInvitation`, `updateUser`, `managePin` |
| `components/InviteUserDialog.tsx`, `ManagedSitesDialog.tsx` | ajout d'un employé, magasins gérés | `inviteUser`, `saveManagedSites` |
| `components/ContractDialog.tsx`, `ContractImportDialog.tsx` | contrats | `saveContract`, `importContracts` |
| `pages/PrestationsPage.tsx` | prestations, calcul, clôture | `loadWorkEntries`, `saveWorkEntry`, `computeWorkEntries`, `closePeriod` |
| `components/TimeEntriesDialog.tsx`, `RegularizeDialog.tsx` | pointages | `loadTimeEntries`, `correctTimeEntry`, `regularize` |
| `components/PayrollExportDialog.tsx` | export de paie | `exportPayroll` |
| `pages/PayCodesPage.tsx` | codes de paie | `loadPayCodes`, `savePayCodes`, `analyzePayCodes` |
| `pages/SitesPage.tsx`, `components/SiteForm.tsx` | magasins | `loadSites`, `saveSite`, `deleteSite`, `searchAddress` |
| `pages/DevicesPage.tsx` | tablettes | `loadDevices`, `saveDevice` |
| `pages/SettingsPage.tsx` | réglages | `loadSettings`, `saveSettings` |

### checkin-mobile (`apps/checkin-mobile/src`)

| Fichier | Situation | Contextes |
|---|---|---|
| `screens/LoginScreen.tsx` | connexion, mot de passe oublié, session expirée | `login`, `passwordReset`, `sessionExpired` |
| `screens/PlanningScreen.tsx`, `components/ShiftCoworkers.tsx` | planning, collègues | `loadPlanning`, `loadTeam` |
| `screens/ClockInScreen.tsx` | pointage, position refusée ou introuvable | `clockIn`, `locationDenied`, `locationUnavailable` |
| `components/PersonalQrCode.tsx`, `TimeEntryHistory.tsx` | QR, historique | `loadQr`, `loadTimeEntries` |
| `screens/ShiftMarketplaceScreen.tsx` | échanges | `loadSwaps`, `offerShift`, `applyToOffer`, `saveAvailability` |
| `screens/AvailabilitiesScreen.tsx` | disponibilités | `loadAvailabilities`, `saveAvailability` |
| `screens/AbsencesScreen.tsx` | absences | `loadAbsences`, `saveAbsence`, `cancelAbsence` |
| `screens/NotificationsScreen.tsx`, `ProfileScreen.tsx` | notifications, code PIN | `loadNotifications`, `loadPin` |

### checkin-pos (`apps/checkin-pos/src`)

| Fichier | Situation | Contextes |
|---|---|---|
| `screens/KioskHomeScreen.tsx`, `services/OfflineQueue.tsx` | pointage par QR (retour automatique après quelques secondes) | `clockInQr` |
| `screens/PinEntryScreen.tsx` | pointage par PIN, liste des employés | `clockInPin`, `loadKioskEmployees` |
| `screens/DevicePairingScreen.tsx` | liaison de la tablette | `pairDevice` |
| `screens/OfflineScreen.tsx` | tablette hors connexion | `kioskOffline` |

Réseau coupé ou panne serveur : le pointage part dans la file hors connexion,
ce n'est pas une erreur.

### platform-dashboard (`apps/platform-dashboard/src`)

| Fichier | Situation | Contextes |
|---|---|---|
| `pages/LoginPage.tsx` | connexion, session expirée | `login`, `sessionExpired` |
| `components/ui.tsx` (`QueryState`), `App.tsx` | chargement de toutes les pages, vérification de session | `loadPlatform` |
| `pages/CompanyDetailPage.tsx` | lien d'invitation, abonnement | `adminInvitation`, `saveSubscription` |
| `pages/NewCompanyPage.tsx` | création d'entreprise | `createCompany` |

Temps réel coupé (websocket) : rien n'est affiché, la reconnexion est automatique.

## Vérifications du 1er janvier 2027

| Test | Résultat |
|---|---|
| Tests unitaires `api-client` | 107 sur 107 |
| `tsc` des quatre apps | OK |
| Build web-manager et platform-dashboard, bundle Android mobile et tablette | OK |
| web-manager et console, serveur arrêté | « Impossible de se connecter. Vérifiez votre connexion internet et réessayez. » |
| web-manager et console, mauvais mot de passe (*) | « Email ou mot de passe incorrect. » |
| web-manager, compte employé (*) | « Cet espace est réservé aux managers… » |
| web-manager, page HTML 502 (*) | « Un problème est survenu de notre côté… » |

(*) Avec un faux serveur local : Docker ne démarrait pas, donc pas de base de
données pour le vrai backend.

Non testé à la main : les écrans après connexion, l'app mobile et la tablette
sur un appareil.

## Où un code d'erreur stable du backend aiderait

- Conflit d'horaire : dire si c'est un autre horaire, une absence, une
  indisponibilité ou un besoin dépassé.
- Clôture du mois et export de paie : dire ce qui bloque exactement.
- Ajout d'un employé, dernier admin : plusieurs causes, un seul statut.
- Tablette : « jeton de tablette refusé » et « PIN incorrect » sont tous deux des
  401, distingués aujourd'hui par le texte du serveur (`OfflineQueue.tsx`, jamais
  affiché). Changer ce texte côté serveur casserait cette distinction.
- Formulaires : aucun nom de champ dans la réponse, donc pas d'erreur par champ.
