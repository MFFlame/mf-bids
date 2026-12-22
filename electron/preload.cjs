// The few things the page may ask the desktop app to do. See Desktop in src/components/updates.tsx.
const { contextBridge, ipcRenderer } = require("electron");

if (location.protocol === "http:") {
  const { version, portable } = ipcRenderer.sendSync("app:info");
  contextBridge.exposeInMainWorld("desktop", {
    version,
    portable,
    updateState: () => ipcRenderer.invoke("update:state"),
    onUpdate: (fn) => {
      const on = (_e, state) => fn(state);
      ipcRenderer.on("update:state", on);
      return () => ipcRenderer.off("update:state", on);
    },
    checkForUpdates: () => ipcRenderer.invoke("update:check"),
    downloadAndRestart: () => ipcRenderer.invoke("update:install"),
    chooseFolder: () => ipcRenderer.invoke("app:choose-folder"),
    chooseFile: (kind) => ipcRenderer.invoke("app:choose-file", kind),
  });
}
