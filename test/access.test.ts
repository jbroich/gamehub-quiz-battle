import { describe, expect, test, vi } from "vitest";
import { origin, startGame } from "./game.ts";

describe("joining", () => {
  test("sets a cookie that no other game can overwrite or read", async () => {
    const { post } = await startGame();
    const response = await post("/join", { ticket: "ticket-1" });
    expect(response.headers.get("set-cookie")).toMatch(
      /^__Host-player=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
    );
  });

  test("a code that is not valid gives no access", async () => {
    const { post } = await startGame();
    const response = await post("/join", { ticket: "unknown" });
    expect(response.status).toBe(422);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("an outage of the hub can be told from a wrong code", async () => {
    const { post, hub } = await startGame();
    hub.available = false;
    expect((await post("/join", { ticket: "ticket-1" })).status).toBe(503);
    hub.available = true;
    expect((await post("/join", { ticket: "ticket-1" })).status).toBe(204);
  });

  test("a second device is the same player", async () => {
    const { join } = await startGame();
    const phone = await join(1);
    const laptop = await join(1);
    phone.disconnect();
    await laptop.seesPlayers([{ name: "Mia", present: true }, {}]);
  });

  test("reloading works without a new code", async () => {
    const { join } = await startGame();
    const mia = await join(1);
    const reloaded = await join(1, mia.cookie);
    await reloaded.seesPlayers([{ name: "Mia", you: true }, {}]);
  });
});

describe("access without a cookie is denied", () => {
  test("GET /events", async () => {
    const { address } = await startGame();
    expect((await fetch(`${address}/events?page=1`)).status).toBe(401);
  });

  test.each(["/start", "/answer", "/alive"])("POST %s", async (path) => {
    const { post } = await startGame();
    const headers = { Cookie: "__Host-player=made-up" };
    expect((await post(path, {}, headers)).status).toBe(401);
  });
});

describe("other origins, such as another game, are denied", () => {
  const actions = ["/join", "/start", "/answer", "/alive"];
  test.each(actions)("POST %s", async (path) => {
    const { join, post } = await startGame();
    const { cookie } = await join(1);
    const headers = { Cookie: cookie, Origin: "https://gs-2.play.example.com" };
    expect((await post(path, {}, headers)).status).toBe(403);
  });

  test.each([
    ["with fetch", { Origin: "https://gs-2.play.example.com" }],
    // Browsers send no Origin for images.
    ["as an image", { "Sec-Fetch-Site": "same-site" }],
  ])("GET /events %s", async (_, headers) => {
    const { join, address } = await startGame();
    const { cookie } = await join(1);
    const response = await fetch(`${address}/events?page=1`, {
      headers: { Cookie: cookie, ...headers },
    });
    expect(response.status).toBe(403);
  });
});

test("the way back to the lobby is known without a cookie", async () => {
  const { address } = await startGame();
  const response = await fetch(`${address}/lobby`, { redirect: "manual" });
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(
    "https://hub.example.com/lobby/1",
  );
});

test("players can only join once the participants are known", async () => {
  const { address, hub } = await startGame({ hubAvailable: false });
  expect((await fetch(`${address}/health`)).status).toBe(503);
  hub.available = true;
  await vi.waitFor(
    async () => expect((await fetch(`${address}/health`)).status).toBe(200),
    { timeout: 4000 },
  );
});

test("a body that is not JSON is refused", async () => {
  const { address } = await startGame();
  const response = await fetch(`${address}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: "{",
  });
  expect(response.status).toBe(400);
});
