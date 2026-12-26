import { renderSVG } from '../../vendor/uqr.js';
import { api } from '../api.js';
import { utf8 } from '../crypto.js';
import { state, unlocked, addContact, renewCode, removeContact, contactUrl } from '../vault.js';
import { $, esc, de, icon, code, field, input, check, dialog, onSubmit, busy, confirmBox, toast, day, plural, saveAs, copyText } from '../ui.js';
import { redraw } from '../app.js';
import { lockedPage } from './login.js';

const qr = (text) => renderSVG(text, { border: 1, ecc: 'M', blackColor: '#1b2350', whiteColor: '#ffffff' });

export function render(root) {
  if (!unlocked()) return lockedPage(root);
  const { contacts, envelopes, protocol } = state.me;
  const fixed = protocol.status === 'released';
  root.innerHTML = `<div class="page"><div class="head"><div><h1>Proches</h1><p>Le serveur sait à qui écrire. Seul le code de ta carte sait ouvrir. Remets-la en main propre.</p></div>${contacts.length && !fixed ? `<button type="button" class="btn btn-main" data-add>${icon('plus')}Ajouter un proche</button>` : ''}</div>
    ${contacts.length ? `<ul class="rows">${contacts.map((k) => {
      const n = envelopes.filter((e) => e.recipients.some((r) => r.id === k.id)).length;
      return `<li><div class="row"><span class="face">${esc(k.name[0].toUpperCase())}</span><span class="row-main"><b>${esc(k.name)}</b><small>${esc([k.email, k.phone].filter(Boolean).join(', '))}<br>${n ? plural(n, 'enveloppe') : 'Aucune enveloppe'}${k.guardian ? ', personne de confiance' : ''}</small></span>
        <span class="row-side">${k.testedAt ? `<span class="tag is-ok" title="Vérifié le ${day(k.testedAt)}">${icon('check')}Code vérifié</span>` : '<span class="tag is-warn">Code pas encore essayé</span>'}<button type="button" class="btn btn-small" data-card="${k.id}">${icon('key')}Carte</button><button type="button" class="btn btn-small" data-edit="${k.id}">Modifier</button></span></div></li>`;
    }).join('')}</ul>` : `<div class="empty"><h2>Qui doit savoir ?</h2><p>Ajoute les personnes qui recevront tes enveloppes. Elles n’ont besoin d’aucun compte, seulement de leur carte.</p><button type="button" class="btn btn-main" data-add>${icon('plus')}Ajouter un proche</button></div>`}</div>`;
  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const k = contacts.find((x) => x.id === (b.dataset.card || b.dataset.edit));
    if ('add' in b.dataset) edit();
    else if (b.dataset.card) showCard(k, fixed);
    else if (b.dataset.edit) edit(k, fixed);
  });
}

function edit(k, fixed) {
  const d = dialog(`<h2>${k ? esc(k.name) : 'Ajouter un proche'}</h2><form>${field('Nom', input('name', k?.name, 'required maxlength="60"'), 'Comme tu l’appelles : le message commencera par « Bonjour » suivi de ce nom.')}${field('Adresse e-mail', input('email', k?.email, 'type="email"'))}${field('Téléphone', input('phone', k?.phone, 'type="tel" placeholder="+41 79 123 45 67"'), 'Facultatif. Sert si tu as un canal SMS.')}
    ${check('guardian', 'Personne de confiance', k?.guardian, { help: 'Consultée avant tout envoi. Si elle a de tes nouvelles, elle peut tout arrêter. Elle est aussi prévenue si tu utilises ton code de détresse.' })}${check('notify', 'Prévenir dès le déclenchement', k?.notify ?? true, { help: 'Sinon, ce proche n’est contacté que lorsqu’une de ses enveloppes part.' })}
    <div class="actions"><button class="btn btn-main">${k ? 'Enregistrer' : 'Ajouter et voir sa carte'}</button>${k && !fixed ? '<button type="button" class="link is-danger" data-del>Retirer ce proche</button>' : ''}</div></form>`, 'Proche');
  onSubmit($('form', d), async (f) => {
    const body = { name: f.get('name'), email: f.get('email'), phone: f.get('phone'), guardian: f.has('guardian'), notify: f.has('notify') };
    let id = k?.id;
    if (k) await api.patch(`/vault/contacts/${id}`, body);
    else id = await addContact(body);
    d.close();
    await redraw();
    if (!k) showCard(state.me.contacts.find((x) => x.id === id));
  });
  $('[data-del]', d)?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (!(await confirmBox(`Retirer ${k.name} ?`, 'Sa carte ne vaudra plus rien et ses enveloppes seront rechiffrées sans son code.', 'Retirer', true))) return;
    busy(btn, async () => {
      await removeContact(k.id);
      d.close();
      await redraw();
    });
  });
}

