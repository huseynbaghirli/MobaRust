import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { startLanguage } from "./languages";

// The language comes first, because many texts are read only once.
void startLanguage()
  .catch((error: unknown) => console.warn("The interface stays in English:", error))
  .then(() => import("./start"));
