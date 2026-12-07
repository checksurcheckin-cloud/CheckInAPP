import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { isInMarketAudience, marketAudienceWhere } from './market-audience';
import { CreateShiftDto } from './dto/create-shift.dto';
import { UpdateShiftDto } from './dto/update-shift.dto';
import { AssignShiftDto } from './dto/assign-shift.dto';
import { UnassignShiftDto } from './dto/unassign-shift.dto';
import { ABSENCE_LABELS, covers, dateKeyToUtc, periodLabel, shiftDateKey } from '../absences/absence-rules';
import { ApproveShiftOfferDto } from './dto/approve-shift-offer.dto';
import { FindShiftsQueryDto } from './dto/find-shifts-query.dto';
import { ProposeShiftOnMarketDto } from './dto/propose-shift-on-market.dto';
import { StaffingNeedsService } from '../staffing-needs/staffing-needs.service';

@Injectable()
export class ShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly staffingNeeds: StaffingNeedsService,
  ) {}

  async create(companyId: string, createdBy: string, dto: CreateShiftDto) {
    const site = await this.prisma.site.findFirst({ where: { id: dto.siteId, companyId } });
    if (!site) {
      throw new NotFoundException('Site introuvable');
    }

    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) {
      throw new BadRequestException("L'heure de fin doit être après l'heure de début");
    }
    ensureNotEnded(endsAt, 'Impossible de créer un shift déjà terminé');
    // Mode « selon les besoins » : seulement un besoin défini par l'admin,
    // dans la limite du nombre demandé (décision #40).
    if (dto.status !== 'cancelled') {
      await this.staffingNeeds.ensureShiftMatchesNeed(companyId, {
        siteId: dto.siteId,
        startsAt,
        endsAt,
        roleNeeded: dto.roleNeeded ?? null,
      });
    }

    const shift = await this.prisma.shift.create({
      data: {
        siteId: dto.siteId,
        startsAt,
        endsAt,
        roleNeeded: dto.roleNeeded,
        status: dto.status ?? 'draft',
        createdBy,
      },
    });
    // Pas d'émission ici : un brouillon n'est visible de personne d'autre
    // que le manager qui le crée (voir décision #15) — rafraîchir les
    // autres clients en direct pendant le travail de mise en place du
    // planning n'a aucun intérêt et ne fait que perturber l'écran des
    // autres managers pendant qu'eux-mêmes glissent-déposent. Seul le
    // passage explicite à "published" (voir update()) prévient les autres
    // clients.
    //
    // Exception : créé directement publié (duplication d'un shift publié),
    // il apparaît tout de suite sur le marché — on prévient son public.
    if (shift.status === 'published') {
      await this.notifications.notifyOpenShiftAvailable(companyId, shift.id);
    }
    return shift;
  }

  // Un employé ne voit que les shifts où il a une assignation — jamais le
  // planning complet du site (filtré côté requête Prisma, pas juste caché
  // à l'affichage : un employé ne doit jamais recevoir les données des
  // shifts d'un collègue). Managers/admins continuent de voir tout le site,
  // brouillons compris — c'est justement l'écran où ils les travaillent
  // avant publication.
  //
  // Un employé ne voit en plus que les shifts déjà publiés : le workflow
  // "brouillon -> on assigne -> on publie" (voir CreateShiftDto.status,
  // défaut 'draft') n'a de sens que si un brouillon reste invisible côté
  // mobile même une fois assigné, sinon publier ne changerait rien.
  //
  // `mine=true` applique ce même filtre "employé" à n'importe quel rôle : sur
  // checkin-mobile, un manager a exactement l'app d'un employé (décision #31).
  findAll(user: AuthenticatedUser, query: FindShiftsQueryDto) {
    const isEmployee = user.role === 'employee' || query.mine === 'true';

    return this.prisma.shift.findMany({
      where: {
        site: { companyId: user.companyId },
        ...(query.siteId ? { siteId: query.siteId } : {}),
        ...(query.from || query.to
          ? {
              startsAt: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
        ...(isEmployee ? { assignments: { some: { userId: user.userId } }, status: 'published' } : {}),
      },
      include: {
        // Même filtrage sur les assignations incluses : un shift peut avoir
        // une assignation annulée appartenant à un autre employé (historique
        // de réassignation) — un employé ne doit jamais la voir non plus.
        assignments: { where: isEmployee ? { userId: user.userId } : undefined, include: { offers: true } },
      },
      orderBy: { startsAt: 'asc' },
    });
  }

  // GET /shifts/:id : même filtre que findAll pour un employé (ses shifts
  // publiés, ses seules assignations) — sans ça, il lisait n'importe quel
  // shift de l'entreprise par son id, brouillons et titulaires compris.
  async findOneFor(user: AuthenticatedUser, id: string) {
    const isEmployee = user.role === 'employee';
    const shift = await this.prisma.shift.findFirst({
      where: {
        id,
        site: { companyId: user.companyId },
        ...(isEmployee ? { assignments: { some: { userId: user.userId } }, status: 'published' } : {}),
      },
      include: {
        assignments: { where: isEmployee ? { userId: user.userId } : undefined, include: { offers: true } },
      },
    });
    if (!shift) {
      throw new NotFoundException('Shift introuvable');
    }
    return shift;
  }

  async findOne(companyId: string, id: string) {
    const shift = await this.prisma.shift.findFirst({
      where: { id, site: { companyId } },
      include: { assignments: { include: { offers: true } } },
    });
    if (!shift) {
      throw new NotFoundException('Shift introuvable');
    }
    return shift;
  }

  // Marché de shifts : deux sortes d'entrées, distinguées par `kind`.
  // - 'swap' : offres d'échange encore ouvertes de toute l'entreprise, sauf
  //   celles de l'appelant (un collègue cède son shift assigné).
  // - 'open_shift' : shifts publiés restés sans titulaire (ligne « Shifts
  //   disponibles » du planning), à venir, du magasin de l'appelant — ou de
  //   tous les sites s'il n'est rattaché à aucun (même règle que
  //   UsersService.findAll, décision #25).
  // Séparé de findAll (qui reste strictement "mes shifts") pour ne pas faire
  // fuiter le planning des collègues dans l'écran Planning. `hasApplied`
  // évite de re-proposer un bouton "candidater" actif sur une entrée où
  // l'appelant a déjà candidaté.
  async listOpenOffers(companyId: string, requesterId: string) {
    const offers = await this.prisma.shiftOffer.findMany({
      where: {
        status: 'open',
        offeredBy: { not: requesterId },
        shiftAssignment: { shift: { site: { companyId }, endsAt: { gt: new Date() } } },
      },
      include: {
        shiftAssignment: { include: { shift: true } },
        candidates: { where: { userId: requesterId } },
      },
      orderBy: { createdAt: 'asc' },
    });

    const requester = await this.prisma.user.findFirst({
      where: { id: requesterId, companyId },
      select: { siteId: true },
    });
    const openShifts = await this.prisma.shift.findMany({
      where: { ...openShiftWhere(companyId), ...marketAudienceWhere(requesterId, requester?.siteId ?? null) },
      include: { applications: { where: { userId: requesterId } } },
      orderBy: { startsAt: 'asc' },
    });

    const entries = [
      ...offers.map((offer) => ({
        kind: 'swap' as const,
        id: offer.id,
        shiftId: offer.shiftAssignment.shiftId,
        shift: offer.shiftAssignment.shift,
        offeredBy: offer.offeredBy as string | null,
        createdAt: offer.createdAt as Date | null,
        hasApplied: offer.candidates.length > 0,
      })),
      ...openShifts.map(({ applications, ...shift }) => ({
        kind: 'open_shift' as const,
        id: shift.id,
        shiftId: shift.id,
        shift,
        offeredBy: null,
        createdAt: null,
        hasApplied: applications.length > 0,
      })),
    ];
    // On ne propose pas un créneau à quelqu'un qui travaille déjà à ce
    // moment-là (même règle de chevauchement qu'ensureNoOverlap, tous sites
    // confondus) : il ne pourrait de toute façon pas candidater.
    const busy = await this.prisma.shiftAssignment.findMany({
      where: { userId: requesterId, status: { not: 'cancelled' }, shift: { endsAt: { gt: new Date() } } },
      select: { shiftId: true, shift: { select: { startsAt: true, endsAt: true } } },
    });
    const isBusyDuring = (shiftId: string, startsAt: Date, endsAt: Date) =>
      busy.some((b) => b.shiftId !== shiftId && b.shift.startsAt < endsAt && b.shift.endsAt > startsAt);

    // Ni pendant une absence acceptée (maladie, congé… décision #42).
    const absences = await this.prisma.absence.findMany({
      where: { userId: requesterId, status: 'approved', endDate: { gte: new Date(Date.now() - 24 * 3_600_000) } },
      select: { startDate: true, endDate: true },
    });
    const timezones = absences.length > 0 ? await this.siteTimezones(companyId) : new Map<string, string>();
    const isAbsentOn = (siteId: string, startsAt: Date) =>
      absences.some((a) => covers(a, shiftDateKey(startsAt, timezones.get(siteId))));

    return entries
      .filter((e) => !isBusyDuring(e.shiftId, e.shift.startsAt, e.shift.endsAt))
      .filter((e) => !isAbsentOn(e.shift.siteId, e.shift.startsAt))
      .sort((a, b) => a.shift.startsAt.getTime() - b.shift.startsAt.getTime());
  }

  // Le pendant côté manager : toutes les offres encore ouvertes de
  // l'entreprise (page Échanges à valider, web-manager), candidatures
  // comprises — y compris celles qui n'ont encore trouvé aucun candidat,
  // pour que le manager sache qu'un shift proposé au marché est resté sans
  // preneur, pas seulement celles prêtes à valider.
  async listPendingOffersForManager(companyId: string, scopeSiteIds: string[] | null = null) {
    const siteFilter = scopeSiteIds ? { siteId: { in: scopeSiteIds } } : {};
    const offers = await this.prisma.shiftOffer.findMany({
      where: {
        status: 'open',
        shiftAssignment: { shift: { site: { companyId }, ...siteFilter } },
      },
      include: {
        shiftAssignment: { include: { shift: true } },
        candidates: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: { createdAt: 'asc' },
    });

    // Créneaux libres publiés par les managers, avec ou sans candidat : la
    // page Shift market (web-manager) les montre tous, dans leur propre bloc.
    const openShifts = await this.prisma.shift.findMany({
      where: { ...openShiftWhere(companyId), ...siteFilter },
      include: { applications: { orderBy: { createdAt: 'asc' } } },
      orderBy: { startsAt: 'asc' },
    });

    return [
      ...offers.map((offer) => ({
        kind: 'swap' as const,
        id: offer.id,
        shiftId: offer.shiftAssignment.shiftId,
        shift: offer.shiftAssignment.shift,
        offeredBy: offer.offeredBy as string | null,
        createdAt: offer.createdAt,
        candidates: offer.candidates,
      })),
      ...openShifts.map(({ applications, ...shift }) => ({
        kind: 'open_shift' as const,
        id: shift.id,
        shiftId: shift.id,
        shift,
        offeredBy: null,
        // Première candidature (null tant qu'il n'y en a aucune).
        createdAt: (applications[0]?.createdAt ?? null) as Date | null,
        // Même forme que ShiftOfferCandidate pour que les écrans manager
        // traitent les deux sortes d'entrées de la même façon.
        candidates: applications.map((a) => ({ id: a.id, offerId: a.shiftId, userId: a.userId, createdAt: a.createdAt })),
      })),
    ];
  }

  async update(companyId: string, id: string, dto: UpdateShiftDto) {
    const existing = await this.findOne(companyId, id);
    ensureNotEnded(existing.endsAt, 'Ce shift est terminé, il ne peut plus être modifié');
    if (dto.siteId) {
      const site = await this.prisma.site.findFirst({ where: { id: dto.siteId, companyId } });
      if (!site) {
        throw new NotFoundException('Site introuvable');
      }
    }

    // Valide l'état final (pas juste les champs fournis) : un PATCH qui ne
    // touche qu'un seul des deux bords pourrait sinon rendre l'intervalle
    // invalide par rapport à l'autre bord resté inchangé.
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : existing.startsAt;
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : existing.endsAt;
    if (endsAt <= startsAt) {
      throw new BadRequestException("L'heure de fin doit être après l'heure de début");
    }
    ensureNotEnded(endsAt, 'Impossible de déplacer un shift dans le passé');
    // Déplacé, réhoraire, changé de site ou de rôle : doit toujours
    // correspondre à un besoin (mode « selon les besoins », décision #40).
    const slotChanged =
      (dto.siteId && dto.siteId !== existing.siteId) ||
      startsAt.getTime() !== existing.startsAt.getTime() ||
      endsAt.getTime() !== existing.endsAt.getTime() ||
      (dto.roleNeeded !== undefined && (dto.roleNeeded || null) !== (existing.roleNeeded || null));
    if (slotChanged && (dto.status ?? existing.status) !== 'cancelled') {
      await this.staffingNeeds.ensureShiftMatchesNeed(companyId, {
        siteId: dto.siteId ?? existing.siteId,
        startsAt,
        endsAt,
        roleNeeded: dto.roleNeeded !== undefined ? dto.roleNeeded : existing.roleNeeded,
        excludeShiftId: id,
      });
    }

    const shift = await this.prisma.shift.update({
      where: { id },
      data: {
        ...(dto.siteId ? { siteId: dto.siteId } : {}),
        ...(dto.startsAt ? { startsAt } : {}),
        ...(dto.endsAt ? { endsAt } : {}),
        ...(dto.roleNeeded !== undefined ? { roleNeeded: dto.roleNeeded } : {}),
        ...(dto.status ? { status: dto.status } : {}),
      },
    });
    // On ne notifie les autres clients que sur le vrai passage à "published"
    // (bouton Publier d'une carte, "Publier N brouillons", ou changement de
    // statut via l'éditeur générique) — c'est le seul moment où le contenu
    // change réellement pour un employé ou un autre manager qui n'a pas
    // cette page ouverte. Un simple ajustement d'horaire/rôle sur un
    // brouillon reste un détail de mise en place du planning, pas une
    // information à pousser en direct.
    if (dto.status === 'published') {
      this.realtime.emitToCompany(companyId, 'shifts:changed');
    }
    // Brouillon qui devient visible des employés : son titulaire le découvre
    // dans son planning, ou, sans titulaire, il arrive sur le marché.
    if (dto.status === 'published' && existing.status !== 'published') {
      const holder = existing.assignments.find((a) => a.status !== 'cancelled');
      if (holder) {
        await this.notifications.notifyShiftAssigned(companyId, id, holder.userId);
      } else {
        await this.notifications.notifyOpenShiftAvailable(companyId, id);
      }
    }
    return shift;
  }

  // Supprimer un shift qui a des assignations violerait la contrainte de clé
  // étrangère (ShiftAssignment.shiftId) — on supprime la chaîne complète
  // (offres -> assignations -> shift) en une transaction plutôt que de
  // planter en 500.
  async remove(companyId: string, id: string) {
    const existing = await this.findOne(companyId, id);
    // Un shift terminé fait partie de l'historique, confronté aux pointages
    // réels — on ne le supprime plus (décision #32).
    ensureNotEnded(existing.endsAt, 'Ce shift est terminé, il ne peut plus être supprimé');

    const assignments = await this.prisma.shiftAssignment.findMany({
      where: { shiftId: id },
      select: { id: true },
    });
    const assignmentIds = assignments.map((a) => a.id);

    await this.prisma.$transaction([
      this.prisma.shiftOffer.deleteMany({ where: { shiftAssignmentId: { in: assignmentIds } } }),
      this.prisma.shiftApplication.deleteMany({ where: { shiftId: id } }),
      this.prisma.shiftAssignment.deleteMany({ where: { shiftId: id } }),
      this.prisma.shift.delete({ where: { id } }),
    ]);
    // Même logique que create()/update() : supprimer un shift fait partie du
    // travail de mise en place du planning, pas de la publication — pas
    // d'émission en direct pour autant.
  }

  // Un shift = un seul employé assigné à la fois. `notify: false` quand
  // l'appelant envoie sa propre notification (approveOpenShift).
  async assign(companyId: string, shiftId: string, dto: AssignShiftDto, { notify = true }: { notify?: boolean } = {}) {
    const shift = await this.findOne(companyId, shiftId);
    // Un shift en cours reste assignable (remplacement de dernière minute) ;
    // un shift terminé non : la régularisation passe par un pointage manuel,
    // pas par une réécriture du planning (décision #32).
    ensureNotEnded(shift.endsAt, 'Ce shift est terminé, il ne peut plus être assigné');

    const activeAssignment = shift.assignments.find((a) => a.status !== 'cancelled');
    if (activeAssignment) {
      throw new ConflictException('Ce shift est déjà assigné à un autre employé');
    }

    const employee = await this.prisma.user.findFirst({ where: { id: dto.userId, companyId } });
    if (!employee) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    // Les heures d'une Availability ("HH:mm") sont déclarées en heure locale
    // du site ; le shift est stocké en UTC. Il faut le fuseau du site pour
    // comparer les deux sans décalage (voir ensureAvailable).
    const site = await this.prisma.site.findFirst({
      where: { id: shift.siteId, companyId },
      select: { timezone: true },
    });

    await this.ensureAvailable(dto.userId, shift.startsAt, shift.endsAt, site?.timezone ?? 'Europe/Brussels');
    await this.ensureNotAbsent(dto.userId, shift.startsAt, site?.timezone);
    await this.ensureNoOverlap(dto.userId, shift.startsAt, shift.endsAt, shiftId);

    const assignment = await this.prisma.shiftAssignment.create({
      // Un shift publié sans titulaire est sur le Shift market (décision
      // #30) : qu'il soit pris par candidature validée ou déposé par le
      // manager, son titulaire l'a obtenu sur le marché.
      data: { shiftId, userId: dto.userId, status: 'assigned', fromMarket: shift.status === 'published' },
    });
    // Le créneau n'est plus libre : les candidatures du marché (ShiftApplication)
    // n'ont plus d'objet, quelle que soit la façon dont il a été pourvu
    // (glisser-déposer sur le planning ou validation d'un candidat).
    await this.prisma.shiftApplication.deleteMany({ where: { shiftId } });
    // Assigner un employé sur la grille est aussi un geste de préparation du
    // planning (souvent sur un brouillon) — pas d'émission ici, seule la
    // publication (update() avec status: 'published') prévient les autres
    // clients. Voir CLAUDE.md décision #23.
    //
    // Sur un shift déjà publié, l'employé le voit tout de suite dans son
    // planning : on le prévient. Un brouillon le sera à sa publication.
    if (notify && shift.status === 'published') {
      await this.notifications.notifyShiftAssigned(companyId, shiftId, dto.userId);
    }
    return assignment;
  }

  // Le manager retire le titulaire d'un shift obtenu sur le Shift market (X
  // de la carte, « Remettre sur le Shift market »). L'assignation est supprimée, avec
  // ses offres d'échange et leurs candidatures (devenues sans objet). Un
  // shift publié redevient un créneau libre : il retourne sur le Shift
  // market avec son public d'avant (keepOnMarket), ou repasse en brouillon.
  async unassign(companyId: string, shiftId: string, dto: UnassignShiftDto) {
    const shift = await this.findOne(companyId, shiftId);
    ensureNotEnded(shift.endsAt, 'Ce shift est terminé, son titulaire ne peut plus être retiré');
    const active = shift.assignments.filter((a) => a.status !== 'cancelled');
    if (active.length === 0) {
      throw new ConflictException("Ce shift n'a pas de titulaire");
    }

    const assignmentIds = active.map((a) => a.id);
    const offerIds = active.flatMap((a) => a.offers.map((o) => o.id));
    const backToDraft = shift.status === 'published' && !dto.keepOnMarket;
    await this.prisma.$transaction([
      this.prisma.shiftOfferCandidate.deleteMany({ where: { offerId: { in: offerIds } } }),
      this.prisma.shiftOffer.deleteMany({ where: { id: { in: offerIds } } }),
      this.prisma.shiftAssignment.deleteMany({ where: { id: { in: assignmentIds } } }),
      ...(backToDraft ? [this.prisma.shift.update({ where: { id: shiftId }, data: { status: 'draft' } })] : []),
    ]);

    // Un brouillon reste un travail de préparation (décision #23) ; un shift
    // publié change pour l'ancien titulaire et, s'il reste publié, pour le
    // public du marché.
    const onMarket = shift.status === 'published' && dto.keepOnMarket;
    if (shift.status === 'published') {
      this.realtime.emitToCompany(companyId, 'shifts:changed');
    }
    if (onMarket) {
      await this.notifications.notifyOpenShiftAvailable(companyId, shiftId);
    }
    return { status: backToDraft ? ('draft' as const) : shift.status, onMarket };
  }

  async offerAssignment(companyId: string, employee: AuthenticatedUser, assignmentId: string) {
    const assignment = await this.findOwnedAssignment(companyId, assignmentId);

    if (assignment.userId !== employee.userId) {
      throw new ForbiddenException("Ce shift n'est pas assigné à cet utilisateur");
    }
    if (assignment.status !== 'assigned') {
      throw new BadRequestException('Ce shift ne peut pas être proposé dans son état actuel');
    }
    ensureNotEnded(assignment.shift.endsAt, 'Ce shift est terminé, il ne peut plus être proposé');

    const [offer] = await this.prisma.$transaction([
      this.prisma.shiftOffer.create({
        data: { shiftAssignmentId: assignmentId, offeredBy: employee.userId, status: 'open' },
      }),
      this.prisma.shiftAssignment.update({
        where: { id: assignmentId },
        data: { status: 'offered' },
      }),
    ]);

    this.realtime.emitToCompany(companyId, 'shifts:changed');
    await this.notifications.notifySwapAvailable(companyId, assignment.shiftId, employee.userId);
    return offer;
  }

  // Un collègue candidate sur une offre encore ouverte — plusieurs
  // candidatures possibles par offre (voir décision correspondante dans
  // CLAUDE.md). Ni le statut de l'offre ni celui de l'assignation ne
  // changent : le shift reste visible dans le planning de son propriétaire
  // d'origine (toujours 'offered') tant que le manager n'a pas choisi un
  // candidat via approveOffer.
  async acceptOffer(companyId: string, colleague: AuthenticatedUser, offerId: string) {
    const offer = await this.findOwnedOffer(companyId, offerId);

    if (offer.status !== 'open') {
      throw new BadRequestException("Cette offre n'est plus disponible");
    }
    if (offer.offeredBy === colleague.userId) {
      throw new ForbiddenException("Impossible d'accepter sa propre offre");
    }
    ensureNotEnded(offer.shiftAssignment.shift.endsAt, 'Ce shift est terminé');

    const existing = await this.prisma.shiftOfferCandidate.findFirst({
      where: { offerId, userId: colleague.userId },
    });
    if (existing) {
      throw new BadRequestException('Vous avez déjà candidaté pour cet échange');
    }

    // Retour rapide pour le candidat — pas une garantie définitive, revérifié
    // à l'approbation puisque sa disponibilité peut changer d'ici là.
    await this.ensureNotAbsent(
      colleague.userId,
      offer.shiftAssignment.shift.startsAt,
      await this.siteTimezone(offer.shiftAssignment.shift.siteId),
    );
    await this.ensureNoOverlap(
      colleague.userId,
      offer.shiftAssignment.shift.startsAt,
      offer.shiftAssignment.shift.endsAt,
      offer.shiftAssignment.shiftId,
    );

    const candidacy = await this.prisma.shiftOfferCandidate.create({
      data: { offerId, userId: colleague.userId },
    });
    // Le manager voit la nouvelle candidature en direct sur la page
    // Échanges à valider, sans avoir à recharger.
    this.realtime.emitToCompany(companyId, 'shifts:changed');
    return candidacy;
  }

  // Le manager choisit UN candidat parmi ceux qui ont postulé (dto.userId) —
  // transfère l'assignation, clôt l'offre, et efface les autres candidatures
  // (elles n'ont plus d'objet une fois l'offre résolue).
  async approveOffer(companyId: string, offerId: string, dto: ApproveShiftOfferDto) {
    const offer = await this.findOwnedOffer(companyId, offerId);

    if (offer.status !== 'open') {
      throw new BadRequestException("Cette offre n'est plus disponible");
    }

    const candidate = await this.prisma.shiftOfferCandidate.findFirst({
      where: { offerId, userId: dto.userId },
    });
    if (!candidate) {
      throw new NotFoundException("Cet employé n'a pas candidaté pour cet échange");
    }
    // rejectOffer reste possible sur un shift terminé : c'est ainsi que le
    // manager nettoie une offre restée sans suite.
    ensureNotEnded(offer.shiftAssignment.shift.endsAt, 'Ce shift est terminé, l\'échange ne peut plus être validé');

    // Re-vérifié à l'approbation : le candidat choisi a pu être assigné
    // ailleurs (ou être tombé malade) entre sa candidature et la validation.
    await this.ensureNotAbsent(
      dto.userId,
      offer.shiftAssignment.shift.startsAt,
      await this.siteTimezone(offer.shiftAssignment.shift.siteId),
    );
    await this.ensureNoOverlap(
      dto.userId,
      offer.shiftAssignment.shift.startsAt,
      offer.shiftAssignment.shift.endsAt,
      offer.shiftAssignment.shiftId,
    );

    const [, , updatedOffer] = await this.prisma.$transaction([
      this.prisma.shiftOfferCandidate.deleteMany({ where: { offerId } }),
      this.prisma.shiftAssignment.update({
        where: { id: offer.shiftAssignmentId },
        data: { userId: dto.userId, status: 'confirmed', fromMarket: true },
      }),
      this.prisma.shiftOffer.update({
        where: { id: offerId },
        data: { acceptedBy: dto.userId, status: 'approved', resolvedAt: new Date() },
      }),
    ]);

    this.realtime.emitToCompany(companyId, 'shifts:changed');
    await this.notifications.notifyApplicationAccepted(companyId, offer.shiftAssignment.shiftId, dto.userId);
    return updatedOffer;
  }

  // Le manager retire l'offre du marché sans choisir personne — l'offre
  // passe en 'rejected' (état terminal), les candidatures sont effacées, et
  // l'assignation revient au propriétaire d'origine. S'il veut retenter, il
  // doit reproposer explicitement via offerAssignment.
  async rejectOffer(companyId: string, offerId: string) {
    const offer = await this.findOwnedOffer(companyId, offerId);

    if (offer.status !== 'open') {
      throw new BadRequestException("Cette offre n'est plus disponible");
    }

    const [, , updatedOffer] = await this.prisma.$transaction([
      this.prisma.shiftOfferCandidate.deleteMany({ where: { offerId } }),
      this.prisma.shiftAssignment.update({
        where: { id: offer.shiftAssignmentId },
        data: { status: 'assigned' },
      }),
      this.prisma.shiftOffer.update({
        where: { id: offerId },
        data: { status: 'rejected', resolvedAt: new Date() },
      }),
    ]);

    this.realtime.emitToCompany(companyId, 'shifts:changed');
    return updatedOffer;
  }

  // Un employé candidate sur un créneau libre du marché (kind 'open_shift').
  // Comme acceptOffer, rien n'est attribué tant que le manager n'a pas choisi
  // (approveOpenShift) ; on vérifie quand même tout de suite disponibilité
  // déclarée et chevauchement, pour un retour immédiat — revérifiés à la
  // validation par assign().
  async applyToOpenShift(companyId: string, applicant: AuthenticatedUser, shiftId: string) {
    const shift = await this.prisma.shift.findFirst({
      where: { id: shiftId, ...openShiftWhere(companyId) },
      include: { site: { select: { timezone: true } } },
    });
    if (!shift) {
      throw new NotFoundException("Ce créneau n'est plus disponible");
    }

    // Même règle que le marché affiché (listOpenOffers) : on ne candidate
    // que sur un créneau proposé à son public (décision #33).
    const requester = await this.prisma.user.findFirst({
      where: { id: applicant.userId, companyId },
      select: { siteId: true },
    });
    if (!isInMarketAudience(shift, applicant.userId, requester?.siteId ?? null)) {
      throw new ForbiddenException("Ce créneau n'est pas proposé à votre magasin");
    }

    const existing = await this.prisma.shiftApplication.findFirst({
      where: { shiftId, userId: applicant.userId },
    });
    if (existing) {
      throw new BadRequestException('Vous avez déjà candidaté pour ce créneau');
    }

    await this.ensureAvailable(applicant.userId, shift.startsAt, shift.endsAt, shift.site.timezone ?? 'Europe/Brussels');
    await this.ensureNotAbsent(applicant.userId, shift.startsAt, shift.site.timezone);
    await this.ensureNoOverlap(applicant.userId, shift.startsAt, shift.endsAt, shiftId);

    const application = await this.prisma.shiftApplication.create({
      data: { shiftId, userId: applicant.userId },
    });
    this.realtime.emitToCompany(companyId, 'shifts:changed');
    return application;
  }

  // Le manager choisit UN candidat sur un créneau libre : assign() fait
  // toutes les vérifications (créneau toujours libre, disponibilité,
  // chevauchement) et efface les autres candidatures.
  async approveOpenShift(companyId: string, shiftId: string, dto: ApproveShiftOfferDto) {
    const application = await this.prisma.shiftApplication.findFirst({
      where: { shiftId, userId: dto.userId, shift: { site: { companyId } } },
    });
    if (!application) {
      throw new NotFoundException("Cet employé n'a pas candidaté pour ce créneau");
    }

    const assignment = await this.assign(companyId, shiftId, { userId: dto.userId }, { notify: false });
    this.realtime.emitToCompany(companyId, 'shifts:changed');
    await this.notifications.notifyApplicationAccepted(companyId, shiftId, dto.userId);
    return assignment;
  }

  // Le manager refuse toutes les candidatures sans choisir personne — le
  // créneau reste libre et donc toujours affiché sur le marché.
  async rejectOpenShiftApplications(companyId: string, shiftId: string) {
    const shift = await this.prisma.shift.findFirst({ where: { id: shiftId, site: { companyId } } });
    if (!shift) {
      throw new NotFoundException('Shift introuvable');
    }
    await this.prisma.shiftApplication.deleteMany({ where: { shiftId } });
    this.realtime.emitToCompany(companyId, 'shifts:changed');
  }

  // Le manager choisit à qui un créneau libre est proposé sur le marché
  // (décision #33). Proposer un brouillon le publie : sinon personne ne le
  // verrait. Les candidatures de personnes sorties du nouveau public sont
  // effacées — elles ne pourraient plus être validées honnêtement.
  async proposeOnMarket(companyId: string, shiftId: string, dto: ProposeShiftOnMarketDto) {
    const shift = await this.findOne(companyId, shiftId);
    ensureNotEnded(shift.endsAt, 'Ce shift est terminé, il ne peut plus être proposé');
    if (shift.status === 'cancelled') {
      throw new BadRequestException('Un shift annulé ne peut pas être proposé');
    }
    if (shift.assignments.some((a) => a.status !== 'cancelled')) {
      throw new ConflictException('Ce shift a déjà un titulaire');
    }

    const siteIds = dto.scope === 'sites' ? [...new Set(dto.siteIds ?? [])] : [];
    const userIds = dto.scope === 'employees' ? [...new Set(dto.userIds ?? [])] : [];
    if (siteIds.length > 0) {
      const count = await this.prisma.site.count({ where: { id: { in: siteIds }, companyId } });
      if (count !== siteIds.length) {
        throw new NotFoundException('Site introuvable');
      }
    }
    if (userIds.length > 0) {
      const count = await this.prisma.user.count({ where: { id: { in: userIds }, companyId } });
      if (count !== userIds.length) {
        throw new NotFoundException('Utilisateur introuvable');
      }
    }

    const updated = await this.prisma.shift.update({
      where: { id: shiftId },
      data: {
        marketScope: dto.scope,
        marketSiteIds: siteIds,
        marketUserIds: userIds,
        ...(shift.status === 'draft' ? { status: 'published' as const } : {}),
      },
    });

    const applications = await this.prisma.shiftApplication.findMany({
      where: { shiftId },
      include: { user: { select: { siteId: true } } },
    });
    const outOfAudience = applications
      .filter((a) => !isInMarketAudience(updated, a.userId, a.user.siteId))
      .map((a) => a.id);
    if (outOfAudience.length > 0) {
      await this.prisma.shiftApplication.deleteMany({ where: { id: { in: outOfAudience } } });
    }

    this.realtime.emitToCompany(companyId, 'shifts:changed');
    // Ceux qui ont déjà candidaté (et restent dans le public) le savent.
    const stillApplied = applications.filter((a) => !outOfAudience.includes(a.id)).map((a) => a.userId);
    await this.notifications.notifyOpenShiftAvailable(companyId, shiftId, stillApplied);
    return updated;
  }

  private async findOwnedAssignment(companyId: string, id: string) {
    const assignment = await this.prisma.shiftAssignment.findFirst({
      where: { id, shift: { site: { companyId } } },
      include: { shift: true },
    });
    if (!assignment) {
      throw new NotFoundException('Assignation introuvable');
    }
    return assignment;
  }

  private async findOwnedOffer(companyId: string, id: string) {
    const offer = await this.prisma.shiftOffer.findFirst({
      where: { id, shiftAssignment: { shift: { site: { companyId } } } },
      include: { shiftAssignment: { include: { shift: true } } },
    });
    if (!offer) {
      throw new NotFoundException('Offre introuvable');
    }
    return offer;
  }

  // Un employé ne peut pas être sur deux shifts qui se chevauchent dans le
  // temps, quel que soit le site — vérifié à l'assignation directe, à
  // l'acceptation d'une offre d'échange, et à nouveau à l'approbation manager.
  // Absence acceptée (maladie, congé…) le jour local du shift : on ne
  // l'assigne pas, et il ne candidate pas (décision #42).
  private async ensureNotAbsent(userId: string, startsAt: Date, timezone: string | null | undefined) {
    const day = shiftDateKey(startsAt, timezone);
    const absence = await this.prisma.absence.findFirst({
      where: {
        userId,
        status: 'approved',
        startDate: { lte: dateKeyToUtc(day) },
        endDate: { gte: dateKeyToUtc(day) },
      },
    });
    if (absence) {
      throw new ConflictException(
        `Cet employé est absent (${ABSENCE_LABELS[absence.type].toLowerCase()}) ${periodLabel(absence)}`,
      );
    }
  }

  private async siteTimezone(siteId: string) {
    const site = await this.prisma.site.findFirst({ where: { id: siteId }, select: { timezone: true } });
    return site?.timezone ?? 'Europe/Brussels';
  }

  private async siteTimezones(companyId: string) {
    const sites = await this.prisma.site.findMany({ where: { companyId }, select: { id: true, timezone: true } });
    return new Map(sites.map((s) => [s.id, s.timezone ?? 'Europe/Brussels']));
  }

  private async ensureNoOverlap(userId: string, startsAt: Date, endsAt: Date, excludeShiftId: string) {
    const conflict = await this.prisma.shiftAssignment.findFirst({
      where: {
        userId,
        status: { not: 'cancelled' },
        shiftId: { not: excludeShiftId },
        shift: { startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
      },
      include: { shift: true },
    });

    if (conflict) {
      throw new ConflictException(
        `Cet employé a déjà un shift sur ce créneau (${conflict.shift.startsAt.toISOString()} → ${conflict.shift.endsAt.toISOString()})`,
      );
    }
  }

  // Un manager ne peut pas assigner un shift à un employé qui a déclaré ne
  // pas être disponible ce jour-là (ou qui n'a rien déclaré du tout — on
  // bloque par défaut plutôt que d'assigner par erreur, voir brief). Une
  // disponibilité ponctuelle (specificDate) pour le jour exact prime sur
  // une disponibilité récurrente (dayOfWeek) du même jour.
  //
  // Le shift est stocké en UTC, mais les heures d'une Availability ("HH:mm")
  // et son jour de la semaine se raisonnent en heure LOCALE du site : on
  // ramène donc le shift dans le fuseau du site avant toute comparaison,
  // sinon un décalage d'1–2 h (heure d'hiver / d'été) fait rejeter des
  // créneaux valides le matin et accepter des créneaux invalides le soir.
  private async ensureAvailable(userId: string, startsAt: Date, endsAt: Date, timezone: string) {
    const start = zonedParts(startsAt, timezone);
    const end = zonedParts(endsAt, timezone);

    // Jour civil du shift dans le fuseau du site (minuit UTC de cette date) —
    // pour la recherche par specificDate et par jour de la semaine.
    const dayStart = new Date(Date.UTC(start.year, start.month - 1, start.day));
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const dayOfWeek = start.weekday; // lundi = 0, même convention que le reste de l'app

    const specific = await this.prisma.availability.findFirst({
      where: { userId, specificDate: { gte: dayStart, lt: dayEnd } },
    });
    const availability =
      specific ??
      (await this.prisma.availability.findFirst({
        where: { userId, dayOfWeek, specificDate: null },
      }));

    const dateLabel = formatDate(dayStart);
    const shiftRangeLabel = `${formatMinutes(start.minutesOfDay)} et ${formatMinutes(end.minutesOfDay)}`;

    // Aucune déclaration pour ce jour == disponible par défaut (décision #8
    // révisée) : l'inverse ("pas de déclaration = bloqué") semblait plus sûr
    // sur le papier, mais en pratique bloquait en silence des employés dont
    // la grille planning n'affichait pourtant aucun signe d'indisponibilité
    // (décision #14 traite déjà l'absence de déclaration comme 'none' à
    // l'affichage) — un manager n'avait aucun moyen de deviner pourquoi une
    // case visuellement libre refusait toute dépose. Un employé qui ne peut
    // vraiment pas travailler un jour donné doit le déclarer explicitement
    // (isAvailable: false) : c'est ce cas-là, pas le silence, qui bloque.
    if (!availability) {
      return;
    }

    // Un shift de nuit peut finir le lendemain en heure locale — on place
    // alors la fin sur une échelle > 24 h pour toutes les comparaisons
    // ci-dessous.
    const dayDiff = Math.round((Date.UTC(end.year, end.month - 1, end.day) - dayStart.getTime()) / 86_400_000);
    const shiftEndMinutes = end.minutesOfDay + dayDiff * 24 * 60;

    if (availability.isAvailable) {
      const availStartMinutes = parseHhmm(availability.startTime);
      const availEndMinutes = parseHhmm(availability.endTime);
      if (start.minutesOfDay < availStartMinutes || shiftEndMinutes > availEndMinutes) {
        throw new ConflictException(
          `Cet employé n'est disponible que de ${availability.startTime} à ${availability.endTime} le ${dateLabel}, ` +
            `en dehors du créneau du shift (${shiftRangeLabel})`,
        );
      }
      return;
    }

    // isAvailable: false — bloque toute la journée par défaut. L'employé a pu
    // restreindre son indisponibilité à une plage précise (écran
    // Disponibilités, "Préciser une plage horaire" — voir FULL_DAY_START/END) :
    // dans ce cas seul un shift qui chevauche cette plage (en heure locale du
    // site) est refusé, le reste de la journée reste assignable.
    const isFullDayBlock = availability.startTime === FULL_DAY_START && availability.endTime === FULL_DAY_END;
    if (isFullDayBlock) {
      throw new ConflictException(`Cet employé n'est pas disponible le ${dateLabel} entre ${shiftRangeLabel}`);
    }

    const blockStartMinutes = parseHhmm(availability.startTime);
    const blockEndMinutes = parseHhmm(availability.endTime);
    const overlapsBlock = start.minutesOfDay < blockEndMinutes && shiftEndMinutes > blockStartMinutes;
    if (overlapsBlock) {
      throw new ConflictException(
        `Cet employé a déclaré être indisponible de ${availability.startTime} à ${availability.endTime} le ` +
          `${dateLabel}, ce qui chevauche le créneau du shift (${shiftRangeLabel})`,
      );
    }
  }
}

// Sentinelle "toute la journée" pour une indisponibilité non restreinte à une
// plage précise — voir CLAUDE.md décision #8 et AvailabilitiesScreen côté
// checkin-mobile ("Préciser une plage horaire").
const FULL_DAY_START = '00:00';
const FULL_DAY_END = '23:59';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDate(d: Date): string {
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

function formatMinutes(minutesOfDay: number): string {
  const m = ((minutesOfDay % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

function parseHhmm(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

// Décompose un instant (Date UTC) dans un fuseau IANA donné (ex:
// "Europe/Brussels"), pour comparer un shift stocké en UTC aux heures
// locales déclarées dans une Availability.
function zonedParts(
  instant: Date,
  timeZone: string,
): { year: number; month: number; day: number; weekday: number; minutesOfDay: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  })
    .formatToParts(instant)
    .reduce<Record<string, string>>((acc, p) => {
      acc[p.type] = p.value;
      return acc;
    }, {});

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
    minutesOfDay: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

// Un shift « libre » au sens du marché : publié (un brouillon n'est visible
// de personne, décision #15), à venir, et sans aucune assignation active.
// Règle commune "shift terminé = verrouillé" (décision #32) : l'heure de fin
// est comparée à l'heure serveur, jamais à celle du client (décision #4).
function ensureNotEnded(endsAt: Date, message: string) {
  if (endsAt.getTime() <= Date.now()) {
    throw new ConflictException(message);
  }
}

function openShiftWhere(companyId: string) {
  return {
    site: { companyId },
    status: 'published' as const,
    startsAt: { gt: new Date() },
    assignments: { none: { status: { not: 'cancelled' as const } } },
  };
}
