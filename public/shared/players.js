// Felles informasjon om spillerplassene. Brukes av både TV-en og kontrolleren,
// slik at fargene alltid er like. Plass 0 = Spiller 1 (rød), plass 1 = Spiller 2 (blå).
(function (root) {
  root.PLAYER_INFO = [
    { name: 'Spiller 1', short: 'RØD', color: '#e8423f', dark: '#8f1d1b', light: '#ff8a7a' },
    { name: 'Spiller 2', short: 'BLÅ', color: '#2f7bf0', dark: '#123f8c', light: '#8cbaff' },
    // Ekstra farger til senere spill med flere spillere.
    { name: 'Spiller 3', short: 'GRØNN', color: '#2fb35a', dark: '#14662f', light: '#8be0a6' },
    { name: 'Spiller 4', short: 'GUL', color: '#f2b81d', dark: '#8a6406', light: '#ffe08a' },
  ];
})(typeof window !== 'undefined' ? window : globalThis);
