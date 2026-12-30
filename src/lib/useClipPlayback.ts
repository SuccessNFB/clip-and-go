import { useCallback, useEffect, useRef, useState } from "react";

export interface ClipSeekRequest {
  pct: number;
  id: number;
}

/** État de lecture partagé entre le lecteur vidéo et la bande de montage (tête de lecture + seek). */
export function useClipPlayback(resetKey: string | null | undefined) {
  const [playhead, setPlayhead] = useState(0);
  const [seekRequest, setSeekRequest] = useState<ClipSeekRequest | null>(null);
  const seekIdRef = useRef(0);

  const onProgress = useCallback((pct: number) => {
    setPlayhead(Math.max(0, Math.min(1, (Number.isFinite(pct) ? pct : 0) / 100)));
  }, []);

  const seek = useCallback((fraction: number) => {
    const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
    setPlayhead(f);
    seekIdRef.current += 1;
    setSeekRequest({ pct: f * 100, id: seekIdRef.current });
  }, []);

  useEffect(() => {
    setPlayhead(0);
    setSeekRequest(null);
  }, [resetKey]);

  return { playhead, seekRequest, onProgress, seek };
}
