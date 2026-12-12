'use strict';
/** Ami invisible : modèles d'e-mails (HTML simple et lisible sur téléphone + version texte). */
const { fmtMoney, fmtDate, budgetText, principle } = require('../public/js/ami-shared.js');

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const full = (p) => `${p.prenom} ${p.nom}`.trim();

function layout(ev, inner) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f3f1fb;font-family:Arial,Helvetica,sans-serif;color:#1d1a45">
<div style="max-width:560px;margin:0 auto;padding:20px 14px">
<div style="background:#1d1a45;border-radius:16px 16px 0 0;padding:18px 20px;color:#fff">
<div style="font-size:13px;opacity:.75">OneFOO · Ami invisible</div>
<div style="font-size:20px;font-weight:bold;margin-top:4px">🎁 ${esc(ev.name)}</div>
${ev.company ? `<div style="font-size:14px;opacity:.85">${esc(ev.company)}</div>` : ''}
</div>
<div style="background:#fff;border-radius:0 0 16px 16px;padding:20px;font-size:15px;line-height:1.5">${inner}</div>
<p style="font-size:12px;color:#7a76a8;text-align:center;margin-top:14px">Vous recevez cet e-mail car ${esc(ev.organizer.name)} vous a inscrit(e) à cet Ami invisible sur OneFOO.</p>
</div></body></html>`;
}
/** Bouton + le lien écrit en clair (certaines messageries bloquent les boutons). */
const button = (href, label) =>
  `<p style="text-align:center;margin:22px 0 8px"><a href="${esc(href)}" style="background:#ff4f8b;color:#fff;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:12px;display:inline-block">${esc(label)}</a></p>` +
  `<p style="text-align:center;margin:0 0 20px;font-size:12.5px;color:#7a76a8;word-break:break-all">Le bouton ne s’ouvre pas ? Copiez ce lien :<br><a href="${esc(href)}" style="color:#5b4fd6">${esc(href)}</a></p>`;
const codeBox = (code) =>
  `<p style="text-align:center;margin:18px 0"><span style="display:inline-block;font-size:32px;letter-spacing:8px;font-weight:bold;background:#f3f1fb;border-radius:12px;padding:10px 18px;color:#1d1a45">${esc(code)}</span></p>`;
const quote = (t) => `<blockquote style="margin:14px 0;padding:12px 14px;background:#fff6e6;border-left:4px solid #ffb648;border-radius:8px;white-space:pre-wrap">${esc(t)}</blockquote>`;
const steps = (ev) =>
  `<ol style="padding-left:20px;margin:10px 0">${principle(ev).map((s) => `<li style="margin:6px 0">${s.icon} <b>${esc(s.title)}</b> : ${esc(s.text)}</li>`).join('')}</ol>`;
const infoBox = (ev) =>
  `<p style="background:#f3f1fb;border-radius:10px;padding:10px 12px">🗓️ Jour J : <b>${esc(fmtDate(ev.dateJ))}</b><br>💰 Budget : <b>${esc(budgetText(ev))}</b><br>👤 Organisé par ${esc(ev.organizer.name)}</p>`;
const stepsText = (ev) => principle(ev).map((s, i) => `${i + 1}. ${s.title} : ${s.text}`).join('\n');

/** Code de connexion (organisateur ou participant qui change d'appareil). */
function codeMail(ev, to, name, code, link) {
  return {
    to,
    name,
    subject: `Votre code OneFOO : ${code}`,
    html: layout(ev, `<p>Bonjour ${esc(name)},</p><p>Voici votre code pour accéder à l’Ami invisible « ${esc(ev.name)} » :</p>${codeBox(code)}${button(link, 'Ouvrir mon espace')}<p style="font-size:13px;color:#7a76a8">Ce code est valable 30 minutes. Si vous n’avez rien demandé, ignorez cet e-mail.</p>`),
    text: `Bonjour ${name},\n\nVotre code pour l'Ami invisible « ${ev.name} » : ${code}\n(valable 30 minutes)\n\n${link}`,
  };
}

