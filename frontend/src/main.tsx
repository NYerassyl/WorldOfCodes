import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geologica";
import "@fontsource-variable/unbounded";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/montserrat";
import "./style.css";
import "./lib/theme";
import App from "./App";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
