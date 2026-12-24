import React from "react";
import ReactDOM from "react-dom/client";
import "temporal-polyfill/global";
import App from "./App";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
