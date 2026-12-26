import { expect, test } from "vitest";
import { questionCounts } from "../src/shared/view.ts";
import { allQuestions } from "../src/server/questions.ts";

test("there are enough questions for the longest game", () => {
  expect(allQuestions.length).toBeGreaterThanOrEqual(
    Math.max(...questionCounts),
  );
});

test("no question exists twice", () => {
  const texts = allQuestions.map(({ question }) => question);
  expect(texts.filter((text, i) => texts.indexOf(text) !== i)).toEqual([]);
});

test.each(allQuestions)("$question", ({ topic, question, answer, wrong }) => {
  expect(topic).not.toBe("");
  expect(question).toMatch(/\?$/);
  expect(wrong).toHaveLength(3);
  expect(new Set([answer, ...wrong].filter(Boolean)).size).toBe(4);
});
