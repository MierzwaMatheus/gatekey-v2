const METHODS: Record<string, string> = {
  emailPassword: "E-mail e senha",
  emailPasskey: "Passkey",
  google: "Google",
  phone: "Liberado pelo celular",
};

export const methodLabel = (method: string): string => METHODS[method] ?? method;
