import { Injectable, Logger } from '@nestjs/common';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

function isLocalDevelopment(): boolean {
  const onRailway = Boolean(
    process.env.RAILWAY_ENVIRONMENT_ID ?? process.env.RAILWAY_ENVIRONMENT_NAME ?? process.env.RAILWAY_ENVIRONMENT,
  );
  return !onRailway && process.env.NODE_ENV !== 'production';
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

// Adresse publique de l'API (liens des emails). Sur Railway, le domaine
// public est fourni par la plateforme ; PUBLIC_API_URL le remplace s'il est
// posé (domaine personnalisé).
export function publicApiUrl(): string {
  const explicit = process.env.PUBLIC_API_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

// Envoi d'emails via l'API HTTP de Resend (pas de dépendance npm). Ne lève
// jamais d'exception : un email raté ne doit pas faire échouer l'action qui
// l'a déclenché (l'invitation reste créée, on peut la renvoyer).
// Sans RESEND_API_KEY, rien n'est envoyé ; en local seulement, le texte de
// l'email (lien compris) est écrit dans les logs.
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  get isConfigured(): boolean {
    return Boolean(process.env.RESEND_API_KEY);
  }

  async send(mail: OutgoingMail): Promise<boolean> {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      this.logger.warn(`RESEND_API_KEY absent : email « ${mail.subject} » non envoyé`);
      // Le texte contient le lien (qui donne accès au compte) : jamais dans
      // les logs d'un serveur déployé, seulement en local.
      if (isLocalDevelopment()) this.logger.log(`\n${mail.text}`);
      return false;
    }
    try {
      const response = await fetch(RESEND_ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: process.env.MAIL_FROM ?? 'CheckIn <onboarding@resend.dev>',
          to: [mail.to],
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
        }),
      });
      if (!response.ok) {
        // Pas l'adresse du destinataire dans les logs (donnée personnelle).
        this.logger.error(`Resend a refusé l'email « ${mail.subject} » (${response.status}) : ${await response.text()}`);
        return false;
      }
      return true;
    } catch (err) {
      this.logger.error(`Envoi de l'email « ${mail.subject} » impossible : ${err instanceof Error ? err.message : err}`);
      return false;
    }
  }
}
