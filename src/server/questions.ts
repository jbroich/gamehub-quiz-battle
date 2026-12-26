import content from "../../questions/questions.json" with { type: "json" };

export interface Question {
  topic: string;
  question: string;
  answer: string;
  /** Exactly three. */
  wrong: string[];
}

export const allQuestions: Question[] = content;

/** Fisher-Yates, every order is equally likely. */
export function shuffled<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}
