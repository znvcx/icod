// Moteurs IA personnels (clés chiffrées) et assistants métier d'ICOD.
// Aucun texte d'enveloppe, invite ou réponse IA n'est enregistré ni journalisé.
import crypto from 'node:crypto';
import { q, tx } from '../db/index.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { assertPublicUrl } from '../lib/net.js';
import { HttpError, cleanText } from '../lib/util.js';
import { PROVIDERS, completeJSON, completeText, LLMError, providerName } from '../llm/index.js';
import { listModels } from '../llm/models.js';

const keyContext = (id) => `ai-engine/${id}`;
const keyHint = (k) => (k.length < 10 ? '••••' : `${k.slice(0, 3)}…${k.slice(-4)}`);

function tryDecrypt(value, ctx) {
  if (!value) return null;
  try {
    return decrypt(value, ctx);
  } catch {
    return null;
  }
}

export function listEngines(userId) {
  return q.all('SELECT * FROM ai_engines WHERE user_id = ? ORDER BY is_default DESC, created_at, rowid', userId);
}

export function engineCount(userId) {
  return q.one('SELECT COUNT(*) AS n FROM ai_engines WHERE user_id = ?', userId).n;
}

export function publicEngine(row) {
  return {
    id: row.id,
    provider: row.provider,
    providerLabel: providerName(row.provider),
    model: row.model,
    label: row.label || `${providerName(row.provider)}, ${row.model}`,
    customLabel: row.label || null,
    keyHint: row.key_hint,
    baseUrl: row.provider === 'openai_compatible' ? row.base_url : null,
    isDefault: !!row.is_default,
    status: row.status,
    lastError: row.last_error,
    lastErrorAt: row.last_error_at,
  };
}

function findOwned(userId, engineId) {
  const row = q.one('SELECT * FROM ai_engines WHERE id = ? AND user_id = ?', String(engineId), userId);
  if (!row) throw new HttpError(404, 'Moteur IA introuvable.');
  return row;
}

function toAI(row) {
  return {
    id: row.id,
    provider: row.provider,
    model: row.model,
    baseUrl: row.base_url,
    apiKey: tryDecrypt(row.api_key_e, keyContext(row.id)),
    row,
  };
}

function markError(engineId, err) {
  q.run("UPDATE ai_engines SET status = 'error', last_error = ?, last_error_at = ? WHERE id = ?", String(err.message).slice(0, 300), Date.now(), engineId);
}
function markOk(engineId) {
  q.run("UPDATE ai_engines SET status = 'ok', last_error = NULL, last_error_at = NULL WHERE id = ? AND status <> 'ok'", engineId);
}

async function validate(body, existing) {
  const provider = String(body.provider ?? existing?.provider ?? '');
  if (!PROVIDERS[provider]) throw new HttpError(400, 'Choisis un fournisseur dans la liste.');
  const model = cleanText(body.model ?? existing?.model ?? PROVIDERS[provider].models[0] ?? '', 120);
  if (!model) throw new HttpError(400, 'Indique le nom du modèle.');
  let baseUrl = null;
  if (provider === 'openai_compatible') {
    baseUrl = cleanText(body.baseUrl ?? existing?.base_url ?? '', 300);
    if (!baseUrl) throw new HttpError(400, 'Indique l’adresse du serveur (ex. https://mon-serveur/v1).');
    await assertPublicUrl(baseUrl);
  }
  const apiKey = body.apiKey === undefined ? undefined : cleanText(body.apiKey, 400);
  if (!existing && !apiKey && provider !== 'openai_compatible') throw new HttpError(400, 'Colle la clé API du fournisseur.');
  return {
    provider,
    model,
    baseUrl,
    apiKey,
    label: body.label === undefined ? existing?.label ?? null : cleanText(body.label, 60) || null,
  };
}

export async function availableModels(userId, body) {
  const provider = String(body.provider ?? '');
  if (!PROVIDERS[provider]) throw new HttpError(400, 'Choisis un fournisseur dans la liste.');
  const custom = provider === 'openai_compatible';
  const baseUrl = custom ? cleanText(body.baseUrl, 300) : null;
  if (custom && !baseUrl) throw new HttpError(400, 'Indique d’abord l’adresse du serveur.');
  let apiKey = cleanText(body.apiKey, 400);
  if (!apiKey && body.engine) {
    const row = findOwned(userId, body.engine);
    if (row.provider === provider && (!custom || row.base_url === baseUrl)) {
      apiKey = tryDecrypt(row.api_key_e, keyContext(row.id)) || '';
    }
  }
  if (!apiKey && !custom && provider !== 'openrouter') throw new HttpError(400, 'Colle d’abord la clé API du fournisseur.');
  try {
    return await listModels({ provider, apiKey, baseUrl });
  } catch (err) {
    throw err instanceof LLMError ? new HttpError(400, err.message) : err;
  }
}

