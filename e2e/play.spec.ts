import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Question } from "../src/server/questions.ts";

const questions = JSON.parse(
  readFileSync(new URL("../questions/questions.json", import.meta.url), "utf8"),
) as Question[];

test("two players play a whole game and return to the lobby", async ({
  browser,
}) => {
  // Separate cookies, like two people on their own devices.
  const phone = { viewport: { width: 360, height: 740 } };
  const mia = await (await browser.newContext()).newPage();
  const jonas = await (await browser.newContext(phone)).newPage();
  const errors: string[] = [];
  for (const page of [mia, jonas]) {
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      const expected = message.text().includes("ERR_INTERNET_DISCONNECTED");
      if (message.type() === "error" && !expected) errors.push(message.text());
    });
  }

  await mia.goto("/play/1");
  await expect(mia.getByRole("heading")).toHaveText("Warteraum");
  // The one-time code must not stay in the address bar.
  expect(mia.url()).not.toContain("ticket");
  const start = mia.getByRole("button", { name: "Spiel starten" });
  await expect(start).toBeDisabled();

  await jonas.goto("/play/2");
  await expect(jonas.getByText("Mia startet gleich das Spiel")).toBeVisible();
  await mia.getByLabel("5", { exact: true }).check();
  await start.click();

  for (let number = 1; number <= 5; number++) {
    const progress = `Frage ${number} von 5`;
    await expect(mia.getByText(progress)).toBeVisible({ timeout: 10_000 });
    const question = await questionOn(mia);

    // Coming back in the middle of a question works without a new code.
    if (number === 2) await jonas.reload();
    await expect(jonas.getByText(progress)).toBeVisible();
    await expectToFit(jonas);

    // Without a connection, the page comes back on its own.
    if (number === 3) {
      await jonas.context().setOffline(true);
      await expect(jonas.getByRole("alert")).toContainText("Verbindung");
      await jonas.context().setOffline(false);
      await expect(jonas.getByRole("alert")).toBeHidden();
    }

    // Only with the keyboard.
    await mia
      .getByRole("button", { name: question.answer, exact: true })
      .focus();
    await mia.keyboard.press("Enter");
    await expect(jonas.getByText("1 von 2 haben geantwortet")).toBeVisible();
    await jonas
      .getByRole("button", { name: question.wrong[0], exact: true })
      .click();

    await expect(mia.getByRole("heading", { level: 1 })).toContainText(
      "Richtig!",
    );
    await expect(jonas.getByRole("heading", { level: 1 })).toHaveText(
      "Leider falsch",
    );
  }

  await expect(mia.getByRole("heading", { level: 1 })).toHaveText("Gewonnen!", {
    timeout: 10_000,
  });
  await expect(jonas.getByRole("heading", { level: 1 })).toHaveText(
    "Du bist auf Platz 2",
  );
  await expect(jonas.getByRole("listitem")).toHaveText([
    /1\. Mia/,
    /2\. Jonas/,
  ]);
  await expectToFit(jonas);

  // Leads to the lobby directly, because the hub soon removes the game.
  const lobby = jonas.getByRole("link", { name: "Zurück zur Lobby" });
  await expect(lobby).toHaveAttribute("href", "http://localhost:8081/");
  await lobby.click();
  await expect(jonas).toHaveTitle("Mock hub");
  expect(errors).toEqual([]);
});

async function questionOn(page: Page): Promise<Question> {
  const text = await page.getByRole("heading", { level: 1 }).textContent();
  const question = questions.find((q) => q.question === text);
  if (!question) throw new Error(`Unknown question: ${text}`);
  return question;
}

async function expectToFit(page: Page): Promise<void> {
  const width = await page.evaluate(() => document.body.scrollWidth);
  expect(width).toBeLessThanOrEqual(360);
}
