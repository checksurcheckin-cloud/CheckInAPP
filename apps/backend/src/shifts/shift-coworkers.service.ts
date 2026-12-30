import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { covers, dateKeyToUtc, shiftDateKey } from '../absences/absence-rules';
import { FindCoworkersQueryDto } from './dto/find-coworkers-query.dto';

// Même forme que MyCoworkers dans packages/shared-types.
export interface MyCoworkers {
  enabled: boolean;
  shifts: {
    shiftId: string;
    coworkers: {
      userId: string;
      firstName: string;
      lastName: string;
      roleNeeded: string | null;
      startsAt: string;
      endsAt: string;
    }[];
  }[];
}

const DAY = 24 * 3_600_000;
const MAX_RANGE = 62 * DAY;

// « Avec qui je travaille ? » (décision #59) : pour chaque shift publié de
// l'appelant, les collègues du même magasin dont le shift publié chevauche le
// sien. Volontairement étroit : nom, rôle et horaire, jamais un shift qui ne
// croise pas les siens ni la raison d'une absence. Même réponse pour tous les
// rôles (l'app mobile est identique pour un manager, décision #31).
@Injectable()
export class ShiftCoworkersService {
  constructor(private readonly prisma: PrismaService) {}

  async findMine(user: AuthenticatedUser, query: FindCoworkersQueryDto): Promise<MyCoworkers> {
    const from = new Date(query.from);
    const to = new Date(query.to);
    if (to < from || to.getTime() - from.getTime() > MAX_RANGE) {
      throw new BadRequestException('Période invalide (62 jours maximum)');
    }

    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: user.companyId },
      select: { coworkersVisible: true },
    });
    if (!company.coworkersVisible) return { enabled: false, shifts: [] };

    const mine = await this.prisma.shift.findMany({
      where: {
        site: { companyId: user.companyId },
        status: 'published',
        startsAt: { gte: from, lte: to },
        assignments: { some: { userId: user.userId, status: { not: 'cancelled' } } },
      },
      select: { id: true, siteId: true, startsAt: true, endsAt: true },
    });
    if (mine.length === 0) return { enabled: true, shifts: [] };

    const firstStart = new Date(Math.min(...mine.map((s) => s.startsAt.getTime())));
    const lastEnd = new Date(Math.max(...mine.map((s) => s.endsAt.getTime())));
    const others = await this.prisma.shift.findMany({
      where: {
        site: { companyId: user.companyId },
        siteId: { in: [...new Set(mine.map((s) => s.siteId))] },
        status: 'published',
        startsAt: { lt: lastEnd },
        endsAt: { gt: firstStart },
      },
      select: {
        siteId: true,
        startsAt: true,
        endsAt: true,
        roleNeeded: true,
        site: { select: { timezone: true } },
        assignments: {
          where: {
            userId: { not: user.userId },
            status: { not: 'cancelled' },
            user: { status: { not: 'disabled' } },
          },
          select: { user: { select: { id: true, firstName: true, lastName: true } } },
        },
      },
      orderBy: { startsAt: 'asc' },
    });

    // Un collègue absent (absence acceptée) disparaît simplement de la liste.
    const userIds = [...new Set(others.flatMap((s) => s.assignments.map((a) => a.user.id)))];
    const absences =
      userIds.length === 0
        ? []
        : await this.prisma.absence.findMany({
            where: {
              companyId: user.companyId,
              userId: { in: userIds },
              status: 'approved',
              // Un jour de marge : le jour local peut différer du jour UTC, et
              // un shift de nuit commence la veille.
              startDate: { lte: new Date(lastEnd.getTime() + DAY) },
              endDate: { gte: new Date(dateKeyToUtc(firstStart.toISOString().slice(0, 10)).getTime() - 2 * DAY) },
            },
            select: { userId: true, startDate: true, endDate: true },
          });
    const isAbsent = (userId: string, startsAt: Date, timezone: string | null) => {
      const day = shiftDateKey(startsAt, timezone);
      return absences.some((a) => a.userId === userId && covers(a, day));
    };

    return {
      enabled: true,
      shifts: mine.map((shift) => ({
        shiftId: shift.id,
        coworkers: others
          .filter((o) => o.siteId === shift.siteId && o.startsAt < shift.endsAt && o.endsAt > shift.startsAt)
          .flatMap((o) =>
            o.assignments
              .filter((a) => !isAbsent(a.user.id, o.startsAt, o.site.timezone))
              .map((a) => ({
                userId: a.user.id,
                firstName: a.user.firstName,
                lastName: a.user.lastName,
                roleNeeded: o.roleNeeded,
                startsAt: o.startsAt.toISOString(),
                endsAt: o.endsAt.toISOString(),
              })),
          ),
      })),
    };
  }
}
