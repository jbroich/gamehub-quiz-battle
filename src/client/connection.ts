import type { View } from "../shared/view.ts";

export type Screen =
  | { name: "CONNECTING" }
  /** Without a valid one-time code or cookie. */
  | { name: "DENIED" }
  | {
      name: "GAME";
      view: View;
      /** When the view arrived, to count down from there. */
      receivedAt: number;
      connected: boolean;
    };

const retryMs = 2000;
/** One-time codes expire after a minute, more attempts are pointless. */
const joinAttempts = 30;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Takes the one-time code out of the address bar, so that nobody shares it. */
export function takeTicket(): string | null {
  const ticket = new URLSearchParams(location.hash.slice(1)).get(
    "gamehub_ticket",
  );
  history.replaceState(null, "", location.pathname);
  return ticket;
}

async function join(ticket: string): Promise<void> {
  for (let attempt = 0; attempt < joinAttempts; attempt++) {
    const status = await post("/join", { ticket });
    // Only an outage is worth another attempt. After a refusal, the player may
    // still have a cookie from before.
    if (status !== undefined && status < 500) return;
    await wait(retryMs);
  }
}

/** Returns the status, or nothing if the game cannot be reached. */
export async function post(
  path: string,
  body: unknown,
): Promise<number | undefined> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.status;
  } catch {
    return undefined;
  }
}

/** Keeps the screen up to date until the game is over. */
export async function play(
  ticket: string | null,
  show: (screen: Screen) => void,
): Promise<void> {
  if (ticket) await join(ticket);
  let last: Extract<Screen, { name: "GAME" }> | undefined;

  function open(): void {
    const events = new EventSource("/events");
    events.onmessage = ({ data }: MessageEvent<string>) => {
      const view = JSON.parse(data) as View;
      last = {
        name: "GAME",
        view,
        receivedAt: performance.now(),
        connected: true,
      };
      show(last);
      // The hub removes the game soon, that is no lost connection.
      if (["FINISHED", "ABORTED"].includes(view.phase.name)) events.close();
    };
    events.onerror = () => {
      if (last) show({ ...last, connected: false });
      // The browser tries again on its own, unless the server refused.
      if (events.readyState === EventSource.CLOSED) void reopen();
    };
  }

  async function reopen(): Promise<void> {
    const attempt = new AbortController();
    const status = await fetch("/events", { signal: attempt.signal }).then(
      (response) => response.status,
      () => undefined,
    );
    attempt.abort();
    if (status === 401) return show({ name: "DENIED" });
    await wait(retryMs);
    open();
  }

  open();
}
