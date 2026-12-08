import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { AccountService } from '../account/account.service';
import { AuthenticatedPlatformAdmin } from './platform-jwt';
import { CreateCompanyDto } from './dto/platform.dto';

// Création d'une entreprise cliente par l'équipe CheckInApp, depuis la
// console (en attendant l'inscription en ligne) : l'entreprise, son
// abonnement, et son premier admin en compte « invité » — il choisit son mot
// de passe par le lien d'invitation, l'équipe ne le connaît jamais.
@Injectable()
export class PlatformCompaniesService {
  private readonly logger = new Logger(PlatformCompaniesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly account: AccountService,
  ) {}

  async createCompany(admin: AuthenticatedPlatformAdmin, dto: CreateCompanyDto) {
    const email = dto.adminEmail.trim().toLowerCase();
    // Vérifié avant de créer quoi que ce soit (l'email est unique sur toute
    // la plateforme), pour ne pas laisser une entreprise sans admin.
    const taken = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException('Un compte existe déjà avec cet email');
    }

    const company = await this.prisma.$transaction(async (tx) => {
      const created = await tx.company.create({ data: { name: dto.companyName.trim() }, select: { id: true, name: true } });
      await tx.subscription.create({
        data: {
          companyId: created.id,
          plan: dto.plan ?? 'trial',
          status: dto.status ?? 'trialing',
          seats: dto.seats ?? null,
          trialEndsAt: dto.trialEndsAt ? new Date(dto.trialEndsAt) : null,
          notes: dto.notes?.trim() || null,
        },
      });
      return created;
    });

    // Même chemin qu'une invitation depuis web-manager (PIN tablette compris).
    // Si elle échoue (email pris entre-temps), l'entreprise vide est retirée.
    let invited: { id: string };
    try {
      invited = await this.users.invite(
        company.id,
        { email, firstName: dto.adminFirstName.trim(), lastName: dto.adminLastName.trim(), role: 'admin' },
        'admin',
      );
    } catch (err) {
      await this.prisma.$transaction([
        this.prisma.subscription.deleteMany({ where: { companyId: company.id } }),
        this.prisma.company.delete({ where: { id: company.id } }),
      ]);
      throw err;
    }

    // Email d'invitation si le service d'emails marche ; sinon un lien à
    // transmettre soi-même (le demander remplace le lien de l'email raté).
    const { emailSent } = await this.account.sendInvitation(company.id, invited.id);
    const manual = emailSent ? null : await this.account.getInvitationLink(company.id, invited.id);

    await this.prisma.platformAuditLog.create({
      data: {
        adminId: admin.id,
        action: 'company.create',
        targetType: 'company',
        targetId: company.id,
        payload: { name: company.name, adminEmail: email, plan: dto.plan ?? 'trial', invitationEmailSent: emailSent },
      },
    });
    this.logger.log(`Entreprise créée depuis la console : ${company.id}`);

    return {
      company,
      adminEmail: email,
      invitationEmailSent: emailSent,
      invitationLink: manual?.link ?? null,
      invitationExpiresAt: manual?.expiresAt ?? null,
    };
  }

  // Nouveau lien d'invitation pour un admin de l'entreprise qui n'a pas
  // encore choisi son mot de passe (lien de la création perdu ou expiré).
  // Aucun email envoyé ; l'ancien lien ne marche plus. Jamais pour un compte
  // actif : l'équipe ne doit pas pouvoir prendre la main sur un compte client
  // (pas d'impersonation, décision #41) — un admin actif passe par « Mot de
  // passe oublié ».
  async regenerateAdminInvitation(admin: AuthenticatedPlatformAdmin, companyId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, companyId, role: 'admin' },
      select: { id: true, email: true, status: true },
    });
    if (!user) throw new NotFoundException('Admin introuvable dans cette entreprise');
    if (user.status !== 'invited') {
      throw new ConflictException(
        'Ce compte a déjà choisi son mot de passe : il passe par « Mot de passe oublié » sur la page de connexion',
      );
    }

    const { link, expiresAt } = await this.account.getInvitationLink(companyId, user.id);
    // Le lien lui-même n'est jamais journalisé.
    await this.prisma.platformAuditLog.create({
      data: {
        adminId: admin.id,
        action: 'company.admin_invitation_link',
        targetType: 'company',
        targetId: companyId,
        payload: { adminUserId: user.id, adminEmail: user.email },
      },
    });
    return { email: user.email, link, expiresAt };
  }
}
