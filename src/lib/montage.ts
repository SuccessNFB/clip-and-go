import { Film, Megaphone, Music, Scissors, VolumeX, type LucideIcon } from "lucide-react";
import type { ClipEditInput, ClipEditState } from "../shared/types";

/** Une action de montage d'un clip : bouton de la fiche clip et puce du panneau Clipio. */
export interface MontageAction {
  /** Identifiant stable de l'action (clé React). */
  key: string;
  /** Libellé affiché sur le bouton ou la puce. */
  label: string;
  /** Phrase envoyée à Clipio dans le chat. */
  message: string;
  icon: LucideIcon;
  /** Réglage envoyé à l'API de retouche (fiche clip). */
  edit: ClipEditInput;
}

/**
 * Les cinq actions de montage d'un clip (musique, CTA, B-roll, silences), dans l'état
 * courant du clip. Partagées par la fiche clip (API de retouche) et le panneau Clipio (chat).
 */
export function montageActions(edit?: ClipEditState | null): MontageAction[] {
  const state = edit || {};
  return [
    state.music === "off"
      ? { key: "music-toggle", label: "Remettre la musique", message: "Remets la musique", icon: Music, edit: { music: "original" } }
      : { key: "music-toggle", label: "Enlever la musique", message: "Enlève la musique", icon: VolumeX, edit: { music: "off" } },
    { key: "music-next", label: "Changer la musique", message: "Change la musique", icon: Music, edit: { music: "next" } },
    state.cta === "off"
      ? { key: "cta-toggle", label: "Remettre le CTA", message: "Remets le CTA", icon: Megaphone, edit: { cta: "original" } }
      : { key: "cta-toggle", label: "Retirer le CTA", message: "Retire le CTA", icon: Megaphone, edit: { cta: "off" } },
    state.brollOff
      ? { key: "broll-toggle", label: "Remettre le B-roll", message: "Remets les B-rolls", icon: Film, edit: { broll: "original" } }
      : { key: "broll-toggle", label: "Changer un B-roll", message: "Change le B-roll", icon: Film, edit: { broll: "next" } },
    state.cutSilences === true
      ? { key: "cut-toggle", label: "Ne plus couper les silences", message: "Ne coupe pas les silences", icon: Scissors, edit: { cutSilences: false } }
      : { key: "cut-toggle", label: "Couper les silences", message: "Coupe les silences", icon: Scissors, edit: { cutSilences: true } },
  ];
}
