import { describe, expect, test } from "vitest";
import { startGame } from "./game.ts";

describe("waiting room", () => {
  test("shows who is there and who is still missing", async () => {
    const { join } = await startGame({ players: 3 });
    await join(1);
    const jonas = await join(2);
    await jonas.seesPlayers([
      { name: "Mia", host: true, you: false, present: true, joined: true },
      { name: "Jonas", host: false, you: true, present: true, joined: true },
      { name: "Lena", present: false, joined: false },
    ]);
  });

  test("the host starts as soon as two players are there", async () => {
    const { join } = await startGame({ players: 3 });
    const mia = await join(1);
    await mia.sees({ name: "WAITING", inCharge: true, canStart: false });
    expect((await mia.start(5)).status).toBe(409);
    const jonas = await join(2);
    await mia.sees({ name: "WAITING", canStart: true });
    await jonas.sees({ name: "WAITING", inCharge: false, canStart: false });
    expect((await jonas.start(5)).status).toBe(403);
    expect((await mia.start(5)).status).toBe(204);
    await jonas.sees({ name: "QUESTION", question: { number: 1, total: 5 } });
  });

  test.each([5, 10, 15])("offers %i questions", async (count) => {
    const { join } = await startGame();
    const mia = await join(1);
    await join(2);
    await mia.sees({ canStart: true });
    await mia.start(count);
    await mia.sees({ question: { total: count } });
  });

  test.each([0, 7, "10", undefined])("refuses %o questions", async (count) => {
    const { join } = await startGame();
    const mia = await join(1);
    await join(2);
    await mia.sees({ canStart: true });
    expect((await mia.start(count as number)).status).toBe(400);
  });

  test("a game only starts once", async () => {
    const { join } = await startGame();
    const mia = await join(1);
    await join(2);
    await mia.sees({ canStart: true });
    const answers = await Promise.all([mia.start(5), mia.start(10)]);
    expect(answers.map((a) => a.status).toSorted()).toEqual([204, 409]);
  });

  test("anyone may start if the host is missing for a minute", async () => {
    const { join, pass } = await startGame({ players: 3 });
    const jonas = await join(2);
    const lena = await join(3);
    pass(59);
    await lena.sees({ inCharge: false });
    pass(1);
    await jonas.sees({ inCharge: true, canStart: true });
    await lena.sees({ inCharge: true, canStart: true });
    expect((await lena.start(5)).status).toBe(204);
  });

  test("a single player waits for two minutes at most", async () => {
    const { join, pass, hub } = await startGame();
    const mia = await join(1);
    pass(119);
    await mia.sees({ name: "WAITING" });
    pass(1);
    await mia.sees({ name: "ABORTED", reason: "Zu wenige Spieler" });
    await expect
      .poll(() => hub.results)
      .toEqual([{ outcome: "ABORTED", reason: "Zu wenige Spieler" }]);
  });

  test("the two minutes start again if the other player leaves", async () => {
    const { join, pass } = await startGame();
    const mia = await join(1);
    const jonas = await join(2);
    pass(300);
    jonas.disconnect();
    // Five seconds pass before a lost connection counts as leaving.
    await expect
      .poll(
        () => {
          pass(1);
          return mia.view()?.players[1]?.present;
        },
        { interval: 200, timeout: 5000 },
      )
      .toBe(false);
    pass(119);
    await mia.sees({ name: "WAITING" });
    pass(1);
    await mia.sees({ name: "ABORTED", reason: "Zu wenige Spieler" });
  });
});
