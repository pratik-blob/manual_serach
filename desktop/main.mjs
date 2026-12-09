import { app, BrowserWindow } from "electron";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, "../api");
let server;

function startApi() {
  server = spawn(process.execPath, ["src/server.mjs"], {
    cwd: apiDir,
    env: { ...process.env, PORT: "8787" },
    stdio: "inherit",
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    webPreferences: { contextIsolation: true },
    title: "FixManual",
  });
  win.loadURL("http://127.0.0.1:8787/");
}

app.whenReady().then(() => {
  startApi();
  setTimeout(createWindow, 900);
});

app.on("window-all-closed", () => {
  if (server) server.kill();
  if (process.platform !== "darwin") app.quit();
});
