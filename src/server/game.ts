import type { Config } from "./config.ts";
import { Hub, type Result } from "./hub.ts";
import type { Question } from "./questions.ts";
import { Quiz } from "./quiz.ts";
import { createWebServer } from "./web.ts";

export interface GameOptions {
  config: Config;
  questions: Question[];
  now?: () => number;
  heartbeatMs?: number;
  /** How long an open page may be silent before it counts as closed. */
  silenceMs?: number;
}

/** One game for exactly one session. */
export function createGame(options: GameOptions) {
  const {
    config,
    questions,
    now = Date.now,
    heartbeatMs = 15_000,
    silenceMs = 10_000,
  } = options;
  const hub = new Hub(config);
  const closed = new AbortController();
  const { signal } = closed;
  let quiz: Quiz | undefined;
  const web = createWebServer({ config, hub, silenceMs, quiz: () => quiz });

  function advance(): void {
    quiz?.advance();
    web.update();
  }

  function submit(result: Result): void {
    hub.submit(result, signal).catch((error: unknown) => {
      if (!signal.aborted) console.error(`Result: ${String(error)}`);
    });
  }

  async function heartbeat(): Promise<void> {
    if (await hub.heartbeat()) return;
    quiz?.shutDown();
    web.update();
  }

  void heartbeat();
  const timer = setInterval(() => void heartbeat(), heartbeatMs);

  hub.participants(signal).then(
    (participants) => {
      quiz = new Quiz({ participants, questions, now, onResult: submit });
    },
    (error: unknown) => {
      if (!signal.aborted) console.error(`Session: ${String(error)}`);
    },
  );

  return {
    advance,
    listen: () => web.listen(config.port),
    close: () => {
      closed.abort();
      clearInterval(timer);
      return web.close();
    },
  };
}
