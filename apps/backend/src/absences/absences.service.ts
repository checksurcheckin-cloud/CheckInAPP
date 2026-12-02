import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Absence } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { ShiftsService } from '../shifts/shifts.service';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { localDate } from '../dashboard/dashboard-time';
import { CreateAbsenceDto } from './dto/create-absence.dto';
import { UpdateAbsenceDto } from './dto/update-absence.dto';
import { ListAbsencesQueryDto } from './dto/list-absences-query.dto';
import {
  ABSENCE_LABELS,
  MANAGER_ONLY_TYPES,
  covers,
  dateKeyToUtc,
  periodLabel,
  shiftDateKey,
  utcToDateKey,
} from './absence-rules';

const DAY = 24 * 3_600_000;
const MAX_DAYS = 366;

const USER_SELECT = { select: { id: true, firstName: true, lastName: true, siteId: true } } as const;

// Absences des employés (décision #42) : maladie et accident encodés par un
// manager, congés demandés par l'employé puis validés. Une absence acceptée
// bloque l'assignation et le marché (ShiftsService.ensureNotAbsent) et rend
// « à couvrir » les shifts déjà planifiés sur la période.
@Injectable()
export class AbsencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly shifts: ShiftsService,
  ) {}

  // Manager/admin : toute l'entreprise (lecture libre, comme le planning) ;
  // employé : seulement les siennes.
  list(user: AuthenticatedUser, query: ListAbsencesQueryDto) {
    const isEmployee = user.role === 'employee';
    return this.prisma.absence.findMany({
      where: {
        companyId: user.companyId,
        ...(isEmployee ? { userId: user.userId } : query.userId ? { userId: query.userId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.to ? { startDate: { lte: dateKeyToUtc(query.to) } } : {}),
        ...(query.from ? { endDate: { gte: dateKeyToUtc(query.from) } } : {}),
      },
      include: { user: USER_SELECT },
      orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
    });
  }

  // Demande pour soi (employé, ou manager depuis l'app mobile sans userId —
  // même app que les employés, décision #31) : en attente de validation.
  // Manager/admin qui désigne un employé : encodée et acceptée tout de suite.
  async create(user: AuthenticatedUser, dto: CreateAbsenceDto) {
    const isEmployee = user.role === 'employee' || !dto.userId;
    const userId = isEmployee ? user.userId : dto.userId!;
    if (user.role === 'employee' && dto.userId && dto.userId !== user.userId) {
      throw new ForbiddenException('Vous ne pouvez demander une absence que pour vous-même');
    }
    if (isEmployee && MANAGER_ONLY_TYPES.includes(dto.type)) {
      throw new ForbiddenException('Une maladie ou un accident est encodé par votre manager');
    }
    const employee = await this.prisma.user.findFirst({ where: { id: userId, companyId: user.companyId } });
    if (!employee) throw new NotFoundException('Utilisateur introuvable');

    this.validatePeriod(dto.startDate, dto.endDate);
    if (isEmployee && dto.startDate < this.today()) {
      throw new BadRequestException('Une demande ne peut pas commencer dans le passé');
    }
    await this.ensureNoOverlap(userId, dto.startDate, dto.endDate);

    const absence = await this.prisma.absence.create({
      data: {
        companyId: user.companyId,
        userId,
        type: dto.type,
        status: isEmployee ? 'requested' : 'approved',
        startDate: dateKeyToUtc(dto.startDate),
        endDate: dateKeyToUtc(dto.endDate),
        note: dto.note?.trim() || null,
        requestedBy: user.userId,
        ...(isEmployee ? {} : { decidedBy: user.userId, decidedAt: new Date() }),
      },
      include: { user: USER_SELECT },
    });
    this.changed(user.companyId, userId);
    return absence;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateAbsenceDto) {
    const absence = await this.findOwned(user.companyId, id);
    if (absence.status === 'rejected' || absence.status === 'cancelled') {
      throw new BadRequestException('Cette absence est clôturée');
    }
    const startDate = dto.startDate ?? utcToDateKey(absence.startDate);
    const endDate = dto.endDate ?? utcToDateKey(absence.endDate);
    if (dto.startDate || dto.endDate) {
      this.validatePeriod(startDate, endDate);
      await this.ensureNoOverlap(absence.userId, startDate, endDate, id);
    }
    const updated = await this.prisma.absence.update({
      where: { id },
      data: {
        ...(dto.type ? { type: dto.type } : {}),
        startDate: dateKeyToUtc(startDate),
        endDate: dateKeyToUtc(endDate),
        ...(dto.note !== undefined ? { note: dto.note.trim() || null } : {}),
        ...(dto.certificateReceived !== undefined ? { certificateReceived: dto.certificateReceived } : {}),
      },
      include: { user: USER_SELECT },
    });
    this.changed(user.companyId, absence.userId);
    return updated;
  }

  async decide(user: AuthenticatedUser, id: string, approve: boolean) {
    const absence = await this.findOwned(user.companyId, id);
    if (absence.status !== 'requested') {
      throw new BadRequestException("Cette demande n'est plus en attente");
    }
    // Un manager qui demande un congé depuis l'app mobile ne se l'accorde
    // pas lui-même.
    if (absence.userId === user.userId) {
      throw new ForbiddenException('Votre propre demande doit être traitée par un autre manager ou un admin');
    }
    if (approve) await this.ensureNoOverlap(absence.userId, utcToDateKey(absence.startDate), utcToDateKey(absence.endDate), id);
    const updated = await this.prisma.absence.update({
      where: { id },
      data: { status: approve ? 'approved' : 'rejected', decidedBy: user.userId, decidedAt: new Date() },
      include: { user: USER_SELECT },
    });
    this.changed(user.companyId, absence.userId);
    await this.notifications.notifyAbsenceDecision(
      absence.userId,
      approve,
      ABSENCE_LABELS[absence.type],
      periodLabel(absence),
    );
    return updated;
  }

  // Employé : annule sa propre demande encore en attente (une absence déjà
  // acceptée se voit avec son manager). Manager : n'importe laquelle.
  async cancel(user: AuthenticatedUser, id: string) {
    const absence = await this.findOwned(user.companyId, id);
    if (user.role === 'employee') {
      if (absence.userId !== user.userId) throw new NotFoundException('Absence introuvable');
      if (absence.status !== 'requested') {
        throw new BadRequestException('Cette absence a déjà été acceptée : voyez avec votre manager');
      }
    } else if (absence.status !== 'requested' && absence.status !== 'approved') {
      throw new BadRequestException('Cette absence est déjà clôturée');
    }
    const updated = await this.prisma.absence.update({
      where: { id },
      data: { status: 'cancelled' },
      include: { user: USER_SELECT },
    });
    this.changed(user.companyId, absence.userId);
    return updated;
  }

  // Shifts à venir de l'employé pendant l'absence : à couvrir par quelqu'un
  // d'autre (le manager décide, décision #42).
  async affectedShifts(companyId: string, id: string) {
    const absence = await this.findOwned(companyId, id);
    return this.shiftsDuring(companyId, absence);
  }

  // « Tout remettre sur le Shift market » : chaque shift à couvrir perd son
  // titulaire ; publié, il redevient un créneau libre du marché (même
  // public qu'avant), brouillon, il reste un brouillon sans titulaire.
  async releaseShifts(companyId: string, id: string) {
    const absence = await this.findOwned(companyId, id);
    if (absence.status !== 'approved') {
      throw new BadRequestException("Seule une absence acceptée libère les shifts");
    }
    const shifts = await this.shiftsDuring(companyId, absence);
    const failed: { shiftId: string; reason: string }[] = [];
    let released = 0;
    for (const shift of shifts) {
      try {
        await this.shifts.unassign(companyId, shift.id, { keepOnMarket: true });
        released++;
      } catch (err) {
        failed.push({ shiftId: shift.id, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    return { released, failed };
  }

  private async shiftsDuring(companyId: string, absence: Absence) {
    const assignments = await this.prisma.shiftAssignment.findMany({
      where: {
        userId: absence.userId,
        status: { not: 'cancelled' },
        shift: {
          site: { companyId },
          status: { not: 'cancelled' },
          endsAt: { gt: new Date() },
          startsAt: { gte: new Date(absence.startDate.getTime() - DAY), lt: new Date(absence.endDate.getTime() + 2 * DAY) },
        },
      },
      select: {
        shift: {
          select: {
            id: true,
            siteId: true,
            startsAt: true,
            endsAt: true,
            status: true,
            roleNeeded: true,
            site: { select: { name: true, timezone: true } },
          },
        },
      },
      orderBy: { shift: { startsAt: 'asc' } },
    });
    return assignments
      .map((a) => a.shift)
      .filter((s) => covers(absence, shiftDateKey(s.startsAt, s.site.timezone)))
      .map(({ site, ...s }) => ({ ...s, siteName: site.name }));
  }

  private async findOwned(companyId: string, id: string) {
    const absence = await this.prisma.absence.findFirst({ where: { id, companyId } });
    if (!absence) throw new NotFoundException('Absence introuvable');
    return absence;
  }

  private validatePeriod(startDate: string, endDate: string) {
    const start = dateKeyToUtc(startDate);
    const end = dateKeyToUtc(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Date invalide (YYYY-MM-DD)');
    }
    if (end < start) throw new BadRequestException('La fin précède le début');
    if ((end.getTime() - start.getTime()) / DAY + 1 > MAX_DAYS) {
      throw new BadRequestException(`Période trop longue (${MAX_DAYS} jours maximum)`);
    }
  }

  // Deux absences en cours (demandée ou acceptée) ne se chevauchent pas.
  private async ensureNoOverlap(userId: string, startDate: string, endDate: string, excludeId?: string) {
    const clash = await this.prisma.absence.findFirst({
      where: {
        userId,
        status: { in: ['requested', 'approved'] },
        startDate: { lte: dateKeyToUtc(endDate) },
        endDate: { gte: dateKeyToUtc(startDate) },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (clash) {
      throw new ConflictException(
        `Une absence (${ABSENCE_LABELS[clash.type].toLowerCase()}, ${periodLabel(clash)}) couvre déjà une partie de cette période`,
      );
    }
  }

  private today() {
    return localDate(new Date(), 'Europe/Brussels');
  }

  // Le planning (bandes d'absence, shifts à couvrir), l'Accueil et l'écran
  // de l'employé se rechargent.
  private changed(companyId: string, _userId: string) {
    this.realtime.emitToCompany(companyId, 'absences:changed');
  }
}
