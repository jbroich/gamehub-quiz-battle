import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, vi } from "vitest";
import { createGame } from "../src/server/game.ts";
import type { Question } from "../src/server/questions.ts";
import type { View } from "../src/shared/view.ts";

export const origin = "https://gs-1.play.example.com";
export const correct = "Richtig";

const names = ["Mia", "Jonas", "Lena", "Ben", "Emma", "Noah", "Lea", "Finn"];

const questions: Question[] = Array.from({ length: 20 }, (_, i) => ({
  topic: "Test",
  question: `Frage ${i + 1}?`,
  answer: correct,
  wrong: ["Falsch 1", "Falsch 2", "Falsch 3"],
}));

/** Behaves as GAME_CONTRACT.md describes. The code `ticket-2` belongs to Jonas. */
async function startHub(playerCount: number) {
  const players = names.slice(0, playerCount).map((displayName, i) => ({
    playerId: `p_${displayName}`,
    displayName,
    host: i === 0,
  }));
  const used = new Set<string>();
  const hub = {
    url: "",
    results: [] as unknown[],
    action: "CONTINUE",
    available: true,
    heartbeats: 0,
  };
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += String(chunk);
    const answer = (status: number, body?: unknown) => {
      const type =
        status < 400 ? "application/json" : "application/problem+json";
      response.writeHead(status, { "Content-Type": type });
      response.end(body && JSON.stringify(body));
    };
    if (!hub.available) return answer(503);
    if (request.headers.authorization !== "Bearer instance-token") {
      return answer(401, { code: "TOKEN_INVALID" });
    }
    switch (`${request.method} ${request.url}`) {
      case "GET /game-api/v1/session":
        return answer(200, { players, someFutureField: 1 });
      case "POST /game-api/v1/heartbeat":
        hub.heartbeats++;
        return answer(200, { action: hub.action });
      case "POST /game-api/v1/tickets/redeem": {
        const { ticket } = JSON.parse(text) as { ticket: string };
        const player = players[Number(/^ticket-(\d)/.exec(ticket)?.[1]) - 1];
        if (!player || used.has(ticket)) {
          return answer(422, { code: "TICKET_INVALID" });
        }
        used.add(ticket);
        return answer(200, player);
      }
      case "PUT /game-api/v1/result":
        hub.results.push(JSON.parse(text));
        return answer(200);
      default:
        return answer(404, { code: "NOT_FOUND" });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  hub.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/game-api/v1`;
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return hub;
}

/** A running game whose clock only moves when the test says so. */
export async function startGame({
  players = 2,
  hubAvailable = true,
  silenceMs = 10_000,
} = {}) {
  const hub = await startHub(players);
  hub.available = hubAvailable;
  let now = Date.parse("2027-01-10T19:30:00Z");
  const game = createGame({
    config: {
      port: 0,
      hubUrl: hub.url,
      instanceToken: "instance-token",
      publicOrigin: origin,
      returnUrl: "https://hub.example.com/lobby/1",
    },
    questions,
    now: () => now,
    heartbeatMs: 100,
    silenceMs,
  });
  const address = `http://127.0.0.1:${await game.listen()}`;
  onTestFinished(() => game.close());
  if (hubAvailable) {
    await vi.waitFor(async () =>
      expect((await fetch(`${address}/health`)).status).toBe(200),
    );
  }

  function post(path: string, body: unknown, headers = {}) {
    return fetch(address + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  function pass(seconds: number) {
    now += seconds * 1000;
    game.advance();
  }

  let tickets = 0;
  /** Player 1 is the host. */
  async function join(player: number, existingCookie?: string) {
    let cookie = existingCookie;
    if (!cookie) {
      const ticket = `ticket-${player}-${++tickets}`;
      const response = await post("/join", { ticket });
      expect(response.status).toBe(204);
      cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    }
    const connection = new AbortController();
    const page = randomUUID();
    const events = await fetch(`${address}/events?page=${page}`, {
      headers: { Cookie: cookie },
      signal: connection.signal,
    });
    expect(events.status).toBe(200);
    let latest: View | undefined;
    let received = "";
    void (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of events.body ?? []) {
        received += decoder.decode(chunk as Uint8Array, { stream: true });
        const messages = received.split("\n\n");
        received = messages.pop() ?? "";
        for (const message of messages) {
          if (message.startsWith("data: ")) {
            latest = JSON.parse(message.slice(6)) as View;
          }
        }
      }
    })().catch(() => {});

    /** Waits until the browser shows what the test expects. */
    async function sees(phase: object): Promise<View> {
      return vi.waitFor(() => {
        expect(latest?.phase).toMatchObject(phase);
        return latest as View;
      });
    }

    return {
      cookie,
      sees,
      view: () => latest,
      seesPlayers: (players: object[]) =>
        vi.waitFor(() => expect(latest?.players).toMatchObject(players)),
      disconnect: () => connection.abort(),
      /** What the page does every few seconds. */
      alive: () => post("/alive", { page }, { Cookie: cookie }),
      start: (count: number) =>
        post("/start", { questionCount: count }, { Cookie: cookie }),
      answer: (number: number, answer: number) =>
        post("/answer", { number, answer }, { Cookie: cookie }),
      /** Answers the question that is on the screen. */
      async choose(right: boolean) {
        const { phase } = await sees({ name: "QUESTION" });
        if (phase.name !== "QUESTION") throw new Error("No question");
        const { answers, number } = phase.question;
        const answer = right
          ? answers.indexOf(correct)
          : answers.findIndex((a) => a !== correct);
        return this.answer(number, answer);
      },
    };
  }

  return { address, hub, game, post, pass, join };
}
