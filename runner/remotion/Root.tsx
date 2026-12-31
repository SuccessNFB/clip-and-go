import React from "react";
import { AbsoluteFill, Composition, OffthreadVideo, staticFile } from "remotion";
import { ClipOverlay } from "./ClipOverlay";
import { DEFAULT_PROPS } from "./defaults";
import type { OverlayProps } from "./types";

// Deux compositions : l'habillage transparent (repli) et le rendu complet en un passage
// (vidéo de base + habillage + audio), qui évite les milliers de PNG intermédiaires.
const ClipFull: React.FC<OverlayProps> = (props) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {props.baseVideo ? (
        <OffthreadVideo
          src={staticFile(props.baseVideo)}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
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
