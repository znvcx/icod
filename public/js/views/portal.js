// La page d'un proche. Pas de compte : un lien, et le code de sa carte. Le code ne quitte jamais ce navigateur.
import { api } from '../api.js';
import * as c from '../crypto.js';
import { state } from '../vault.js';
import { $, esc, de, icon, logo, field, input, onSubmit, busy, when, prose, size, saveAs, listWords, plural, confirmBox, toast } from '../ui.js';

export async function render(root, _page, token, fromCard = '') {
  // Le code arrivé par le QR est retiré de l'adresse, donc de l'historique.
  if (fromCard) history.replaceState(null, '', `#/p/${token}`);
  const headers = { 'x-token': token };
  const post = (path, body, o) => api.post(`/portal/contact/${path}`, body, { headers, ...o });
  const frame = (html, scene = 'day') => (root.innerHTML = `<div class="sky gate" data-sky="${scene}"><main class="gate-card is-wide"><span class="brand">${logo}${esc(state.about.instanceName)}</span>${html}</main></div>`);
  let info;
  let secret = null; // { code, proof }
  try {
    info = await api.get('/portal/contact', { headers });
  } catch (err) {
    return void frame(`<h1>Lien introuvable</h1><p>${esc(err.message)}</p>`);
  }

  async function prove(typed) {
    const code = c.cleanCode(typed);
    if (!code) throw new Error('Ce code est incomplet : il compte 30 caractères, en six groupes de cinq.');
    try {
      const { proof } = await c.open(await c.contactKey(code), info.lock, `lock/${info.id}`);
      secret = { code, proof };
    } catch {
      throw new Error('Ce code n’est pas le bon. Vérifiez chaque groupe de cinq caractères.');
    }
  }
  const codeForm = (label) => `<form data-code>${field('Le code de votre carte', input('code', fromCard, 'required class="input-code" autocomplete="off" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"'), 'Les tirets et les majuscules sont facultatifs. Le code reste sur cet appareil.')}<div class="actions"><button class="btn btn-main">${label}</button></div></form>`;

  function askNews() {
    const { until, confirmed } = info.ask;
    frame(`<h1>Avez-vous des nouvelles ${esc(de(info.from))} ?</h1><p>Bonjour ${esc(info.name)}. ${esc(info.from)} ne donne plus signe de vie ici, malgré plusieurs rappels. Essayez de le savoir directement, par téléphone ou en passant voir.</p>
      <div class="actions"><button type="button" class="btn btn-main" data-news>${icon('disc')}Oui, j’ai des nouvelles</button></div><p class="soft" style="margin:12px 0 30px">Tout s’arrête, et rien n’est envoyé.</p>
      ${confirmed ? `<div class="notice">${icon('check')}<p>Vous avez répondu être sans nouvelles. Vous pouvez encore changer d’avis avec le bouton ci-dessus.</p></div>` : `<details class="fold"><summary>Non, je suis sans nouvelles</summary><div><p>Sans réponse contraire, les messages partiront ${when(until)}. Votre confirmation peut avancer ce moment. Elle demande votre code.</p>${codeForm('Confirmer')}</div></details>`}`, 'dusk');
    $('[data-news]', root).onclick = (e) => {
      const b = e.currentTarget;
      busy(b, async () => {
        if (!(await confirmBox('Confirmer ?', `Vous avez eu ${info.from} ou quelqu’un qui l’a vu récemment.`, 'Oui, tout arrêter'))) return;
        await post('vote', { news: true });
        frame(`<h1>Merci</h1><p>L’envoi est arrêté. ${esc(info.from)} en est informé et devra donner signe de vie dans les prochains jours.</p>`);
      });
    };
    const form = $('[data-code]', root);
    if (form) onSubmit(form, async (f) => {
      await prove(f.get('code'));
      await post('vote', { news: false, proof: secret.proof });
      frame('<h1>Merci</h1><p>Votre réponse est enregistrée. Si vous apprenez quelque chose entre-temps, revenez sur cette page.</p>', 'dusk');
    });
  }

  function gate() {
    frame(info.released ? `<h1>${esc(info.from)} vous a laissé un message</h1><p>Bonjour ${esc(info.name)}. Prenez le temps qu’il vous faut. Ce qui suit est chiffré et ne s’ouvre qu’avec votre code.</p>${codeForm('Ouvrir')}<p class="soft" style="margin-top:22px">Code perdu ? Personne ne peut le retrouver, pas même nous. Cherchez une carte imprimée parmi vos papiers, ou demandez à un autre proche s’il a reçu les mêmes messages.</p>`
      : `<h1>Rien à ouvrir pour l’instant</h1><p>Bonjour ${esc(info.name)}. ${esc(info.from)} vous a choisi pour recevoir des messages si un jour ses signes de vie s’arrêtaient. Aujourd’hui, tout va bien.</p><p>Vous pouvez vérifier ici que votre code fonctionne.</p>${codeForm('Vérifier mon code')}`, 'day');
    onSubmit($('[data-code]', root), async (f) => {
      await prove(f.get('code'));
      if (info.released) return show();
      await post('open', { proof: secret.proof });
      frame(`<h1>Votre code fonctionne</h1><p>Gardez votre carte en lieu sûr, avec vos papiers importants. ${esc(info.from)} sait maintenant que tout est prêt de votre côté.</p><p>Vous pouvez fermer cette page.</p>`);
    });
  }

  async function show() {
    const data = await post('open', { proof: secret.proof });
    const opened = [];
    for (const env of data.envelopes) {
      const part = await c.openPayload(env, info.id, secret.code);
      const others = await Promise.all(env.others.filter((o) => o.share).map((o) => c.openShare(part, env, o.share).catch(() => null)));
      opened.push({ env, part, others: others.filter(Boolean), content: await c.openContent(env, part, others) });
    }
    const one = ({ env, content, others }, i) => {
      const missing = env.quorum - 1 - others.length;
      const share = env.quorum > 1 && !env.shared ? `<p>${content ? 'Les autres destinataires attendent peut-être votre fragment.' : `Donnez votre accord : votre fragment sera transmis, chiffré, à ${esc(listWords(env.others.map((o) => o.name)))}.`}</p><button type="button" class="btn ${content ? '' : 'btn-main'}" data-share="${i}">Donner mon accord</button>` : '';
      if (!content) return `<article class="opened"><h2>Une enveloppe à ouvrir ensemble</h2><p>${esc(info.from)} a voulu que ${env.quorum} personnes soient d’accord pour l’ouvrir. ${missing > 0 ? `Il manque l’accord de ${plural(missing, 'personne')} parmi ${esc(listWords(env.others.filter((o) => !o.share).map((o) => o.name)))}.` : ''}</p>${share || `<p>${icon('check')} Votre accord est donné. Revenez quand les autres auront donné le leur.</p>`}<div class="actions"><button type="button" class="link" data-again>Actualiser</button></div></article>`;
      return `<article class="opened"><h2>${esc(content.title)}</h2><div class="prose">${prose(content.body)}</div>${content.files?.length ? `<ul class="files" style="margin-top:22px">${content.files.map((f, j) => `<li>${icon('file')}<span>${esc(f.name)} <small class="soft">${size(f.size)}</small></span><button type="button" class="btn btn-small" data-file="${i}.${j}">${icon('download')}Télécharger</button></li>`).join('')}</ul>` : ''}${share ? `<div style="margin-top:22px">${share}</div>` : ''}</article>`;
    };
    const folder = (x, i) => `<article class="opened"><h2>${esc(x.label)}</h2>${
      x.status === 'ready' ? `<p>Le contenu de ce compte, prêt à consulter. Téléchargez le dossier sur un ordinateur, faites un clic droit dessus et choisissez « Extraire tout » (sur Mac, un double clic suffit). Ouvrez ensuite le fichier « index.html » : tout s’y lit comme une page web.</p><ul class="files"><li>${icon('file')}<span>${esc(x.name)} <small class="soft">${size(x.size)}</small></span><button type="button" class="btn btn-small" data-folder="${i}">${icon('download')}Télécharger</button></li></ul>${x.copies.map((k) => `<p style="margin-top:14px">Une copie se trouve aussi ici : <a href="${esc(k.url)}" target="_blank" rel="noopener noreferrer">${esc(k.label)}</a></p>`).join('')}`
      : x.status === 'failed' ? `<p>Ce dossier n’a pas pu être récupéré malgré de nombreux essais. Contactez directement le service « ${esc(x.label)} » pour en demander une copie.</p>`
      : '<p>Ce dossier est en préparation. Vous recevrez un message dès qu’il sera prêt.</p>'}</article>`;
    frame(`<h1>De la part ${esc(de(info.from))}</h1>${opened.length || data.exports.length ? '' : '<p>Aucune enveloppe ne vous est destinée pour l’instant.</p>'}${data.later ? `<p>${plural(data.later, 'autre enveloppe vous sera transmise', 'autres enveloppes vous seront transmises')} plus tard. Vous recevrez un message.</p>` : ''}${opened.map(one).join('')}${data.exports.map(folder).join('')}${opened.some((o) => o.content) ? `<div class="actions no-print"><button type="button" class="btn" data-print>${icon('print')}Imprimer</button></div>` : ''}`);
    root.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.file) {
        const [i, j] = b.dataset.file.split('.');
        const f = opened[i].content.files[j];
        busy(b, async () => saveAs(await c.openFile(f, await post('file', { proof: secret.proof, envelope: opened[i].env.id, file: f.id }, { raw: true })), f.name));
      }
      if (b.dataset.folder) busy(b, async () => {
        const x = data.exports[b.dataset.folder];
        saveAs(await post('export', { proof: secret.proof, export: x.id }, { raw: true }), x.name);
      });
      if (b.dataset.share) busy(b, async () => {
        const { env, part } = opened[b.dataset.share];
        await post('share', { proof: secret.proof, envelope: env.id, share: await c.sealShare(part, env) });
        await show();
        toast('Votre accord est transmis.');
      });
      if ('again' in b.dataset) busy(b, show);
      if ('print' in b.dataset) print();
    };
  }
  if (info.ask) askNews();
  else gate();
}
