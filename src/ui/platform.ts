/** iPhone or iPad. An iPad asks for desktop sites, so it calls itself a Macintosh; only its touch screen gives it away. */
export function isIos(nav: { userAgent: string; maxTouchPoints: number }): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.userAgent.includes('Macintosh') && nav.maxTouchPoints > 1);
}

/** True when the game runs as an installed app in its own window, rather than in a browser tab. */
export function installedApp(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: window-controls-overlay)').matches;
  } catch {
    return false;
  }
}
