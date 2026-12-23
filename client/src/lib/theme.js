// Thème de l'app : 'auto' suit le réglage du téléphone, 'light' et 'dark' le forcent.
// Le choix est rangé dans les réglages (gb_settings) ; on l'applique avant le premier affichage pour éviter un flash.
export function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === 'light' || mode === 'dark') root.dataset.theme = mode;
  else delete root.dataset.theme;
}

export function savedTheme() {
  try {
    return JSON.parse(localStorage.getItem('gb_settings') || '{}').theme || 'auto';
  } catch {
    return 'auto';
  }
}
