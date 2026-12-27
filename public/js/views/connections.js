import { api } from '../api.js';
import { mountLinks } from '../links.js';
import { proveIt } from '../vault.js';
import { $, $$, esc, icon, field, input, select, check, dialog, onSubmit, busy, confirmBox, toast, relative, copyText, plural, redraw } from '../ui.js';

let data;
export async function render(root) {
  data = await api.get('/connections');
  const { channels, automations, tokens, events } = data;
  const firstMail = channels.find((c) => c.enabled && c.kind === 'email');
  root.innerHTML = `<div class="page"><div class="head"><div><h1>Connexions</h1><p>Par où passent tes messages, et ce qu’ICOD peut dire à tes autres outils.</p></div></div>
    <section><div class="head" style="margin-bottom:16px"><h2>Canaux</h2>${channels.length ? `<button type="button" class="btn btn-main btn-small" data-new-channel>${icon('plus')}Ajouter un canal</button>` : ''}</div>
    ${channels.length ? `<ul class="rows">${channels.map((c) => `<li><div class="row"><span class="face">${icon(c.kind === 'email' ? 'mail' : c.kind === 'phone' ? 'users' : 'bell')}</span><span class="row-main"><b>${esc(c.label)}</b><small>${esc(c.name)}${c.kind === 'self' ? ', pour toi seulement' : c.id === firstMail?.id ? ', utilisé en premier pour tes proches' : ''}${c.error ? `<br><span style="color:var(--madder)">${esc(c.error)}</span>` : c.okAt ? `<br>Dernier envoi réussi ${relative(c.okAt)}` : ''}</small></span>
      <span class="row-side">${c.enabled ? (c.error ? '<span class="tag is-bad">En panne</span>' : c.okAt ? '<span class="tag is-ok">Répond</span>' : '<span class="tag is-warn">À essayer</span>') : '<span class="tag">Désactivé</span>'}<button type="button" class="btn btn-small" data-test-channel="${c.id}">Essayer</button><button type="button" class="btn btn-small" data-edit-channel="${c.id}">Modifier</button></span></div></li>`).join('')}</ul>${channels.length === 1 ? `<p class="soft" style="margin-top:14px">Un second canal te protège d’une clé expirée ou d’un service en panne.</p>` : ''}`
      : `<div class="empty"><h2>Aucun canal</h2><p>Relie Mailgun ou un autre service avec ta propre clé. Elle est chiffrée sur le serveur et ne se réaffiche jamais.</p><button type="button" class="btn btn-main" data-new-channel>${icon('plus')}Ajouter un canal</button></div>`}</section>
    <section class="block" data-links></section>
    <section class="block"><div class="head" style="margin-bottom:16px"><div><h2>Automatisations</h2><p>Quand quelque chose se passe, appelle une adresse : n8n, Home Assistant, Zapier, ton propre script.</p></div>${automations.length ? `<button type="button" class="btn btn-small" data-new-auto>${icon('plus')}Ajouter</button>` : ''}</div>
    ${automations.length ? `<ul class="rows">${automations.map((a) => `<li><div class="row"><span class="face">${icon('bolt')}</span><span class="row-main"><b>${esc(a.label)}</b><small>${esc(a.events.map((e) => events[e]).join(', '))}${a.delayHours ? `, ${plural(a.delayHours, 'heure')} après` : ''}${a.ranAt ? `<br>${esc(a.result)}, ${relative(a.ranAt)}` : ''}</small></span><span class="row-side">${a.enabled ? '' : '<span class="tag">Désactivée</span>'}<button type="button" class="btn btn-small" data-test-auto="${a.id}">Essayer</button><button type="button" class="btn btn-small" data-edit-auto="${a.id}">Modifier</button></span></div></li>`).join('')}</ul>` : `<button type="button" class="btn" data-new-auto>${icon('plus')}Créer une automatisation</button>`}</section>
    <section class="block"><div class="head" style="margin-bottom:16px"><div><h2>Jetons d’API</h2><p>Pour donner signe de vie depuis un raccourci de téléphone, un réveil connecté ou un script.</p></div>${tokens.length ? `<button type="button" class="btn btn-small" data-new-token>${icon('plus')}Créer</button>` : ''}</div>
    ${tokens.length ? `<ul class="rows" style="margin-bottom:18px">${tokens.map((t) => `<li><div class="row"><span class="face">${icon('key')}</span><span class="row-main"><b>${esc(t.label)}</b><small>${esc(t.scopes.map((s) => data.scopes[s]).join(', '))}<br>${t.usedAt ? `Utilisé ${relative(t.usedAt)}` : 'Jamais utilisé'}</small></span><span class="row-side"><button type="button" class="btn btn-small" data-del-token="${t.id}">Révoquer</button></span></div></li>`).join('')}</ul>` : `<p><button type="button" class="btn" data-new-token>${icon('plus')}Créer un jeton</button></p>`}
    <pre class="sample">curl -X POST ${esc(location.origin + location.pathname)}api/v1/checkin \\
  -H "Authorization: Bearer icod_…"</pre><p class="soft">Un signe de vie automatique prouve que l’appareil fonctionne, pas que tu vas bien. Relie-le à un geste réel.</p></section></div>`;

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if ('newChannel' in d) pickDriver();
    if (d.editChannel) channelForm(channels.find((c) => c.id === d.editChannel));
    if (d.testChannel) busy(b, async () => {
      try {
        await api.post(`/connections/channels/${d.testChannel}/test`);
        toast('Message envoyé. Vérifie qu’il est bien arrivé, y compris dans les indésirables.');
      } finally {
        await redraw();
      }
    });
    if ('newAuto' in d) autoForm();
    if (d.editAuto) autoForm(automations.find((a) => a.id === d.editAuto));
    if (d.testAuto) busy(b, async () => toast((await api.post(`/connections/automations/${d.testAuto}/test`)).result));
    if ('newToken' in d) tokenForm();
    if (d.delToken && (await confirmBox('Révoquer ce jeton ?', 'L’outil qui l’utilise ne pourra plus rien faire ici.', 'Révoquer', true))) busy(b, async () => (await api.del(`/connections/tokens/${d.delToken}`), redraw()));
  });
  return mountLinks($('[data-links]', root));
}

