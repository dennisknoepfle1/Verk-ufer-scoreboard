// Kiosk-Hilfen für Bildschirme ohne Bedienung (Terminal, Fernseher in der Empfangshalle):
// eigenes App-Manifest (Vollbild), ein Tipp/Klick oder eine Taste auf der Fernbedienung schaltet auf Vollbild,
// und der Bildschirm bleibt an (Wake Lock), solange die Seite offen ist.
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

export function useKiosk(manifest: string) {
  const [full, setFull] = useState(true);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const old = link?.getAttribute('href');
    link?.setAttribute('href', manifest);

    let lock: { release: () => Promise<void> } | null = null;
    const wake = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
        if (document.visibilityState === 'visible' && nav.wakeLock) lock = await nav.wakeLock.request('screen');
      } catch {
        // Nicht unterstützt oder abgelehnt: dann regelt das Gerät das Abschalten.
      }
    };
    // Als installierte App (display: fullscreen) oder Browser-Vollbild gilt der Bildschirm als „voll“.
    const check = () => {
      const standalone = window.matchMedia?.('(display-mode: fullscreen)').matches || window.matchMedia?.('(display-mode: standalone)').matches;
      const big = window.innerHeight >= screen.height - 2 && window.innerWidth >= screen.width - 2;
      setFull(!!(document.fullscreenElement || standalone || big));
    };
    const go = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => undefined);
      wake();
    };
    check();
    wake();
    document.addEventListener('visibilitychange', wake);
    document.addEventListener('pointerdown', go);
    document.addEventListener('keydown', go);
    document.addEventListener('fullscreenchange', check);
    window.addEventListener('resize', check);
    return () => {
      if (old) link?.setAttribute('href', old);
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('pointerdown', go);
      document.removeEventListener('keydown', go);
      document.removeEventListener('fullscreenchange', check);
      window.removeEventListener('resize', check);
      lock?.release().catch(() => undefined);
    };
  }, [manifest]);
  return full;
}
