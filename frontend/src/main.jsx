import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { prefs } from "./lib/nex.js";
import { applyTheme, restoreThemePreference } from "./lib/theme.js";
import { AI_KEY } from "./lib/ai.js";
import { UI_KEY } from "./lib/uiSettings.js";
import "./index.css";

async function restorePreferences() {
  let timeout;
  try {
    const stored = await Promise.race([
      prefs.getAll().catch(() => null),
      new Promise((resolve) => {
        timeout = setTimeout(() => resolve(null), 400);
      }),
    ]);
    if (!stored) return;
    if (stored["nex-theme"]) restoreThemePreference(stored["nex-theme"]);
    for (const key of [UI_KEY, AI_KEY]) {
      if (stored[key]) {
        try {
          localStorage.setItem(key, stored[key]);
        } catch {}
      }
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function start() {
  await restorePreferences();
  applyTheme();
  createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

start();
