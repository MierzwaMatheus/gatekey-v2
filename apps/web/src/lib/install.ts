// Instalar o GateKey no celular (#31). O Chrome avisa uma vez, cedo: guarda o convite dele.
type InstallPromptEvent = Event & { prompt: () => Promise<unknown> };

let promptEvent: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    promptEvent = event as InstallPromptEvent;
    listeners.forEach((l) => l());
  });
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const canInstall = (): boolean => promptEvent !== null;

export async function install(): Promise<void> {
  const event = promptEvent;
  promptEvent = null;
  listeners.forEach((l) => l());
  await event?.prompt();
}

export function isInstalled(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches ?? false;
}