function pickDriver() {
  const d = dialog(`<h2>Quel canal ?</h2><p>Les e-mails et les SMS atteignent aussi tes proches. Les autres ne servent qu’à tes rappels.</p><div class="drivers">${data.drivers.map((x) => `<button type="button" data-driver="${x.id}"><b>${esc(x.name)}</b><small>${esc(x.about)}</small></button>`).join('')}</div>`, 'Nouveau canal', 'is-wide');
  d.addEventListener('click', (e) => {
    const b = e.target.closest('[data-driver]');
    if (!b) return;
    d.close();
    const driver = data.drivers.find((x) => x.id === b.dataset.driver);
    channelForm({ driver: driver.id, name: driver.name, label: driver.name, fields: driver.fields, site: driver.site, config: {} });
  });
}
function channelForm(c) {
  const control = (f) => {
    const v = c.config[f.key];
    if (f.type === 'select') return select(f.key, f.options, v);
    const type = { secret: 'password', email: 'email', url: 'url' }[f.type] || 'text';
    const kept = f.type === 'secret' && v === true;
    return input(f.key, f.type === 'secret' ? '' : (v ?? f.value ?? ''), `type="${type}" autocomplete="off" ${f.required && !kept ? 'required' : ''} placeholder="${esc(kept ? 'Enregistré. Laisse vide pour le garder.' : f.placeholder || '')}"`);
  };
  const d = dialog(`<h2>${esc(c.name)}</h2>${c.site ? `<p>Où trouver ces informations : <a href="${esc(c.site)}" target="_blank" rel="noopener noreferrer">${esc(new URL(c.site).hostname)}</a></p>` : ''}<form>${field('Nom du canal', input('_label', c.label, 'maxlength="60" required'))}${c.fields.map((f) => field(esc(f.label), control(f), esc(f.help || ''))).join('')}${c.id ? check('_enabled', 'Canal actif', c.enabled) : ''}
    <div class="actions"><button class="btn btn-main">${c.id ? 'Enregistrer' : 'Ajouter et essayer'}</button>${c.id && c.kind === 'email' ? '<button type="button" class="link" data-first>Utiliser en premier</button>' : ''}${c.id ? '<button type="button" class="link is-danger" data-del>Supprimer</button>' : ''}</div></form>`, 'Canal');
  onSubmit($('form', d), async (f) => {
    const config = Object.fromEntries(c.fields.map((x) => [x.key, f.get(x.key)]));
    if (c.id) await api.patch(`/connections/channels/${c.id}`, { label: f.get('_label'), enabled: f.has('_enabled'), config });
    else {
      const { id } = await api.post('/connections/channels', { driver: c.driver, label: f.get('_label'), config });
      d.close();
      const err = await api.post(`/connections/channels/${id}/test`).then(() => null, (x) => x);
      await redraw();
      if (err) throw err;
      return toast('Canal ajouté. Un message d’essai vient de partir.');
    }
    d.close();
    await redraw();
  });
  $('[data-first]', d)?.addEventListener('click', (e) => busy(e.currentTarget, async () => (await api.post(`/connections/channels/${c.id}/first`), d.close(), redraw())));
  $('[data-del]', d)?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (await confirmBox('Supprimer ce canal ?', 'Sa clé est effacée. Les rappels passeront par tes autres canaux.', 'Supprimer', true)) busy(b, async () => (await api.del(`/connections/channels/${c.id}`), d.close(), redraw()));
  });
}

