import { errorKind, isRetryable, type ApiErrorKind } from './errors';

// SEUL endroit qui décide du texte d'erreur montré à l'utilisateur, pour les
// quatre apps. Choisi selon la catégorie de l'erreur et l'action en cours —
// jamais à partir du texte du serveur ni du code HTTP.
//
// Ajouter une situation : une entrée dans CONTEXTS, avec son titre (ce qui
// s'est passé) et seulement les catégories dont le texte commun ne convient pas.

export interface UserMessage {
  title: string;
  message: string;
  canRetry: boolean;
}

const COMMON: Record<ApiErrorKind, string> = {
  network: 'Impossible de se connecter. Vérifiez votre connexion internet et réessayez.',
  unauthorized: 'Votre session a expiré. Reconnectez-vous.',
  forbidden: "Vous n'avez pas les droits pour faire cette action.",
  notFound: "Cet élément n'existe plus. Rafraîchissez la page.",
  conflict: 'La situation a changé entre-temps. Actualisez, puis réessayez.',
  validation: 'Certaines informations sont incorrectes. Vérifiez le formulaire.',
  tooManyRequests: 'Trop de demandes en peu de temps. Réessayez dans quelques minutes.',
  server: 'Un problème est survenu de notre côté. Réessayez dans quelques instants.',
  unknown: 'Une erreur est survenue. Réessayez. Si le problème continue, contactez le support.',
};

type ContextEntry = { title: string } & Partial<Record<ApiErrorKind, string>>;

const LOGIN = {
  title: 'Connexion impossible',
  unauthorized: 'Email ou mot de passe incorrect.',
  forbidden: "Ce compte n'a pas accès à cet espace. Contactez votre responsable.",
  validation: 'Vérifiez votre email et votre mot de passe.',
  tooManyRequests: 'Trop de tentatives. Réessayez dans quelques minutes.',
};

const LOAD = {
  forbidden: "Vous n'avez pas accès à ces informations.",
  notFound: "Ces informations n'existent plus. Actualisez l'écran.",
  validation: "Ces informations ne peuvent pas être affichées. Actualisez l'écran.",
};

// Tablette : un pointage sans réseau part dans la file hors connexion.
const KIOSK = {
  tooManyRequests: 'Trop de pointages en même temps. Réessayez dans une minute.',
  network: 'Pas de connexion. Votre pointage sera envoyé dès que le réseau revient.',
};

const MONTH_CLOSED = 'Ce mois est clôturé. Demandez à un admin de le rouvrir pour le modifier.';

