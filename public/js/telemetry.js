// Participation aux statistiques communes : la question posée à l'administrateur, seule à l'écran,
// et le même choix dans l'administration.
import { api } from './api.js';
import { $, $$, esc } from './ui.js';

const PATH = '/admin/telemetry';
const place = (s) => (URL.canParse(s.url) ? new URL(s.url).host : s.url);
const facts = (s) => `<dl class="tele-data"><div><dt>Application</dt><dd>ICOD ${esc(s.version)}</dd></div><div><dt>Numéro de l’instance</dt><dd>tiré au hasard, pour ne pas la compter deux fois</dd></div></dl>`;
const privacy = (s) => `<p class="soft tele-note">Comme pour toute connexion, ${esc(place(s))} voit passer l’adresse IP de ton serveur. Elle n’est pas enregistrée avec ces chiffres. Les totaux sont publics : <a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">les voir</a>.</p>`;

/** L'écran de la question. done(true) : réponse enregistrée ; done(false) : impossible de répondre pour l'instant. */
export async function mountTelemetryAsk(root, done) {
  root.innerHTML = '<main class="page is-narrow tele" aria-busy="true"><p role="alert"></p></main>';
  const box = $('.tele', root);
  const later = (err) => {
    const p = $('[role=alert]', box);
    p.innerHTML = `${esc(err.message)} <button type="button" class="link">Continuer, la question reviendra</button>`;
    $('button', p).addEventListener('click', () => done(false));
  };
  let s;
  try {
    s = await api.get(PATH);
  } catch (err) {
    box.removeAttribute('aria-busy');
    return later(err);
  }
  box.removeAttribute('aria-busy');
  box.innerHTML = `<h1 tabindex="-1">Veux-tu que ton instance soit comptée ?</h1>
    <p>ICOD est un logiciel libre : chacun l’installe chez soi, et personne ne sait combien d’instances existent. Avec ton accord, la tienne envoie ceci à ${esc(place(s))}, une fois par semaine :</p>
    ${facts(s)}
    <p><b>Ça ne révèle pas grand-chose.</b> Aucun nom, aucun contenu, pas même l’adresse de ton site. Le nombre de comptes, d’enveloppes et de proches ne part pas non plus.</p>
    <p><b>C’est utile à la communauté.</b> On voit que le projet sert vraiment, et quelles versions sont encore installées.</p>
    <p><b>Tu peux arrêter à tout moment</b> dans Administration, « Participation ». Ton instance est alors retirée des chiffres.</p>
    <div class="actions"><button type="button" class="btn btn-main" data-answer="1">Oui, participer</button><button type="button" class="btn" data-answer="0">Non merci</button></div>
    <p role="alert"></p>${privacy(s)}`;
  $('h1', box).focus({ preventScroll: true });
  const buttons = $$('[data-answer]', box);
  for (const b of buttons)
    b.addEventListener('click', async () => {
      for (const x of buttons) x.disabled = true;
      try {
        await api.post(PATH, { enabled: b.dataset.answer === '1' });
      } catch (err) {
        for (const x of buttons) x.disabled = false;
        return later(err);
      }
      return done(true);
    });
  return undefined;
}

/** Le même choix, dans l'administration. */
export async function mountTelemetryCard(root) {
  const paint = (s) => {
    if (!s.available) {
      root.innerHTML = '<p>La participation est coupée dans la configuration du serveur (TELEMETRY_URL est vide). Rien n’est envoyé.</p>';
      return;
    }
    const sent = s.lastSentAt ? `Dernier envoi le ${new Date(s.lastSentAt).toLocaleDateString('fr-FR', { dateStyle: 'long' })}.` : 'Le premier envoi n’est pas encore passé.';
    root.innerHTML = `<p role="status"><b>${s.enabled ? 'Ton instance est comptée.' : 'Ton instance n’est pas comptée.'}</b> ${s.enabled ? sent : 'Rien n’est envoyé.'}</p>
      <p>${s.enabled ? 'Voici ce qui part' : 'Si tu participes, voici ce qui partira'} une fois par semaine. Le nombre de comptes n’en fait pas partie.</p>
      ${facts(s)}<div class="actions"><button type="button" class="btn">${s.enabled ? 'Arrêter de participer' : 'Participer'}</button></div><p role="alert"></p>${privacy(s)}`;
    const b = $('.actions button', root);
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        paint(await api.post(PATH, { enabled: !s.enabled }));
      } catch (err) {
        b.disabled = false;
        $('[role=alert]', root).textContent = err.message;
      }
    });
  };
  try {
    paint(await api.get(PATH));
  } catch (err) {
    root.innerHTML = `<p role="alert">${esc(err.message)}</p>`;
  }
}
