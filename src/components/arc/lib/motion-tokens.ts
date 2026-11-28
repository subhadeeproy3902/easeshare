// Stand-in for uiarc's arc-motion-tokens (not fetched). Same shape the dropzone reads.
export const motionTokens = {
  duration: { instant: 0.12, fast: 0.18, standard: 0.34, slow: 0.5 },
  ease: {
    enter: [0.16, 1, 0.3, 1],
    standard: [0.4, 0, 0.2, 1],
  },
  spring: {
    smooth: { type: "spring", stiffness: 320, damping: 36, mass: 1 },
    snappy: { type: "spring", stiffness: 560, damping: 34, mass: 0.8 },
  },
  blur: { soft: 6, subtle: 3 },
  stagger: { item: 0.045 },
} as const;
