/**
 * Registre des destinations d'export. Pour en ajouter une : un fichier ici, une ligne dans PLACES.
 * Le formulaire de l'application se construit tout seul d'après `fields`, comme pour les canaux.
 *
 * check(config, save) vérifie qu'on peut vraiment y écrire ; il lève une erreur lisible sinon.
 * put(config, { folder, name, size, stream, emails }) dépose un fichier et renvoie { ref, url }.
 * remove(config, ref) retire ce qui a été déposé, et rien d'autre.
 * authorize : { start(config), finish(config, pending) } si la destination demande une autorisation à part.
 */
import gdrive from './gdrive.js';
import webdav from './webdav.js';

export const PLACES = Object.fromEntries([gdrive, webdav].map((d) => [d.id, d]));
export const describePlaces = () => Object.values(PLACES).map(({ id, name, about, site, steps, fields, authorize }) => ({ id, name, about, site, steps, fields, authorize: !!authorize }));
