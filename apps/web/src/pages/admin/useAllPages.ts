import { useQueries } from "convex/react";
import type { FunctionReference } from "convex/server";
import { useMemo, useState } from "react";

const PAGE_SIZE = 200;
const FIRST = "";

/**
 * Carrega todas as páginas de uma consulta com `cursor`/`nextCursor`, uma depois da outra, e
 * mantém todas ao vivo. Cada página começa no `nextCursor` atual da anterior: se alguém entra no
 * meio da lista, as seguintes se ajustam e ninguém fica de fora.
 */
export function useAllPages<Page extends { nextCursor: string | null }>(
  query: FunctionReference<"query">,
  args: Record<string, string> | null,
): { pages: Page[]; loading: boolean } {
  const [cursors, setCursors] = useState<string[]>([FIRST]);
  const request = JSON.stringify(args && { args, cursors });
  const queries = useMemo(() => {
    const parsed = JSON.parse(request) as { args: object; cursors: string[] } | null;
    return Object.fromEntries(
      (parsed?.cursors ?? []).map((cursor) => [
        cursor,
        {
          query,
          args: { ...parsed!.args, limit: PAGE_SIZE, ...(cursor === FIRST ? {} : { cursor }) },
        },
      ]),
    );
    // `query` é uma referência nova a cada acesso em `api`, mas sempre a mesma função.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);
  const results = useQueries(queries) as Record<string, Page | Error | undefined>;

  const pages: Page[] = [];
  const needed: string[] = [];
  let next: string | null = args ? FIRST : null;
  while (next !== null && !needed.includes(next)) {
    needed.push(next);
    const page: Page | Error | undefined = results[next];
    if (page instanceof Error) throw page;
    if (page === undefined) break;
    pages.push(page);
    next = page.nextCursor;
  }
  const chain = JSON.stringify(needed.length > 0 ? needed : [FIRST]);
  // Ajuste durante o render (padrão do React): pede a próxima página assim que o cursor é conhecido.
  if (chain !== JSON.stringify(cursors)) setCursors(JSON.parse(chain) as string[]);

  return { pages, loading: args === null || next !== null };
}