const cardHtml = (k) => `<div class="card"><div><h3>Pour ${esc(k.name)}</h3><p>${esc(state.me.user.name)} vous a confié ce code. Il ouvrira les messages préparés pour vous, le jour où ils vous seront transmis. D’ici là, il n’ouvre rien.</p><p>Gardez cette carte avec vos papiers importants. Ne la photographiez pas, ne l’envoyez à personne.</p><p class="url">${esc(contactUrl(k))}</p></div><div>${qr(contactUrl(k, true))}</div>${code(k.code)}</div>`;

function showCard(k, fixed) {
  const d = dialog(`<h2>Carte ${esc(de(k.name))}</h2>${cardHtml(k)}
    <div class="actions"><button type="button" class="btn btn-main" data-print>${icon('print')}Imprimer</button><button type="button" class="btn" data-copy>${icon('copy')}Copier le code</button><button type="button" class="btn" data-invite>${icon('mail')}${k.invitedAt ? 'Prévenir à nouveau' : 'Prévenir par e-mail'}</button></div>
    <p class="field-help" style="margin-top:12px">L’e-mail explique ton choix et donne l’adresse où vérifier le code. Il ne contient jamais le code lui-même.</p>
    <details class="fold" style="margin-top:20px"><summary>Copie hors ligne et nouveau code</summary><div><p>La copie hors ligne contient ses enveloppes chiffrées. Avec l’ouvreuse et son code, elles s’ouvrent sans ce serveur, et sans attendre un déclenchement. Confie-la seulement à un notaire ou à un coffre.</p>
    <div class="actions" style="margin:0 0 18px"><button type="button" class="btn btn-small" data-bundle>${icon('download')}Copie hors ligne</button><a class="btn btn-small" href="ouvreuse.html">${icon('download')}Ouvreuse</a></div>
    ${fixed ? '' : '<p>Carte perdue ou vue par quelqu’un ? Un nouveau code annule l’ancien et rechiffre ses enveloppes.</p><button type="button" class="link is-danger" data-renew>Remplacer le code</button>'}</div></details>`, 'Carte', 'is-wide');
  $('[data-copy]', d).onclick = () => copyText(k.code, 'Code copié. Vide ton presse-papiers après usage.');
  $('[data-print]', d).onclick = () => {
    const p = document.createElement('div');
    p.className = 'print';
    p.innerHTML = cardHtml(k);
    d.close();
    document.body.append(p);
    document.body.classList.add('is-printing');
    print();
    document.body.classList.remove('is-printing');
    p.remove();
  };
  $('[data-invite]', d).onclick = (ev) => busy(ev.currentTarget, async () => {
    await api.post(`/vault/contacts/${k.id}/invite`);
    toast(`Message envoyé à ${k.name}.`);
  });
  $('[data-bundle]', d).onclick = (ev) => busy(ev.currentTarget, async () => saveAs(utf8(JSON.stringify(await api.get(`/vault/contacts/${k.id}/bundle`))), 'enveloppe-icod.txt', 'text/plain'));
  $('[data-renew]', d)?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (!(await confirmBox('Remplacer le code ?', `La carte actuelle ne vaudra plus rien. Tu devras en remettre une nouvelle à ${k.name}.`, 'Remplacer', true))) return;
    busy(btn, async () => {
      await renewCode(k.id);
      d.close();
      await redraw();
      showCard(state.me.contacts.find((x) => x.id === k.id));
    });
  });
}
