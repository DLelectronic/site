# Site DL Electronic

Vitrine estática publicada no GitHub Pages em https://dlelectronic.com.br.

- Produtos e preços: `produtos.js`
- WhatsApp: `DL_CONFIG.whatsapp` em `produtos.js`

## Integração com o Mercado Livre e o Google Ads

- `ferramentas/sincronizar_ml.py` lê os anúncios do ML (pelo `item_id` no `link` de cada produto) e atualiza `preco` e `esgotado` em `produtos.js`, além de `ml-status.json`. `precoDireto` continua manual.
- Roda sozinho a cada 2 horas pelo workflow **Sincronizar Mercado Livre** (`.github/workflows/sincronizar-ml.yml`), depois de configurado com o workflow **Conectar Mercado Livre**.
- `esgotado: true` mostra o selo "Esgotado", troca a compra por consulta no WhatsApp e informa `OutOfStock` ao Google (Merchant Center).
- `ferramentas/google-ads-estoque.js` é um script para colar no Google Ads: pausa e reativa os grupos de anúncios conforme o `ml-status.json`.

## Compra pelo site (Mercado Pago)

- Carrinho em `/carrinho/`, volta do pagamento em `/pedido/`. Configuração em `checkout.json`.
- Servidor de checkout (Cloudflare Worker) em `ferramentas/checkout/`: instruções no `README.md` de lá.
- Enquanto `checkout.json` tiver `"ativo": false`, o botão "Comprar no site" só aparece abrindo o site com `?teste=1`.
