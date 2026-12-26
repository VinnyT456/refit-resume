import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applyTheme } from "./TitleBar";
import { keepFocus } from "./ui";
import "./styles.css";

applyTheme();
keepFocus();
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
