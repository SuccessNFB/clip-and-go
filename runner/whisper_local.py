#!/usr/bin/env python3
"""Transcription locale Whisper (faster-whisper) pour le moteur de rendu CLIP & GO.

Usage :
  python whisper_local.py <audio> [langue|auto]   -> JSON strict sur stdout
  python whisper_local.py --check                 -> {"ok": true} si le modèle se charge

Sortie : {"language": "fr", "duration": 42.1, "text": "...", "words": [{"w": "...", "s": 1.23, "e": 1.45}]}
Tout le reste (logs, progression, avertissements) part sur stderr : stdout reste du JSON pur.

Variables : WHISPER_MODEL (défaut "large-v3-turbo", repli "small"), WHISPER_CACHE (défaut /home/ubuntu/whisper-models),
WHISPER_THREADS (défaut : tous les cœurs), WHISPER_BEAM (défaut 5).

Qualité : modèle large-v3-turbo en int8, prompt français (accents + ponctuation), contexte conservé
entre segments, repli de température en cas de répétition, silence halluciné filtré.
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


# Prompt de style (jamais de contenu) : aide le modèle à écrire un français correct, accents compris.
FR_PROMPT = "Voici une transcription fidèle en français, avec les accents et la ponctuation."


def load_model(WhisperModel, model_name, threads, download_root):
    """Charge le modèle demandé ; si le nom n'existe pas dans faster-whisper, repli sur « small »."""
    try:
        return model_name, WhisperModel(
            model_name,
            device="cpu",
            compute_type="int8",
            cpu_threads=threads,
            download_root=download_root,
        )
    except Exception as exc:  # noqa: BLE001
        if model_name == "small":
            raise
        print("modèle %s indisponible (%s), repli sur small" % (model_name, exc), file=sys.stderr)
        return "small", WhisperModel(
            "small",
            device="cpu",
            compute_type="int8",
            cpu_threads=threads,
            download_root=download_root,
        )


def emit(stream, payload):
    stream.write(json.dumps(payload, ensure_ascii=False) + "\n")
    stream.flush()


def load_audio_ffmpeg(path):
    """Décode l'audio en PCM 16 kHz mono via FFmpeg (float32 numpy).

    On évite ainsi le décodage PyAV de faster-whisper, dont l'API change selon les versions
    (av.open(metadata_errors=…) incompatible avec PyAV 19).
    """
    import subprocess

    import numpy as np

    cmd = [
        os.environ.get("FFMPEG_BIN", "ffmpeg"),
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        path,
        "-f",
        "s16le",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=1800)
    if proc.returncode != 0:
        raise RuntimeError("ffmpeg decode : " + proc.stderr.decode("utf-8", "ignore")[-300:])
    pcm = np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    if pcm.size == 0:
        raise RuntimeError("audio vide après décodage")
    return pcm


def main():
    real_stdout = sys.stdout
    sys.stdout = sys.stderr  # stdout = JSON uniquement

    args = sys.argv[1:]
    check = "--check" in args
    args = [a for a in args if a != "--check"]

    model_name = (os.environ.get("WHISPER_MODEL") or "large-v3-turbo").strip() or "large-v3-turbo"
    download_root = (os.environ.get("WHISPER_CACHE") or "/home/ubuntu/whisper-models").strip()

    try:
        from faster_whisper import WhisperModel
    except Exception as exc:  # noqa: BLE001
        emit(real_stdout, {"ok": False, "error": "faster_whisper indisponible : %s" % exc})
        return 2

    try:
        threads = int(os.environ.get("WHISPER_THREADS") or "0") or (os.cpu_count() or 4)
        beam = int(os.environ.get("WHISPER_BEAM") or "5")
        model_name, model = load_model(WhisperModel, model_name, threads, download_root)
        if check:
            emit(real_stdout, {"ok": True, "model": model_name})
            return 0
        if not args:
            emit(real_stdout, {"ok": False, "error": "chemin audio manquant"})
            return 2

        audio = args[0]
        language = pick_language(args[1] if len(args) > 1 else "")
        try:
            audio_input = load_audio_ffmpeg(audio)
        except Exception as exc:  # noqa: BLE001
            print("décodage FFmpeg impossible, repli décodage interne : %s" % exc, file=sys.stderr)
            audio_input = audio
        french = language == "fr"
        segments, info = model.transcribe(
            audio_input,
            language=language,
            beam_size=beam,
            word_timestamps=True,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400, "speech_pad_ms": 120},
            # Le contexte précédent garde les noms propres et le fil de la phrase (avant : coupé,
            # d'où les mots perdus en début de segment). Les seuils coupent les boucles et les
            # hallucinations dans les silences.
            condition_on_previous_text=True,
            initial_prompt=(FR_PROMPT if french else None),
            no_speech_threshold=0.6,
            log_prob_threshold=-1.0,
            compression_ratio_threshold=2.2,
            hallucination_silence_threshold=2.0,
            temperature=[0.0, 0.2, 0.4, 0.6, 0.8, 1.0],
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
