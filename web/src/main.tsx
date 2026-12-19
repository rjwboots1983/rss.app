import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <main>
        <h1>rss.app</h1>
      </main>
    </StrictMode>,
  );
}
