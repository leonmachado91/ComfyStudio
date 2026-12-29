import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./tokens.css";

if (
  import.meta.env.PROD &&
  "serviceWorker" in navigator &&
  window.top === window.self &&
  (location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost")
) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Ignore registration failure on non-secure remote HTTP origins
    });
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
