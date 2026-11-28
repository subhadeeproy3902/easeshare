'use client';
import { type CSSProperties, useEffect, useRef } from 'react';

/**
 * Aceternity UI "Spotlight (new)" (ui.aceternity.com/components/spotlight-new), same shapes, sizes and
 * timing, tinted Mauve. Changes from the original, for this site's performance rules:
 *  - the back-and-forth sway is a CSS animation (compositor only) instead of a motion/react loop;
 *  - it pauses while the hero is off screen and under prefers-reduced-motion.
 */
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

const M = '267, 84%'; // Catppuccin Mauve rgb(203, 166, 247) ≈ hsl(267 84% 81%)

export function Spotlight({
  gradientFirst = `radial-gradient(68.54% 68.72% at 55.02% 31.46%, hsla(${M}, 85%, .14) 0, hsla(${M}, 60%, .04) 50%, hsla(${M}, 45%, 0) 80%)`,
  gradientSecond = `radial-gradient(50% 50% at 50% 50%, hsla(${M}, 85%, .1) 0, hsla(${M}, 60%, .03) 80%, transparent 100%)`,
  gradientThird = `radial-gradient(50% 50% at 50% 50%, hsla(${M}, 85%, .08) 0, hsla(${M}, 45%, .025) 80%, transparent 100%)`,
  translateY = -350,
  width = 560,
  height = 1380,
  smallWidth = 240,
  duration = 7,
  xOffset = 100,
}: SpotlightProps = {}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => el.toggleAttribute('data-paused', !e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const vars = { '--sx': `${xOffset}px`, '--sd': `${duration}s` } as CSSProperties;
  return (
    <div ref={ref} aria-hidden className="spotlight pointer-events-none absolute inset-0 h-full w-full overflow-hidden" style={vars}>
      <div className="spotlight__side spotlight__side--l absolute top-0 left-0 h-screen w-screen">
        <div className="absolute top-0 left-0" style={{ transform: `translateY(${translateY}px) rotate(-45deg)`, background: gradientFirst, width, height }} />
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: 'rotate(-45deg) translate(5%, -50%)', background: gradientSecond, width: smallWidth, height }} />
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: 'rotate(-45deg) translate(-180%, -70%)', background: gradientThird, width: smallWidth, height }} />
      </div>
      <div className="spotlight__side spotlight__side--r absolute top-0 right-0 h-screen w-screen">
        <div className="absolute top-0 right-0" style={{ transform: `translateY(${translateY}px) rotate(45deg)`, background: gradientFirst, width, height }} />
        <div className="absolute top-0 right-0 origin-top-right" style={{ transform: 'rotate(45deg) translate(-5%, -50%)', background: gradientSecond, width: smallWidth, height }} />
        <div className="absolute top-0 right-0 origin-top-right" style={{ transform: 'rotate(45deg) translate(180%, -70%)', background: gradientThird, width: smallWidth, height }} />
      </div>
    </div>
  );
}