import { useCallback, useRef, useState } from "react";
import type { LogEntry } from "./useExampleChannel";

/** A short log of what a window sent, received or rejected. */
export function usePmLog() {
  const [log, setLog] = useState<LogEntry[]>([]);
  const counter = useRef(0);
  const add = useCallback((dir: LogEntry["dir"], text: string) => {
    setLog((prev) =>
      [{ id: counter.current++, dir, text }, ...prev].slice(0, 10),
    );
  }, []);
  return { log, add };
}
