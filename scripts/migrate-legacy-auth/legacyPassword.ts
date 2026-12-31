// Converte o hash de senha do Convex Auth 0.0.x (lucia `Scrypt`: "<sal hex>:<chave hex>")
// para o formato PHC que o componente de senha do GateKey confere no login:
// `$scrypt$ln=14,r=16,p=1$<sal>$<hash>` (base64 sem `=`). O teste confere o resultado com
// `password-hash-wasm/scrypt`, a mesma biblioteca do login.

const LUCIA = /^([0-9a-f]{32}):([0-9a-f]{128})$/;

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");

export async function luciaScryptToPHC(secret: string): Promise<string> {
  const m = LUCIA.exec(secret);
  if (!m) throw new Error("Hash não está no formato do login antigo (lucia Scrypt).");
  // O lucia usa o texto do sal (UTF-8), não os bytes decodificados do hex.
  const salt = new TextEncoder().encode(m[1]!);
  const hash = Uint8Array.from(Buffer.from(m[2]!, "hex"));
  return `$scrypt$ln=14,r=16,p=1$${b64(salt)}$${b64(hash)}`;
}

/** Hash do Supabase. Não se converte: o GateKey confere e regrava no primeiro login certo. */
export const isBcrypt = (secret: string) => /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(secret);
