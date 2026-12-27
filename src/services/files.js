// Envoi d'une pièce jointe déchiffrée du coffre serveur.
import { decryptBytes } from '../lib/crypto.js';

export const sendFile = (res, f) => res.type('application/octet-stream').send(decryptBytes(f.data, `file/${f.id}`));
