# BuzzLinks Cloud Capture

Serviço separado do GitHub Pages que abre páginas públicas com Playwright no Cloudflare Browser Run, cria capturas JPEG e devolve as imagens ao BuzzLinks. O ZIP original `BuzzDataBase_Site.zip` e o marcador **BuzzWeb 4.2** não são modificados.

## Fluxo

1. O botão **☁ Playwright** aparece no BuzzLinks após a publicação do workflow.
2. O cliente lê do IndexedDB apenas favoritos sem capa que passem pelos filtros de segurança.
3. O Worker cria um job no D1 e envia as URLs à Queue.
4. O consumidor abre cada endereço num navegador remoto, espera o DOM e tira uma captura 1280×800.
5. As imagens são guardadas temporariamente no bucket R2 privado.
6. Quando o BuzzLinks está aberto, ele transfere imagens em lotes de duas, salva no IndexedDB e confirma cada transferência.
7. Ao confirmar, os JPEGs temporários são removidos do R2. O restante dos metadados do job pode ser removido pelo botão **Apagar dados da nuvem**.

Fechar o BuzzLinks não interrompe a fila. Ao reabrir o app, toque em **Retomar acompanhamento** para importar imagens já concluídas.

## Segurança e privacidade

- O repositório é público, mas não recebe URLs da biblioteca, capturas nem chaves.
- A API exige `Authorization: Bearer <API_KEY>`; a chave é configurada como Worker Secret, nunca em arquivos do repositório.
- R2 deve permanecer privado. D1 contém as URLs e os estados da fila enquanto o job existir.
- O cliente e o Worker recusam URLs com credenciais, parâmetros comuns de sessão/chaves, endereços locais/privados e títulos/URLs que correspondam às categorias restritas.
- Depois da navegação, o Worker também verifica título, descrição e parte do texto visível da página antes de guardar a captura. Páginas identificadas como restritas são descartadas.
- O serviço não faz login, não usa cookies pessoais, não resolve CAPTCHA nem contorna bloqueios.
- Use somente páginas públicas e apropriadas. Links que exigem login, páginas privadas ou páginas que bloqueiam automação podem falhar.

## Recursos que precisam existir na mesma conta Cloudflare

1. **Browser Run** habilitado para a conta e binding `BROWSER`.
2. **D1 Database** chamado `buzzlinks-captures`, binding `DB`.
3. **R2 Bucket** privado chamado `buzzlinks-cloud-covers`, binding `COVERS`. Não habilite acesso público.
4. **Queue** chamada `buzzlinks-cloud-capture`, binding producer `CAPTURE_QUEUE` e consumer neste Worker.

A configuração Wrangler já declara esses bindings. O ID do D1 é específico da conta e precisa substituir `REPLACE_WITH_D1_DATABASE_ID` no `wrangler.toml`.

## Implantação

A implantação deve ser feita por alguém autorizado a administrar a conta Cloudflare. No GitHub, crie estes *Actions secrets* no repositório:

- `CLOUDFLARE_API_TOKEN`: token de API da conta com permissão para publicar Workers, usar D1 e configurar R2/Queues.
- `CLOUDFLARE_ACCOUNT_ID`: ID da conta Cloudflare.
- `CLOUDFLARE_D1_DATABASE_ID`: ID do D1 criado acima.
- `BUZZLINKS_CAPTURE_API_KEY`: chave aleatória longa (32 bytes ou mais); será usada como Worker Secret.

Depois, no GitHub, abra **Actions → Deploy BuzzLinks Cloud Capture → Run workflow**. O workflow instala dependências, aplica o schema D1, configura o segredo e publica o Worker. O token Cloudflare e a chave API não aparecem no código do site.

Antes do primeiro deploy, crie os recursos Browser Run, D1, bucket R2 e Queue no painel Cloudflare e confira se os nomes são exatamente os descritos acima.

## Como usar

1. Depois de configurar a Cloudflare e publicar o Worker, abra BuzzLinks.
2. Toque em **☁ Playwright**.
3. Informe o endereço `https://<worker>.<subdominio>.workers.dev` e a mesma chave `BUZZLINKS_CAPTURE_API_KEY`.
4. Toque em **Testar conexão**.
5. Use **Testar com 10 links** primeiro. Confirme que as capas aparecem no catálogo e exporte um backup JSON.
6. Só depois use **Capturar todos os elegíveis**. A fila continua na nuvem; ao voltar ao BuzzLinks, toque em **Retomar acompanhamento**.
7. Após importar as capas, use **Apagar dados da nuvem** para apagar URLs, estados e imagens temporárias remanescentes.

## Custos e limites atuais do Browser Run

Conforme a documentação oficial consultada em 22 de dezembro de 2026:

- Workers Free: **10 minutos de navegador por dia**, até três sessões simultâneas e criação de no máximo uma nova instância a cada 20 segundos.
- Workers Paid: **10 horas de navegador por mês** incluídas; horas adicionais são cobradas a US$ 0,09 por hora. Há limites de concorrência por plano.
- O Worker processa um link por mensagem para respeitar o limite de criação de instâncias. Com centenas ou milhares de páginas, o plano gratuito pode levar muitos dias. Páginas lentas consomem mais tempo de navegador.
- Não inicie a biblioteca inteira sem conferir o consumo e os limites da conta Cloudflare.

Referências:
- https://developers.cloudflare.com/browser-run/playwright/
- https://developers.cloudflare.com/browser-run/pricing/
- https://developers.cloudflare.com/browser-run/limits/
- https://developers.cloudflare.com/queues/configuration/batching-retries/
- https://developers.cloudflare.com/d1/
- https://developers.cloudflare.com/r2/

## Endpoints

- `GET /health` — teste básico, sem autenticação.
- `POST /jobs` — cria uma fila com 1 a 2.000 favoritos.
- `GET /jobs/:id` — progresso.
- `GET /jobs/:id/results?limit=2` — recebe até duas capturas ainda não confirmadas.
- `POST /jobs/:id/ack` — confirma a gravação local e apaga os JPEGs temporários do R2.
- `POST /jobs/:id/retry` — reenfileira itens com falha.
- `DELETE /jobs/:id` — remove objetos e metadados remanescentes do job.

Todos os endpoints, exceto `/health`, exigem a chave API.
