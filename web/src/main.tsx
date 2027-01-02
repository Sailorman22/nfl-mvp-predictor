import "@fontsource-variable/mona-sans/wdth.css";
import "@fontsource/covered-by-your-grace/latin.css";
import { Analytics } from "@vercel/analytics/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<StrictMode><App /><Analytics /></StrictMode>);
