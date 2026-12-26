import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  questionCounts,
  type Phase,
  type PlayerView,
  type RankedPlayer,
} from "../shared/view.ts";
import { lobbyUrl, post, type Screen } from "./connection.ts";

type PhaseOf<Name extends Phase["name"]> = Extract<Phase, { name: Name }>;

const answerSeconds = 20;

export function App({ screen }: { screen: Screen }) {
  const trouble =
    (screen.name === "GAME" && !screen.connected) ||
    (screen.name === "CONNECTING" && screen.trouble);
  return (
    <main>
      <p className="brand">Quiz Battle</p>
      {trouble && (
        <p className="warning" role="alert">
          Keine Verbindung zum Spiel. Wir versuchen es weiter…{" "}
          <a href={lobbyUrl()}>Zur Lobby</a>
        </p>
      )}
      <Content screen={screen} />
    </main>
  );
}

function Content({ screen }: { screen: Screen }) {
  if (screen.name === "CONNECTING") return <p role="status">Verbinden…</p>;
  if (screen.name === "DENIED") {
    return (
      <Message title="Du bist hier nicht dabei">
        Öffne das Spiel über deine Lobby, dann bekommst du einen neuen Zugang.
      </Message>
    );
  }
  const { players, phase } = screen.view;
  switch (phase.name) {
    case "WAITING":
      return <WaitingRoom players={players} phase={phase} />;
    case "QUESTION":
      return (
        <QuestionScreen
          key={phase.question.number}
          players={players}
          phase={phase}
          endsAt={screen.receivedAt + phase.remainingMs}
        />
      );
    case "SOLUTION":
      return <Solution players={players} phase={phase} />;
    case "FINISHED":
      return <Ranking ranking={phase.ranking} />;
    case "ABORTED":
      return <Message title="Spiel beendet">{phase.reason}.</Message>;
  }
}

/** Moves the focus along, because the button that had it is gone. */
function Title({ children }: { children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <h1 ref={title} tabIndex={-1}>
      {children}
    </h1>
  );
}

function LobbyLink() {
  return (
    <a className="button" href={lobbyUrl()}>
      Zurück zur Lobby
    </a>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <Title>{title}</Title>
      <p>{children}</p>
      <LobbyLink />
    </>
  );
}

/** An action that was not possible is explained instead of ignored. */
function useAction() {
  const [state, setState] = useState<"IDLE" | "BUSY" | "FAILED">("IDLE");
  async function run(path: string, body: unknown) {
    setState("BUSY");
    const status = await post(path, body);
    setState(status === 204 ? "IDLE" : "FAILED");
  }
  return { busy: state === "BUSY", failed: state === "FAILED", run };
}

function ActionError() {
  return (
    <p className="warning" role="alert">
      Das hat nicht geklappt. Versuch es noch einmal.
    </p>
  );
}

function WaitingRoom({
  players,
  phase,
}: {
  players: PlayerView[];
  phase: PhaseOf<"WAITING">;
}) {
  const [questionCount, setQuestionCount] = useState<number>(10);
  const { busy, failed, run } = useAction();
  const host = players.find((player) => player.host);
  return (
    <>
      <Title>Warteraum</Title>
      <ul className="players" aria-label="Spieler">
        {players.map((player, i) => (
          <li key={i} className={player.present ? "" : "absent"}>
            <Name player={player} />
            <span>
              {player.present
                ? "✓ ist da"
                : player.joined
                  ? "ist weg"
                  : "fehlt"}
            </span>
          </li>
        ))}
      </ul>
      {phase.inCharge ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run("/start", { questionCount });
          }}
        >
          <fieldset>
            <legend>Wie viele Fragen?</legend>
            {questionCounts.map((count) => (
              <label key={count}>
                <input
                  type="radio"
                  name="count"
                  checked={count === questionCount}
                  onChange={() => setQuestionCount(count)}
                />
                {count}
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={!phase.canStart || busy}>
            Spiel starten
          </button>
          <p role="status">
            {phase.canStart
              ? "Ihr könnt starten. Wer später kommt, steigt einfach ein."
              : "Es müssen mindestens zwei Spieler da sein."}
          </p>
        </form>
      ) : (
        <p role="status">{host?.name} startet gleich das Spiel…</p>
      )}
      {failed && <ActionError />}
    </>
  );
}

