import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles/global.css";
// WR-61 (FX-01): إصلاحاتُ شاشةِ مَهمّةِ السائقِ — ورقةٌ منفصلةٌ لا تُزادُ في `global.css`.
import "./styles/driver-mission-fixes.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("root element missing");
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
