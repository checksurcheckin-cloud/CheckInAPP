import type { OutgoingMail } from './mail.service';

// Couleurs de la charte (apps/checkin-mobile/docs/BRAND.md). Un email ne lit
// pas les tokens des apps : les valeurs sont recopiées ici.
const BRAND = {
  primary: '#067647',
  onPrimary: '#FFFFFF',
  text: '#0B1220',
  textSecondary: '#475467',
  surface: '#F4F5F7',
  border: '#E4E7EC',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout(opts: { heading: string; paragraphs: string[]; button: string; link: string; footer: string }): string {
  const p = (t: string) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:${BRAND.text}">${t}</p>`;
  return `<!DOCTYPE html><html lang="fr"><body style="margin:0;padding:0;background:${BRAND.surface};font-family:Manrope,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.surface};padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border:1px solid ${BRAND.border};border-radius:12px;padding:32px">
<tr><td>
<p style="margin:0 0 24px;font-size:22px;font-weight:800;color:${BRAND.text};letter-spacing:-0.4px">check<span style="color:${BRAND.primary}">in</span></p>
<h1 style="margin:0 0 16px;font-size:24px;line-height:32px;font-weight:700;color:${BRAND.text}">${opts.heading}</h1>
${opts.paragraphs.map(p).join('\n')}
<p style="margin:24px 0"><a href="${escapeHtml(opts.link)}" style="display:inline-block;background:${BRAND.primary};color:${BRAND.onPrimary};text-decoration:none;font-weight:600;font-size:16px;padding:14px 24px;border-radius:12px">${opts.button}</a></p>
<p style="margin:0;font-size:13px;line-height:20px;color:${BRAND.textSecondary}">${opts.footer}<br>Si le bouton ne marche pas, copiez ce lien : <span style="word-break:break-all">${escapeHtml(opts.link)}</span></p>
</td></tr></table>
</td></tr></table></body></html>`;
}

export function invitationEmail(opts: {
  to: string;
  firstName: string;
  companyName: string;
  link: string;
  validDays: number;
}): OutgoingMail {
  const company = escapeHtml(opts.companyName);
  return {
    to: opts.to,
    subject: `${opts.companyName} vous invite sur CheckIn`,
    text: [
      `Bonjour ${opts.firstName},`,
      '',
      `${opts.companyName} vous invite sur CheckIn : votre planning, vos disponibilités, le pointage et l'échange de shifts.`,
      '',
      `Choisissez votre mot de passe : ${opts.link}`,
      '',
      `Ce lien est valable ${opts.validDays} jours. Ensuite, connectez-vous dans l'app CheckIn avec l'adresse ${opts.to}.`,
    ].join('\n'),
    html: layout({
      heading: `Bienvenue chez ${company}`,
      paragraphs: [
        `Bonjour ${escapeHtml(opts.firstName)},`,
        `${company} vous invite sur CheckIn : votre planning, vos disponibilités, le pointage et l'échange de shifts.`,
        `Choisissez votre mot de passe, puis connectez-vous dans l'app CheckIn avec l'adresse <strong>${escapeHtml(opts.to)}</strong>.`,
      ],
      button: 'Choisir mon mot de passe',
      link: opts.link,
      footer: `Ce lien est valable ${opts.validDays} jours.`,
    }),
  };
}

export function passwordResetEmail(opts: { to: string; firstName: string; link: string; validMinutes: number }): OutgoingMail {
  return {
    to: opts.to,
    subject: 'Réinitialiser votre mot de passe CheckIn',
    text: [
      `Bonjour ${opts.firstName},`,
      '',
      `Choisissez un nouveau mot de passe : ${opts.link}`,
      '',
      `Ce lien est valable ${opts.validMinutes} minutes. Si vous n'avez rien demandé, ignorez cet email : votre mot de passe ne change pas.`,
    ].join('\n'),
    html: layout({
      heading: 'Nouveau mot de passe',
      paragraphs: [
        `Bonjour ${escapeHtml(opts.firstName)},`,
        'Vous avez demandé à réinitialiser votre mot de passe CheckIn.',
      ],
      button: 'Choisir un nouveau mot de passe',
      link: opts.link,
      footer: `Ce lien est valable ${opts.validMinutes} minutes. Si vous n'avez rien demandé, ignorez cet email : votre mot de passe ne change pas.`,
    }),
  };
}

export { escapeHtml };
