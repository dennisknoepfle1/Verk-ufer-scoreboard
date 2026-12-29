import jsQR from 'jsqr';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { ui } from '@/components/ui';

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };

/**
 * Kamera-Scanner für die QR-Codes an den Schlüsseln (Inhalt nur Text, z. B. „#88“). Läuft dauerhaft:
 * jeder neue Code wird gemeldet, derselbe Code erst wieder nach 4 Sekunden. Nutzt den eingebauten Barcode-Leser des
 * Browsers (Android/Chrome), sonst jsQR (iPhone/Safari).
 */
export function QrScanner({ onCode, paused }: { onCode: (text: string) => void; paused?: boolean }) {
  const host = useRef<View>(null);
  const cb = useRef(onCode);
  cb.current = onCode;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState<null | boolean>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = host.current as unknown as HTMLElement | null;
    if (!el) return;
    let stream: MediaStream | null = null;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const last = { text: '', at: 0 };

    const video = document.createElement('video');
    video.setAttribute('playsinline', 'true');
    video.muted = true;
    Object.assign(video.style, { width: '100%', height: '100%', objectFit: 'cover', display: 'block' });
    el.appendChild(video);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const Native = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    let detector: Detector | null = null;
    try {
      detector = Native ? new Native({ formats: ['qr_code'] }) : null;
    } catch {
      detector = null;
    }

    const report = (text: string) => {
      const t = text.trim();
      if (!t) return;
      const now = Date.now();
      if (t === last.text && now - last.at < 4000) return;
      last.text = t;
      last.at = now;
      cb.current(t);
    };

    const tick = async () => {
      if (stop) return;
      try {
        if (!pausedRef.current && video.readyState >= 2 && video.videoWidth) {
          if (detector) {
            const codes = await detector.detect(video);
            if (codes[0]) report(codes[0].rawValue);
          } else if (ctx) {
            const scale = Math.min(1, 640 / video.videoWidth);
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
            if (code?.data) report(code.data);
          }
        }
      } catch {
        /* einzelnes Bild nicht lesbar: weiter */
      }
      timer = setTimeout(tick, 120);
    };

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (stop) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        const track = stream.getVideoTracks()[0];
        trackRef.current = track;
        const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
        if (caps.torch) setTorch(false);
        tick();
      } catch (e) {
        const name = (e as { name?: string })?.name;
        setError(
          name === 'NotAllowedError'
            ? 'Kamera nicht erlaubt. Bitte in den Browser-Einstellungen die Kamera für diese Seite erlauben und neu laden.'
            : 'Kamera konnte nicht gestartet werden. Unten kannst du die Nummer auch eintippen.',
        );
      }
    })();

    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      trackRef.current = null;
      video.remove();
    };
  }, []);

  async function toggleTorch() {
    const t = trackRef.current;
    if (!t) return;
    const on = !torch;
    try {
      await t.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorch(on);
    } catch {
      setTorch(null);
    }
  }

  return (
    <View style={styles.wrap}>
      <View ref={host} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={styles.shade} />
      <View pointerEvents="none" style={styles.frame}>
        <View style={[styles.corner, styles.tl]} {...ui('inv-corner')} />
        <View style={[styles.corner, styles.tr]} {...ui('inv-corner')} />
        <View style={[styles.corner, styles.bl]} {...ui('inv-corner')} />
        <View style={[styles.corner, styles.br]} {...ui('inv-corner')} />
        {!paused && !error && <View style={styles.laser} {...ui('inv-laser')} />}
      </View>
      <View pointerEvents="none" style={styles.label}>
        <Text style={styles.labelText}>● SCANNER AKTIV</Text>
      </View>
      {error && (
        <View style={styles.err}>
          <Text style={styles.errText}>{error}</Text>
        </View>
      )}
      {paused && !error && (
        <View pointerEvents="none" style={styles.pause}>
          <Text style={styles.pauseText}>Pause</Text>
        </View>
      )}
      {torch !== null && (
        <Pressable onPress={toggleTorch} style={styles.torch} accessibilityRole="button">
          <Text style={{ fontSize: 22 }}>{torch ? '🔦' : '💡'}</Text>
        </Pressable>
      )}
    </View>
  );
}

const C = 26;
const styles = StyleSheet.create({
  wrap: { width: '100%', aspectRatio: 16 / 10, maxHeight: 300, backgroundColor: '#000', borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  shade: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.18)' },
  frame: { position: 'absolute', top: '14%', bottom: '14%', left: '50%', marginLeft: -110, width: 220 },
  corner: { position: 'absolute', width: C, height: C, borderColor: '#ff4552' },
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 14 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 14 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 14 },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 14 },
  laser: { left: 10, right: 10, height: 2, backgroundColor: '#ff4552', top: '50%' },
  label: { position: 'absolute', left: 12, bottom: 10, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  labelText: { color: '#5cc98f', fontWeight: '800', fontSize: 11, letterSpacing: 1.2 },
  err: { position: 'absolute', left: 0, right: 0, bottom: 0, top: 0, alignItems: 'center', justifyContent: 'center', padding: 18, backgroundColor: 'rgba(0,0,0,0.8)' },
  errText: { color: '#fff', fontWeight: '700', textAlign: 'center' },
  pause: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
  pauseText: { color: '#fff', fontWeight: '800', fontSize: 18 },
  torch: { position: 'absolute', right: 10, top: 10, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', borderColor: 'rgba(255,255,255,0.25)', borderWidth: 1 },
});
