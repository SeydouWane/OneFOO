'use strict';
/** Quiz Éclair : modèles d'e-mails (HTML simple, lisible sur téléphone, + version texte). Tout texte saisi est échappé. */
const { fmtPoints, ordinal, plural } = require('../public/js/quiz/shared.js');

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const fmtDate = (ts) =>
  new Date(ts).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dakar' });

/** Nom d'expéditeur propre au quiz (MAIL_FROM_NAME sert à l'Ami invisible). */
const FROM_NAME = 'OneFOO · Quiz Éclair';

function layout(title, cover, inner, why) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f3f1fb;font-family:Arial,Helvetica,sans-serif;color:#1d1a45">
<div style="max-width:560px;margin:0 auto;padding:20px 14px">
<div style="background:#1d1a45;border-radius:16px 16px 0 0;padding:18px 20px;color:#fff">
<div style="font-size:13px;opacity:.75">OneFOO · Quiz Éclair ⚡</div>
<div style="font-size:20px;font-weight:bold;margin-top:4px">${esc(cover || '⚡')} ${esc(title)}</div>
</div>
<div style="background:#fff;border-radius:0 0 16px 16px;padding:20px;font-size:15px;line-height:1.5">${inner}</div>
<p style="font-size:12px;color:#7a76a8;text-align:center;margin-top:14px">${esc(why)}</p>
</div></body></html>`;
}
/** Bouton + le lien écrit en clair (certaines messageries bloquent les boutons). */
const button = (href, label) =>
  `<p style="text-align:center;margin:22px 0 8px"><a href="${esc(href)}" style="background:#ff4f8b;color:#fff;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:12px;display:inline-block">${esc(label)}</a></p>` +
  `<p style="text-align:center;margin:0 0 20px;font-size:12.5px;color:#7a76a8;word-break:break-all">Le bouton ne s’ouvre pas ? Copiez ce lien :<br><a href="${esc(href)}" style="color:#5b4fd6">${esc(href)}</a></p>`;
const box = (html) => `<p style="background:#f3f1fb;border-radius:10px;padding:10px 12px">${html}</p>`;
const medal = (r) => (r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : `${r}.`);

function rankingTable(list, max = 30) {
  const rows = list
    .slice(0, max)
    .map(
      (p) =>
        `<tr><td style="padding:6px 4px;width:34px">${medal(p.r)}</td><td style="padding:6px 4px">${esc(p.a || '')} ${esc(p.n)}</td><td style="padding:6px 4px;text-align:right;white-space:nowrap"><b>${fmtPoints(p.s)}</b> pts</td><td style="padding:6px 4px;text-align:right;color:#7a76a8;white-space:nowrap">${p.ok || 0} ✓</td></tr>`
    )
    .join('');
  const more = list.length > max ? `<p style="font-size:13px;color:#7a76a8">… et ${list.length - max} autres joueurs.</p>` : '';
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>${more}`;
}
function statsTable(stats) {
  if (!stats || !stats.length) return '';
  const rows = stats
    .map((s, i) => {
      const pct = s.n ? Math.round((100 * s.ok) / s.n) : 0;
      const color = pct >= 70 ? '#1fb974' : pct >= 40 ? '#e89a1c' : '#e5484d';
      return `<tr><td style="padding:6px 4px;vertical-align:top;color:#7a76a8">${i + 1}.</td><td style="padding:6px 4px">${esc(s.text)}<br><span style="font-size:12.5px;color:#7a76a8">Réponse : ${esc(s.answer)}</span></td><td style="padding:6px 4px;text-align:right;vertical-align:top;white-space:nowrap;color:${color}"><b>${pct} %</b></td></tr>`;
    })
    .join('');
  return `<p><b>Réussite par question</b></p><table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>`;
}
const rankingText = (list, max = 30) =>
  list
    .slice(0, max)
    .map((p) => `${p.r}. ${p.n} : ${fmtPoints(p.s)} pts (${p.ok || 0} bonnes réponses)`)
    .join('\n');

/** Le lien pour retrouver et modifier son quiz depuis n'importe quel appareil. */
function editLinkMail(quiz, to, editUrl) {
  return {
    fromName: FROM_NAME,
    to,
    name: '',
    subject: `⚡ Votre quiz « ${quiz.title} »`,
    html: layout(
      quiz.title,
      quiz.cover,
      `<p>Bonjour,</p><p>Voici le lien de votre quiz <b>« ${esc(quiz.title)} »</b> (${plural(quiz.questions.length, 'question')}). Gardez cet e-mail : ce lien permet de le modifier et de le lancer depuis n’importe quel téléphone ou ordinateur.</p>${button(editUrl, 'Ouvrir mon quiz')}<p style="font-size:13px;color:#7a76a8">Ne transférez pas cet e-mail : toute personne qui a ce lien peut modifier le quiz. Pour inviter des joueurs, lancez une partie et partagez son code.</p>`,
      'Vous recevez cet e-mail car ce lien a été demandé depuis Quiz Éclair sur OneFOO.'
    ),
    text: `Bonjour,\n\nVoici le lien de votre quiz « ${quiz.title} » (${plural(quiz.questions.length, 'question')}). Il permet de le modifier et de le lancer depuis n'importe quel appareil :\n${editUrl}\n\nNe transférez pas cet e-mail.`,
  };
}

