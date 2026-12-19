# Compra pelo site (checkout Mercado Pago)

O site continua estático no GitHub Pages. Este servidor (Cloudflare Worker, plano grátis)
calcula preço e frete, cria o pagamento no Mercado Pago e recebe a confirmação.

## Como funciona

1. O cliente adiciona produtos ao carrinho (`/carrinho/`), informa CEP e dados.
2. O servidor recalcula preço (de `produtos.js` e `checkout.json` publicados no site) e frete
   (Melhor Envio), grava o pedido e manda o cliente para o Mercado Pago.
   - **Pix:** `precoDireto`. **Cartão (até 12x) ou boleto:** `precoCartao` ou `precoDireto × fatorCartao`.
3. O Mercado Pago avisa o servidor (webhook). O servidor consulta o pagamento, confere o valor e
   marca o pedido como **pago**. Avisa no Telegram (se configurado).
4. O cliente volta para `/pedido/` e vê a situação.
5. Pedidos com nome, CPF/CNPJ e endereço para a nota fiscal: `https://<servidor>/admin`.

Enquanto `checkout.json` tiver `"ativo": false`, o carrinho só aparece abrindo o site com
`?teste=1` (e some com `?teste=0`).

## Configuração (uma vez)

Os valores secretos vão em **GitHub → Settings → Secrets and variables → Actions → Secrets**.
Nunca coloque em arquivo nem mande por mensagem.

| Segredo | Onde pegar | Obrigatório |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens → modelo "Edit Cloudflare Workers" | sim |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare → Workers & Pages (lado direito) | sim |
| `MP_ACCESS_TOKEN` | Mercado Pago → Suas integrações → criar aplicação (Checkout Pro) → Credenciais **de teste** (depois, as de produção) | sim |
| `MP_WEBHOOK_SECRET` | Mesma aplicação → Webhooks → URL `https://<servidor>/webhook/mp`, evento "Pagamentos" → "Assinatura secreta" | recomendado |
| `ME_TOKEN` | Melhor Envio (sandbox.melhorenvio.com.br no teste) → Integrações → Permissões de acesso → gerar token com "shipping-calculate" | sim |
| `ADMIN_SENHA` | Invente uma senha para ver os pedidos em `/admin` | sim |
| `TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID` | Bot do Telegram (@BotFather) para receber aviso de pedido pago | opcional |
| `GMAIL_APP_PASSWORD` | Senha de app do Gmail da DL (Conta Google → Segurança → Verificação em duas etapas → Senhas de app). Envia a confirmação ao comprador, a venda/estorno para o app Controle de vendas e os pedidos de cancelamento | recomendado |
| `GH_DISPATCH_TOKEN` | Token do GitHub com "Contents: write" neste repositório (para a baixa de estoque no ML) | só se ligar a baixa |

Em **Variables** (não secretas):

| Variável | Exemplo |
|---|---|
| `ORIGEM_CEP` | CEP de onde sai a mercadoria |
| `ME_USER_AGENT` | `DL Electronic (e-mail de contato técnico)`, exigido pelo Melhor Envio |
| `MP_MODO` | `teste` → depois `producao` |
| `ME_AMBIENTE` | `sandbox` → depois `producao` |
| `EMAIL_DL` | Conta que envia e recebe os e-mails (padrão `dlelectronic2025@gmail.com`) |
| `BAIXAR_ESTOQUE_ML` | `nao` (padrão) ou `sim` |

Depois rode **Actions → Publicar checkout → Run workflow**. O endereço do servidor aparece no
fim do log (`https://dl-checkout.<sua-conta>.workers.dev`). Coloque esse endereço em
`checkout.json` → `"api"` e no webhook do Mercado Pago.

## Testes

- Abra `https://dlelectronic.com.br/?teste=1`, adicione um produto e finalize.
- Com credenciais de teste, use os [cartões de teste do Mercado Pago](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/your-integrations/test/cards)
  e um comprador de teste. Pix em teste não é pago de verdade.
- Para colocar no ar: troque `MP_MODO` e `ME_AMBIENTE` para produção, `MP_ACCESS_TOKEN` e
  `ME_TOKEN` pelos de produção, rode "Publicar checkout" e mude `"ativo": true` em `checkout.json`.

## Baixa de estoque no Mercado Livre (desligada)

Com `BAIXAR_ESTOQUE_ML = sim`, cada pedido pago em produção dispara o workflow
**Baixar estoque no ML**, que reduz a quantidade do anúncio e depois sincroniza o site.
Ele usa a mesma conexão com o ML da sincronização (segredos `ML_*` e `GH_PAT`), por isso
precisa da integração com o ML configurada antes. O app do ML precisa ter permissão de escrita.

## E-mails

Com `GMAIL_APP_PASSWORD`, o servidor envia pelo Gmail `EMAIL_DL` (SMTP, porta 465), só para pedidos reais:

- **Para a DL:** `Venda no site <pedido>` e `Estorno no site <pedido>`, com o JSON do pedido entre `---JSON---` e `---FIM---`.
  A rotina diária do app Controle de vendas lê esses e-mails e lança a venda (canal Site DL; tipo Encomenda quando o
  produto é sob encomenda, senão Estoque). `Solicitação no site <protocolo>` para cancelamentos e desistências.
- **Para o comprador:** confirmação do pedido pago e confirmação do pedido de cancelamento (quando o e-mail confere
  com o do pedido), como pede o Decreto 7.962.

## Cancelamento e arrependimento pelo site

`/cancelar/` envia `POST /solicitacao`. A solicitação recebe protocolo, aparece no topo do `/admin` e gera os e-mails acima.
