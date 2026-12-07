import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import type { AccountTokenType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { MailService, publicApiUrl } from './mail.service';
import { invitationEmail, passwordResetEmail } from './account-emails';

const SALT_ROUNDS = 12;
export const INVITATION_VALID_DAYS = 7;
export const RESET_VALID_MINUTES = 60;
// Une demande « mot de passe oublié » par adresse et par minute : évite de
// pouvoir bombarder quelqu'un d'emails depuis l'écran de connexion.
const FORGOT_COOLDOWN_MS = 60_000;

export type LinkInfo =
  | { valid: true; type: AccountTokenType; firstName: string; email: string; companyName: string; role: string }
  | { valid: false };

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

// Invitations et mots de passe oubliés : un lien à usage unique par email,
// dont seule l'empreinte est en base. Pas de session ouverte par le lien :
// une fois le mot de passe choisi, l'utilisateur se connecte normalement.
@Injectable()
export class AccountService {
  private readonly lastForgotRequest = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // Un nouveau lien remplace les précédents du même type encore inutilisés :
  // seul le dernier email reçu fonctionne.
  private async issueToken(userId: string, type: AccountTokenType, validMs: number): Promise<string> {
    const rawToken = randomBytes(32).toString('base64url');
    await this.prisma.$transaction([
      this.prisma.accountToken.deleteMany({ where: { userId, type, usedAt: null } }),
      this.prisma.accountToken.create({
        data: { userId, type, tokenHash: hashToken(rawToken), expiresAt: new Date(Date.now() + validMs) },
      }),
    ]);
    return rawToken;
  }

  private link(rawToken: string): string {
    return `${publicApiUrl()}/auth/set-password?token=${encodeURIComponent(rawToken)}`;
  }

  // Nouveau lien d'invitation pour un compte encore « invité » (remplace les
  // précédents). `companyId` rescope la recherche (règle #1).
  private async createInvitationLink(companyId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, companyId },
      select: { id: true, email: true, firstName: true, status: true, company: { select: { name: true } } },
    });
    if (!user) throw new NotFoundException('Utilisateur introuvable');
    if (user.status !== 'invited') {
      throw new ConflictException('Ce compte a déjà accepté son invitation');
    }
    const validMs = INVITATION_VALID_DAYS * 24 * 60 * 60 * 1000;
    const rawToken = await this.issueToken(user.id, 'invitation', validMs);
    return { user, link: this.link(rawToken), expiresAt: new Date(Date.now() + validMs) };
  }

  // Envoie (ou renvoie) l'email d'invitation. Renvoie si l'email est parti.
  async sendInvitation(companyId: string, userId: string): Promise<{ emailSent: boolean }> {
    const { user, link } = await this.createInvitationLink(companyId, userId);
    const emailSent = await this.mail.send(
      invitationEmail({
        to: user.email,
        firstName: user.firstName,
        companyName: user.company.name,
        link,
        validDays: INVITATION_VALID_DAYS,
      }),
    );
    return { emailSent };
  }

  // Lien d'invitation remis au manager, qui le transmet lui-même (WhatsApp,
  // SMS…) — pour démarrer sans service d'emails, ou si l'email n'arrive pas.
  // Aucun email n'est envoyé ; le lien envoyé avant ne marche plus.
  async getInvitationLink(companyId: string, userId: string): Promise<{ link: string; expiresAt: string }> {
    const { link, expiresAt } = await this.createInvitationLink(companyId, userId);
    return { link, expiresAt: expiresAt.toISOString() };
  }

  // Toujours la même réponse, que l'adresse existe ou non (ne pas révéler
  // qui a un compte). Un compte encore invité reçoit à nouveau son
  // invitation : c'est ce qu'il lui faut pour entrer. Un compte désactivé
  // ne reçoit rien.
  async requestPasswordReset(email: string): Promise<void> {
    const key = email.trim().toLowerCase();
    const now = Date.now();
    const last = this.lastForgotRequest.get(key);
    if (last && now - last < FORGOT_COOLDOWN_MS) return;
    this.lastForgotRequest.set(key, now);

    const user = await this.prisma.user.findFirst({
      where: { email: { equals: email.trim(), mode: 'insensitive' } },
      select: { id: true, companyId: true, email: true, firstName: true, status: true },
    });
    if (!user) return;
    if (user.status === 'invited') {
      await this.sendInvitation(user.companyId, user.id);
      return;
    }
    if (user.status !== 'active') return;
    const rawToken = await this.issueToken(user.id, 'password_reset', RESET_VALID_MINUTES * 60 * 1000);
    await this.mail.send(
      passwordResetEmail({
        to: user.email,
        firstName: user.firstName,
        link: this.link(rawToken),
        validMinutes: RESET_VALID_MINUTES,
      }),
    );
  }

  private findUsableToken(rawToken: string) {
    return this.prisma.accountToken.findFirst({
      where: { tokenHash: hashToken(rawToken), usedAt: null, expiresAt: { gt: new Date() } },
      include: {
        user: {
          select: { id: true, email: true, firstName: true, role: true, status: true, company: { select: { name: true } } },
        },
      },
    });
  }

  // Pour la page du lien : à qui il s'adresse, ou qu'il n'est plus valable.
  async inspect(rawToken: string | undefined): Promise<LinkInfo> {
    if (!rawToken) return { valid: false };
    const token = await this.findUsableToken(rawToken);
    if (!token || token.user.status === 'disabled') return { valid: false };
    return {
      valid: true,
      type: token.type,
      firstName: token.user.firstName,
      email: token.user.email,
      companyName: token.user.company.name,
      role: token.user.role,
    };
  }

  // Choisit le mot de passe. Une invitation active le compte. Le lien est
  // consommé, et tous les autres liens en cours de ce compte sont effacés.
  async setPassword(rawToken: string, password: string): Promise<{ email: string; role: string }> {
    const token = await this.findUsableToken(rawToken);
    if (!token || token.user.status === 'disabled') {
      throw new BadRequestException("Ce lien n'est plus valable. Demandez-en un nouveau.");
    }
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    // Consommation atomique : si deux envois arrivent en même temps, un seul
    // trouve le jeton encore inutilisé.
    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.accountToken.updateMany({
        where: { id: token.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (consumed.count === 0) {
        throw new BadRequestException("Ce lien n'est plus valable. Demandez-en un nouveau.");
      }
      await tx.user.update({
        where: { id: token.user.id },
        data: {
          passwordHash,
          // Nouveau mot de passe = toutes les sessions ouvertes avec l'ancien
          // sont coupées (appareil volé, session usurpée).
          sessionsRevokedAt: new Date(),
          ...(token.type === 'invitation' && token.user.status === 'invited' ? { status: 'active' } : {}),
        },
      });
      await tx.accountToken.deleteMany({ where: { userId: token.user.id, usedAt: null } });
    });
    this.realtime.disconnectUser(token.user.id);
    return { email: token.user.email, role: token.user.role };
  }
}