const CONTEXTS = {
  generic: { title: 'Action impossible' },

  // ---- Connexion ----
  login: LOGIN,
  loginManager: {
    ...LOGIN,
    forbidden: "Cet espace est réservé aux managers. Utilisez l'application mobile pour voir votre planning.",
  },
  sessionExpired: { title: 'Session expirée' },
  passwordReset: {
    title: 'Lien non envoyé',
    validation: 'Vérifiez votre adresse email.',
    tooManyRequests: 'Trop de tentatives. Réessayez dans quelques minutes.',
  },

  // ---- Chargements ----
  load: { title: 'Chargement impossible', ...LOAD },
  loadDashboard: { title: 'Tableau de bord indisponible', ...LOAD },
  loadPlanning: { title: 'Planning indisponible', ...LOAD },
  loadNeeds: { title: 'Besoins indisponibles', ...LOAD },
  loadPresence: { title: 'Présences indisponibles', ...LOAD },
  loadTeam: { title: 'Équipe indisponible', ...LOAD },
  loadSwaps: { title: 'Échanges indisponibles', ...LOAD },
  loadAbsences: { title: 'Absences indisponibles', ...LOAD },
  loadAvailabilities: { title: 'Disponibilités indisponibles', ...LOAD },
  loadDevices: { title: 'Tablettes indisponibles', ...LOAD },
  loadWorkEntries: { title: 'Prestations indisponibles', ...LOAD },
  loadTimeEntries: { title: 'Pointages indisponibles', ...LOAD },
  loadSettings: { title: 'Réglages indisponibles', ...LOAD },
  loadPayCodes: { title: 'Codes de paie indisponibles', ...LOAD },
  loadSites: { title: 'Magasins indisponibles', ...LOAD },
  loadNotifications: { title: 'Notifications indisponibles', ...LOAD },

  // ---- Planning ----
  saveShift: {
    title: 'Horaire non enregistré',
    conflict: "Cet horaire entre en conflit avec un autre. Vérifiez aussi les absences et les disponibilités de l'employé.",
    validation: 'Vérifiez les heures, la date et le magasin.',
    notFound: "Cet horaire n'existe plus. Rafraîchissez la page.",
  },
  createShift: {
    title: 'Horaire non créé',
    // Le serveur ne refuse une création que pour dépassement des besoins.
    conflict: "Ce créneau ne correspond à aucun besoin prévu ce jour-là, ou le besoin est déjà couvert.",
    validation: 'Vérifiez les heures, la date et le magasin.',
  },
  assignShift: {
    title: 'Employé non assigné',
    conflict: "Cet employé n'est pas libre sur ce créneau : autre horaire, absence ou indisponibilité.",
    notFound: "Cet horaire ou cet employé n'existe plus. Rafraîchissez la page.",
  },
  unassignShift: {
    title: 'Employé non retiré',
    conflict: "Cet horaire n'a déjà plus d'employé. Rafraîchissez la page.",
  },
  deleteShift: { title: 'Horaire non supprimé', notFound: 'Cet horaire a déjà été supprimé. Rafraîchissez la page.' },
  publishShift: {
    title: 'Planning non publié',
    validation: 'Un horaire ne peut pas être publié : vérifiez ses heures et sa date.',
    conflict: "Un horaire entre en conflit avec un autre, une absence ou une indisponibilité. Vérifiez le planning.",
  },
  saveNeeds: { title: 'Besoins non enregistrés', validation: 'Vérifiez les heures et le nombre de personnes de chaque besoin.' },

  // ---- Shift market ----
  approveSwap: {
    title: 'Échange non validé',
    conflict: "Cet échange a déjà été traité, ou l'employé choisi n'est plus libre sur ce créneau.",
    validation: 'Cet échange a déjà été traité. Rafraîchissez la page.',
    notFound: 'Cet échange a déjà été traité. Rafraîchissez la page.',
  },
  rejectSwap: {
    title: 'Offre non retirée',
    conflict: 'Cet échange a déjà été traité. Rafraîchissez la page.',
    validation: 'Cet échange a déjà été traité. Rafraîchissez la page.',
    notFound: 'Cet échange a déjà été traité. Rafraîchissez la page.',
  },
  proposeOnMarket: {
    title: 'Horaire non proposé',
    conflict: 'Cet horaire a déjà un employé. Rafraîchissez la page.',
    validation: 'Cet horaire ne peut pas être proposé. Vérifiez les magasins et les employés choisis.',
  },
  offerShift: {
    title: 'Horaire non proposé',
    forbidden: "Cet horaire n'est plus le vôtre.",
    validation: 'Cet horaire ne peut plus être proposé à vos collègues.',
    notFound: "Cet horaire n'existe plus.",
  },
  applyToOffer: {
    title: 'Candidature non envoyée',
    forbidden: "Vous ne pouvez pas postuler à ce créneau : il est à vous, ou n'est pas proposé à votre magasin.",
    conflict: "Vous n'êtes pas libre sur ce créneau : autre horaire, absence ou indisponibilité.",
    validation: "Cette offre n'est plus disponible, ou vous avez déjà postulé.",
    notFound: "Cette offre n'est plus disponible.",
  },

  // ---- Absences et disponibilités ----
  saveAbsence: {
    title: 'Absence non enregistrée',
    conflict: 'Une autre absence couvre déjà une partie de cette période.',
    validation: "Vérifiez les dates et le type d'absence.",
    forbidden: "Vous ne pouvez pas enregistrer cette absence. Voyez avec votre responsable.",
  },
  handleAbsence: {
    title: 'Demande non traitée',
    conflict: 'Une autre absence couvre déjà une partie de cette période.',
    validation: 'Cette demande a déjà été traitée. Rafraîchissez la page.',
    forbidden: 'Vous ne pouvez pas traiter cette demande. Un autre manager ou un admin doit le faire.',
  },
  cancelAbsence: {
    title: 'Demande non annulée',
    validation: 'Cette demande a déjà été traitée. Voyez avec votre responsable.',
    notFound: "Cette demande n'existe plus.",
  },
  releaseShifts: {
    title: 'Horaires non remis sur le marché',
    conflict: 'Certains horaires ont changé entre-temps. Vérifiez-les dans le planning.',
    validation: "L'absence doit d'abord être acceptée.",
  },
  saveAvailability: {
    title: 'Disponibilité non enregistrée',
    validation: 'Vérifiez les dates et les heures.',
    notFound: "Cette disponibilité n'existe plus.",
  },

  // ---- Équipe ----
  inviteUser: {
    title: 'Employé non ajouté',
    conflict: 'Un compte existe déjà avec cet email.',
    forbidden: 'Vous ne pouvez ajouter que des employés de vos magasins.',
  },
  sendInvitation: {
    title: 'Invitation non envoyée',
    conflict: 'Ce compte a déjà accepté son invitation. Rafraîchissez la page.',
    forbidden: 'Cet employé ne fait pas partie de vos magasins.',
  },
  updateUser: {
    title: 'Modification non enregistrée',
    conflict: 'Ce changement est impossible : il doit toujours rester au moins un admin actif.',
    forbidden: 'Seul un admin peut faire ce changement.',
  },
  saveManagedSites: {
    title: 'Magasins non enregistrés',
    conflict: 'Seul un manager peut avoir des magasins gérés.',
  },
  saveContract: { title: 'Contrat non enregistré', validation: 'Vérifiez les heures, les dates et le type de contrat.' },
  importContracts: { title: 'Contrats non importés', validation: 'Certaines lignes sont incorrectes. Vérifiez le fichier.' },
  managePin: {
    title: 'Code PIN indisponible',
    conflict: 'Aucun nouveau code PIN disponible. Contactez le support.',
    forbidden: 'Cet employé ne fait pas partie de vos magasins.',
  },

  // ---- Magasins, tablettes, réglages ----
  saveSite: { title: 'Magasin non enregistré', validation: "Vérifiez le nom et l'adresse du magasin." },
  deleteSite: { title: 'Magasin non supprimé', conflict: 'Ce magasin est encore utilisé. Déplacez ses employés et ses horaires, puis réessayez.' },
  searchAddress: {
    title: 'Adresse introuvable',
    server: "La recherche d'adresse ne répond pas. Réessayez, ou enregistrez le magasin sans position.",
    validation: 'Indiquez une adresse plus précise.',
  },
  saveDevice: { title: 'Tablette non enregistrée', forbidden: 'Ce magasin ne fait pas partie des vôtres.' },
  saveSettings: { title: 'Réglages non enregistrés', forbidden: 'Seul un admin peut modifier les réglages.' },

  // ---- Prestations et paie ----
  saveWorkEntry: {
    title: 'Prestation non enregistrée',
    conflict: MONTH_CLOSED,
    validation: 'Vérifiez la quantité, le code et le statut de la prestation.',
  },
  computeWorkEntries: { title: 'Calcul non effectué', conflict: MONTH_CLOSED },
  closePeriod: {
    title: 'Clôture impossible',
    conflict: 'Le mois doit être terminé, et toutes ses prestations et anomalies traitées.',
    validation: 'Ce mois a déjà changé de statut. Rafraîchissez la page.',
  },
  correctTimeEntry: {
    title: 'Pointage non corrigé',
    conflict: 'Ce pointage a déjà été corrigé, ou le mois est clôturé. Rafraîchissez la page.',
    validation: "Vérifiez l'heure et le type : elle doit être passée et différente de l'actuelle.",
  },
  regularize: {
    title: 'Régularisation impossible',
    conflict: MONTH_CLOSED,
    validation: 'Vérifiez les heures : elles ne doivent pas chevaucher un autre pointage ni dépasser une journée de travail.',
  },
  exportPayroll: {
    title: 'Export impossible',
    conflict: 'Clôturez le mois, validez ses prestations, puis complétez les codes de paie et les matricules signalés.',
    notFound: "Cet export n'existe plus. Rafraîchissez la page.",
  },
  savePayCodes: {
    title: 'Codes de paie non enregistrés',
    validation: 'Vérifiez les codes : un code est en double, ou son unité ne convient pas.',
  },
  analyzePayCodes: {
    title: 'Document non analysé',
    server: "L'analyse du document a échoué. Réessayez, ou saisissez les codes à la main.",
    validation: 'Ce fichier ne peut pas être lu. Utilisez un PDF, un CSV, un TXT ou une image.',
  },

  // ---- Pointage ----
  loadQr: {
    title: 'QR code indisponible',
    forbidden: "Le pointage avec le téléphone n'est pas activé pour vous. Utilisez votre code PIN sur la tablette.",
    network: 'Pas de connexion. Votre QR code reviendra dès que le réseau sera rétabli.',
  },
  loadPin: { title: 'Code PIN indisponible', ...LOAD },
  // Le téléphone ne donne pas sa position (aucune requête en cause).
  locationDenied: {
    title: 'Position non autorisée',
    unknown: 'Autorisez la position dans les réglages de votre téléphone, ou pointez sur la tablette du magasin.',
  },
  locationUnavailable: {
    title: 'Position introuvable',
    unknown: 'Activez la localisation de votre téléphone et réessayez, ou pointez sur la tablette du magasin.',
  },
  // Depuis le téléphone (position).
  clockIn: {
    title: 'Pointage non enregistré',
    forbidden: "Le pointage par position n'est pas activé pour vous. Pointez sur la tablette du magasin.",
    conflict: 'Ce pointage est déjà enregistré.',
    validation: 'Votre magasin ne peut pas être déterminé. Pointez sur la tablette du magasin.',
    notFound: 'Votre magasin ne peut pas être déterminé. Pointez sur la tablette du magasin.',
  },
  // Sur la tablette du magasin : textes lus debout, à distance.
  clockInQr: {
    title: 'Pointage non enregistré',
    ...KIOSK,
    unauthorized: 'Ce QR code a expiré. Actualisez-le sur votre téléphone.',
    validation: "Ce QR code n'est pas valable. Affichez celui de l'application sur votre téléphone.",
    forbidden: "Le pointage avec le téléphone n'est pas activé pour vous. Utilisez votre code PIN.",
    notFound: "Votre compte n'est pas reconnu. Voyez avec votre responsable.",
    conflict: 'Ce pointage est déjà enregistré.',
  },
  clockInPin: {
    title: 'Pointage non enregistré',
    ...KIOSK,
    unauthorized: 'Code PIN incorrect. Réessayez.',
    validation: 'Code PIN incorrect. Réessayez.',
    forbidden: "Trop d'essais. Attendez quelques minutes avant de réessayer.",
    notFound: "Votre compte n'est pas reconnu. Voyez avec votre responsable.",
    conflict: 'Ce pointage est déjà enregistré.',
  },
  loadKioskEmployees: {
    title: 'Liste des employés indisponible',
    network: 'Pas de connexion. Pointez avec le QR code de votre téléphone.',
    server: 'Pointez avec le QR code de votre téléphone, ou réessayez dans quelques instants.',
    unauthorized: 'La tablette se reconnecte. Réessayez dans quelques instants.',
  },
  kioskOffline: { title: 'Tablette hors connexion', network: 'Vérifiez le réseau de la tablette, puis réessayez.' },
  pairDevice: {
    title: 'Tablette non reliée',
    unauthorized: "Ce code de liaison n'est plus valable. Créez-en un nouveau dans l'espace manager.",
    notFound: "Ce code de liaison n'est plus valable. Créez-en un nouveau dans l'espace manager.",
    validation: "Ce code de liaison n'est pas valable. Vérifiez-le dans l'espace manager.",
  },

  // ---- Console plateforme (équipe interne) ----
  loadPlatform: { title: 'Données indisponibles', ...LOAD },
  createCompany: { title: 'Entreprise non créée', conflict: 'Un compte existe déjà avec cet email.' },
  saveSubscription: { title: 'Abonnement non enregistré', validation: 'Vérifiez les dates et le montant.' },
  adminInvitation: {
    title: 'Lien non créé',
    conflict: 'Ce compte est déjà actif : il doit passer par « Mot de passe oublié ».',
    notFound: "Cet admin n'existe plus dans l'entreprise. Rafraîchissez la page.",
  },
} satisfies Record<string, ContextEntry>;

export type ErrorContext = keyof typeof CONTEXTS;
export const ERROR_CONTEXTS = Object.keys(CONTEXTS) as ErrorContext[];

export function toUserMessage(error: unknown, context: ErrorContext = 'generic'): UserMessage {
  const kind = errorKind(error);
  const entry: ContextEntry = CONTEXTS[context];
  return {
    title: kind === 'unauthorized' && !entry.unauthorized ? 'Session expirée' : entry.title,
    message: entry[kind] ?? COMMON[kind],
    canRetry: isRetryable(kind),
  };
}

// Plantage d'un écran (Error Boundary).
export const CRASH_MESSAGE = {
  title: "Quelque chose s'est mal passé.",
  web: 'Rechargez la page.',
  app: "Rechargez l'application.",
};
