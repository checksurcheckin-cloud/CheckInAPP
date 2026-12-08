// Visite guidée de web-manager (première connexion, puis à la demande depuis
// la barre latérale). Les étapes pointent les onglets de la barre latérale
// (`data-tour` = chemin de l'onglet, posé par AppShell) ; une étape sans
// cible s'affiche au centre de l'écran.

export type TourStep = {
  // Chemin de l'onglet à éclairer, ou null pour une bulle centrée.
  target: string | null;
  title: string;
  body: string;
};

type TourContext = {
  firstName: string;
  isAdmin: boolean;
  // Faux si aucun magasin de l'utilisateur ne pointe (onglet Présence masqué,
  // décision #47).
  hasClocking: boolean;
};

export function buildTourSteps({ firstName, isAdmin, hasClocking }: TourContext): TourStep[] {
  const steps: (TourStep | false)[] = [
    {
      target: null,
      title: `Bienvenue sur CheckIn${firstName ? `, ${firstName}` : ''} !`,
      body: isAdmin
        ? 'Une minute pour faire le tour : où ajouter votre équipe, faire le planning, suivre les pointages et préparer la paie. Vous pourrez revoir cette visite à tout moment.'
        : 'Une minute pour faire le tour : où faire le planning, valider les échanges, suivre les pointages et les absences de votre équipe. Vous pourrez revoir cette visite à tout moment.',
    },
    {
      target: '/dashboard',
      title: 'Accueil',
      body: 'Votre journée en un coup d’œil : qui est en poste, les retards, les absents, et tout ce qui attend une action de votre part. Chaque tuile mène à la page où agir.',
    },
    {
      target: '/team',
      title: 'Équipe — commencez ici',
      body: 'Ajoutez vos employés : chacun reçoit une invitation pour installer l’app et choisir son mot de passe, et un code PIN pour pointer sur la tablette. Renseignez aussi leur contrat pour les contrôles de conformité.',
    },
    {
      target: '/planning',
      title: 'Planning',
      body: 'Créez un modèle d’horaire (ex. 9h–17h), puis glissez-le sur un employé et un jour. Les shifts restent en brouillon, invisibles pour l’équipe, jusqu’à ce que vous les publiiez.',
    },
    isAdmin && {
      target: '/needs',
      title: 'Besoins',
      body: 'Si vous planifiez « selon les besoins » (Réglages), définissez ici combien de personnes il vous faut chaque jour, et à quelles heures. Le planning ne proposera alors que ces créneaux.',
    },
    {
      target: '/approvals',
      title: 'Shift market',
      body: 'Un shift publié sans titulaire est proposé à l’équipe, et les employés peuvent s’échanger leurs shifts. Vous choisissez parmi les candidats et validez ici.',
    },
    {
      target: '/absences',
      title: 'Absences',
      body: 'Encodez une maladie ou un accident, et validez les demandes de congé. Les shifts déjà prévus pendant une absence sont signalés « à couvrir ».',
    },
    hasClocking && {
      target: '/presence',
      title: 'Présence en direct',
      body: 'Qui est arrivé, en pause ou parti, magasin par magasin, avec la méthode de pointage utilisée.',
    },
    {
      target: '/devices',
      title: 'Tablettes',
      body: 'Ajoutez la tablette de pointage du magasin : scannez le QR affiché avec l’app CheckIn POS. Vos employés y pointent avec le QR de leur téléphone ou leur PIN.',
    },
    {
      target: '/prestations',
      title: 'Prestations',
      body: isAdmin
        ? 'Chaque mois : calculez les heures prestées, corrigez les anomalies (départ oublié, shift sans pointage), validez, clôturez le mois puis exportez-le pour votre secrétariat social.'
        : 'Chaque mois : calculez les heures prestées, corrigez les anomalies (départ oublié, shift sans pointage) et validez-les avant la clôture.',
    },
    isAdmin && {
      target: '/sites',
      title: 'Sites',
      body: 'Vos magasins : adresse, fuseau horaire, et si les heures sont calculées depuis le pointage ou depuis l’horaire publié.',
    },
    isAdmin && {
      target: '/pay-codes',
      title: 'Codes de paie',
      body: 'Faites correspondre les prestations CheckIn aux codes de votre secrétariat social — une seule fois, avant le premier export.',
    },
    isAdmin && {
      target: '/settings',
      title: 'Réglages',
      body: 'Commission paritaire, mode de planification, pointage par QR et par GPS depuis le téléphone.',
    },
    {
      target: null,
      title: 'C’est parti !',
      body: 'Commencez par ajouter votre équipe dans Équipe. Pour revoir cette visite, cliquez sur « Visite guidée » en bas du menu.',
    },
  ];
  return steps.filter((s): s is TourStep => Boolean(s));
}

// Vue une fois par compte et par navigateur. Best-effort : sans stockage
// (mode privé), la visite ne se relance pas d'elle-même à chaque page.
const SEEN_KEY = (userId: string) => `horaires_tour_seen:${userId}`;

export function hasSeenTour(userId: string): boolean {
  try {
    return localStorage.getItem(SEEN_KEY(userId)) === '1';
  } catch {
    return true;
  }
}

export function markTourSeen(userId: string) {
  try {
    localStorage.setItem(SEEN_KEY(userId), '1');
  } catch {
    // Best-effort — voir hasSeenTour.
  }
}