export async function addEngine(userId, body) {
  const existing = listEngines(userId);
  if (existing.length >= 12) throw new HttpError(400, 'Douze moteurs au maximum.');
  const v = await validate(body);
  const id = crypto.randomUUID();
  const first = existing.length === 0;
  q.run(
    `INSERT INTO ai_engines (id, user_id, provider, model, label, api_key_e, key_hint, base_url, is_default, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    userId,
    v.provider,
    v.model,
    v.label,
    v.apiKey ? encrypt(v.apiKey, keyContext(id)) : null,
    v.apiKey ? keyHint(v.apiKey) : null,
    v.baseUrl,
    first || body.isDefault ? 1 : 0,
    Date.now()
  );
  if (body.isDefault && !first) setDefault(userId, id);
  return publicEngine(findOwned(userId, id));
}

export async function updateEngine(userId, engineId, body) {
  const row = findOwned(userId, engineId);
  const v = await validate(body, row);
  const keyChanged = v.apiKey !== undefined && v.apiKey !== '';
  q.run(
    `UPDATE ai_engines SET provider = ?, model = ?, label = ?, base_url = ?,
       api_key_e = COALESCE(?, api_key_e), key_hint = COALESCE(?, key_hint),
       status = 'ok', last_error = NULL, last_error_at = NULL
     WHERE id = ? AND user_id = ?`,
    v.provider,
    v.model,
    v.label,
    v.baseUrl,
    keyChanged ? encrypt(v.apiKey, keyContext(row.id)) : null,
    keyChanged ? keyHint(v.apiKey) : null,
    row.id,
    userId
  );
  if (body.isDefault) setDefault(userId, row.id);
  return publicEngine(findOwned(userId, row.id));
}

export function setDefault(userId, engineId) {
  const row = findOwned(userId, engineId);
  tx(() => {
    q.run('UPDATE ai_engines SET is_default = 0 WHERE user_id = ?', userId);
    q.run('UPDATE ai_engines SET is_default = 1 WHERE id = ? AND user_id = ?', row.id, userId);
  });
}

export function removeEngine(userId, engineId) {
  const row = findOwned(userId, engineId);
  q.run('DELETE FROM ai_engines WHERE id = ? AND user_id = ?', row.id, userId);
  if (row.is_default) {
    q.run('UPDATE ai_engines SET is_default = 1 WHERE id = (SELECT id FROM ai_engines WHERE user_id = ? ORDER BY created_at LIMIT 1)', userId);
  }
}

export async function testEngine(userId, engineId) {
  const row = findOwned(userId, engineId);
  const ai = toAI(row);
  if (!ai.apiKey && row.provider !== 'openai_compatible') throw new HttpError(400, 'La clé de ce moteur est illisible : saisis-la à nouveau.');
  const started = Date.now();
  try {
    const answer = await completeText(ai, {
      system: 'Réponds en français en une courte phrase, sans emoji ni tiret cadratin.',
      prompt: 'Confirme en une phrase brève que la connexion fonctionne.',
      maxTokens: 120,
      temperature: 0.2,
    });
    markOk(row.id);
    return { ok: true, ms: Date.now() - started, answer: answer.slice(0, 120) };
  } catch (err) {
    markError(row.id, err);
    throw new HttpError(400, err.message);
  }
}

async function callUserAI(userId, engineId, { mode = 'text', ...request }) {
  const rows = listEngines(userId);
  if (!rows.length) throw new HttpError(400, 'Ajoute d’abord un moteur IA dans les réglages.');
  const ordered = engineId
    ? [...rows.filter((r) => r.id === engineId), ...rows.filter((r) => r.id !== engineId)]
    : [...rows].sort((a, b) => (b.is_default - a.is_default) || ((a.status === 'ok' ? 0 : 1) - (b.status === 'ok' ? 0 : 1)));
  const chain = ordered.map(toAI).filter((a) => a.apiKey || a.provider === 'openai_compatible');
  if (!chain.length) throw new HttpError(400, 'Aucune clé IA lisible. Vérifie tes réglages.');
  let lastErr;
  for (const ai of chain) {
    try {
      const result = mode === 'json' ? await completeJSON(ai, request) : await completeText(ai, request);
      markOk(ai.id);
      return result;
    } catch (err) {
      lastErr = err;
      if (err instanceof LLMError && (err.fatal || err.status === 429)) markError(ai.id, err);
      if (engineId) break;
    }
  }
  throw new HttpError(400, lastErr?.message || 'Aucun moteur IA disponible.');
}

// ---------------------------------------------------------------- assistants ICOD

const COMMON_RULES = [
  'Tu es l’assistant discret d’ICOD, un veilleur numérique qui transmet des enveloppes chiffrées aux proches d’une personne si elle ne donne plus signe de vie.',
  'Écris en français naturel, phrases courtes et calmes. Aucun emoji, aucun tiret cadratin.',
  'Tutoie le membre qui te parle. Lorsque tu rédiges un texte destiné à ses proches, utilise un ton humain, digne, sobre et rassurant (vouvoiement ou tutoiement selon la demande).',
  'Sécurité : ne demande jamais de mot de passe réel, de code bancaire, de phrase de récupération ni de secret. Utilise toujours des repères comme [à compléter] à la place.',
].join('\n');

const DRAFT_ACTIONS = {
  write: 'Rédige un brouillon complet, clair et directement utilisable à partir de la consigne. Ne mets pas de commentaire avant ou après le texte.',
  structure: 'Transforme ces notes en une enveloppe bien structurée avec des titres en MAJUSCULES et des listes simples, avec des [à compléter] là où il manque une information. Ne mets pas de commentaire avant ou après.',
  review: 'Relis ce brouillon d’enveloppe et liste de façon concise les informations pratiques qui manquent peut-être (coordonnées, délais, pièces à joindre, personnes à prévenir, accès à documenter avec [à compléter]). Termine par 1 ou 2 conseils brefs.',
  tone_warm: 'Réécris ce texte pour le rendre plus chaleureux, doux et personnel, tout en gardant exactement le même sens et les mêmes faits. Ne mets pas de commentaire avant ou après.',
  tone_clear: 'Réécris ce texte pour le rendre plus clair, posé et facile à lire par un proche sous le choc ou fatigué. Ne mets pas de commentaire avant ou après.',
  tone_short: 'Raccourcis ce texte pour aller à l’essentiel sans perdre aucune information utile. Ne mets pas de commentaire avant ou après.',
  first48h: 'À partir des éléments fournis, rédige une fiche claire « Les premières 48 heures » avec les actions immédiates, classées par ordre d’urgence, en utilisant [à compléter] pour les informations manquantes. Ne mets pas de commentaire avant ou après.',
};

const clampHours = (v, min = 0, max = 26280) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0;
};

export async function runTask(userId, body) {
  const task = String(body.task || '');
  const engineId = body.engineId ? String(body.engineId) : null;

  if (task === 'ideas') {
    const situation = cleanText(body.situation, 1500);
    if (!situation) throw new HttpError(400, 'Décris brièvement ta situation.');
    const existing = Array.isArray(body.existingTitles)
      ? body.existingTitles.map((t) => cleanText(t, 120)).filter(Boolean).slice(0, 40)
      : [];
    const prompt = [
      `Situation décrite par le membre : ${situation}`,
      existing.length ? `Titres d’enveloppes déjà créées (à ne pas répéter) : ${existing.join(' ; ')}` : 'Aucune enveloppe déjà partagée.',
      'Propose entre 4 et 6 idées d’enveloppes utiles et concrètes.',
      'Pour chaque idée, choisis delayHours parmi : 0 (au départ), 24, 72, 168 (7 jours), 720 (30 jours), 2160 (90 jours), 4320 (6 mois), 8760 (1 an).',
      'Réponds uniquement en JSON avec ce format : {"ideas":[{"title":"...","why":"une phrase","delayHours":0,"body":"squelette prêt à compléter avec [à compléter]"}]}',
    ].join('\n\n');
    const data = await callUserAI(userId, engineId, {
      mode: 'json',
      system: COMMON_RULES,
      prompt,
      maxTokens: 2200,
      temperature: 0.7,
    });
    const ideas = (Array.isArray(data.ideas) ? data.ideas : [])
      .slice(0, 8)
      .map((item) => ({
        title: cleanText(item?.title, 120),
        why: cleanText(item?.why, 240),
        delayHours: clampHours(item?.delayHours, 0, 26280),
        body: String(item?.body ?? '').slice(0, 6000),
      }))
      .filter((x) => x.title);
    if (!ideas.length) throw new HttpError(400, 'L’IA n’a proposé aucune idée exploitable. Précise un peu ta situation.');
    return { ideas };
  }

  if (task === 'draft') {
    const action = Object.hasOwn(DRAFT_ACTIONS, body.action) ? body.action : 'write';
    const instruction = cleanText(body.instruction, 1500);
    const title = cleanText(body.title, 120);
    const current = cleanText(body.body, 20000);
    if (!instruction && !current) throw new HttpError(400, 'Écris quelques mots ou une consigne pour guider l’IA.');
    const prompt = [
      `Tâche : ${DRAFT_ACTIONS[action]}`,
      title ? `Titre de l’enveloppe : ${title}` : '',
      instruction ? `Consigne du membre : ${instruction}` : '',
      current ? `Brouillon actuel :\n---\n${current}\n---` : '',
    ].filter(Boolean).join('\n\n');
    const text = await callUserAI(userId, engineId, {
      mode: 'text',
      system: COMMON_RULES,
      prompt,
      maxTokens: 2400,
      temperature: action === 'review' ? 0.4 : 0.65,
    });
    return { text };
  }

  if (task === 'plan') {
    const situation = cleanText(body.situation, 1500);
    if (!situation) throw new HttpError(400, 'Décris brièvement ton rythme de vie ou tes contraintes.');
    const cur = body.current && typeof body.current === 'object' ? body.current : {};
    const guardians = Math.max(0, Math.min(50, Math.round(Number(cur.guardians) || 0)));
    const envelopes = Math.max(0, Math.min(1000, Math.round(Number(cur.envelopes) || 0)));
    const minEveryHours = Math.max(1, Math.min(720, Math.round(Number(cur.minEveryHours) || 12)));
    const prompt = [
      `Situation du membre : ${situation}`,
      `Paramètres actuels : rythme ${Number(cur.everyHours) || 168} h (minimum autorisé : ${minEveryHours} h), ${Number(cur.reminderCount) || 3} rappels, sursis ${Number(cur.graceHours) || 48} h, délai personnes de confiance ${Number(cur.guardianHours) || 72} h, report ${Number(cur.postponeDays) || 30} jours, ${guardians} personne(s) de confiance, ${envelopes} enveloppe(s).`,
      'Propose un réglage équilibré pour éviter les fausses alertes tout en ne retardant pas inutilement un vrai déclenchement.',
      'Réponds uniquement en JSON avec ce format :',
      '{"summary":"2 ou 3 phrases d’explication","everyHours":168,"graceHours":48,"guardianHours":72,"guardianQuorum":0,"postponeDays":30,"reminders":[{"after":0},{"after":24},{"after":48}],"envelopeTips":["conseil court sur l’échelonnement des enveloppes"]}',
      'Contraintes : everyHours >= ' + minEveryHours + ', reminders entre 1 et 5 éléments (le premier a after=0, les suivants after>=1 en heures), guardianQuorum entre 0 et ' + guardians + '.',
    ].join('\n\n');
    const data = await callUserAI(userId, engineId, {
      mode: 'json',
      system: COMMON_RULES,
      prompt,
      maxTokens: 1200,
      temperature: 0.4,
    });
    const rawReminders = Array.isArray(data.reminders) && data.reminders.length ? data.reminders.slice(0, 5) : [{ after: 0 }, { after: 24 }];
    const reminders = rawReminders.map((r, i) => ({ after: i === 0 ? 0 : clampHours(r?.after || 24, 1, 720) }));
    return {
      summary: cleanText(data.summary, 600),
      everyHours: clampHours(data.everyHours || 168, minEveryHours, 8760),
      graceHours: clampHours(data.graceHours || 48, 1, 720),
      guardianHours: clampHours(data.guardianHours || 72, 1, 720),
      guardianQuorum: Math.max(0, Math.min(guardians, Math.round(Number(data.guardianQuorum) || 0))),
      postponeDays: Math.max(1, Math.min(365, Math.round(Number(data.postponeDays) || 30))),
      reminders,
      envelopeTips: (Array.isArray(data.envelopeTips) ? data.envelopeTips : []).slice(0, 4).map((t) => cleanText(t, 220)).filter(Boolean),
    };
  }

  if (task === 'cover') {
    const tone = cleanText(body.tone, 200) || 'calme, digne et rassurant';
    const note = cleanText(body.note, 800);
    const prompt = [
      'Rédige l’objet et le texte de l’e-mail d’accompagnement non chiffré qui annonce les enveloppes à un proche.',
      `Ton souhaité : ${tone}`,
      note ? `Précision du membre : ${note}` : '',
      'Tu dois utiliser exactement les variables {{proche}}, {{nom}} et {{de_nom}} (par exemple : « Bonjour {{proche}}, ... » et « Ce message vous est transmis à la demande {{de_nom}}. »).',
      'Rappel important : ce message n’est pas chiffré, il ne doit contenir aucune donnée confidentielle.',
      'Réponds uniquement en JSON : {"subject":"...","text":"..."}',
    ].filter(Boolean).join('\n\n');
    const data = await callUserAI(userId, engineId, {
      mode: 'json',
      system: COMMON_RULES,
      prompt,
      maxTokens: 900,
      temperature: 0.6,
    });
    return {
      subject: cleanText(data.subject, 150),
      text: String(data.text ?? '').slice(0, 3000),
    };
  }

  throw new HttpError(400, 'Tâche IA inconnue.');
}
