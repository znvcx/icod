// Parcours complet dans un vrai navigateur, sur l'instance de démonstration (npm run demo) :
// inscription, canal, proche, enveloppe avec fichier, déclenchement, ouverture, copie hors ligne, retour.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const site = 'http://127.0.0.1:3401';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'icod-parcours-'));
const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];
const open = async (opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'fr-FR', ...opts });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12_000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/40[13]/.test(m.text()) && errors.push(m.text()));
  return p;
};
const step = (s) => console.log('✓', s);
const PASS = 'orage violon patience girafe';
const mail = `parcours${Date.now()}@exemple.org`;
const p = await open();
const shot = (page, n) => page.waitForTimeout(1200).then(() => page.screenshot({ path: `.screenshots/${n}.png` }));

await p.goto(`${site}/#/inscription`);
for (const [k, v] of [['name', 'Alix'], ['email', mail], ['password', PASS], ['again', PASS]]) await p.fill(`[name=${k}]`, v);
await p.click('.btn-main');
await p.waitForSelector('text=Garde ce code de secours');
const recovery = (await p.locator('.code').innerText()).replace(/\s+/g, '-');
await p.check('[name=ok]');
await p.click('.btn-main');
await p.waitForSelector('text=Avant de commencer');
await shot(p, 'e2e-debut');
step('inscription et code de secours');

await p.goto(`${site}/#/connexions`);
await p.click('[data-new-channel]');
await p.click('[data-driver=essai]');
await p.click('dialog .btn-main');
await p.waitForSelector('text=Répond');
step('canal ajouté et essayé');

await p.goto(`${site}/#/proches`);
await p.click('[data-add]');
await p.fill('dialog [name=name]', 'Sacha');
await p.fill('dialog [name=email]', 'sacha@exemple.org');
await p.click('dialog .btn-main');
await p.waitForSelector('.card svg');
await shot(p, 'e2e-carte');
const code = (await p.locator('.card .code').innerText()).replace(/\s+/g, '-');
const url = await p.locator('.card .url').innerText();
await p.click('dialog [data-close]');
step('proche et carte');

fs.writeFileSync(path.join(tmp, 'note.txt'), 'contenu du fichier joint');
await p.goto(`${site}/#/enveloppe/nouvelle`);
await p.click('[data-tpl="0"]');
await p.fill('[name=body]', 'Le notaire est au courant.\nhttps://exemple.org/plan <b>pas du html</b>');
await p.setInputFiles('input[type=file]', path.join(tmp, 'note.txt'));
await p.waitForSelector('.files li');
await p.click('text=Sceller l’enveloppe');
await p.waitForSelector('.envelope');
step('enveloppe scellée avec une pièce jointe');

await p.goto(`${site}/#/deroule`);
await p.click('text=Ajouter un rappel');
await p.click('text=Enregistrer le déroulé');
await p.waitForSelector('text=Déroulé enregistré');
assert.equal(await p.locator('.reminder').count(), 4);
await p.goto(`${site}/#/`);
await p.click('[data-act=start]');
await p.waitForSelector('[data-alive]');
step('veille démarrée');

const friend = await open();
await friend.goto(url);
await friend.fill('[name=code]', '00000-00000-00000-00000-00000-00000');
await friend.click('.btn-main');
await friend.waitForSelector('text=n’est pas le bon');
await friend.fill('[name=code]', code.toLowerCase().replaceAll('-', ' '));
await friend.click('.btn-main');
await friend.waitForSelector('text=Votre code fonctionne');
step('le proche vérifie son code avant l’heure, sans rien voir');

for (let i = 0; i < 16 && !(await p.locator('h1:has-text("sont parties")').count()); i++) {
  if (await p.locator('h1:has-text("rappel")').count()) await shot(p, 'e2e-rappel');
  const before = await p.locator('.steps').innerText();
  await p.click('[data-act=skip]');
  await p.waitForFunction((b) => document.querySelector('.steps') && document.querySelector('.steps').innerText !== b, before);
}
await p.waitForSelector('h1:has-text("sont parties")');
await shot(p, 'e2e-parti');
step('déclenchement');