/** Défi lancé : le lien à partager et la page des résultats. */
function defiCreatedMail(g, to, shareUrl) {
  return {
    fromName: FROM_NAME,
    to,
    name: g.hostName || '',
    subject: `🏁 Défi lancé : ${g.title}`,
    html: layout(
      g.title,
      g.cover,
      `<p>Bonjour${g.hostName ? ' ' + esc(g.hostName) : ''},</p><p>Votre défi est en ligne. Chacun joue à son rythme, sur son téléphone, jusqu’au <b>${esc(fmtDate(g.deadline))}</b>.</p>${box(`🔢 Code du défi : <b style="font-size:20px;letter-spacing:3px">${esc(g.pin)}</b><br>❓ ${plural(g.questions.length, 'question')}`)}<p>Partagez ce lien avec vos joueurs (WhatsApp, e-mail…) :</p>${button(shareUrl, 'Voir le défi et le classement')}<p>📬 À la fin du défi, vous recevrez ici le classement complet et la réussite de chaque question.</p>`,
      'Vous recevez cet e-mail car vous avez lancé ce défi sur OneFOO.'
    ),
    text: `Bonjour,\n\nVotre défi « ${g.title} » est en ligne jusqu'au ${fmtDate(g.deadline)}.\nCode : ${g.pin}\nLien à partager : ${shareUrl}\n\nVous recevrez le classement complet à la fin du défi.`,
  };
}

/** Compte rendu pour l'animateur (partie en direct terminée, ou défi clos). */
function reportMail(g, to, ranking, stats, url) {
  const n = ranking.length;
  const avg = stats.length ? Math.round(stats.reduce((t, s) => t + (s.n ? s.ok / s.n : 0), 0) / stats.length * 100) : 0;
  const when = g.kind === 'defi' ? `Défi clos le ${esc(fmtDate(g.deadline))}` : `Partie du ${esc(fmtDate(g.createdAt))}`;
  return {
    fromName: FROM_NAME,
    to,
    name: g.hostName || '',
    subject: `🏆 Résultats : ${g.title}`,
    html: layout(
      g.title,
      g.cover,
      `<p>Bonjour${g.hostName ? ' ' + esc(g.hostName) : ''},</p><p>Voici les résultats de <b>« ${esc(g.title)} »</b>.</p>${box(`🗓️ ${when}<br>👥 ${plural(n, 'joueur')}<br>❓ ${plural(g.questions.length, 'question')} · réussite moyenne <b>${avg} %</b>`)}${n ? `<p><b>Classement</b></p>${rankingTable(ranking)}` : '<p>Personne n’a joué.</p>'}${statsTable(stats)}${url ? button(url, 'Voir les résultats') : ''}`,
      'Vous recevez cet e-mail car vous avez organisé ce quiz sur OneFOO et demandé le compte rendu.'
    ),
    text: `Résultats de « ${g.title} » (${plural(n, 'joueur')}, réussite moyenne ${avg} %)\n\n${rankingText(ranking)}${url ? `\n\n${url}` : ''}`,
  };
}

/** Classement final envoyé à un joueur d'un défi qui l'a demandé. */
function playerResultMail(g, p, ranking, url) {
  const top = ranking
    .slice(0, 3)
    .map((x) => `${medal(x.r)} ${esc(x.a || '')} ${esc(x.n)} — ${fmtPoints(x.s)} pts`)
    .join('<br>');
  return {
    fromName: FROM_NAME,
    to: p.mail,
    name: p.n,
    subject: `🏁 ${g.title} : vous finissez ${ordinal(p.r)} !`,
    html: layout(
      g.title,
      g.cover,
      `<p>Bonjour ${esc(p.n)},</p><p>Le défi <b>« ${esc(g.title)} »</b> est terminé. Vous finissez <b>${ordinal(p.r)} sur ${ranking.length}</b> avec <b>${fmtPoints(p.s)} points</b> (${plural(p.ok || 0, 'bonne réponse', 'bonnes réponses')}).</p>${top ? box(`<b>Le podium</b><br>${top}`) : ''}${button(url, 'Voir le classement complet')}`,
      'Vous recevez cet e-mail car vous avez demandé le classement final de ce défi sur OneFOO.'
    ),
    text: `Bonjour ${p.n},\n\nLe défi « ${g.title} » est terminé : vous finissez ${ordinal(p.r)} sur ${ranking.length} avec ${fmtPoints(p.s)} points.\n\n${url}`,
  };
}

module.exports = { editLinkMail, defiCreatedMail, reportMail, playerResultMail, esc, fmtDate };
