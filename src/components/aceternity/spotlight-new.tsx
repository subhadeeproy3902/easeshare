// Aceternity UI "Spotlight New" (https://ui.aceternity.com/components/spotlight-new).
// Same structure, props, sizes and timing as the original. Changes:
//  - Tailwind classes are plain styles (this project has no Tailwind);
//  - the side-to-side sway is a CSS animation (runs on the compositor, no JS per frame) and it
//    pauses while the hero is off screen or when the visitor prefers reduced motion.
import { useEffect, useRef, type CSSProperties } from "react";

type SpotlightProps = {
  gradientFirst?: string;
  gradientSecond?: string;
  gradientThird?: string;
  translateY?: number;
  width?: number;
  height?: number;
  smallWidth?: number;
  duration?: number;
  xOffset?: number;
};

const at = (edge: "left" | "right", origin?: boolean): CSSProperties => ({ position: "absolute", top: 0, [edge]: 0, ...(origin ? { transformOrigin: `top ${edge}` } : {}) });

export const Spotlight = ({
  gradientFirst = "radial-gradient(68.54% 68.72% at 55.02% 31.46%, hsla(210, 100%, 85%, .08) 0, hsla(210, 100%, 55%, .02) 50%, hsla(210, 100%, 45%, 0) 80%)",
  gradientSecond = "radial-gradient(50% 50% at 50% 50%, hsla(210, 100%, 85%, .06) 0, hsla(210, 100%, 55%, .02) 80%, transparent 100%)",
  gradientThird = "radial-gradient(50% 50% at 50% 50%, hsla(210, 100%, 85%, .04) 0, hsla(210, 100%, 45%, .02) 80%, transparent 100%)",
  translateY = -350,
  width = 560,
  height = 1380,
  smallWidth = 240,
  duration = 7,
  xOffset = 100,
}: SpotlightProps = {}) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => el.toggleAttribute("data-paused", !e!.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const vars = { "--sx": `${xOffset}px`, "--sd": `${duration}s` } as CSSProperties;
  return (
    <div ref={ref} className="spotlight" style={vars} aria-hidden="true">
      <div className="spotlight-side l">
        <div style={{ ...at("left"), transform: `translateY(${translateY}px) rotate(-45deg)`, background: gradientFirst, width, height }} />
        <div style={{ ...at("left", true), transform: "rotate(-45deg) translate(5%, -50%)", background: gradientSecond, width: smallWidth, height }} />
        <div style={{ ...at("left", true), transform: "rotate(-45deg) translate(-180%, -70%)", background: gradientThird, width: smallWidth, height }} />
      </div>
      <div className="spotlight-side r">
        <div style={{ ...at("right"), transform: `translateY(${translateY}px) rotate(45deg)`, background: gradientFirst, width, height }} />
        <div style={{ ...at("right", true), transform: "rotate(45deg) translate(-5%, -50%)", background: gradientSecond, width: smallWidth, height }} />
        <div style={{ ...at("right", true), transform: "rotate(45deg) translate(180%, -70%)", background: gradientThird, width: smallWidth, height }} />
      </div>
    </div>
  );
};
