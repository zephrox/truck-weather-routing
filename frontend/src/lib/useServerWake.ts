import { useEffect, useState } from "react";
import { api } from "../api";

/** Free hosting puts an idle server to sleep. Opening the page wakes it while the form is filled in. */
export function useServerWake(): boolean {
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    api.wake().then(
      () => setAwake(true),
      () => {},
    );
  }, []);
  return awake;
}
