/** What the service worker knows about one of its windows. */
export interface ClientInfo {
  id: string;
  url: string;
  visibility: string;
  focused: boolean;
}

/** A background job that the worker runs on behalf of the windows. */
export interface Job {
  id: string;
  label: string;
  progress: number; // 0 to 100
  state: "running" | "done";
}

/** Messages that the service worker sends to a window. Shared by the worker and the hook. */
export type SwMessage =
  | {
      type: "info";
      version: string;
      instanceId: string;
      startedAt: number;
      memoryCounter: number;
      storedCounter: number;
      you: string;
      clients: ClientInfo[];
      jobs: Job[];
      handled: number;
      rejected: number;
    }
  | { type: "clients"; clients: ClientInfo[] }
  | { type: "chat"; from: string; text: string }
  | {
      type: "counter";
      memory: number;
      stored: number;
      instanceId: string;
      by: string;
    }
  | { type: "pong"; t: number; instanceId: string }
  | { type: "rejected"; reason: string; total: number }
  | {
      type: "burst";
      from: string;
      runId: string;
      seq: number;
      total: number;
      bytes: number;
      sentAt: number;
      payload: string;
    }
  | { type: "end"; from: string; runId: string; total: number }
  | { type: "report"; to: string; from: string; runId: string; stats: unknown }
  | ({ type: "job" } & Job)
  | { type: "reloading"; count: number }
  | { type: "reload" };
