// Extraction du texte d'un brief PDF côté serveur.
// Le PDF arrive par morceaux (limite de 4,5 Mo par requête sur Vercel), reste quelques
// minutes dans UPLOADS (TTL 1 h) puis pdf.js le lit côté serveur : l'interface n'a plus
// à télécharger le moteur pdf.js (1,7 Mo de fichiers en moins dans le build).

import type { Hono } from "hono";
import type { Bindings } from "./env";
import { BriefTextError, extractBriefBytes } from "./drive";
import { error, int, json, str } from "./util";

const PDF_BRIEF_MAX_BYTES = 25 * 1024 * 1024;
/** 25 Mo en morceaux de 3 Mo (client) = 9 morceaux au plus. */
const PDF_BRIEF_MAX_CHUNKS = 9;
const PDF_BRIEF_CHUNK_MAX = 4 * 1024 * 1024;
const pdfBriefChunkKey = (uploadId: string, index: number) => `briefpdf/${uploadId}/${index}`;
const validPdfUploadId = (v: string) => /^[a-z0-9]{12,40}$/i.test(v);

async function deletePdfBriefChunks(env: Bindings, uploadId: string, count: number): Promise<void> {
  const n = Math.max(1, Math.min(count, PDF_BRIEF_MAX_CHUNKS));
  await Promise.all(
    Array.from({ length: n }, (_, i) => env.UPLOADS.delete(pdfBriefChunkKey(uploadId, i)).catch(() => undefined)),
  );
}

export function registerBriefPdfRoutes(app: Hono<{ Bindings: Bindings }>): void {
  app.put("/api/briefs/pdf/:uploadId/chunks/:index", async (c) => {
    const uploadId = c.req.param("uploadId");
    if (!validPdfUploadId(uploadId)) return error("Envoi PDF invalide.", 400);
    const rawIndex = c.req.param("index");
    if (!/^\d{1,2}$/.test(rawIndex)) return error("Morceau PDF invalide.", 400);
    const index = Number(rawIndex);
    if (index < 0 || index >= PDF_BRIEF_MAX_CHUNKS) return error("Morceau PDF invalide.", 400);
    const buf = await c.req.arrayBuffer();
    if (buf.byteLength < 1) return error("Morceau PDF vide.", 400);
    if (buf.byteLength > PDF_BRIEF_CHUNK_MAX) return error("Morceau PDF trop lourd.", 413);
    await c.env.UPLOADS.put(pdfBriefChunkKey(uploadId, index), buf, { expirationTtl: 3600 });
    return json({ ok: true });
  });

  app.post("/api/briefs/pdf/complete", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const uploadId = str(body.uploadId);
    const count = Number(body.count);
    const name = str(body.name).trim().slice(0, 200) || "brief.pdf";
    if (!validPdfUploadId(uploadId) || !Number.isInteger(count) || count < 1 || count > PDF_BRIEF_MAX_CHUNKS) {
      return error("Envoi PDF invalide.", 400);
    }
    try {
      const parts: Uint8Array[] = [];
      let total = 0;
      for (let i = 0; i < count; i++) {
        const buf = (await c.env.UPLOADS.get(pdfBriefChunkKey(uploadId, i), "arrayBuffer")) as ArrayBuffer | null;
        if (!buf) return error("Envoi du PDF incomplet. Réessayez.", 400);
        const u8 = new Uint8Array(buf);
        total += u8.byteLength;
        if (total > PDF_BRIEF_MAX_BYTES) return error("PDF trop lourd (25 Mo maximum).", 400);
        parts.push(u8);
      }
      const bytes = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        bytes.set(p, off);
        off += p.byteLength;
      }
      const fileName = /\.pdf$/i.test(name) ? name : `${name}.pdf`;
      const text = await extractBriefBytes(fileName, bytes);
      return json({ text: String(text || "") });
    } catch (e) {
      if (e instanceof BriefTextError) return error(e.message, 400);
      console.error("extraction brief PDF", e);
      return error("Extraction du PDF impossible.", 500);
    } finally {
      await deletePdfBriefChunks(c.env, uploadId, count);
    }
  });

  // Nettoyage des morceaux si l'envoi est abandonné ou échoue avant la lecture.
  app.delete("/api/briefs/pdf/:uploadId", async (c) => {
    const uploadId = c.req.param("uploadId");
    if (!validPdfUploadId(uploadId)) return json({ ok: true });
    const count = int(c.req.query("count"), PDF_BRIEF_MAX_CHUNKS, 1, PDF_BRIEF_MAX_CHUNKS);
    await deletePdfBriefChunks(c.env, uploadId, count);
    return json({ ok: true });
  });
}
