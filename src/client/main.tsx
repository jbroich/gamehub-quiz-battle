import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { play, takeTicket } from "./connection.ts";
import "./style.css";

const root = createRoot(document.getElementById("root") as HTMLElement);

void play(takeTicket(), (screen) =>
  root.render(
    <StrictMode>
      <App screen={screen} />
    </StrictMode>,
  ),
);
root.render(<App screen={{ name: "CONNECTING", trouble: false }} />);
