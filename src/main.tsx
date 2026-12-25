import "rune-ui-font/sarasa-mono-sc.css";
// Use the single hybrid COLRv1 + SVG font entry instead of the default split
// subsets, which only contain OpenType SVG tables and render blank on Android/Chromium.
import "@fontsource/noto-color-emoji/emoji.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./styles/globals.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
