import {
  questionCounts,
  type Phase,
  type QuestionView,
  type View,
} from "../shared/view.ts";
import type { Participant, Result } from "./hub.ts";
import { shuffled, type Question } from "./questions.ts";

const answerSeconds = 20;
const solutionSeconds = 5;
const mostPoints = 1000;
const fewestPoints = 500;
/** A game needs at least this many players to start. */
const fewestPlayers = 2;
/** How long a single player waits for others. */
const aloneSeconds = 120;
/** How long only the host may start, even if they are not there. */
const hostMissingSeconds = 60;
/** How long the game goes on without anyone. */
const emptySeconds = 60;
/** Reloading the page must not count as leaving. */
const reconnectSeconds = 5;

/** Why an action was not possible. */
export type Refusal = "INVALID" | "FORBIDDEN" | "CONFLICT";

interface Player extends Participant {
  joined: boolean;
  /** Open pages of this player, for example on two devices. */
  connections: number;
  disconnectedAt: number;
  present: boolean;
  score: number;
}

interface Round {
  number: number;
  topic: string;
  text: string;
  answers: string[];
  correctAnswer: number;
  startedAt: number;
  given: Map<Player, { answer: number; points: number }>;
}

type State =
  | { name: "WAITING" }
  | { name: "QUESTION"; round: Round }
  | { name: "SOLUTION"; round: Round; endsAt: number }
  | { name: "FINISHED"; ranking: Ranked[] }
  | { name: "ABORTED"; reason: string };

interface Ranked {
  player: Player;
  placement: number;
  finished: boolean;
}

/** The rules. Time only has an effect when `advance` is called. */
export class Quiz {
  readonly #players: Player[];
  readonly #questions: Question[];
  readonly #now: () => number;
  readonly #onResult: (result: Result) => void;
  #state: State = { name: "WAITING" };
  /** The questions of this game, chosen at the start. */
  #chosen: Question[] = [];
  // Each of these is undefined while the condition does not apply.
  #aloneSince: number | undefined;
  #hostMissingSince: number | undefined;
  #emptySince: number | undefined;
  /** Whether everyone may start, because the host does not show up. */
  #hostReplaced = false;