/** Invitation : confirmer sa participation avec le code. */
function inviteMail(ev, p, code, link) {
  const info = infoBox(ev);
  return {
    to: p.email,
    name: full(p),
    subject: `🎁 ${ev.name} : confirmez votre participation`,
    html: layout(
      ev,
      `<p>Bonjour ${esc(p.prenom)},</p>${quote(ev.message)}${info}<p><b>Comment ça marche ?</b></p>${steps(ev)}<p>Pour participer, confirmez que c’est bien vous avec ce code :</p>${codeBox(code)}${button(link, 'Confirmer ma participation')}<p style="font-size:13px;color:#7a76a8">Le code est valable 14 jours. Si vous ne souhaitez pas participer, ignorez simplement cet e-mail.</p>`
    ),
    text: `Bonjour ${p.prenom},\n\n${ev.message}\n\nJour J : ${fmtDate(ev.dateJ)}\nBudget : ${budgetText(ev)}\nOrganisé par ${ev.organizer.name}\n\nComment ça marche ?\n${stepsText(ev)}\n\nVotre code de confirmation : ${code}\nConfirmez ici : ${link}`,
  };
}

/** Inscription confirmée : le lien personnel vers son espace, à garder. */
function welcomeMail(ev, p, link) {
  const next = [
    '📝 Notez vos envies (et ce que vous n’aimez pas) dans votre espace : elles guideront la personne qui va vous gâter.',
    '🎲 Le tirage au sort aura lieu quand tout le monde sera inscrit : vous recevrez alors par e-mail le nom du collègue à gâter.',
    ev.quiz !== false ? '🕵️ Ensuite, menez l’enquête avec les questions du Génie en herbe pour démasquer votre ami invisible !' : null,
  ].filter(Boolean);
  return {
    to: p.email,
    name: full(p),
    subject: `✅ Inscription confirmée : ${ev.name}`,
    html: layout(
      ev,
      `<p>Bonjour ${esc(p.prenom)},</p><p>C’est noté : votre participation à « ${esc(ev.name)} » est <b>confirmée</b> 🎉</p>${infoBox(ev)}<p><b>Et maintenant ?</b></p><ul style="padding-left:20px;margin:10px 0">${next.map((t) => `<li style="margin:6px 0">${esc(t)}</li>`).join('')}</ul><p><b>Gardez cet e-mail :</b> ce lien vous ramène à tout moment à votre espace personnel.</p>${button(link, 'Ouvrir mon espace')}`
    ),
    text: `Bonjour ${p.prenom},\n\nVotre participation à « ${ev.name} » est confirmée.\n\nJour J : ${fmtDate(ev.dateJ)}\nBudget : ${budgetText(ev)}\nOrganisé par ${ev.organizer.name}\n\nEt maintenant ?\n${next.map((t) => '- ' + t).join('\n')}\n\nVotre espace personnel (gardez ce lien) : ${link}`,
  };
}

