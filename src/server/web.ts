import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import type { View } from "../shared/view.ts";
import type { Config } from "./config.ts";
import type { Hub } from "./hub.ts";
import type { Quiz, Refusal } from "./quiz.ts";

const cookieName = "__Host-player";
const clientFolder = fileURLToPath(new URL("../../dist/", import.meta.url));
const maxBodyBytes = 10_000;
/** Keeps proxies from closing a connection on which nothing happens. */
const keepAliveMs = 15_000;

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

const securityHeaders = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const refusalStatus: Record<Refusal, number> = {
  INVALID: 400,
  FORBIDDEN: 403,
  CONFLICT: 409,
};

/** An open page of a player. */
interface Page {
  playerId: string;
  response: ServerResponse;
  sent: string;
}

export function createWebServer(options: {
  config: Config;
  hub: Hub;
  /** Not available until the hub named the participants. */
  quiz: () => Quiz | undefined;
}) {
  const { config, hub } = options;
  const playerIds = new Map<string, string>();
  const pages = new Set<Page>();

  /** Tells every open page what changed for its player. */
  function update(): void {
    const quiz = options.quiz();
    if (!quiz) return;
    for (const page of pages) {
      const view = quiz.viewFor(page.playerId);
      const content = withoutTime(view);
      if (content === page.sent) continue;
      page.sent = content;
      page.response.write(`data: ${JSON.stringify(view)}\n\n`);
    }
  }

  async function join(
    request: IncomingMessage,
    response: ServerResponse,
    quiz: Quiz,
  ): Promise<void> {
    const ticket = (await readJson(request))?.["ticket"];
    if (typeof ticket !== "string") return end(response, 400);
    let player;
    try {
      player = await hub.redeem(ticket);
    } catch {
      return end(response, 503);
    }
    if (!player) return end(response, 422);
    const secret = randomBytes(32).toString("base64url");
    playerIds.set(secret, player.playerId);
    quiz.join(player.playerId);
    response.setHeader(
      "Set-Cookie",
      `${cookieName}=${secret}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    );
    end(response, 204);
  }

  function openPage(
    response: ServerResponse,
    quiz: Quiz,
    playerId: string,
  ): void {
    response.writeHead(200, {
      ...securityHeaders,
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
    });
    const page: Page = { playerId, response, sent: "" };
    pages.add(page);
    quiz.connect(playerId);
    response.on("close", () => {
      pages.delete(page);
      quiz.disconnect(playerId);
    });
  }

  async function act(
    request: IncomingMessage,
    response: ServerResponse,
    quiz: Quiz,
    playerId: string,
  ): Promise<void> {
    const body = await readJson(request);
    if (!body) return end(response, 400);
    const refusal =
      request.url === "/start"
        ? quiz.start(playerId, body["questionCount"])
        : quiz.answer(playerId, body["number"], body["answer"]);
    end(response, refusal ? refusalStatus[refusal] : 204);
  }

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const quiz = options.quiz();
    const route = `${request.method} ${request.url}`;
    if (route === "GET /health") return end(response, quiz ? 200 : 503);
    if (route === "GET /lobby") {
      response.setHeader("Location", config.returnUrl);
      return end(response, 303);
    }
    const isAction = ["POST /join", "POST /start", "POST /answer"].includes(
      route,
    );
    if (!isAction && route !== "GET /events") {
      return serveClient(request, response);
    }
    if (!quiz) return end(response, 503);
    // Browsers send cookies along even if another game on a sibling domain
    // makes the request. They only leave out Origin for our own GET requests.
    const { origin } = request.headers;
    if (origin !== config.publicOrigin && (isAction || origin !== undefined)) {
      return end(response, 403);
    }
    if (route === "POST /join") await join(request, response, quiz);
    else {
      const playerId = playerIds.get(cookieOf(request) ?? "");
      if (!playerId) return end(response, 401);
      if (isAction) await act(request, response, quiz, playerId);
      else openPage(response, quiz, playerId);
    }
    update();
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      console.error(error);
      if (response.headersSent) response.destroy();
      else end(response, 500);
    });
  });
  const keepAlive = setInterval(() => {
    for (const { response } of pages) response.write(":\n\n");
  }, keepAliveMs);

  return {
    update,
    listen: (port: number) =>
      new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, () =>
          resolve((server.address() as AddressInfo).port),
        );
      }),
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(keepAlive);
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** The remaining time alone is no news, browsers count down on their own. */
function withoutTime(view: View): string {
  return JSON.stringify(view, (key, value: unknown) =>
    key === "remainingMs" ? undefined : value,
  );
}

function cookieOf(request: IncomingMessage): string | undefined {
  return request.headers.cookie
    ?.split("; ")
    .find((cookie) => cookie.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
}

async function readJson(
  request: IncomingMessage,
): Promise<Record<string, unknown> | undefined> {
  let text = "";
  request.setEncoding("utf8");
  for await (const chunk of request as AsyncIterable<string>) {
    text += chunk;
    if (text.length > maxBodyBytes) return undefined;
  }
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

async function serveClient(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  // Only names Vite generates, so that no path leads out of the folder.
  const path = /^\/(assets\/[\w-]+\.\w+)$/.exec(request.url ?? "")?.[1];
  const isPage = request.url?.split("?")[0] === "/";
  if (request.method !== "GET" || (!path && !isPage)) return end(response, 404);
  const file = path ?? "index.html";
  let content;
  try {
    content = await readFile(clientFolder + file);
  } catch {
    return end(response, 404);
  }
  response.writeHead(200, {
    ...securityHeaders,
    "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
    // The names of the assets change with their content, the page does not.
    "Cache-Control": path ? "public, max-age=31536000, immutable" : "no-store",
  });
  response.end(content);
}

function end(response: ServerResponse, status: number): void {
  response.writeHead(status, securityHeaders);
  response.end();
}
