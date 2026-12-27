// Textes envoyés. Au titulaire on dit « tu » ; aux proches « vous ».
import { getSetting } from './settings.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const appLink = (hash) => `${getSetting('publicUrl') || 'http://localhost'}/#/${hash}`;
export const when = (ms, tz) => new Date(ms).toLocaleString('fr-FR', { timeZone: tz || undefined, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).replace(':', ' h ').replace(' h 00', ' h');
const vowel = (name) => /^[aeiouyhàâäéèêëîïôöùûü]/i.test(name);
export const de = (name) => (vowel(name) ? `d’${name}` : `de ${name}`);

/** paragraphs : textes simples. button : [libellé, adresse]. L'adresse figure aussi en clair, pour qui se méfie des boutons. */
export function compose({ subject, short, paragraphs, button, urgent = false, attachments = [] }) {
  const foot = `Message envoyé par ${getSetting('instanceName')}.`;
  const text = [...paragraphs, ...(button ? [`${button[0]} :\n${button[1]}`] : []), foot].join('\n\n');
  const p = (t, style = '') => `<p style="margin:0 0 18px;${style}">${esc(t).replace(/\n/g, '<br>')}</p>`;
  const html = `<!doctype html><html lang="fr"><body style="margin:0;padding:32px 20px;background:#e8eef3;color:#0b1826;font:17px/1.55 Verdana,Segoe UI,sans-serif"><div style="max-width:540px;margin:0 auto;background:#fff;border-top:4px solid #0b6683;border-radius:8px;padding:34px 32px 20px">${paragraphs.map((t) => p(t)).join('')}${
    button ? `<p style="margin:26px 0"><a href="${esc(button[1])}" style="display:inline-block;background:#0b6683;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:6px">${esc(button[0])}</a></p>${p(button[1], 'font-size:13px;color:#4b6075;word-break:break-all')}` : ''
  }${p(foot, 'font-size:13px;color:#4b6075')}</div></body></html>`;
  return { subject, short: short || paragraphs[0], text, html, link: button?.[1] || '', urgent, attachments };
}

export const reminder = ({ name, index, total, next, last, link, tz }) =>
  compose({
    subject: index === 1 ? 'Tout va bien ?' : index === total ? 'Dernier rappel : donne signe de vie' : `Rappel ${index} sur ${total} : tout va bien ?`,
    short: index === total ? `Sans réponse avant ${when(next, tz)}, la suite de ton déroulé commence.` : 'Un appui suffit pour dire que tout va bien.',
    paragraphs: [
      `Bonjour ${name},`,
      last ? `Ton dernier signe de vie date de ${when(last, tz)}.` : 'Ton signe de vie est attendu.',
      index === total ? `C’est le dernier rappel. Sans réponse avant ${when(next, tz)}, la suite de ton déroulé commence et tes proches seront contactés.` : `C’est le rappel ${index} sur ${total}. Le prochain partira ${when(next, tz)}.`,
    ],
    button: ['Je vais bien', link],
    urgent: index === total,
  });

export const guardianAlert = ({ contact, name, until, link, tz }) =>
  compose({
    subject: `Avez-vous des nouvelles ${de(name)} ?`,
    paragraphs: [
      `Bonjour ${contact},`,
      `${name} vous a désigné comme personne de confiance. Nous n’avons plus de signe de vie de sa part, malgré plusieurs rappels.`,
      `Essayez de joindre ${name} directement. Si vous avez de ses nouvelles, dites-le avec le lien ci-dessous : rien d’autre ne se passera.`,
      `Sans réponse d’ici ${when(until, tz)}, les messages que ${name} a préparés seront transmis à leurs destinataires.`,
    ],
    button: ['Répondre', link],
    urgent: true,
  });

export const DEFAULT_COVER = `Bonjour {{proche}},

{{nom}} vous a choisi pour recevoir ce message si un jour ses signes de vie s’arrêtaient. C’est le cas aujourd’hui.

Cela ne dit pas ce qui s’est passé. Si vous n’avez pas encore de nouvelles, commencez par chercher à le savoir.`;
export const DEFAULT_SUBJECT = 'Un message de la part {{de_nom}}';
const fill = (text, vars) => text.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, k) => vars[k] ?? all);

