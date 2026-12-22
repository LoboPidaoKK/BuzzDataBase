# BuzzLinks Cloud Capture

Serviço opcional de captura de páginas usando Playwright no Cloudflare Browser Run. Ele é separado do site estático; a chave da API não deve ser colocada no HTML público nem em variáveis versionadas.

## Recursos necessários na sua conta Cloudflare

- Browser Run binding chamado `BROWSER`
- D1 database `buzzlinks-captures`, binding `DB`
- R2 bucket privado `buzzlinks-cloud-covers`, binding `COVERS`
- Queue `buzzlinks-cloud-capture`, producer `CAPTURE_QUEUE` e consumer neste Worker
- Secret `API_KEY`, criado no painel ou com `wrangler secret put API_KEY`

## Configuração

1. Crie os recursos acima na mesma conta Cloudflare.
2. Substitua `REPLACE_WITH_D1_DATABASE_ID` no `wrangler.toml`.
3. Execute o `schema.sql` no D1.
4. Associe o Browser Run binding, D1, R2 e Queue ao Worker.
5. Defina o segredo `API_KEY` fora do GitHub.
6. Publique a pasta `cloud-capture-worker` com Wrangler ou pelo painel Cloudflare.

Com Wrangler: `npm install`, `npx wrangler d1 execute buzzlinks-captures --remote --file=schema.sql`, `npx wrangler secret put API_KEY`, `npm run deploy`.

## Endpoints

- `GET /health` — diagnóstico básico.
- `POST /jobs` — cria um lote (1 a 2.000 URLs).
- `GET /jobs/:id` — progresso.
- `GET /jobs/:id/results` — retorna até quatro imagens JPEG ainda não confirmadas, em Base64.
- `POST /jobs/:id/ack` — confirma o salvamento local e remove as imagens temporárias do R2.

Todas as rotas, exceto `/health`, exigem `Authorization: Bearer <API_KEY>`.

## Privacidade e limites

As URLs e imagens passam pela sua conta Cloudflare. Use apenas URLs públicas HTTP/HTTPS. O serviço recusa credenciais, parâmetros comuns de autenticação e hosts locais/privados. Páginas que exigem login, captcha ou bloqueiam automação podem falhar. A captura é da área visível (1280x800), não da página inteira.

O código do site público não deve conter a API key. O bucket R2 deve permanecer privado. O plano gratuito do Browser Run tem limite de 10 minutos de navegador por dia; uso de milhares de favoritos pode levar muitos dias ou exigir plano pago. Consulte os limites e preços atuais da Cloudflare antes de processar uma biblioteca grande.

## Estado desta branch

Esta branch contém a base do Worker, schema D1 e configuração de recursos. A integração de interface do BuzzLinks e a automação de publicação ainda precisam ser concluídas e testadas antes de qualquer implantação.