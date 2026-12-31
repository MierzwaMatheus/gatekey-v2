# Contas importadas com senha bcrypt (Supabase)

## Feito
- O login aceita contas importadas com hash bcrypt: a pessoa usa a mesma senha de antes, e o hash
  vira argon2id no primeiro login certo. Senha que não passa na regra atual (curta ou comum)
  continua funcionando em bcrypt até ser trocada.
- `scripts/migrate-legacy-auth/run.ts --accounts-file` aceita bcrypt (ver `docs/migracao.md`).
- Só vale para conta criada pela importação. O limite de tentativas é o mesmo das outras contas.

## Ensaio em dev (`precise-ibis-124` + Samurai)
Duas contas importadas do Supabase, uma admin com senha forte (hash convertido) e uma comum com
senha curta (segue em bcrypt): as duas entraram com a senha antiga.

## Fora
- Nada foi publicado em produção.
