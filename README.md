# Quiz Battle

Multiplayer quiz for two to eight players, and the reference game for the GameHub. It only knows the hub through the Game Contract and contains no code from it.

## Rules

- Everyone waits in the waiting room. The host chooses 5, 10 or 15 questions and starts as soon as two players are there. If the host is missing for a minute, anyone may start.
- Everyone sees the same question with four answers for 20 seconds. The round ends early once everyone has answered. The solution stays for 5 seconds.
- A correct answer is worth 1000 points right away and 500 at the end of the time. An answer cannot be changed.
- Equal scores share a placement. Whoever never joined ranks last.
- Latecomers join the current question. Reloading the page returns to the game. Whoever is gone for 5 seconds counts as having left, and nobody waits for them. If a device loses its connection without closing it, the server notices after 10 more seconds.
- The game is aborted if a single player waited for two minutes, or if nobody was there for a minute.

The rules live in [`src/server/quiz.ts`](src/server/quiz.ts), the questions in [`questions/questions.json`](questions/questions.json). They are in German, like the user interface. Every question needs one correct and three wrong answers. Only add facts that are unambiguous and do not become outdated.

## Structure

| Path | Contents |
|---|---|
| `src/server` | Game server. TypeScript that Node.js runs directly, without runtime dependencies |
| `src/client` | User interface with React, built by Vite |
| `src/shared` | What the server tells the browser |
| `test` | Rules and access, tested through the HTTP interface with a controlled clock |
| `e2e` | A whole game with two players in the browser |

The server sends every change to the browser as a server-sent event. Actions are ordinary requests. The solution only reaches the browser when nobody can answer anymore.

## Development

You need Node.js 22.18 or later and Docker.

```sh
npm ci
docker run --rm --publish 8081:8081 --volume ./manifest.json:/manifest.json:ro \
  ghcr.io/jbroich/gamehub-mock-hub:1 --game-url http://localhost:5173
npm run dev:server
npm run dev:client
```

The last three commands each need their own terminal. Then open http://localhost:8081 and join as both players, the second one in a private window. After "New session" in the mock hub, restart the server.

`npm run check` runs the format check, type check, tests and build.

## Check Against the Game Contract

```sh
docker build --tag quiz-battle .
docker run --detach --name check --user root --volume /var/run/docker.sock:/var/run/docker.sock \
  --volume ./manifest.json:/manifest.json:ro --publish 8080:8080 --publish 8081:8081 \
  ghcr.io/jbroich/gamehub-mock-hub:1 check --image quiz-battle --strict
npx playwright install chromium
npm run test:e2e
curl --request POST http://localhost:8081/finish
docker rm --force check
```

## Release

Increase `version` and the tag of `image` in `manifest.json`. After the push to `main`, CI publishes the image for amd64 and arm64. A version that exists is never overwritten.
