// Étirement du mot de passe. Le coût est fixé ici, dans le code : le serveur ne peut pas demander moins.
import { unb64, utf8, randomBytes, b64, passwordKeys } from './crypto.js';

export const KDF = { t: 3, m: 65536, p: 1, dkLen: 32 }; // 64 Mio, 3 passes
export const newSalt = () => b64(randomBytes(16));

const stretch = (password, salt) =>
  new Promise((resolve, reject) => {
    const w = new Worker(new URL('./kdf-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => (w.terminate(), resolve(data));
    w.onerror = () => (w.terminate(), reject(new Error('Le calcul de la clé a échoué. Recharge la page.')));
    w.postMessage({ password: utf8(password.normalize('NFKC')), salt });
  });

/** { kek, auth } : kek ne quitte jamais cet appareil. */
export async function keysFromPassword(password, salt) {
  const bytes = unb64(salt);
  if (bytes.length !== 16) throw new Error('Le serveur a renvoyé un sel invalide.');
  return passwordKeys(await stretch(password, bytes));
}
