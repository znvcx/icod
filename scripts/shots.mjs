// Captures d'écran avec le Chrome installé : npm run demo dans un terminal, puis
//   node scripts/shots.mjs [--mobile] [--light] [--out=dossier] [page…]
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const pages = args.filter((a) => !a.startsWith('--'));
const mobile = args.includes('--mobile');
const light = args.includes('--light');
const out = opt('out', '.screenshots');
const site = opt('site', 'http://127.0.0.1:3401');
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 }, deviceScaleFactor: 1.5, locale: 'fr-FR', timezoneId: 'Europe/Zurich' });
page.on('console', (m) => m.type() === 'error' && console.log('console :', m.text()));
page.on('pageerror', (e) => console.log('erreur :', e.message));
const name = (p) => `${out}/${p.replace(/\W+/g, '-') || 'accueil'}${mobile ? '-mobile' : ''}${light ? '-clair' : ''}.png`;
const shoot = async (p) => {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: name(p), fullPage: args.includes('--full') });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide > 0) console.log(`${p} déborde de ${wide} px`);
};
if (light) await page.addInitScript(() => localStorage.setItem('icod.theme', 'light'));
await page.goto(site);
if (pages.includes('public')) await shoot('public');
for (const p of ['inscription', 'connexion']) if (pages.includes(p)) (await page.goto(`${site}/#/${p}`), await shoot(p));
await page.goto(`${site}/#/connexion`);
await page.fill('[name=email]', 'demo@exemple.org');
await page.fill('[name=password]', 'phare brume cartable tilleul');
await page.click('.btn-main');
await page.waitForSelector('.nav');
for (const p of pages.filter((x) => !['public', 'inscription', 'connexion'].includes(x))) {
  await page.goto(`${site}/#/${p === 'home' ? '' : p}`);
  await shoot(p);
}
await browser.close();
