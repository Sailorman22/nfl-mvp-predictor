import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/saira-extra-condensed/latin-800.css";
import "@fontsource/saira-extra-condensed/latin-900.css";
import "@fontsource-variable/instrument-sans";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