  constructor(options: {
    participants: Participant[];
    questions: Question[];
    now: () => number;
    onResult: (result: Result) => void;
  }) {
    this.#players = options.participants.map((participant) => ({
      ...participant,
      joined: false,
      connections: 0,
      disconnectedAt: 0,
      present: false,
      score: 0,
    }));
    this.#questions = options.questions;
    this.#now = options.now;
    this.#onResult = options.onResult;
  }

  #player(id: string): Player {
    const player = this.#players.find((p) => p.playerId === id);
    if (!player) throw new Error("This player does not take part");
    return player;
  }

  get #ended(): boolean {
    return this.#state.name === "FINISHED" || this.#state.name === "ABORTED";
  }

  /** The player redeemed a one-time code. */
  join(playerId: string): void {
    const player = this.#player(playerId);
    player.joined = true;
    // Opening the page takes a moment, like reconnecting.
    if (player.connections === 0) player.disconnectedAt = this.#now();
    player.present = true;
    this.advance();
  }

  connect(playerId: string): void {
    const player = this.#player(playerId);
    player.connections++;
    player.present = true;
    this.advance();
  }

  disconnect(playerId: string): void {
    const player = this.#player(playerId);
    player.connections--;
    player.disconnectedAt = this.#now();
  }

  start(playerId: string, questionCount: unknown): Refusal | undefined {
    this.advance();
    const count = questionCounts.find((c) => c === questionCount);
    if (count === undefined) return "INVALID";
    if (this.#state.name !== "WAITING") return "CONFLICT";
    if (!this.#inCharge(this.#player(playerId))) return "FORBIDDEN";
    if (this.#presentPlayers.length < fewestPlayers) return "CONFLICT";
    this.#chosen = shuffled(this.#questions).slice(0, count);
    this.#ask(1, this.#now());
    return undefined;
  }

  answer(
    playerId: string,
    number: unknown,
    answer: unknown,
  ): Refusal | undefined {
    this.advance();
    const player = this.#player(playerId);
    if (this.#state.name !== "QUESTION") return "CONFLICT";
    const { round } = this.#state;
    // A late click must not count for the next question.
    if (round.number !== number) return "CONFLICT";
    if (round.given.has(player)) return "CONFLICT";
    if (typeof answer !== "number" || round.answers[answer] === undefined) {
      return "INVALID";
    }
    const elapsed = (this.#now() - round.startedAt) / (answerSeconds * 1000);
    const points =
      answer === round.correctAnswer
        ? Math.round(mostPoints - (mostPoints - fewestPoints) * elapsed)
        : 0;
    round.given.set(player, { answer, points });
    this.advance();
    return undefined;
  }

  /** The hub ended the session, for example because the host cancelled it. */
  shutDown(): void {
    if (this.#ended) return;
    this.#state = { name: "ABORTED", reason: "Die Partie wurde beendet" };
  }

  /** Does everything that is due by now. */
  advance(): void {
    if (this.#ended) return;
    const now = this.#now();
    for (const player of this.#players) {
      if (player.connections === 0) {
        player.present &&=
          now - player.disconnectedAt < reconnectSeconds * 1000;
      }
    }
    this.#abortIfDeserted(now);
    // More than one step may be due if the server was busy.
    while (this.#step(now));
  }

  #abortIfDeserted(now: number): void {
    // Until then, the hub waits for the first player.
    if (!this.#players.some((player) => player.joined)) return;
    const present = this.#presentPlayers.length;
    const since = (applies: boolean, before: number | undefined) =>
      applies ? (before ?? now) : undefined;
    const lasts = (start: number | undefined, seconds: number) =>
      start !== undefined && now - start >= seconds * 1000;

    this.#emptySince = since(present === 0, this.#emptySince);
    this.#aloneSince = since(
      this.#state.name === "WAITING" && present < fewestPlayers,
      this.#aloneSince,
    );
    this.#hostMissingSince = since(
      !this.#players.some((player) => player.host && player.present),
      this.#hostMissingSince,
    );
    this.#hostReplaced = lasts(this.#hostMissingSince, hostMissingSeconds);

    if (lasts(this.#emptySince, emptySeconds)) {
      this.#abort("Alle Spieler haben das Spiel verlassen");
    } else if (lasts(this.#aloneSince, aloneSeconds)) {
      this.#abort("Zu wenige Spieler");
    }
  }

  /** Goes to the next phase if it is due. Returns whether it was. */
  #step(now: number): boolean {
    if (this.#state.name === "QUESTION") {
      const { round } = this.#state;
      const present = this.#presentPlayers;
      const complete =
        present.length > 0 && present.every((p) => round.given.has(p));
      const timeIsUpAt = round.startedAt + answerSeconds * 1000;
      if (!complete && now < timeIsUpAt) return false;
      for (const [player, { points }] of round.given) player.score += points;
      const endsAt = Math.min(now, timeIsUpAt) + solutionSeconds * 1000;
      this.#state = { name: "SOLUTION", round, endsAt };
      return true;
    }
    if (this.#state.name === "SOLUTION" && now >= this.#state.endsAt) {
      const { round, endsAt } = this.#state;
      if (round.number < this.#chosen.length) {
        this.#ask(round.number + 1, endsAt);
      } else {
        this.#finish();
      }
      return true;
    }
    return false;
  }

  #ask(number: number, startedAt: number): void {
    const { topic, question, answer, wrong } = this.#chosen[
      number - 1
    ] as Question;
    const answers = shuffled([answer, ...wrong]);
    this.#state = {
      name: "QUESTION",
      round: {
        number,
        topic,
        text: question,
        answers,
        correctAnswer: answers.indexOf(answer),
        startedAt,
        given: new Map(),
      },
    };
  }

  #finish(): void {
    // Whoever never joined ranks below everyone who played, even with 0 points.
    const strength = (player: Player) => (player.joined ? player.score : -1);
    const ranking = this.#players
      .map((player) => ({
        player,
        // Equal scores share a placement, the next one is skipped.
        placement:
          1 +
          this.#players.filter((p) => strength(p) > strength(player)).length,
        finished: player.present,
      }))
      .toSorted((a, b) => a.placement - b.placement);
    this.#state = { name: "FINISHED", ranking };
    this.#onResult({
      outcome: "COMPLETED",
      players: ranking.map(({ player, placement, finished }) => ({
        playerId: player.playerId,
        placement,
        score: player.score,
        finished,
      })),
    });
  }

  #abort(reason: string): void {
    this.#state = { name: "ABORTED", reason };
    this.#onResult({ outcome: "ABORTED", reason });
  }

  get #presentPlayers(): Player[] {
    return this.#players.filter((player) => player.present);
  }

  #inCharge(player: Player): boolean {
    return player.host || this.#hostReplaced;
  }

  /** What this player may see. */
  viewFor(playerId: string): View {
    const you = this.#player(playerId);
    const given =
      this.#state.name === "QUESTION" ? this.#state.round.given : undefined;
    return {
      players: this.#players.map((player) => ({
        name: player.displayName,
        host: player.host,
        you: player === you,
        joined: player.joined,
        present: player.present,
        score: player.score,
        answered: given?.has(player) ?? false,
      })),
      phase: this.#phaseFor(you),
    };
  }

  #phaseFor(you: Player): Phase {
    const state = this.#state;
    switch (state.name) {
      case "WAITING": {
        const inCharge = this.#inCharge(you);
        const enough = this.#presentPlayers.length >= fewestPlayers;
        return { name: "WAITING", inCharge, canStart: inCharge && enough };
      }
      case "QUESTION": {
        const endsAt = state.round.startedAt + answerSeconds * 1000;
        return {
          name: "QUESTION",
          question: this.#questionFor(you, state.round),
          remainingMs: Math.max(0, endsAt - this.#now()),
        };
      }
      case "SOLUTION":
        return {
          name: "SOLUTION",
          question: this.#questionFor(you, state.round),
          correctAnswer: state.round.correctAnswer,
          yourPoints: state.round.given.get(you)?.points ?? 0,
        };
      case "FINISHED":
        return {
          name: "FINISHED",
          ranking: state.ranking.map(({ player, placement, finished }) => ({
            name: player.displayName,
            you: player === you,
            placement,
            score: player.score,
            finished,
          })),
        };
      case "ABORTED":
        return state;
    }
  }

  #questionFor(you: Player, round: Round): QuestionView {
    return {
      number: round.number,
      total: this.#chosen.length,
      topic: round.topic,
      text: round.text,
      answers: round.answers,
      yourAnswer: round.given.get(you)?.answer,
    };
  }
}
