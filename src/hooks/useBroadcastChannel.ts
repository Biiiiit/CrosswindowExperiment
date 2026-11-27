import { useCallback, useEffect, useRef } from "react";

/**
 * Opens a BroadcastChannel for the lifetime of the component and closes it on
 * cleanup (needed under React Strict Mode, which mounts effects twice).
 * Incoming data is passed on as `unknown`: validate it before use.
 */
export function useBroadcastChannel<TOut>(
  name: string,
  onMessage: (data: unknown) => void,
) {
  const channelRef = useRef<BroadcastChannel | null>(null);
  const handlerRef = useRef(onMessage);
  handlerRef.current = onMessage;

  useEffect(() => {
    const channel = new BroadcastChannel(name);
    channel.onmessage = (event: MessageEvent) => handlerRef.current(event.data);
    channelRef.current = channel;
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [name]);

  return useCallback((data: TOut) => {
    channelRef.current?.postMessage(data);
  }, []);
}
