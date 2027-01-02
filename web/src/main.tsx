import "@fontsource-variable/mona-sans/wdth.css";
import "@fontsource/covered-by-your-grace/latin.css";
import { Analytics } from "@vercel/analytics/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { checkVisit } from "./lib/visits";
import "./styles.css";

const visit = checkVisit(location.href, {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
});
if (visit.url !== location.href) history.replaceState(history.state, "", visit.url);

createRoot(document.getElementById("root")!).render(<StrictMode><App />{visit.counted && <Analytics />}</StrictMode>);
