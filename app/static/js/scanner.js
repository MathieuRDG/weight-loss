// Lecture de codes-barres : API native BarcodeDetector si disponible, sinon ZXing (chargé à la demande)
import { loadScript } from './ui.js';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
let nativePromise;

function nativeDetector() {
  if (!nativePromise) {
    nativePromise = (async () => {
      if (!('BarcodeDetector' in window)) return null;
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const formats = FORMATS.filter((f) => supported.includes(f));
        return formats.length ? new window.BarcodeDetector({ formats }) : null;
      } catch {
        return null;
      }
    })();
  }
  return nativePromise;
}

async function zxing() {
  await loadScript('/static/vendor/zxing.min.js');
  const Z = window.ZXing;
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  return { Z, hints };
}

export function liveScanSupported() {
  return window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
}

// Démarre la caméra dans <video> ; appelle onCode(code) une seule fois. Renvoie stop().
export async function startLiveScan(video, onCode) {
  video.setAttribute('playsinline', '');
  video.muted = true;
  const native = await nativeDetector();
  if (native) {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    let stopped = false;
    const stop = () => {
      stopped = true;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    };
    const tick = async () => {
      if (stopped) return;
      try {
        const codes = await native.detect(video);
        if (codes.length) {
          stop();
          onCode(codes[0].rawValue);
          return;
        }
      } catch { /* image pas prête */ }
      setTimeout(tick, 180);
    };
    tick();
    return stop;
  }
  const { Z, hints } = await zxing();
  const reader = new Z.BrowserMultiFormatReader(hints, 250);
  let done = false;
  await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video, (result) => {
    if (result && !done) {
      done = true;
      reader.reset();
      onCode(result.getText());
    }
  });
  return () => {
    done = true;
    reader.reset();
  };
}

// Lit un code-barres sur une photo
export async function scanImageFile(file) {
  const native = await nativeDetector();
  if (native) {
    try {
      const bmp = await createImageBitmap(file);
      const codes = await native.detect(bmp);
      if (codes.length) return codes[0].rawValue;
    } catch { /* on tente ZXing */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const { Z, hints } = await zxing();
    const reader = new Z.BrowserMultiFormatReader(hints);
    const result = await reader.decodeFromImageUrl(url);
    return result.getText();
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
