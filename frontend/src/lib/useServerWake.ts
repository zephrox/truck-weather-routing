import { useEffect, useState } from "react";
import { api } from "../api";

export type ServerState = "checking" | "starting" | "awake";

const SLOW_MS = 1_500;
const RETRY_MS = 3_000;

/**
 * Free hosting puts an idle server to sleep. Opening the page wakes it, and the page says so
 * when that takes long enough to notice.
 */
export function useServerWake(): ServerState {
  const [state, setState] = useState<ServerState>("checking");
  useEffect(() => {
    let retry: ReturnType<typeof setTimeout>;
    let stopped = false;
    const slow = setTimeout(() => setState("starting"), SLOW_MS);
    const wake = () =>
      api.wake().then(
        () => {
          clearTimeout(slow);
          if (!stopped) setState("awake");
        },
        () => {
          if (!stopped) retry = setTimeout(wake, RETRY_MS);
        },
      );
    wake();
    return () => {
      stopped = true;
      clearTimeout(slow);
      clearTimeout(retry);
    };
  }, []);
  return state;
}
