import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

async function start() {
  // `VITE_FAKE_PUTIO=1 npm run dev`: a pretend put.io in memory (src/dev/fakePutio.ts). Development only: a production
  // build drops this branch and the module with it.
  if (import.meta.env.DEV && import.meta.env.VITE_FAKE_PUTIO === "1") {
    const { installFakePutio } = await import("./dev/fakePutio");
    try {
      await installFakePutio();
    } catch (error) {
      document.getElementById("root")!.textContent = error instanceof Error ? error.message : String(error);
      return;
    }
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
