import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/errors';
import { createBarcodeReader } from '../utils/barcodeReader';
import { AdminDialog } from './AdminDialog';
import { BarcodeIcon } from './Icons';

/** Qué hacer tras leer un código: cerrar la cámara, o seguir leyendo y mostrar el resultado. */
export type ScanResult = { close: true } | { close?: false; ok: boolean; message: string };

interface ScanButtonProps {
  title: string;
  onCode: (code: string) => Promise<ScanResult>;
  /** Con texto junto al icono; sin él, solo el icono (dentro de un buscador). */
  label?: string;
  disabled?: boolean;
  /** Se consulta antes de abrir la cámara; false la deja cerrada. */
  canOpen?: () => boolean;
}

const READ_EVERY_MS = 120;
/** Tiempo que el código debe salir de la vista para poder leerse otra vez. */
const SAME_CODE_MS = 1_200;

/** En una computadora sin cámara, el botón solo estorbaría. */
function mayHaveCamera(): boolean {
  return Boolean(navigator.mediaDevices?.getUserMedia) || window.matchMedia?.('(pointer: coarse)').matches === true;
}

export function ScanButton({ title, onCode, label, disabled = false, canOpen }: ScanButtonProps) {
  const [open, setOpen] = useState(false);
  const [available] = useState(mayHaveCamera);
  if (!available) return null;
  return (
    <>
      <button
        type="button"
        className={label ? 'mj-btn mj-btn-secondary' : 'mj-scan-btn'}
        onClick={() => {
          if (!canOpen || canOpen()) setOpen(true);
        }}
        disabled={disabled}
        aria-label={label ? undefined : 'Escanear con la cámara'}
        title={label ? undefined : 'Escanear con la cámara'}
      >
        <BarcodeIcon size={20} />
        {label && <span>{label}</span>}
      </button>
      {open && <ScannerDialog title={title} onCode={onCode} onClose={() => setOpen(false)} />}
    </>
  );
}

function cameraError(err: unknown): string {
  switch ((err as { name?: string } | null)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'La cámara está bloqueada para este sitio. Permítela en los ajustes del navegador y vuelve a abrir el lector.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No encontramos una cámara en este equipo.';
    case 'NotReadableError':
      return 'Otra aplicación está usando la cámara. Ciérrala y vuelve a abrir el lector.';
    default:
      return 'No se pudo abrir el lector. Recarga la página e intenta de nuevo.';
  }
}

function ScannerDialog({ title, onCode, onClose }: { title: string; onCode: ScanButtonProps['onCode']; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const handlers = useRef({ onCode, onClose });
  handlers.current = { onCode, onClose };
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [looking, setLooking] = useState(false);
  const [torch, setTorch] = useState<boolean | null>(null);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let audio: AudioContext | null = null;

    function signal(ok: boolean) {
      navigator.vibrate?.(ok ? 60 : [60, 60, 60]);
      try {
        audio ??= new AudioContext();
        const tone = audio.createOscillator();
        const volume = audio.createGain();
        volume.gain.value = 0.08;
        tone.frequency.value = ok ? 1_320 : 330;
        tone.connect(volume).connect(audio.destination);
        tone.start();
        tone.stop(audio.currentTime + (ok ? 0.09 : 0.22));
      } catch {
        // Sin sonido igual se ve el resultado.
      }
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('La cámara solo funciona cuando el sistema se abre con una dirección https.');
        setStarting(false);
        return;
      }
      try {
        const [media, reader] = await Promise.all([
          navigator.mediaDevices
            .getUserMedia({
              audio: false,
              video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
            })
            .then((opened) => {
              // Se cerró la ventana mientras el navegador pedía permiso: no dejar la cámara encendida.
              if (stopped) opened.getTracks().forEach((track) => track.stop());
              stream = opened;
              return opened;
            }),
          createBarcodeReader(),
        ]);
        const video = videoRef.current;
        if (stopped || !video) return;
        const track = media.getVideoTracks()[0];
        trackRef.current = track;
        if ((track.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) setTorch(false);
        track.addEventListener('ended', () => {
          if (!stopped) setError('La cámara se detuvo. Cierra el lector y vuelve a abrirlo.');
        });
        video.srcObject = media;
        await video.play();
        if (stopped) return;
        setStarting(false);

        let candidate: string | null = null;
        let last: string | null = null;
        let lastSeen = 0;
        const loop = async () => {
          const code = video.readyState >= 2 ? await reader.read(video).catch(() => null) : null;
          if (stopped) return;
          const now = Date.now();
          if (code && code === last && now - lastSeen < SAME_CODE_MS) {
            lastSeen = now;
          } else if (code && code === candidate) {
            // Dos lecturas seguidas iguales: descarta las equivocadas, comunes con etiquetas gastadas.
            candidate = null;
            setLooking(true);
            let outcome: ScanResult;
            try {
              outcome = await handlers.current.onCode(code);
            } catch (err) {
              outcome = {
                ok: false,
                message: err instanceof ApiError ? err.message : 'No se pudo buscar el código. Revisa la conexión.',
              };
            }
            if (stopped) return;
            setLooking(false);
            last = code;
            lastSeen = Date.now();
            signal(outcome.close === true || outcome.ok);
            if (outcome.close) {
              handlers.current.onClose();
              return;
            }
            setResult({ ok: outcome.ok, message: outcome.message });
          } else {
            candidate = code;
          }
          timer = window.setTimeout(() => void loop(), READ_EVERY_MS);
        };
        void loop();
      } catch (err) {
        if (stopped) return;
        stream?.getTracks().forEach((track) => track.stop());
        setError(cameraError(err));
        setStarting(false);
      }
    }

    void start();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      // Deja terminar el último sonido.
      window.setTimeout(() => void audio?.close().catch(() => undefined), 400);
    };
  }, []);

  function toggleTorch() {
    const next = !torch;
    trackRef.current
      ?.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] })
      .then(() => setTorch(next))
      .catch(() => setTorch(null));
  }

  return (
    <AdminDialog titleId="scanner-title" title={title} onClose={onClose} className="mj-scanner">
      {error ? (
        <p className="mj-scanner-error" role="alert">
          {error}
        </p>
      ) : (
        <>
          <div className="mj-scanner-view">
            <video ref={videoRef} playsInline muted aria-label="Vista de la cámara" />
            <span className="mj-scanner-frame" aria-hidden="true" />
            {starting && <span className="mj-scanner-wait">Abriendo la cámara…</span>}
          </div>
          <div className="mj-scanner-foot">
            <p
              className={`mj-scanner-result ${result && !looking ? (result.ok ? 'is-ok' : 'is-error') : ''}`}
              role="status"
              aria-live="polite"
            >
              {looking ? 'Buscando…' : (result?.message ?? 'Apunta al código de barras, con las líneas verticales.')}
            </p>
            {torch !== null && (
              <button type="button" className="mj-btn mj-btn-secondary mj-btn-sm" aria-pressed={torch} onClick={toggleTorch}>
                {torch ? 'Apagar linterna' : 'Linterna'}
              </button>
            )}
          </div>
        </>
      )}
    </AdminDialog>
  );
}
