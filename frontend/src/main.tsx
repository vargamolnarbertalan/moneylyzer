import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initMotion } from "./motion";
import { initTheme } from "./theme";
import "./styles.css";

async function start(): Promise<void> {
  // the online demo answers the app's requests in the browser; an ordinary build leaves it out entirely
  if (import.meta.env.VITE_DEMO) (await import("./demo")).installDemo();
  initTheme();
  initMotion();

  const container = document.getElementById("root");
  if (!container) throw new Error("Missing #root");
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
