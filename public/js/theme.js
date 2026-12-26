// Chargé avant l'affichage, pour éviter un éclair. Sombre par défaut.
{
  document.documentElement.dataset.theme = localStorage.getItem('icod.theme') === 'light' ? 'light' : 'dark';
}
