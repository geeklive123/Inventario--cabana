/** Lee códigos de barras de un video: con el lector del navegador si existe (Android), o con uno propio (iPhone). */
export interface BarcodeReader {
  read: (video: HTMLVideoElement) => Promise<string | null>;
}

interface NativeDetector {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string; boundingBox: DOMRectReadOnly }>>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats: () => Promise<string[]>;
}

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];

async function nativeReader(): Promise<BarcodeReader | null> {
  const Detector = (window as Window & { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = await Detector.getSupportedFormats();
    const formats = FORMATS.filter((format) => supported.includes(format));
    if (!formats.includes('ean_13') || !formats.includes('code_128')) return null;
    const detector = new Detector({ formats });
    return {
      read: async (video) => {
        const found = await detector.detect(video);
        // Con varias etiquetas a la vista gana la más cercana al centro.
        const distance = (box: DOMRectReadOnly) =>
          Math.hypot(box.x + box.width / 2 - video.videoWidth / 2, box.y + box.height / 2 - video.videoHeight / 2);
        found.sort((a, b) => distance(a.boundingBox) - distance(b.boundingBox));
        return found[0]?.rawValue ?? null;
      },
    };
  } catch {
    return null;
  }
}

async function bundledReader(): Promise<BarcodeReader> {
  const { createZxingReader } = await import('./zxingReader');
  return createZxingReader();
}

export async function createBarcodeReader(): Promise<BarcodeReader> {
  return (await nativeReader()) ?? (await bundledReader());
}

/** El mismo código de barras puede leerse con o sin el cero inicial (UPC y EAN). */
export function barcodeCandidates(raw: string): string[] {
  const code = raw.trim();
  if (/^0\d{12}$/.test(code)) return [code, code.slice(1)];
  if (/^\d{12}$/.test(code)) return [code, `0${code}`];
  return code ? [code] : [];
}
