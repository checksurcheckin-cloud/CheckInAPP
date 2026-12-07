import { escapeHtml } from './account-emails';
import { CHECKIN_LOGO_SVG } from './brand-logo';
import type { LinkInfo } from './account.service';

// Page servie par l'API (GET /auth/set-password?token=…) : un employé n'a
// pas d'autre endroit où choisir son mot de passe — l'app mobile n'a pas de
// compte avant ça, et web-manager est réservé aux managers. Page autonome,
// sans dépendance, aux couleurs de la charte (BRAND.md).
const STYLE = `
*{box-sizing:border-box}
body{margin:0;background:#F4F5F7;color:#0B1220;font-family:Manrope,system-ui,sans-serif;font-weight:500;
  min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px}
.card{width:100%;max-width:420px;background:#fff;border:1px solid #E4E7EC;border-radius:16px;padding:32px 24px}
.logo svg{height:32px;width:auto;display:block;margin-bottom:24px}
h1{font-size:24px;line-height:32px;font-weight:700;letter-spacing:-.4px;margin:0 0 8px}
p{font-size:16px;line-height:24px;color:#475467;margin:0 0 16px}
strong{color:#0B1220;font-weight:600}
label{display:block;font-size:14px;line-height:20px;color:#475467;margin:16px 0 4px}
input{width:100%;height:48px;border:1px solid #E4E7EC;border-radius:8px;padding:0 12px;font:inherit;font-size:16px;color:#0B1220}
input:focus{outline:none;border:2px solid #067647;padding:0 11px}
button{width:100%;height:52px;margin-top:24px;border:0;border-radius:12px;background:#067647;color:#fff;font:inherit;font-size:16px;font-weight:600;cursor:pointer}
button:active{background:#05603A}
button:disabled{opacity:.4;cursor:default}
.hint{font-size:12px;line-height:16px;color:#667085;margin-top:4px}
.error{display:none;margin-top:16px;padding:12px;border-radius:8px;background:#FEF3F2;color:#B42318;font-size:14px;line-height:20px}
.done{display:none}
.ok{width:48px;height:48px;border-radius:999px;background:#ECFDF3;display:flex;align-items:center;justify-content:center;margin-bottom:16px}
`;

function page(body: string, script = ''): string {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>CheckIn — Mot de passe</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>${STYLE}</style></head>
<body><main class="card"><div class="logo">${CHECKIN_LOGO_SVG}</div>${body}</main>${script}</body></html>`;
}

export function renderInvalidLinkPage(): string {
  return page(`<h1>Ce lien n'est plus valable</h1>
<p>Il a expiré ou a déjà servi. Demandez un nouveau lien avec « Mot de passe oublié ? » sur l'écran de connexion de l'app CheckIn, ou demandez à votre manager de renvoyer l'invitation.</p>`);
}

export function renderSetPasswordPage(rawToken: string, info: Extract<LinkInfo, { valid: true }>, webUrl?: string): string {
  const invitation = info.type === 'invitation';
  const isManager = info.role !== 'employee';
  const heading = invitation ? `Bienvenue, ${escapeHtml(info.firstName)}` : 'Nouveau mot de passe';
  const intro = invitation
    ? `Choisissez le mot de passe de votre compte CheckIn chez <strong>${escapeHtml(info.companyName)}</strong>.`
    : `Choisissez un nouveau mot de passe pour <strong>${escapeHtml(info.email)}</strong>.`;
  const next = isManager && webUrl
    ? `Connectez-vous sur <a href="${escapeHtml(webUrl)}" style="color:#067647">l'espace manager</a> ou dans l'app CheckIn avec <strong>${escapeHtml(info.email)}</strong>.`
    : `Ouvrez l'app CheckIn sur votre téléphone et connectez-vous avec <strong>${escapeHtml(info.email)}</strong>.`;

  // Le jeton passe en JSON dans le script : `<` échappé pour qu'aucune
  // valeur ne puisse fermer la balise <script>.
  const tokenJson = JSON.stringify(rawToken).replace(/</g, '\\u003c');
  const script = `<script>
(function(){
  var form=document.getElementById('form'),err=document.getElementById('error'),btn=document.getElementById('submit');
  function fail(m){err.textContent=m;err.style.display='block';btn.disabled=false;btn.textContent='Enregistrer mon mot de passe';}
  form.addEventListener('submit',function(e){
    e.preventDefault();err.style.display='none';
    var p=document.getElementById('password').value,c=document.getElementById('confirm').value;
    if(p.length<8)return fail('Le mot de passe doit faire au moins 8 caractères.');
    if(p!==c)return fail('Les deux mots de passe ne sont pas identiques.');
    btn.disabled=true;btn.textContent='Enregistrement…';
    fetch('/auth/set-password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:${tokenJson},password:p})})
      .then(function(r){return r.json().catch(function(){return {};}).then(function(b){return {ok:r.ok,b:b};});})
      .then(function(res){
        if(!res.ok){var m=res.b&&res.b.message;return fail(Array.isArray(m)?m[0]:(m||'Impossible d\\'enregistrer le mot de passe.'));}
        document.getElementById('step-form').style.display='none';
        document.getElementById('step-done').style.display='block';
      })
      .catch(function(){fail('Pas de connexion. Vérifiez le réseau et réessayez.');});
  });
})();
</script>`;

  return page(
    `<div id="step-form">
<h1>${heading}</h1>
<p>${intro}</p>
<form id="form" novalidate>
<input type="email" autocomplete="username" value="${escapeHtml(info.email)}" hidden>
<label for="password">Mot de passe</label>
<input id="password" type="password" autocomplete="new-password" minlength="8" required>
<div class="hint">8 caractères minimum</div>
<label for="confirm">Confirmer le mot de passe</label>
<input id="confirm" type="password" autocomplete="new-password" minlength="8" required>
<div id="error" class="error" role="alert"></div>
<button id="submit" type="submit">Enregistrer mon mot de passe</button>
</form>
</div>
<div id="step-done" class="done">
<div class="ok"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#067647" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></div>
<h1>C'est fait</h1>
<p>${invitation ? 'Votre compte est activé.' : 'Votre mot de passe a été changé.'} ${next}</p>
</div>`,
    script,
  );
}
