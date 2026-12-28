import React from "react";
import { Composition } from "remotion";
import { ClipOverlay } from "./ClipOverlay";
import { DEFAULT_PROPS } from "./defaults";
import type { OverlayProps } from "./types";

// Une seule composition : l'habillage transparent du clip (1080×1920).
// La durée réelle est déduite des props (duration en secondes × fps).
export const RemotionRoot: React.FC = () => {
  return (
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
  );
};
