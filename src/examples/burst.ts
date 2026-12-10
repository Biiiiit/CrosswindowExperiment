/** Receiver side of the burst test: counts what arrived, in what order and how fast. */
export interface Run {
  total: number;
  seen: Set<number>;
  lastSeq: number;
  outOfOrder: number;
  duplicates: number;
  invalid: number;
  latencies: number[];
}

export interface RunStats {
  total: number;
  received: number;
  missing: number;
  outOfOrder: number;
  duplicates: number;
  invalid: number;
  minMs: number | null;
  avgMs: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  visibility: string;
}

export const newRun = (total: number): Run => ({
  total,
  seen: new Set(),
  lastSeq: -1,
  outOfOrder: 0,
  duplicates: 0,
  invalid: 0,
  latencies: [],
});

export function payloadSize(payload: unknown): number {
  if (typeof payload === "string") return payload.length;
  if (payload instanceof ArrayBuffer) return payload.byteLength;
  return -1;
}

export function record(
  run: Run,
  seq: number,
  latencyMs: number,
  size: number,
  expected: number,
) {
  if (run.seen.has(seq)) run.duplicates++;
  else run.seen.add(seq);
  if (seq < run.lastSeq) run.outOfOrder++;
  run.lastSeq = seq;
  if (size !== expected) run.invalid++; // wrong size: the data was damaged or detached
  run.latencies.push(latencyMs);
}

export function summarize(run: Run | undefined, total: number): RunStats {
  const lat = [...(run?.latencies ?? [])].sort((a, b) => a - b);
  const received = run?.seen.size ?? 0;
  const sum = lat.reduce((a, b) => a + b, 0);
  return {
    total,
    received,
    missing: Math.max(0, total - received),
    outOfOrder: run?.outOfOrder ?? 0,
    duplicates: run?.duplicates ?? 0,
    invalid: run?.invalid ?? 0,
    minMs: lat.length ? lat[0] : null,
    avgMs: lat.length ? sum / lat.length : null,
    p95Ms: lat.length
      ? lat[Math.min(lat.length - 1, Math.ceil(lat.length * 0.95) - 1)]
      : null,
    maxMs: lat.length ? lat[lat.length - 1] : null,
    visibility: document.visibilityState,
  };
}