function Name({ player }: { player: PlayerView }) {
  const details = [player.you && "du", player.host && "Host"].filter(Boolean);
  return (
    <span>
      <strong>{player.name}</strong>
      {details.length > 0 && ` (${details.join(", ")})`}
    </span>
  );
}

function QuestionScreen({
  players,
  phase,
  endsAt,
}: {
  players: PlayerView[];
  phase: PhaseOf<"QUESTION">;
  endsAt: number;
}) {
  const { question } = phase;
  const { busy, failed, run } = useAction();
  const answered = question.yourAnswer !== undefined;
  const others = players.filter((player) => player.present);
  return (
    <>
      <Progress question={question} />
      <Countdown endsAt={endsAt} />
      <Title>{question.text}</Title>
      <div className="answers">
        {question.answers.map((text, answer) => (
          <button
            key={answer}
            type="button"
            className={answer === question.yourAnswer ? "chosen" : ""}
            disabled={answered || busy}
            onClick={() =>
              void run("/answer", { number: question.number, answer })
            }
          >
            {text}
          </button>
        ))}
      </div>
      {failed && !answered && <ActionError />}
      <p role="status">
        {answered && "Antwort abgegeben. "}
        {others.filter((player) => player.answered).length} von {others.length}{" "}
        haben geantwortet
      </p>
    </>
  );
}

function Progress({ question }: { question: PhaseOf<"QUESTION">["question"] }) {
  return (
    <p className="progress">
      Frage {question.number} von {question.total} · {question.topic}
    </p>
  );
}

function Countdown({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, (endsAt - now) / 1000);
  return (
    <div className="countdown">
      <progress
        aria-label="Verbleibende Zeit"
        max={answerSeconds}
        value={Math.min(seconds, answerSeconds)}
      />
      <span aria-hidden="true">{Math.ceil(seconds)} s</span>
    </div>
  );
}

function Solution({
  players,
  phase,
}: {
  players: PlayerView[];
  phase: PhaseOf<"SOLUTION">;
}) {
  const { question, correctAnswer, yourPoints } = phase;
  const verdict =
    question.yourAnswer === undefined
      ? "Keine Antwort"
      : question.yourAnswer === correctAnswer
        ? `Richtig! +${format(yourPoints)} Punkte`
        : "Leider falsch";
  return (
    <>
      <Progress question={question} />
      <Title>{verdict}</Title>
      <p>{question.text}</p>
      <ul className="answers">
        {question.answers.map((text, answer) => {
          const correct = answer === correctAnswer;
          const chosen = answer === question.yourAnswer;
          return (
            <li
              key={answer}
              className={correct ? "correct" : chosen ? "wrong" : "other"}
            >
              {correct ? "✓ " : chosen ? "✗ " : ""}
              {text}
              {chosen && " (deine Antwort)"}
            </li>
          );
        })}
      </ul>
      <h2>Zwischenstand</h2>
      <ol className="players">
        {players
          .toSorted((a, b) => b.score - a.score)
          .map((player, i) => (
            <li key={i} className={player.present ? "" : "absent"}>
              <Name player={player} />
              <span>{format(player.score)}</span>
            </li>
          ))}
      </ol>
    </>
  );
}

function Ranking({ ranking }: { ranking: RankedPlayer[] }) {
  const yours = ranking.find((player) => player.you);
  return (
    <>
      <Title>
        {yours?.placement === 1
          ? "Gewonnen!"
          : `Du bist auf Platz ${yours?.placement}`}
      </Title>
      <ol className="players">
        {ranking.map((player, i) => (
          <li key={i} className={player.you ? "you" : ""}>
            <span>
              {player.placement}. <strong>{player.name}</strong>
              {player.you && " (du)"}
              {!player.finished && " – vorzeitig gegangen"}
            </span>
            <span>{format(player.score)} Punkte</span>
          </li>
        ))}
      </ol>
      <LobbyLink />
    </>
  );
}

function format(points: number): string {
  return points.toLocaleString("de-DE");
}
