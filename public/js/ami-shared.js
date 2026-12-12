/**
 * Ami invisible — textes communs à la page et aux e-mails (fichier partagé navigateur + serveur).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AmiShared = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const fmtMoney = (n) => `${String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} F CFA`;
  function fmtDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return '';
    try {
      return new Date(iso + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    } catch {
      return iso;
    }
  }
  const budgetText = (ev) => (ev.budgetMax ? `entre ${fmtMoney(ev.budget)} et ${fmtMoney(ev.budgetMax)}` : `au moins ${fmtMoney(ev.budget)}`);

  const DEFAULT_MESSAGE = 'Nous aimerions organiser un Ami invisible pour terminer l’année en beauté ! Inscrivez-vous, gâtez un collègue en secret… et menez l’enquête pour découvrir qui vous gâte.';

  /** Le principe du jeu, en 5 étapes (adapté aux réglages de l'événement). */
  function principle(ev) {
    const steps = [
      { icon: '✉️', title: 'Je confirme ma participation', text: 'avec le code reçu par e-mail, et je note mes envies (et ce que je n’aime pas) pour guider la personne qui va me gâter.' },
      { icon: '🎲', title: 'Le tirage au sort', text: 'Chacun reçoit en secret, par e-mail, le nom du collègue qu’il va gâter. Personne ne se tire lui-même, et personne — pas même l’organisateur — ne connaît les paires.' },
      {
        icon: '💌',
        title: 'Jusqu’au jour J',
        text: `j’envoie à mon protégé de petits mots anonymes depuis OneFOO (plus besoin d’intermédiaire) et je prépare mon cadeau : budget ${budgetText(ev)}.`,
      },
    ];
    if (ev.quiz !== false) {
      steps.push({
        icon: '🕵️',
        title: 'Je joue au détective',
        text: 'Pour découvrir qui me gâte, je réponds à des questions du Génie en herbe, niveau expert : chaque bonne réponse débloque un indice. J’ai 3 essais pour démasquer mon ami invisible, et moins j’utilise d’indices, plus je marque de points.',
      });
    } else {
      steps.push({ icon: '🕵️', title: 'Je mène l’enquête', text: 'J’ai 3 essais pour deviner qui m’envoie ces petits mots. Celui qui trouve marque des points !' });
    }
    steps.push({
      icon: '🎉',
      title: `Le jour J${ev.dateJ ? ` (${fmtDate(ev.dateJ)})` : ''}`,
      text: 'Tous les amis invisibles sont révélés, les cadeaux échangés, et on sacre le meilleur détective… et l’ami le plus discret !',
    });
    return steps;
  }

  return { fmtMoney, fmtDate, budgetText, principle, DEFAULT_MESSAGE };
});
