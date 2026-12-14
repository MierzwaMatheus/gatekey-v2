// Aviso que uma tela deixa para o login mostrar (ex.: o MFA derrubou a sessão).
// Fica no sessionStorage porque a sessão pode cair, e a tela trocar, antes de o
// erro com o aviso chegar.
const KEY = "gk:login-notice";
const EVENT = "gk:login-notice";

export function setLoginNotice(message: string): void {
  sessionStorage.setItem(KEY, message);
  window.dispatchEvent(new Event(EVENT));
}

/** Lê e apaga o aviso guardado. */
export function takeLoginNotice(): string | null {
  const message = sessionStorage.getItem(KEY);
  if (message !== null) sessionStorage.removeItem(KEY);
  return message;
}

export function onLoginNotice(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