await friend.goto('about:blank');
await friend.goto(`${url}/${code}`); // comme avec le QR de la carte
await friend.waitForSelector('text=vous a laissé un message');
assert.ok(!friend.url().includes(code), 'le code reste dans l’adresse');
await friend.click('.btn-main');
await friend.waitForSelector('.prose');
assert.match(await friend.locator('.prose').innerText(), /notaire[\s\S]*<b>pas du html<\/b>/);
const [dl] = await Promise.all([friend.waitForEvent('download'), friend.click('[data-file]')]);
assert.equal(fs.readFileSync(await dl.path(), 'utf8'), 'contenu du fichier joint');
await shot(friend, 'e2e-ouverture');
await friend.emulateMedia({ media: 'print' });
assert.equal(await friend.locator('.prose').evaluate((el) => getComputedStyle(el).color), 'rgb(0, 0, 0)', 'une lettre s’imprime en noir');
await shot(friend, 'e2e-impression');
await friend.emulateMedia({ media: null });
step('le proche ouvre sa lettre et son fichier');

await p.goto(`${site}/#/proches`);
await p.click('[data-card]');
await p.click('dialog summary');
const [copy] = await Promise.all([p.waitForEvent('download'), p.click('[data-bundle]')]);
await copy.saveAs(path.join(tmp, 'enveloppe-icod.txt'));
const off = await open({ offline: true });
await off.goto(`file:///${path.resolve('docs/ouvreuse.html').replaceAll('\\', '/')}`);
await off.setInputFiles('#file', path.join(tmp, 'enveloppe-icod.txt'));
await off.fill('#code', code);
await off.click('form button');
await off.waitForSelector('.prose');
assert.match(await off.locator('.prose').innerText(), /notaire/);
const [dl2] = await Promise.all([off.waitForEvent('download'), off.click('li button')]);
assert.equal(fs.readFileSync(await dl2.path(), 'utf8'), 'contenu du fichier joint');
step('l’ouvreuse lit la copie sans réseau');

await p.goto(`${site}/#/`);
await p.click('[data-alive]');
await p.waitForSelector('h1:has-text("Prochain signe de vie")');
step('retour : la veille repart');

await p.goto(`${site}/#/proches`);
await p.click('[data-card]');
await p.click('dialog summary');
await p.click('[data-renew]');
await p.click('[data-yes]');
await p.waitForFunction((c) => { const el = document.querySelector('.card .code'); return el && el.innerText.replace(/\s+/g, '-') !== c; }, code);
await p.click('dialog [data-close]');
await p.goto(`${site}/#/enveloppes`);
await p.waitForSelector('.envelope');
step('nouveau code : les enveloppes suivent');

await p.click('.menu summary');
await p.click('[data-lock]');
await p.waitForSelector('text=Ton coffre est verrouillé');
await p.fill('[name=password]', 'mauvais mot de passe');
await p.click('.sheet .btn-main');
await p.waitForSelector('text=Mot de passe incorrect');
await p.fill('[name=password]', PASS);
await p.click('.sheet .btn-main');
await p.waitForSelector('.envelope');
step('verrouillage et déverrouillage');

const lost = await open();
await lost.goto(`${site}/#/secours`);
for (const [k, v] of [['email', mail], ['code', recovery], ['password', `${PASS} neuf`], ['again', `${PASS} neuf`]]) await lost.fill(`[name=${k}]`, v);
await lost.click('.btn-main');
await lost.waitForSelector('.nav');
await lost.goto(`${site}/#/enveloppes`);
await lost.waitForSelector('text=Une lettre pour toi');
step('coffre retrouvé avec le code de secours');

await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
assert.deepEqual(errors, []);
console.log('Aucune erreur dans la console.');
