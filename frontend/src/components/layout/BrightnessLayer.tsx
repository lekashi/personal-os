import React from "react";
import { useApp } from "../../context/AppContext";

export const BrightnessLayer: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { brightness } = useApp();

  // Unter 100%: echtes OLED-taugliches Abdunklungs-Overlay (Nachtbetrieb auf Tablet & PC)
  const overlayOpacity =
    brightness < 100 ? Math.min(0.82, ((100 - brightness) / 100) * 0.85) : 0;

  // Über 100%: dezenter CSS-Helligkeits-Boost für helles Tageslicht
  const boostStyle: React.CSSProperties | undefined =
    brightness > 100
      ? { filter: `brightness(${(brightness / 100).toFixed(2)})` }
      : undefined;

  return (
    <div className="relative h-full w-full overflow-hidden" style={boostStyle}>
      {children}
      {overlayOpacity > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[9999] bg-black transition-opacity duration-150"
          style={{ opacity: overlayOpacity }}
        />
      )}
    </div>
  );
};
