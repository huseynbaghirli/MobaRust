import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import App from "./App";
import DetachedTerminal from "./DetachedTerminal";

const detachedKey = new URLSearchParams(window.location.search).get("detached");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {detachedKey ? <DetachedTerminal detachedKey={detachedKey} /> : <App />}
  </StrictMode>,
);