/** Résultat du tirage, envoyé à chaque participant (personne d'autre ne le reçoit). */
function drawMail(ev, giver, protege, link) {
  const wishes = protege.wishes ? `<p><b>Ses envies :</b></p>${quote(protege.wishes)}` : '<p>Il ou elle n’a pas encore noté ses envies : surveillez votre espace, elles peuvent arriver.</p>';
  const dislikes = protege.dislikes ? `<p><b>À éviter :</b> ${esc(protege.dislikes)}</p>` : '';
  return {
    to: giver.email,
    name: full(giver),
    subject: `🎁 Tirage effectué : découvrez qui vous allez gâter`,
    html: layout(
      ev,
      `<p>Bonjour ${esc(giver.prenom)},</p><p>Le tirage au sort a eu lieu. Vous êtes l’ami invisible de :</p><p style="text-align:center;font-size:24px;font-weight:bold;margin:16px 0">${esc(full(protege))}${protege.service ? `<br><span style="font-size:14px;font-weight:normal;color:#7a76a8">${esc(protege.service)}</span>` : ''}</p>${wishes}${dislikes}<p>🤫 <b>Gardez le secret !</b> Envoyez-lui de petits mots anonymes depuis votre espace, et préparez votre cadeau (budget ${esc(budgetText(ev))}) pour le ${esc(fmtDate(ev.dateJ))}.</p>${ev.quiz !== false ? '<p>🕵️ De son côté, quelqu’un vous gâte aussi : répondez aux questions du Génie en herbe pour débloquer des indices et le démasquer !</p>' : ''}${button(link, 'Ouvrir mon espace')}`
    ),
    text: `Bonjour ${giver.prenom},\n\nLe tirage au sort a eu lieu. Vous êtes l'ami invisible de : ${full(protege)}\n${protege.wishes ? `\nSes envies : ${protege.wishes}\n` : ''}${protege.dislikes ? `À éviter : ${protege.dislikes}\n` : ''}\nGardez le secret ! Budget : ${budgetText(ev)}. Jour J : ${fmtDate(ev.dateJ)}.\n\nVotre espace : ${link}`,
  };
}

/** Petit mot anonyme (de l'ami invisible) ou réponse (du protégé). */
function chatMail(ev, to, fromGiver, text, link) {
  const subject = fromGiver ? '💌 Votre ami invisible vous a écrit' : '💌 Votre protégé(e) vous a répondu';
  const intro = fromGiver ? 'Votre ami invisible vous a laissé un petit mot :' : `${to.protegeName || 'Votre protégé(e)'} vous a répondu, sans savoir que c’est vous :`;
  return {
    to: to.email,
    name: full(to),
    subject,
    html: layout(ev, `<p>Bonjour ${esc(to.prenom)},</p><p>${esc(intro)}</p>${quote(text)}${button(link, fromGiver ? 'Mener l’enquête' : 'Lui répondre')}`),
    text: `Bonjour ${to.prenom},\n\n${intro}\n\n« ${text} »\n\n${link}`,
  };
}

/** Le protégé a trouvé qui le gâtait. */
function foundMail(ev, giver, receiver, link) {
  return {
    to: giver.email,
    name: full(giver),
    subject: `🕵️ ${receiver.prenom} vous a démasqué(e) !`,
    html: layout(ev, `<p>Bonjour ${esc(giver.prenom)},</p><p>${esc(full(receiver))} a deviné que vous étiez son ami invisible. Bien joué à lui ou elle… mais le cadeau garde tout son mystère jusqu’au jour J !</p>${button(link, 'Ouvrir mon espace')}`),
    text: `Bonjour ${giver.prenom},\n\n${full(receiver)} a deviné que vous étiez son ami invisible !\n\n${link}`,
  };
}

/** Jour J : révélation. */
function revealMail(ev, p, giver, ranking, link) {
  const top = ranking
    .slice(0, 3)
    .map((r, i) => `${['🥇', '🥈', '🥉'][i]} ${esc(r.name)} — ${r.total} pts`)
    .join('<br>');
  return {
    to: p.email,
    name: full(p),
    subject: `🎉 Jour J : votre ami invisible était…`,
    html: layout(
      ev,
      `<p>Bonjour ${esc(p.prenom)},</p><p>C’est le grand jour ! Votre ami invisible était :</p><p style="text-align:center;font-size:24px;font-weight:bold;margin:16px 0">${esc(giver ? full(giver) : '—')}</p>${top ? `<p><b>Le classement des détectives :</b><br>${top}</p>` : ''}${button(link, 'Voir toutes les paires')}<p>Merci d’avoir participé, et belles fêtes !</p>`
    ),
    text: `Bonjour ${p.prenom},\n\nC'est le grand jour ! Votre ami invisible était : ${giver ? full(giver) : '—'}\n\n${link}`,
  };
}

module.exports = { codeMail, inviteMail, welcomeMail, drawMail, chatMail, foundMail, revealMail, esc, fmtMoney };
