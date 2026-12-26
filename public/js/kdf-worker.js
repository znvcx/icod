// Argon2id dans un fil à part : l'écran reste fluide pendant le calcul.
import { argon2id } from '../vendor/noble/argon2.js';
import { KDF } from './kdf.js';

self.onmessage = ({ data }) => {
  const out = argon2id(data.password, data.salt, KDF);
  self.postMessage(out, [out.buffer]);
};
