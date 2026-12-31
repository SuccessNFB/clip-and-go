// OCR dans le navigateur (tesseract.js), 100 % auto-hébergé dans /ocr : aucun service externe,
// aucune clé, aucune donnée envoyée hors du studio. Le worker et les modèles français + anglais
// sont servis par le site lui-même.

type OcrWorker = {
  recognize: (image: string, opts?: { rotateAuto?: boolean }) => Promise<{ data?: { text?: string } }>;
};

let workerPromise: Promise<OcrWorker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function getWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const mod = await import("tesseract.js");
      const createWorker = (mod as unknown as { createWorker: (...args: unknown[]) => Promise<OcrWorker> }).createWorker;
      return createWorker(["fra", "eng"], 1, {
        workerPath: "/ocr/worker.min.js",
        corePath: "/ocr/core",
        langPath: "/ocr/lang",
        gzip: true,
        logger: () => {},
      });
    })().catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

/** Lit le texte d'une image (URL same-origin ou proxy OCR du studio). Les lectures sont en file. */
export function recognizeImageText(imageUrl: string): Promise<string> {
  const job = queue.then(async () => {
    const worker = await getWorker();
    const res = await worker.recognize(imageUrl);
    return String(res?.data?.text || "");
  });
  queue = job.catch(() => undefined);
  return job;
}

/** Libère le worker (fin de session, changement de page). */
export async function disposeOcr(): Promise<void> {
  const current = workerPromise;
  workerPromise = null;
  if (!current) return;
  try {
    const w = (await current) as unknown as { terminate?: () => Promise<void> };
    await w.terminate?.();
  } catch {
    // déjà arrêté
  }
}
