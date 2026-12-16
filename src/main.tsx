import { render } from "preact";
import "./ui/style.css";
import { App } from "./ui/App";

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app root element");
render(<App />, root);

// Precaches the app for offline use (see the service-worker plugin in vite.config.ts).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