function autoForm(a) {
  const headerRow = ([k, v] = ['', '']) => `<div class="head-row">${input('hk', k, 'placeholder="Authorization" aria-label="Nom de l’en-tête"')}${input('hv', v, 'placeholder="Bearer …" aria-label="Valeur"')}<button type="button" class="icon-btn" data-less aria-label="Retirer">${icon('x')}</button></div>`;
  const d = dialog(`<h2>${a ? esc(a.label) : 'Nouvelle automatisation'}</h2><form>${field('Nom', input('label', a?.label, 'maxlength="60" placeholder="Prévenir la maison"'))}
    <p class="field-label">Quand</p><div class="to-pick" style="margin-bottom:16px">${Object.entries(data.events).map(([k, l]) => check('events', esc(l), a?.events.includes(k), { value: k })).join('')}</div>
    <div class="pair">${field('Attendre', `<span class="with-unit">${input('delayHours', a?.delayHours || 0, 'type="number" min="0" max="8760"')} heures</span>`, 'Après un déclenchement, ton retour annule ce qui attend.')}${field('Méthode', select('method', Object.fromEntries(['POST', 'PUT', 'PATCH', 'GET', 'DELETE'].map((m) => [m, m])), a?.method))}</div>
    ${field('Adresse à appeler', input('url', a?.url, 'type="url" required placeholder="https://"'))}
    <p class="field-label">En-têtes</p><div data-headers>${(a?.headers || []).map(headerRow).join('')}</div><button type="button" class="btn btn-small" data-more style="margin-bottom:18px">${icon('plus')}En-tête</button>
    ${field('Corps', `<textarea name="body" style="font-family:var(--mono);font-size:.95rem" placeholder='{"text": "{{libelle}} pour {{nom}}"}'>${esc(a?.body || '')}</textarea>`, 'Vide : l’événement complet en JSON. Variables : {{event}}, {{libelle}}, {{date}}, {{nom}}, {{detail}}.')}
    ${a ? `${check('enabled', 'Active', a.enabled)}${field('Secret de signature', input('secret', a.secret, 'readonly'), 'Vérifie l’en-tête X-ICOD-Signature : HMAC-SHA256 de « t.corps ».')}` : ''}
    <div class="actions"><button class="btn btn-main">${a ? 'Enregistrer' : 'Créer'}</button>${a ? '<button type="button" class="link is-danger" data-del>Supprimer</button>' : ''}</div></form>`, 'Automatisation', 'is-wide');
  d.addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) $('[data-headers]', d).insertAdjacentHTML('beforeend', headerRow());
    e.target.closest('[data-less]')?.parentElement.remove();
  });
  onSubmit($('form', d), async (f) => {
    const body = { label: f.get('label'), events: f.getAll('events'), delayHours: Number(f.get('delayHours')), method: f.get('method'), url: f.get('url'), body: f.get('body'), headers: $$('.head-row', d).map((r) => $$('input', r).map((x) => x.value)) };
    if (a) {
      await api.patch(`/connections/automations/${a.id}`, body);
      if (f.has('enabled') !== a.enabled) await api.patch(`/connections/automations/${a.id}`, { enabled: f.has('enabled') });
    } else await api.post('/connections/automations', body);
    d.close();
    await redraw();
  });
  $('[data-del]', d)?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (await confirmBox('Supprimer cette automatisation ?', 'Les appels en attente sont abandonnés.', 'Supprimer', true)) busy(b, async () => (await api.del(`/connections/automations/${a.id}`), d.close(), redraw()));
  });
}

function tokenForm() {
  const d = dialog(`<h2>Nouveau jeton</h2><form>${field('Utilisé par', input('label', '', 'required maxlength="60" placeholder="Raccourci iPhone"'), 'Ce nom figurera dans ton journal.')}${Object.entries(data.scopes).map(([k, l]) => check('scopes', esc(l), k === 'checkin', { value: k })).join('')}${field('Mot de passe actuel', input('current', '', 'type="password" required autocomplete="current-password"'))}<div class="actions"><button class="btn btn-main">Créer le jeton</button></div></form>`, 'Nouveau jeton');
  onSubmit($('form', d), async (f) => {
    const { token } = await api.post('/connections/tokens', { label: f.get('label'), scopes: f.getAll('scopes'), auth: await proveIt(f.get('current')) });
    d.close();
    await redraw();
    const r = dialog(`<h2>Copie ce jeton maintenant</h2><p>Il ne s’affichera plus. Le serveur n’en garde qu’une empreinte.</p><p class="sample" style="white-space:normal;overflow-wrap:anywhere">${esc(token)}</p><div class="actions"><button type="button" class="btn btn-main" data-copy>${icon('copy')}Copier</button><button type="button" class="btn" data-close>C’est fait</button></div>`, 'Jeton');
    $('[data-copy]', r).onclick = () => copyText(token, 'Jeton copié');
  });
}
