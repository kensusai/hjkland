import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { Clock } from "./core/ports";
import { openProgressStore } from "./storage/indexedDbProgressStore";
import { App } from "./ui/App";
import "./ui/index.css";

// main boots the UI with the two things only it may choose: the real
// ProgressStore (IndexedDB) and the system clock. The vim engine and the
// cloud backup are created inside ui (docs/architecture.md 依存方向).
const systemClock: Clock = { now: () => new Date() };

const root = document.getElementById("root");
if (!root) throw new Error("#root not found in index.html");

createRoot(root).render(
  <StrictMode>
    <App openStore={() => openProgressStore()} clock={systemClock} />
  </StrictMode>,
);
