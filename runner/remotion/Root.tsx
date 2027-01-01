import React from "react";
import { AbsoluteFill, Composition, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { ClipOverlay } from "./ClipOverlay";
import { DEFAULT_PROPS } from "./defaults";
import type { OverlayProps } from "./types";

// Deux compositions : l'habillage transparent (repli) et le rendu complet en un passage
// (vidéo de base + habillage + audio), qui évite les milliers de PNG intermédiaires.
const ClipFull: React.FC<OverlayProps> = (props) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  // Léger zoom d'entrée (1,07 → 1) puis punch-in court à chaque coupe B-roll : même cadence
  // que le moteur HyperFrames, pour que le montage « respire » au lieu d'être figé.
  const zp = Math.min(1, Math.max(0, t / 0.9));
  const zoomAmp = Math.max(0, Math.min(0.25, Number(props.introZoom ?? 0.07) || 0));
  const punchAmp = Math.max(0, Math.min(0.25, Number(props.punchAmp ?? 0.06) || 0));
  const intro = 1 + zoomAmp * (1 - Math.pow(1 - zp, 3));
  let punch = 0;
  for (const c of props.punchAt || []) {
    const dt = t - c;
    if (dt >= 0 && dt < 0.5) punch = Math.max(punch, (1 - Math.pow(1 - dt / 0.5, 3)) * punchAmp);
  }
  return (
    <AbsoluteFill style={{ backgroundColor: "#000", overflow: "hidden" }}>
      {props.baseVideo ? (
        <OffthreadVideo
          src={staticFile(props.baseVideo)}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: `scale(${(intro + punch).toFixed(4)})`,
            transformOrigin: "50% 46%",
            filter: props.da?.grade || undefined,
          }}
        />
      ) : null}
      <ClipOverlay {...props} />
    </AbsoluteFill>
  );
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
    <Composition
      id="ClipOverlay"
      component={ClipOverlay}
      width={1080}
      height={1920}
      fps={30}
      durationInFrames={180}
      defaultProps={DEFAULT_PROPS}
      calculateMetadata={({ props }: { props: OverlayProps }) => {
        const fps = Number(props.fps || 30);
        const duration = Math.max(0.2, Number(props.duration || 6));
        return {
          durationInFrames: Math.max(1, Math.round(duration * fps)),
          fps,
          width: 1080,
          height: 1920,
        };
      }}
    />
    <Composition
      id="ClipFull"
      component={ClipFull}
      width={1080}
      height={1920}
      fps={30}
      durationInFrames={180}
      defaultProps={DEFAULT_PROPS}
      calculateMetadata={({ props }: { props: OverlayProps }) => {
        const fps = Number(props.fps || 30);
        const duration = Math.max(0.2, Number(props.duration || 6));
        return {
          durationInFrames: Math.max(1, Math.round(duration * fps)),
          fps,
          width: 1080,
          height: 1920,
        };
      }}
    />
    </>
  );
};