export function release({ contact, name, cover, subject, count, link, attachments, urgent = true }) {
  const vars = { proche: contact, nom: name, de_nom: de(name) };
  const some = count > 0;
  return compose({
    subject: fill(subject || DEFAULT_SUBJECT, vars),
    short: some ? `${name} vous a laissé ${count > 1 ? `${count} enveloppes` : 'une enveloppe'}.` : `Les signes de vie ${de(name)} se sont arrêtés.`,
    paragraphs: [
      ...fill(cover || DEFAULT_COVER, vars).split(/\n{2,}/),
      ...(some
        ? [`${name} vous a laissé ${count > 1 ? `${count} enveloppes chiffrées` : 'une enveloppe chiffrée'}. Pour l’ouvrir, il vous faut le code de 30 caractères que ${name} vous a remis, sur une carte ou autrement. Personne d’autre ne le connaît, et nous ne le demanderons jamais par e-mail.`]
        : []),
      ...(attachments?.length ? ['La pièce jointe est une copie de secours, illisible sans ce code. Gardez-la : elle permet d’ouvrir l’enveloppe même si ce site disparaît, avec l’ouvreuse disponible sur https://github.com/znvcx/icod.'] : []),
    ],
    button: [some ? 'Ouvrir' : 'Voir la page', link],
    urgent,
    attachments,
  });
}

export const falseAlarm = ({ contact, name }) =>
  compose({ subject: `${name} va bien`, paragraphs: [`Bonjour ${contact},`, `${name} vient de donner signe de vie. Le message précédent était une fausse alerte : vous n’avez rien à faire.`, 'Ce qui a déjà été transmis n’est plus accessible sur ce site.'] });
/** copies : [{ label, url }], les destinations où le dossier se trouve aussi. */
export const exported = ({ contact, name, label, copies, link }) =>
  compose({
    subject: `Un dossier ${de(name)} est prêt pour vous`,
    paragraphs: [
      `Bonjour ${contact},`,
      `${name} a prévu de vous transmettre le contenu de son compte « ${label} ». Le dossier est prêt : il s’ouvre sur un ordinateur, sans mot de passe.`,
      'Pour le télécharger, ouvrez votre page et saisissez le code de 30 caractères de votre carte.',
      ...copies.map((c) => `Une copie se trouve aussi ici (${c.label}) :\n${c.url}`),
    ],
    button: ['Ouvrir ma page', link],
  });
export const duress = ({ contact, name }) =>
  compose({ subject: `${name} a peut-être besoin d’aide`, urgent: true, paragraphs: [`Bonjour ${contact},`, `${name} vient d’utiliser son code de détresse. Ce code veut dire : « je ne suis pas libre de répondre ».`, 'Restez discret. Évitez de l’appeler sans réfléchir, et prévenez la police si la situation vous paraît grave.'] });
export const invite = ({ contact, name, guardian, link }) =>
  compose({
    subject: `${name} vous a désigné comme personne de confiance`,
    paragraphs: [
      `Bonjour ${contact},`,
      `${name} prépare des messages à transmettre à ses proches si un jour ses signes de vie s’arrêtaient, et compte sur vous. Tout va bien : il ne se passe rien aujourd’hui.`,
      ...(guardian ? [`Avant tout envoi, nous vous demanderons si vous avez des nouvelles ${de(name)}. Votre réponse peut tout arrêter.`] : []),
      `${name} vous remettra un code de 30 caractères. Gardez-le en lieu sûr. La page ci-dessous vous permet de vérifier qu’il fonctionne.`,
    ],
    button: ['Vérifier mon code', link],
  });
export const vetoed = ({ name, contact, next, tz }) =>
  compose({ subject: `${contact} a donné de tes nouvelles`, paragraphs: [`Bonjour ${name},`, `${contact} a répondu avoir de tes nouvelles. L’envoi est arrêté. Ton prochain signe de vie est attendu ${when(next, tz)}.`], button: ['Ouvrir ICOD', appLink('')] });
export const linkBroken = ({ name, label, why }) =>
  compose({
    subject: `« ${label} » ne pourrait plus être transmis`,
    paragraphs: [`Bonjour ${name},`, `ICOD vérifie régulièrement que tes transmissions fonctionnent. « ${label} » ne répond plus depuis hier : ${why}`, 'Tes enveloppes ne sont pas touchées. Répare la liaison dans Connexions, sinon ce dossier ne parviendrait pas à tes proches.'],
    button: ['Ouvrir mes connexions', appLink('connexions')],
  });
export const trialMessage = ({ name }) => compose({ subject: 'Essai réussi', paragraphs: [`Bonjour ${name},`, 'Ce canal fonctionne. C’est par ici que tes rappels arriveront.'], button: ['Ouvrir ICOD', appLink('')] });
