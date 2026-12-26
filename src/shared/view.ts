// What the server tells a player's browser. The correct answer is only part of
// it once nobody can answer anymore.

export const questionCounts = [5, 10, 15] as const;

export interface PlayerView {
  name: string;
  host: boolean;
  you: boolean;
  /** Whether the player ever opened the game. */
  joined: boolean;
  present: boolean;
  score: number;
  /** Whether the player answered the current question. */
  answered: boolean;
}

export interface QuestionView {
  number: number;
  total: number;
  topic: string;
  text: string;
  answers: string[];
  yourAnswer: number | undefined;
}

export type Phase =
  | {
      name: "WAITING";
      /** Whether this player may start now. */
      canStart: boolean;
      /** Whether this player chooses the settings. */
      inCharge: boolean;
    }
  | { name: "QUESTION"; question: QuestionView; remainingMs: number }
  | {
      name: "SOLUTION";
      question: QuestionView;
      correctAnswer: number;
      yourPoints: number;
    }
  | { name: "FINISHED"; ranking: RankedPlayer[] }
  | { name: "ABORTED"; reason: string };

export interface RankedPlayer {
  name: string;
  you: boolean;
  placement: number;
  score: number;
  /** False if the player left early or never joined. */
  finished: boolean;
}

export interface View {
  players: PlayerView[];
  phase: Phase;
}
