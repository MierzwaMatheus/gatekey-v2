/**
 * Espera neutra das telas de login: enquanto a marca do app não chega, não mostra marca nenhuma.
 * Mostrar a do GateKey aqui faria a tela dele piscar antes da tela personalizada.
 */
export function AuthLoading() {
  return (
    <div role="status" className="flex min-h-screen items-center justify-center bg-gk-bg">
      <span
        aria-hidden="true"
        className="h-6 w-6 animate-spin rounded-full border-2 border-gk-muted/30 border-t-gk-muted"
      />
      <span className="sr-only">Carregando...</span>
    </div>
  );
}
