import { expect, test } from "vitest";
import { startGame } from "./game.ts";

async function startedGame(players = 2) {
  const game = await startGame({ players });
  const mia = await game.join(1);
  const jonas = await game.join(2);
  await mia.sees({ canStart: true });
  await mia.start(5);
  await jonas.sees({ name: "QUESTION" });
  return { ...game, mia, jonas };
}

test("everyone sees the same question, but nobody the solution", async () => {
  const { mia, jonas } = await startedGame();
  const forMia = await mia.sees({ name: "QUESTION" });
  const forJonas = await jonas.sees({ name: "QUESTION" });
  expect(forMia.phase).toEqual(forJonas.phase);
  expect(forMia.phase).toMatchObject({
    remainingMs: 20_000,
    question: { answers: expect.any(Array) as unknown },
  });
  expect(JSON.stringify(forMia)).not.toContain("correct");
});

test("the round ends early once everyone has answered", async () => {
  const { mia, jonas } = await startedGame();
  await mia.choose(true);
  await jonas.seesPlayers([{ answered: true }, { answered: false }]);
  await jonas.sees({ name: "QUESTION" });
  await jonas.choose(false);
  await mia.sees({ name: "SOLUTION", yourPoints: 1000 });
  await jonas.sees({ name: "SOLUTION", yourPoints: 0 });
  await jonas.seesPlayers([{ score: 1000 }, { score: 0 }]);
});

test("the answers of others stay secret until the solution", async () => {
  const { mia, jonas } = await startedGame();
  await mia.choose(true);
  await jonas.seesPlayers([{ answered: true, score: 0 }, {}]);
  expect(jonas.view()?.phase).not.toHaveProperty("question.yourAnswer");
});

test.each([
  [0, 1000],
  [5, 875],
  [10, 750],
  [19.9, 503],
])(
  "a correct answer after %d seconds is worth %d points",
  async (s, points) => {
    const { mia, jonas, pass } = await startedGame();
    pass(s);
    await mia.choose(true);
    await jonas.choose(false);
    await mia.sees({ name: "SOLUTION", yourPoints: points });
  },
);

test("the time is up after 20 seconds, the next question comes 5 seconds later", async () => {
  const { mia, pass } = await startedGame();
  pass(20);
  await mia.sees({ name: "SOLUTION", yourPoints: 0 });
  pass(4.9);
  await mia.sees({ name: "SOLUTION" });
  pass(0.1);
  await mia.sees({ name: "QUESTION", question: { number: 2 } });
});

test("an answer after the time is up does not count", async () => {
  const { mia, pass } = await startedGame();
  await mia.sees({ name: "QUESTION" });
  pass(20);
  expect((await mia.answer(1, 0)).status).toBe(409);
});

test("a late click does not count for the next question", async () => {
  const { mia, pass } = await startedGame();
  pass(25);
  await mia.sees({ question: { number: 2 } });
  expect((await mia.answer(1, 0)).status).toBe(409);
  await mia.seesPlayers([{ answered: false }, {}]);
});

test("an answer cannot be changed", async () => {
  const { mia, jonas } = await startedGame();
  await mia.choose(false);
  expect((await mia.choose(true)).status).toBe(409);
  await jonas.choose(true);
  await mia.sees({ name: "SOLUTION", yourPoints: 0 });
});

test.each([4, -1, 1.5, "0", null])("refuses the answer %o", async (answer) => {
  const { mia } = await startedGame();
  expect((await mia.answer(1, answer as number)).status).toBe(400);
});

test("no question appears twice", async () => {
  const { mia, pass } = await startedGame();
  const seen = new Set<string>();
  for (let number = 1; number <= 5; number++) {
    const { phase } = await mia.sees({ question: { number } });
    if (phase.name === "QUESTION") seen.add(phase.question.text);
    pass(25);
  }
  expect(seen.size).toBe(5);
});

test("a latecomer joins the current question", async () => {
  const { join, mia, jonas } = await startedGame(3);
  const lena = await join(3);
  await mia.choose(false);
  await jonas.choose(false);
  await lena.choose(true);
  await lena.sees({ name: "SOLUTION", yourPoints: 1000 });
});
