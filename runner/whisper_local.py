#!/usr/bin/env python3
"""Transcription locale Whisper (faster-whisper) pour le moteur de rendu CLIP & GO.

Usage :
  python whisper_local.py <audio> [langue|auto]   -> JSON strict sur stdout
  python whisper_local.py --check                 -> {"ok": true} si le modèle se charge

Sortie : {"language": "fr", "duration": 42.1, "text": "...", "words": [{"w": "...", "s": 1.23, "e": 1.45}]}
Tout le reste (logs, progression, avertissements) part sur stderr : stdout reste du JSON pur.

Variables : WHISPER_MODEL (défaut "small"), WHISPER_CACHE (défaut /home/ubuntu/whisper-models),
WHISPER_THREADS (défaut : tous les cœurs), WHISPER_BEAM (défaut 3).
"""
import json
import os
import sys


def pick_language(raw):
    value = (raw or "").strip().lower()
    if not value or value in ("auto", "fr-auto", "detect", "none"):
        return None
    code = value.replace("_", "-").split("-")[0]
    return code[:2] if len(code) >= 2 else None


def emit(stream, payload):
    stream.write(json.dumps(payload, ensure_ascii=False) + "\n")
    stream.flush()


def main():
    real_stdout = sys.stdout
    sys.stdout = sys.stderr  # stdout = JSON uniquement

    args = sys.argv[1:]
    check = "--check" in args
    args = [a for a in args if a != "--check"]

    model_name = (os.environ.get("WHISPER_MODEL") or "small").strip() or "small"
    download_root = (os.environ.get("WHISPER_CACHE") or "/home/ubuntu/whisper-models").strip()

    try:
        from faster_whisper import WhisperModel
    except Exception as exc:  # noqa: BLE001
        emit(real_stdout, {"ok": False, "error": "faster_whisper indisponible : %s" % exc})
        return 2

    try:
        threads = int(os.environ.get("WHISPER_THREADS") or "0") or (os.cpu_count() or 4)
        beam = int(os.environ.get("WHISPER_BEAM") or "3")
        model = WhisperModel(
            model_name,
            device="cpu",
            compute_type="int8",
            cpu_threads=threads,
            download_root=download_root,
        )
        if check:
            emit(real_stdout, {"ok": True, "model": model_name})
            return 0
        if not args:
            emit(real_stdout, {"ok": False, "error": "chemin audio manquant"})
            return 2

        audio = args[0]
        language = pick_language(args[1] if len(args) > 1 else "")
        segments, info = model.transcribe(
            audio,
            language=language,
            beam_size=beam,
            word_timestamps=True,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400},
            condition_on_previous_text=False,
        )

        words = []
        texts = []
        for seg in segments:
            text = (getattr(seg, "text", "") or "").strip()
            if text:
                texts.append(text)
            for w in getattr(seg, "words", None) or []:
                txt = (getattr(w, "word", "") or "").strip()
                start = getattr(w, "start", None)
                end = getattr(w, "end", None)
                if not txt or start is None or end is None:
                    continue
                start = float(start)
                end = float(end)
                if end <= start:
                    continue
                words.append({"w": txt, "s": round(start, 3), "e": round(end, 3)})

        emit(
            real_stdout,
            {
                "language": getattr(info, "language", None) or language or "auto",
                "duration": round(float(getattr(info, "duration", 0) or 0), 3),
                "text": " ".join(texts).strip(),
                "words": words,
                "model": model_name,
            },
        )
        return 0
    except Exception as exc:  # noqa: BLE001
        emit(real_stdout, {"ok": False, "error": str(exc)[:600]})
        return 1


if __name__ == "__main__":
    sys.exit(main())
