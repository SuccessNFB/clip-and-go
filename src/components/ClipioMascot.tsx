import "./clipio-mascot.css";

/**
 * Clipio, la mascotte du studio : un petit cadre de film en terre cuite avec une antenne
 * de clap, de grands yeux et une bouche qui parle. Les attributs data-* pilotent les
 * humeurs (idle, happy, thinking, working, done) et le regard.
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
  /** Humeur : change la rotation, les yeux et ajoute une étincelle. */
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
      <span className="clipio-mascot-antenna" aria-hidden="true" />
      <span className="clipio-mascot-brow clipio-mascot-brow-l" aria-hidden="true" />
      <span className="clipio-mascot-brow clipio-mascot-brow-r" aria-hidden="true" />
      <span className="clipio-mascot-eyes">
        <span className="clipio-mascot-eye" />
        <span className="clipio-mascot-eye" />
      </span>
      <span className="clipio-mascot-cheek clipio-mascot-cheek-l" aria-hidden="true" />
      <span className="clipio-mascot-cheek clipio-mascot-cheek-r" aria-hidden="true" />
      <span className="clipio-mascot-mouth" aria-hidden="true" />
      <span className="clipio-mascot-spark" aria-hidden="true" />
    </span>
  );
}

export default ClipioMascot;
