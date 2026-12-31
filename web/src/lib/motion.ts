import { useEffect, useState } from "react";

/** Run something when the browser has a spare moment. Returns a way to cancel it. */
export function whenIdle(run: () => void): () => void {
  // Safari has no idle callback, so give it a short pause instead.
  if (!("requestIdleCallback" in window)) {
    const id = setTimeout(run, 60);
    return () => clearTimeout(id);
  }
  const id = requestIdleCallback(run, { timeout: 1500 });
  return () => cancelIdleCallback(id);
}

const KEY = "motion";
type Choice = "on" | "off" | null;

function saved(): Choice {
  try {
    const value = localStorage.getItem(KEY);
    return value === "on" || value === "off" ? value : null;
  } catch {
    return null;
  }
}

/** Follow the device's animation setting until the visitor picks for themselves. */
export function useMotion() {
  const [choice, setChoice] = useState<Choice>(saved);
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const on = choice ? choice === "on" : !reduced;
  useEffect(() => {
    document.documentElement.dataset.motion = on ? "on" : "off";
  }, [on]);
  return {
    on,
    ask: choice === null && reduced,
    set(next: boolean) {
      setChoice(next ? "on" : "off");
      try {
        localStorage.setItem(KEY, next ? "on" : "off");
      } catch {
        // Private windows can refuse storage. The choice still holds for this visit.
      }
    },
  };
}
