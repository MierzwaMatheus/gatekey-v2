// Converte o hash de senha do Convex Auth 0.0.x (lucia `Scrypt`: "<sal hex>:<chave hex>")
// para o formato PHC que o componente de senha do GateKey confere no login.
import { encodePHC } from "password-hash-wasm/scrypt-encode";

const LUCIA = /^([0-9a-f]{32}):([0-9a-f]{128})$/;

export async function luciaScryptToPHC(secret: string): Promise<string> {
  const m = LUCIA.exec(secret);
  if (!m) throw new Error("Hash não está no formato do login antigo (lucia Scrypt).");
  return await encodePHC({
    ln: 14,
    r: 16,
    p: 1,
    // O lucia usa o texto do sal (UTF-8), não os bytes decodificados do hex.
    salt: new TextEncoder().encode(m[1]!),
    hash: Uint8Array.from(Buffer.from(m[2]!, "hex")),
  });
}
