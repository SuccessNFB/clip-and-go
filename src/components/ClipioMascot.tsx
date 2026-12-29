import "./clipio-mascot.css";

/**
 * Clipio — la mascotte du studio CLIP & GO.
 *
 * Reprise fidèle de l'AIMascot fourni : blob animé (ai-mascot-blob / ai-mascot-blink),
 * deux yeux, regard, éveil (rotation +6° et léger grossissement), tailles default /
 * compact / brand. Ajouts maison, sans changer les props existantes : `talking`
 * (petite bouche animée) et `mood` (idle / happy / thinking / working / done).
 */
export type MascotGaze = "up" | "down" | "left" | "right";

export type ClipioMood = "idle" | "happy" | "thinking" | "working" | "done";

export interface ClipioMascotProps {
  awake?: boolean;
  /** Direction des yeux quand Clipio est éveillé : pointez vers le popover. */
  gaze?: MascotGaze;
  size?: "default" | "compact";
  brand?: boolean;
  /** Bouche animée quand Clipio parle. */
  talking?: boolean;
  /** Humeur : change légèrement la rotation, les yeux et ajoute une étincelle. */
  mood?: ClipioMood;
  className?: string;
  /** Texte alternatif : sans lui, la mascotte est purement décorative. */
  title?: string;
}

export function ClipioMascot({
  awake = false,
  gaze,
  size = "default",
  brand = false,
  talking = false,
  mood = "idle",
  className,
  title,
}: ClipioMascotProps) {
  // Comme le composant d'origine : au repos les yeux ne suivent pas le regard,
  // sauf en pleine réflexion (ils lèvent les yeux).
  const resolvedGaze = awake ? (gaze ?? "up") : mood === "thinking" ? "up" : "idle";

  return (
    <span
      className={className ? `clipio-mascot ${className}` : "clipio-mascot"}
      data-awake={awake ? "true" : "false"}
      data-gaze={resolvedGaze}
      data-mood={mood}
      data-size={size}
      data-brand={brand ? "true" : "false"}
      data-talking={talking ? "true" : "false"}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      aria-label={title}
      title={title}
    >
      <span className="clipio-mascot-eyes">
        <span className="clipio-mascot-eye" />
        <span className="clipio-mascot-eye" />
      </span>
      <span className="clipio-mascot-mouth" aria-hidden="true" />
      <span className="clipio-mascot-spark" aria-hidden="true" />
    </span>
  );
}

export default ClipioMascot;
