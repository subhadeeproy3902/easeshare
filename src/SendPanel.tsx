import { useCallback, useEffect, useRef, useState } from "react";
import type { SendMode } from "./ModeTabs";
import { SendP2P } from "./SendP2P";
import { SendUpload } from "./SendUpload";

/** Send, in the mode picked on the card's top tabs. Both panels stay mounted, so switching never drops
 *  what you added, and a live peer-to-peer share keeps running while you look at Upload. */
export function SendPanel({ mode, onStep }: { mode: SendMode; onStep: (n: number) => void }) {
  const modeRef = useRef(mode);
  const steps = useRef<Record<SendMode, number>>({ p2p: 0, upload: 0 });
  const [step, setStep] = useState(0);

  useEffect(() => {
    modeRef.current = mode;
    setStep(steps.current[mode]);
  }, [mode]);

  const report = useCallback((m: SendMode, n: number) => {
    steps.current[m] = n;
    if (modeRef.current === m) setStep(n);
  }, []);
  const onP2P = useCallback((n: number) => report("p2p", n), [report]);
  const onUpload = useCallback((n: number) => report("upload", n), [report]);

  useEffect(() => { onStep(step); }, [step, onStep]);

  return (
    <div>
      <div hidden={mode !== "p2p"}><SendP2P onStep={onP2P} /></div>
      <div hidden={mode !== "upload"}><SendUpload onStep={onUpload} /></div>
    </div>
  );
}
