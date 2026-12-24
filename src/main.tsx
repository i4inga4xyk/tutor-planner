import React from "react";
import ReactDOM from "react-dom/client";
import "temporal-polyfill/global";
import App from "./App";
import { ErrorBoundary, installErrorLogging } from "./lib/errors";
import { applyTheme } from "./ui/theme";
import "./styles.css";

installErrorLogging();
applyTheme();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
