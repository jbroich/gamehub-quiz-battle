import type { View } from "../shared/view.ts";

export type Screen =
  | { name: "CONNECTING"; trouble: boolean }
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
/** The server closes pages that are silent for 10 seconds. */
const aliveMs = 3000;
/** One-time codes expire after a minute, more attempts are pointless. */
const ticketValidityMs = 60_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Takes the one-time code out of the address bar, so that nobody shares it. */
export function takeTicket(): string | null {
  const ticket = new URLSearchParams(location.hash.slice(1)).get(
    "gamehub_ticket",
  );
  history.replaceState(null, "", location.pathname);
  return ticket;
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

/** The address of the lobby, which still works once the game is gone. */
export function lobbyUrl(): string {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="return-url"]',
  );
  return meta?.content ?? "/lobby";
}

/** Keeps the screen up to date until the game is over. */
export async function play(
  ticket: string | null,
  show: (screen: Screen) => void,
): Promise<void> {
  let last: Extract<Screen, { name: "GAME" }> | undefined;
  let over = false;
  let endStream = () => {};

  /** Shows what the server sends until the connection is lost. */
  function stream(): Promise<void> {
    const page = crypto.randomUUID();
    const events = new EventSource(`/events?page=${page}`);
    let alive: ReturnType<typeof setInterval> | undefined;
    return new Promise<void>((resolve) => {
      endStream = resolve;
      events.onerror = () => resolve();
      events.onopen = () => {
        // Both sides notice a connection that is dead, but was never closed.
        alive = setInterval(async () => {
          if ((await post("/alive", { page })) !== 204) resolve();
        }, aliveMs);
      };
      events.onmessage = ({ data }: MessageEvent<string>) => {
        const view = JSON.parse(data) as View;
        const receivedAt = performance.now();
        last = { name: "GAME", view, receivedAt, connected: true };
        show(last);
        // The hub removes the game soon, that is no lost connection.
        over = ["FINISHED", "ABORTED"].includes(view.phase.name);
        if (over) resolve();
      };
    }).finally(() => {
      clearInterval(alive);
      events.close();
    });
  }

  let joining = ticket !== null;
  /** Returns whether the hub decided about the code. */
  async function join(): Promise<boolean> {
    const status = await post("/join", { ticket });
    if (status === undefined || status >= 500) return false;
    joining = false;
    return true;
  }
  /** The hub is not available, but the player may have a cookie from before. */
  async function keepJoining(): Promise<void> {
    const startedAt = performance.now();
    while (performance.now() - startedAt < ticketValidityMs) {
      await wait(retryMs);
      // The new cookie only has an effect on a new connection.
      if (await join()) return endStream();
    }
    joining = false;
  }
  if (joining && !(await join())) void keepJoining();

  while (!over) {
    await stream();
    if (over) return;
    show(
      last
        ? { ...last, connected: false }
        : { name: "CONNECTING", trouble: true },
    );
    const status = await post("/alive", {});
    if (status === 401 && !joining) return show({ name: "DENIED" });
    await wait(retryMs);
  }
}
