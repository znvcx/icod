// Chargé avant l'affichage, pour éviter un éclair clair en mode sombre.
{
  const t = localStorage.getItem('icod.theme');
  if (t) document.documentElement.dataset.theme = t;
}
