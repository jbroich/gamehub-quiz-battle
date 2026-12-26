import { expect, test, vi } from "vitest";
import { startGame } from "./game.ts";

type Game = Awaited<ReturnType<typeof startGame>>;

/** Lets the rest of the time run out, five questions take 125 seconds. */
function finish({ pass }: Game) {
  for (let i = 0; i < 125; i++) pass(1);
}

/** The server notices a closed connection a moment later. */
async function leaves(
  game: Game,
  player: Awaited<ReturnType<Game["join"]>>,
  index: number,
  witness: Awaited<ReturnType<Game["join"]>>,
) {
  player.disconnect();
  await vi.waitFor(
    () => {
      game.pass(0.5);
      expect(witness.view()?.players[index]?.present).toBe(false);
    },
    { interval: 50, timeout: 5000 },
  );
}

test("the result ranks everyone and reaches the hub", async () => {
  const game = await startGame({ players: 4 });
  const mia = await game.join(1);
  const jonas = await game.join(2);
  const lena = await game.join(3);
  await mia.sees({ canStart: true });
  await mia.start(5);
  await mia.choose(false);
  await jonas.choose(true);
  await lena.choose(true);
  await mia.sees({ name: "SOLUTION" });
  finish(game);
  await mia.sees({
    name: "FINISHED",
    ranking: [
      { name: "Jonas", placement: 1, score: 1000, you: false },
      { name: "Lena", placement: 1, score: 1000 },
      { name: "Mia", placement: 3, score: 0, you: true, finished: true },
      // Ranks below Mia, although both have no points.
      { name: "Ben", placement: 4, score: 0, finished: false },
    ],
  });
  await expect
    .poll(() => game.hub.results)
    .toEqual([
      {
        outcome: "COMPLETED",
        players: [
          { playerId: "p_Jonas", placement: 1, score: 1000, finished: true },
          { playerId: "p_Lena", placement: 1, score: 1000, finished: true },
          { playerId: "p_Mia", placement: 3, score: 0, finished: true },
          { playerId: "p_Ben", placement: 4, score: 0, finished: false },
        ],
      },
    ]);
});

test("eight players answer at the same time", async () => {
  const game = await startGame({ players: 8 });
  const players = await Promise.all(
    [1, 2, 3, 4, 5, 6, 7, 8].map((player) => game.join(player)),
  );
  const [mia] = players;
  await mia?.sees({ canStart: true });
  await mia?.start(5);
  for (let number = 1; number <= 5; number++) {
    await Promise.all(players.map((p) => p.sees({ question: { number } })));
    const answers = await Promise.all(players.map((p) => p.choose(true)));
    expect(answers.map(({ status }) => status)).toEqual(Array(8).fill(204));
    await Promise.all(players.map((p) => p.sees({ name: "SOLUTION" })));
    game.pass(5);
  }
  const { phase } = (await mia?.sees({ name: "FINISHED" })) ?? {};
  expect(phase).toMatchObject({
    ranking: Array(8).fill({ placement: 1, score: 5000, finished: true }),
  });
});

test("the others go on without a player who left, who keeps the points", async () => {
  const game = await startGame({ players: 3 });
  const mia = await game.join(1);
  const jonas = await game.join(2);
  const lena = await game.join(3);
  await mia.sees({ canStart: true });
  await mia.start(5);
  await Promise.all([mia, jonas, lena].map((player) => player.choose(true)));
  await mia.sees({ name: "SOLUTION" });
  await leaves(game, jonas, 1, mia);
  game.pass(5);
  await mia.choose(true);
  await lena.choose(false);
  // The round does not wait for Jonas.
  await mia.sees({ name: "SOLUTION", question: { number: 2 } });
  finish(game);
  await mia.sees({
    name: "FINISHED",
    ranking: [
      { name: "Mia" },
      { name: "Jonas", placement: 2, score: 1000, finished: false },
      { name: "Lena", placement: 2, finished: true },
    ],
  });
});

test("reloading the page does not end the round", async () => {
  const game = await startGame();
  const mia = await game.join(1);
  const jonas = await game.join(2);
  await mia.sees({ canStart: true });
  await mia.start(5);
  await mia.choose(true);
  jonas.disconnect();
  game.pass(2);
  const reloaded = await game.join(2, jonas.cookie);
  await reloaded.sees({ name: "QUESTION", remainingMs: 18_000 });
  await reloaded.choose(true);
  await reloaded.sees({ name: "SOLUTION", yourPoints: 950 });
});

test("a single remaining player plays to the end", async () => {
  const game = await startGame();
  const mia = await game.join(1);
  const jonas = await game.join(2);
  await mia.sees({ canStart: true });
  await mia.start(15);
  await leaves(game, jonas, 1, mia);
  for (let i = 0; i < 375; i++) game.pass(1);
  await mia.sees({ name: "FINISHED" });
});

test("a game everyone left is aborted after a minute", async () => {
  const game = await startGame();
  const mia = await game.join(1);
  const jonas = await game.join(2);
  await mia.sees({ canStart: true });
  await mia.start(15);
  mia.disconnect();
  jonas.disconnect();
  let seconds = 0;
  await expect
    .poll(
      () => {
        game.pass(1);
        seconds++;
        return game.hub.results;
      },
      { interval: 10, timeout: 4000 },
    )
    .toEqual([
      {
        outcome: "ABORTED",
        reason: "Alle Spieler haben das Spiel verlassen",
      },
    ]);
  expect(seconds).toBeGreaterThanOrEqual(60);
});

test("the hub can end the game, then nobody expects a result", async () => {
  const game = await startGame();
  const mia = await game.join(1);
  await mia.sees({ name: "WAITING" });
  game.hub.action = "SHUTDOWN";
  await mia.sees({ name: "ABORTED", reason: "Die Partie wurde beendet" });
  expect(game.hub.results).toEqual([]);
});

test("a result that cannot be delivered is submitted again", async () => {
  const game = await startGame();
  const mia = await game.join(1);
  game.hub.available = false;
  for (let i = 0; i < 120; i++) game.pass(1);
  await mia.sees({ name: "ABORTED" });
  expect(game.hub.results).toEqual([]);
  game.hub.available = true;
  await expect.poll(() => game.hub.results, { timeout: 4000 }).toHaveLength(1);
});

// A phone without reception does not close its connection.
test("a page that falls silent counts as closed", async () => {
  const game = await startGame({ silenceMs: 400 });
  const mia = await game.join(1);
  const jonas = await game.join(2);
  await mia.seesPlayers([{ present: true }, { present: true }]);
  await vi.waitFor(
    async () => {
      expect((await mia.alive()).status).toBe(204);
      game.pass(0.5);
      expect(mia.view()?.players).toMatchObject([
        { present: true },
        { present: false },
      ]);
    },
    { interval: 100, timeout: 4000 },
  );
  // Tells the page to connect again once it is back.
  expect((await jonas.alive()).status).toBe(404);
});
