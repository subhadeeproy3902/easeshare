import { useRef, useState } from "react";
import { motion } from "motion/react";

type Props = { value: string; onChange: (v: string) => void; length?: number; error?: boolean; autoFocus?: boolean; label: string; onComplete?: (v: string) => void };

/** One real numeric input under a row of boxes, so paste, autofill and the keyboard all just work. */
export function PinInput({ value, onChange, length = 4, error, autoFocus, label, onComplete }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  return (
    <motion.div className="pin" style={{ "--n": length } as React.CSSProperties} onClick={() => ref.current?.focus()}
      animate={error ? { x: [0, -7, 6, -4, 3, -1.5, 0] } : { x: 0 }} transition={{ duration: 0.42 }}>
      {Array.from({ length }, (_, i) => {
        const current = focused && (i === value.length || (value.length === length && i === length - 1));
        return (
          <div key={i} className={`pin-box ${value[i] ? "is-filled" : ""} ${current ? "is-current" : ""} ${error ? "is-error" : ""}`}>
            {value[i] ? (
              <motion.span initial={{ opacity: 0, y: 6, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.22 }}>{value[i]}</motion.span>
            ) : current ? <span className="pin-caret" /> : null}
          </div>
        );
      })}
      <input ref={ref} aria-label={label} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={length} autoFocus={autoFocus}
        value={value} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onChange={e => { const v = e.target.value.replace(/\D/g, "").slice(0, length); onChange(v); if (v.length === length) onComplete?.(v); }}
        onKeyDown={e => { if (e.key === "Enter" && value.length === length) onComplete?.(value); }} />
    </motion.div>
  );
}
