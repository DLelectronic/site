/* Servidor de checkout da DL Electronic (Cloudflare Worker).

   O site é estático (GitHub Pages); este servidor faz o que o navegador não pode:
   - recalcula preço e frete aqui, sem confiar nos valores enviados pelo navegador;
   - cota o frete no Melhor Envio;
   - cria o pagamento no Mercado Pago (Checkout Pro) e devolve o link;
   - recebe o aviso de pagamento do Mercado Pago, confere o valor e marca o pedido como pago;
   - avisa a DL (Telegram, opcional) e pede a baixa de estoque no ML (opcional, desligada).

   Rotas:
     GET  /saude                 estado e modo (teste/produção)
     POST /frete                 { cep, itens:[{id,qtd}] } -> opções de frete
     POST /pedido                cria o pedido e devolve { pedido, token, url } do Mercado Pago
     GET  /pedido/<id>?t=<token> situação do pedido (sem dados pessoais)
     POST /webhook/mp            avisos do Mercado Pago
     POST /solicitacao           pedido de cancelamento ou arrependimento feito pelo site (Decreto 7.962, art. 5º)
     GET  /admin                 lista de pedidos (senha ADMIN_SENHA)

   Configuração (veja README.md desta pasta): segredos MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET,
   ME_TOKEN, ADMIN_SENHA, TELEGRAM_TOKEN, TELEGRAM_CHAT_ID, GH_DISPATCH_TOKEN, GMAIL_APP_PASSWORD;
   variáveis SITE_URL, MP_MODO, ME_AMBIENTE, ME_USER_AGENT, ORIGEM_CEP, BAIXAR_ESTOQUE_ML, GH_REPO, EMAIL_DL;
   segredo opcional EMAIL_AVISOS: e-mails que recebem os avisos de venda/estorno (a DL vai em cópia);
   KV PEDIDOS. */

import { connect } from "cloudflare:sockets";

const MP_API = "https://api.mercadopago.com";
const LIMITE_ITENS = 10, LIMITE_QTD = 5;
const PRAZO_ENCOMENDA = 45; /* dias, quando o item não tem estoque */

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const r = await rotear(req, env, ctx, url);
      for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
      return r;
    } catch (e) {
      const status = e instanceof ErroCliente ? 400 : 500;
      if (status === 500) console.log("erro:", e && e.stack || e);
      return json({ erro: status === 400 ? e.message : "Erro interno. Tente de novo em instantes." }, status, cors);
    }
  },
};

async function rotear(req, env, ctx, url) {
  const p = url.pathname.replace(/\/+$/, "") || "/";
  if (p === "/saude") return json({ ok: true, mp: modoMP(env), frete: env.ME_AMBIENTE || "sandbox" });
  if (p === "/estoque" && req.method === "GET") return rotaEstoque(env);
  if (p === "/frete" && req.method === "POST") return json(await rotaFrete(await corpo(req), env));
  if (p === "/pedido" && req.method === "POST") return json(await rotaPedido(await corpo(req), env, url));
  if (p.startsWith("/pedido/") && req.method === "GET") return rotaStatus(p.slice(8), url.searchParams.get("t"), env);
  if (p === "/webhook/mp" && req.method === "POST") return rotaWebhook(req, env, ctx, url);
  /* Notificações do Mercado Livre: por enquanto só confirma o recebimento (a integração vem depois). */
  if (p === "/webhook/ml" && req.method === "POST") return new Response(null, { status: 200 });
  if (p === "/solicitacao" && req.method === "POST") return json(await rotaSolicitacao(await corpo(req), env, ctx));
  if (p === "/admin" && req.method === "GET") return rotaAdmin(req, env);
  if (p === "/admin/simular" && req.method === "POST") return rotaSimular(req, env, ctx);
  if (p === "/admin/teste-email" && req.method === "POST") return rotaTesteEmail(req, env);
  return json({ erro: "não encontrado" }, 404);
}

/* ---------------- utilidades ---------------- */

class ErroCliente extends Error {}
const falha = (m) => { throw new ErroCliente(m); };

function json(dados, status = 200, extra = {}) {
  return new Response(JSON.stringify(dados), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function corsHeaders(req, env) {
  const origem = req.headers.get("origin") || "";
  const site = siteUrl(env);
  const ok = origem === site || origem === site.replace("://", "://www.") ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origem);
  return ok ? {
    "access-control-allow-origin": origem, "vary": "origin",
    "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type",
  } : {};
}

async function corpo(req) {
  const t = await req.text();
  if (t.length > 20000) falha("Pedido grande demais.");
  try { return JSON.parse(t); } catch { falha("Dados inválidos."); }
}

const siteUrl = (env) => (env.SITE_URL || "https://dlelectronic.com.br").replace(/\/+$/, "");
const modoMP = (env) => (env.MP_MODO === "producao" ? "producao" : "teste");
const soDigitos = (s) => String(s == null ? "" : s).replace(/\D+/g, "");
const dinheiro = (v) => Math.round(v * 100) / 100;
const brl = (v) => "R$ " + dinheiro(v).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");

function aleatorio(n) {
  const b = new Uint8Array(n); crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function novoId() {
  const d = new Date(Date.now() - 3 * 3600e3); // horário de Brasília
  const ymd = d.toISOString().slice(2, 10).replace(/-/g, "");
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = new Uint8Array(5); crypto.getRandomValues(b);
  return "DL" + ymd + "-" + [...b].map((x) => letras[x % letras.length]).join("");
}

/* ---------------- catálogo (lido do próprio site) ---------------- */

let cacheCat = null;

async function catalogo(env) {
  if (cacheCat && Date.now() - cacheCat.t < 60e3) return cacheCat.v;
  const base = siteUrl(env), nc = "?nc=" + Date.now();
  const [js, ck, st, est] = await Promise.all([
    fetch(base + "/produtos.js" + nc).then((r) => { if (!r.ok) throw new Error("produtos.js " + r.status); return r.text(); }),
    fetch(base + "/checkout.json" + nc).then((r) => { if (!r.ok) throw new Error("checkout.json " + r.status); return r.json(); }),
    fetch(base + "/ml-status.json" + nc).then((r) => (r.ok ? r.json() : { itens: {} })).catch(() => ({ itens: {} })),
    fetch(base + "/estoque.json" + nc).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const v = { produtos: lerProdutos(js), cfg: ck, ml: (st && st.itens) || {}, estoque: est };
  cacheCat = { t: Date.now(), v };
  return v;
}

/* ---------------- estoque disponível ----------------
   Base: estoque.json do site, gravado pela sincronização com o app Controle de vendas
   ({ em, itens: { id: qtd }, registrados: [pedidos do site que o app já lançou] }).
   Sem estoque.json, vale o campo estoque de produtos.js.
   Cada venda paga no site fica guardada no KV (vendas-site:<modo>) e é descontada da base
   até o app lançar o pedido (aparece em "registrados"), para não descontar duas vezes. */

const chaveVendas = (modo) => "vendas-site:" + modo;

async function lerVendasSite(env, modo) {
  const raw = env.PEDIDOS && await env.PEDIDOS.get(chaveVendas(modo));
  return raw ? JSON.parse(raw) : [];
}

export function calcularDisponivel(produtos, estoque, vendas) {
  const base = {};
  for (const [id, p] of Object.entries(produtos)) base[id] = Math.max(0, Number(p.estoque) || 0);
  if (estoque && estoque.itens) for (const [id, q] of Object.entries(estoque.itens)) if (id in base) base[id] = Math.max(0, Number(q) || 0);
  const reg = new Set((estoque && estoque.registrados) || []);
  for (const v of vendas) {
    if (reg.has(v.pedido)) continue;
    for (const it of v.itens) if (it.id in base) base[it.id] = Math.max(0, base[it.id] - it.qtd);
  }
  return base;
}

async function disponiveis(env, cat, modo = modoMP(env)) {
  return calcularDisponivel(cat.produtos, cat.estoque, await lerVendasSite(env, modo));
}

async function registrarVendaSite(env, p) {
  const lista = await lerVendasSite(env, p.modo);
  if (lista.some((v) => v.pedido === p.id)) return;
  const limite = Date.now() - 30 * 86400e3;
  const nova = lista.filter((v) => Date.parse(v.pagoEm) > limite);
  nova.push({ pedido: p.id, pagoEm: p.pagoEm, itens: p.itens.map((i) => ({ id: i.id, qtd: i.qtd })) });
  await env.PEDIDOS.put(chaveVendas(p.modo), JSON.stringify(nova));
}

async function retirarVendaSite(env, p) {
  const lista = await lerVendasSite(env, p.modo);
  const nova = lista.filter((v) => v.pedido !== p.id);
  if (nova.length !== lista.length) await env.PEDIDOS.put(chaveVendas(p.modo), JSON.stringify(nova));
}

async function rotaEstoque(env) {
  const cat = await catalogo(env);
  const disp = await disponiveis(env, cat);
  return json({ em: (cat.estoque && cat.estoque.em) || null, itens: disp }, 200, { "cache-control": "public, max-age=30" });
}

/* Lê os campos de cada produto de produtos.js sem executar o arquivo.
   Mesmo recorte por bloco usado por ferramentas/sincronizar_ml.py. */
export function lerProdutos(js) {
  const ini = js.indexOf("DL_PRODUTOS");
  const texto = ini >= 0 ? js.slice(ini) : js;
  const re = /\{\s*id:\s*"([^"]+)"/g;
  const pos = [];
  let m;
  while ((m = re.exec(texto))) pos.push([m.index, m[1]]);
  const out = {};
  pos.forEach(([i, id], k) => {
    const b = texto.slice(i, k + 1 < pos.length ? pos[k + 1][0] : texto.length);
    if (/(?<![A-Za-z])pausado:\s*true/.test(b)) return; /* fora de venda */
    const num = (campo) => { const x = b.match(new RegExp("(?<![A-Za-z])" + campo + ":\\s*([\\d.]+)")); return x ? Number(x[1]) : null; };
    const str = (campo) => { const x = b.match(new RegExp("(?<![A-Za-z])" + campo + ':\\s*"((?:[^"\\\\]|\\\\.)*)"')); return x ? x[1].replace(/\\(.)/g, "$1") : null; };
    out[id] = {
      id, nome: str("nome") || id, marca: str("marca"), modelo: str("modelo"),
      preco: num("preco"), precoDireto: num("precoDireto"), precoCartao: num("precoCartao"),
      prazo: num("prazo"), estoque: num("estoque"), sku: str("sku"), ncm: str("ncm"), chegando: str("chegando"),
      esgotado: /(?<![A-Za-z])esgotado:\s*true/.test(b), soDireto: /(?<![A-Za-z])soDireto:\s*true/.test(b),
    };
  });
  return out;
}

/* Modelo a partir do nome ("IHM Delta DOP-107DV com Ethernet" -> "DOP-107DV"), ou o campo modelo do produto. */
export function modeloDe(p) {
  if (p.modelo) return p.modelo;
  let n = p.nome || "";
  const i = p.marca ? n.toLowerCase().indexOf(p.marca.toLowerCase() + " ") : -1;
  if (i >= 0) n = n.slice(i + p.marca.length + 1);
  return n.split(/ — | - | com /)[0].trim();
}

export function precoItem(p, forma, cfg) {
  if (forma === "cartao") return p.precoCartao || Math.round(p.precoDireto * (cfg.fatorCartao || 1.05) / 5) * 5;
  return p.precoDireto;
}

/* Confere a lista enviada pelo navegador e devolve os itens com preço e nome do catálogo. */
function conferirItens(lista, cat, forma, disp = {}) {
  if (!Array.isArray(lista) || !lista.length) falha("Carrinho vazio.");
  if (lista.length > LIMITE_ITENS) falha("Itens demais no carrinho.");
  const vistos = new Set();
  return lista.map((it) => {
    const id = String(it && it.id || "");
    const qtd = Number(it && it.qtd);
    const p = cat.produtos[id];
    if (!p || vistos.has(id)) falha("Produto inválido no carrinho.");
    vistos.add(id);
    if (!Number.isInteger(qtd) || qtd < 1 || qtd > LIMITE_QTD) falha("Quantidade inválida para " + p.nome + ".");
    if (!p.precoDireto || (cat.cfg.semCarrinho || []).includes(id)) falha(p.nome + " não está à venda pelo site. Fale com a gente pelo WhatsApp.");
    if (p.chegando) falha(p.nome + " ainda está chegando. Reserve pelo WhatsApp.");
    /* Estoque do site (campo estoque em produtos.js): com unidades suficientes, envio imediato;
       senão, sob encomenda (campo prazo, padrão 45 dias). O estoque do Mercado Livre não bloqueia. */
    const prazo = (disp[id] ?? (p.estoque || 0)) >= qtd ? 0 : (p.prazo || PRAZO_ENCOMENDA);
    const envio = { ...(cat.cfg.envioPadrao || {}), ...((cat.cfg.envio || {})[id] || {}) };
    return { id, sku: p.sku || "", nome: p.nome, marca: p.marca || "", modelo: modeloDe(p), qtd, unit: forma ? precoItem(p, forma, cat.cfg) : p.precoDireto, prazo, envio, ref: p.precoDireto };
  });
}

/* ---------------- frete (Melhor Envio) ---------------- */

async function cotarFrete(cep, itens, env) {
  cep = soDigitos(cep);
  if (cep.length !== 8) falha("CEP inválido.");
  if (!env.ME_TOKEN || !env.ORIGEM_CEP) throw new Error("Melhor Envio não configurado (ME_TOKEN/ORIGEM_CEP).");
  const base = env.ME_AMBIENTE === "producao" ? "https://melhorenvio.com.br" : "https://sandbox.melhorenvio.com.br";
  const r = await fetch(base + "/api/v2/me/shipment/calculate", {
    method: "POST",
    headers: {
      "accept": "application/json", "content-type": "application/json",
      "authorization": "Bearer " + env.ME_TOKEN, "user-agent": env.ME_USER_AGENT || "DL Electronic checkout",
    },
    body: JSON.stringify({
      from: { postal_code: soDigitos(env.ORIGEM_CEP) }, to: { postal_code: cep },
      products: itens.map((it) => ({
        id: it.id, quantity: it.qtd, weight: it.envio.peso, length: it.envio.c, width: it.envio.l, height: it.envio.a,
        insurance_value: it.ref,
      })),
      options: { receipt: false, own_hand: false },
    }),
  });
  if (!r.ok) { console.log("melhor envio", r.status, (await r.text()).slice(0, 300)); throw new Error("Falha na cotação do frete."); }
  const lista = await r.json();
  const manuseio = Math.max(...itens.map((it) => it.prazo || 0));
  return (Array.isArray(lista) ? lista : [])
    .filter((o) => !o.error && (o.custom_price || o.price))
    .map((o) => ({
      id: String(o.id), nome: o.name, empresa: (o.company && o.company.name) || "",
      preco: dinheiro(Number(o.custom_price || o.price)),
      prazo: Number(o.custom_delivery_time || o.delivery_time) || null,
      encomenda: manuseio || 0,
    }))
    .sort((a, b) => a.preco - b.preco);
}

async function rotaFrete(b, env) {
  const cat = await catalogo(env);
  const itens = conferirItens(b.itens, cat, null, await disponiveis(env, cat));
  const opcoes = await cotarFrete(b.cep, itens, env);
  if (!opcoes.length) falha("Nenhuma transportadora atende esse CEP com esses itens. Fale com a gente pelo WhatsApp.");
  return { opcoes, postagemDias: cat.cfg.postagemDias || 2 };
}

/* ---------------- pedido ---------------- */

export function cpfValido(c) {
  c = soDigitos(c);
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(c[n])) return false;
  }
  return true;
}

export function cnpjValido(c) {
  c = soDigitos(c);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const calc = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((a, p, i) => a + Number(c[i]) * p, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(c[12]) && calc(13) === Number(c[13]);
}

function conferirComprador(c) {
  c = c || {};
  const t = (v, max = 120) => String(v == null ? "" : v).trim().replace(/\s+/g, " ").slice(0, max);
  const o = {
    nome: t(c.nome), email: t(c.email).toLowerCase(), doc: soDigitos(c.doc), telefone: soDigitos(c.telefone),
    cep: soDigitos(c.cep), rua: t(c.rua), numero: t(c.numero, 20), complemento: t(c.complemento, 60),
    bairro: t(c.bairro, 80), cidade: t(c.cidade, 80), uf: t(c.uf, 2).toUpperCase(),
  };
  /* Inscrição estadual (opcional, só CNPJ): "ISENTO" ou letras e números, para a nota fiscal. */
  const ie = o.doc.length === 14 ? t(c.ie, 20).toUpperCase() : "";
  o.ie = /ISENT/.test(ie) ? "ISENTO" : ie.replace(/[^0-9A-Z]/g, "");
  if (o.nome.length < 5 || !o.nome.includes(" ")) falha("Informe o nome completo (ou a razão social).");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(o.email)) falha("E-mail inválido.");
  if (!(o.doc.length === 11 ? cpfValido(o.doc) : cnpjValido(o.doc))) falha("CPF ou CNPJ inválido.");
  if (o.telefone.length < 10 || o.telefone.length > 11) falha("Telefone com DDD inválido.");
  if (o.cep.length !== 8) falha("CEP inválido.");
  if (!o.rua || !o.numero || !o.bairro || !o.cidade || !/^[A-Z]{2}$/.test(o.uf)) falha("Endereço incompleto.");
  return o;
}

async function rotaPedido(b, env, url) {
  if (!env.PEDIDOS) throw new Error("KV PEDIDOS não configurado.");
  if (!env.MP_ACCESS_TOKEN) throw new Error("MP_ACCESS_TOKEN não configurado.");
  const forma = b.forma === "cartao" ? "cartao" : b.forma === "pix" ? "pix" : falha("Escolha a forma de pagamento.");
  if (b.aceite !== true) falha("É preciso aceitar as políticas da loja.");
  const cat = await catalogo(env);
  const itens = conferirItens(b.itens, cat, forma, await disponiveis(env, cat));
  const comp = conferirComprador(b.comprador);

  // frete: cota de novo aqui e usa o valor do servidor
  const opcoes = await cotarFrete(comp.cep, itens, env);
  const frete = opcoes.find((o) => o.id === String(b.frete));
  if (!frete) falha("A opção de frete mudou. Calcule o frete de novo.");

  const subtotal = dinheiro(itens.reduce((s, it) => s + it.unit * it.qtd, 0));
  const total = dinheiro(subtotal + frete.preco);
  const id = novoId(), token = aleatorio(12), site = siteUrl(env);
  const volta = `${site}/pedido/?id=${encodeURIComponent(id)}&t=${token}`;
  const [primeiro, ...resto] = comp.nome.split(" ");

  const pref = {
    /* id do item = SKU da DL (o mesmo do catálogo do Mercado Pago, ex.: DTK = 1029); sem SKU, o id do site. */
    items: itens.map((it) => ({ id: it.sku || it.id, title: it.nome.slice(0, 250), quantity: it.qtd, unit_price: it.unit, currency_id: "BRL", category_id: "electronics" })),
    /* Frete fora de items (pedido do suporte do Mercado Pago: como item, entrava na NF-e como produto). */
    shipments: { mode: "not_specified", cost: frete.preco },
    payer: {
      name: primeiro, surname: resto.join(" "), email: comp.email,
      identification: { type: comp.doc.length === 11 ? "CPF" : "CNPJ", number: comp.doc },
      phone: { area_code: comp.telefone.slice(0, 2), number: comp.telefone.slice(2) },
      address: { zip_code: comp.cep, street_name: comp.rua, street_number: comp.numero },
    },
    external_reference: id,
    metadata: { pedido: id },
    notification_url: `${url.origin}/webhook/mp`,
    back_urls: { success: volta, pending: volta, failure: volta },
    auto_return: "approved",
    statement_descriptor: "DLELECTRONIC",
    binary_mode: false,
    expires: true,
    expiration_date_to: new Date(Date.now() + 48 * 3600e3).toISOString(),
    payment_methods: forma === "pix"
      ? { excluded_payment_types: [{ id: "credit_card" }, { id: "debit_card" }, { id: "prepaid_card" }, { id: "ticket" }], installments: 1 }
      : { excluded_payment_types: [{ id: "bank_transfer" }], installments: cat.cfg.parcelas || 12 },
  };

  const r = await fetch(MP_API + "/checkout/preferences", {
    method: "POST",
    headers: { "content-type": "application/json", "authorization": "Bearer " + env.MP_ACCESS_TOKEN, "x-idempotency-key": id },
    body: JSON.stringify(pref),
  });
  const resp = await r.json().catch(() => ({}));
  if (!r.ok) { console.log("mp preferência", r.status, JSON.stringify(resp).slice(0, 400)); throw new Error("Falha ao criar o pagamento."); }
  const link = modoMP(env) === "producao" ? resp.init_point : (resp.sandbox_init_point || resp.init_point);

  const pedido = {
    id, token, criado: new Date().toISOString(), modo: modoMP(env), forma, status: "aguardando",
    itens: itens.map(({ id, sku, nome, marca, modelo, qtd, unit, prazo }) => ({ id, sku, nome, marca, modelo, qtd, unit, prazo })),
    frete, subtotal, total, comprador: comp, preferencia: resp.id, pagamentos: {},
  };
  await env.PEDIDOS.put("pedido:" + id, JSON.stringify(pedido));
  return { pedido: id, token, url: link, total };
}

async function rotaStatus(id, token, env) {
  const raw = env.PEDIDOS && /^DL\d{6}-[A-Z0-9]{5}$/.test(id) ? await env.PEDIDOS.get("pedido:" + id) : null;
  const p = raw && JSON.parse(raw);
  if (!p || !token || token !== p.token) return json({ erro: "Pedido não encontrado." }, 404);
  return json({
    id: p.id, status: p.status, forma: p.forma, total: p.total, criado: p.criado, modo: p.modo,
    itens: p.itens.map((i) => ({ nome: i.nome, qtd: i.qtd, prazo: i.prazo })),
    frete: { empresa: p.frete.empresa, nome: p.frete.nome, prazo: p.frete.prazo },
  });
}

/* ---------------- aviso do Mercado Pago ---------------- */

async function assinaturaOk(req, env, dataId) {
  if (!env.MP_WEBHOOK_SECRET) return true; // sem segredo: a consulta ao pagamento abaixo já é a conferência
  const sig = req.headers.get("x-signature") || "";
  const reqId = req.headers.get("x-request-id") || "";
  const partes = Object.fromEntries(sig.split(",").map((x) => x.trim().split("=")));
  if (!partes.ts || !partes.v1) return false;
  let manifesto = "";
  if (dataId) manifesto += `id:${/^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId};`;
  if (reqId) manifesto += `request-id:${reqId};`;
  manifesto += `ts:${partes.ts};`;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.MP_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(manifesto));
  const hex = [...new Uint8Array(mac)].map((x) => x.toString(16).padStart(2, "0")).join("");
  return hex === partes.v1;
}

async function rotaWebhook(req, env, ctx, url) {
  const b = await req.json().catch(() => ({}));
  const tipo = b.type || url.searchParams.get("type") || url.searchParams.get("topic");
  const pagId = String((b.data && b.data.id) || url.searchParams.get("data.id") || url.searchParams.get("id") || "");
  if (tipo !== "payment" || !/^\d+$/.test(pagId)) return json({ ok: true, ignorado: true });
  if (!(await assinaturaOk(req, env, url.searchParams.get("data.id") || pagId))) return json({ erro: "assinatura" }, 401);

  const r = await fetch(`${MP_API}/v1/payments/${pagId}`, { headers: { authorization: "Bearer " + env.MP_ACCESS_TOKEN } });
  if (!r.ok) { console.log("mp pagamento", pagId, r.status); return json({ erro: "pagamento" }, 502); }
  const pg = await r.json();
  const id = pg.external_reference;
  const raw = id && await env.PEDIDOS.get("pedido:" + id);
  if (!raw) return json({ ok: true, semPedido: true });
  await aplicarPagamento(JSON.parse(raw), pagId, pg, env, ctx);
  return json({ ok: true });
}

/* Atualiza o pedido com um pagamento consultado no Mercado Pago (ou simulado em modo de teste). */
async function aplicarPagamento(p, pagId, pg, env, ctx) {
  const id = p.id;

  p.pagamentos[pagId] = {
    status: pg.status, detalhe: pg.status_detail, valor: pg.transaction_amount,
    metodo: pg.payment_method_id, tipo: pg.payment_type_id, parcelas: pg.installments, data: pg.date_last_updated,
  };
  const aprovadoAgora = !p.pago && pg.status === "approved";
  let estornoAgora = false;
  if (aprovadoAgora) {
    /* Com o frete em shipments, conferimos o valor com e sem o shipping_amount do pagamento. */
    const pagoValor = Number(pg.transaction_amount) || 0, comFrete = pagoValor + (Number(pg.shipping_amount) || 0);
    if (pagoValor + 0.01 >= p.total || comFrete + 0.01 >= p.total) {
      p.pago = true; p.status = "pago"; p.pagoEm = pg.date_approved || new Date().toISOString();
      await reservarEstoque(p, env);
    } else {
      p.status = "verificar"; // valor pago menor que o total do pedido
    }
  } else if (!p.pago) {
    if (["pending", "in_process", "authorized"].includes(pg.status)) p.status = "pendente";
    else if (["rejected", "cancelled"].includes(pg.status)) p.status = "recusado";
  } else if (p.status !== "estornado" && (["refunded", "charged_back"].includes(pg.status) || produtosDevolvidos(pg))) {
    p.status = "estornado"; p.estornadoEm = new Date().toISOString(); estornoAgora = true;
    p.devolvido = Number(pg.transaction_amount_refunded) || (pg.status === "refunded" ? p.total : 0);
    await retirarVendaSite(env, p).catch((e) => console.log("estoque:", e && e.message));
  }
  await env.PEDIDOS.put("pedido:" + id, JSON.stringify(p));

  /* O Mercado Pago avisa o mesmo pagamento mais de uma vez quase ao mesmo tempo (payment.created e
     payment.updated): a trava garante um só e-mail por pedido e evento. */
  if (aprovadoAgora && p.pago) { if (await primeiraVez(env, "pago:" + id)) ctx.waitUntil(depoisDoPagamento(p, env)); }
  else if (estornoAgora) { if (await primeiraVez(env, "estorno:" + id)) ctx.waitUntil(depoisDoEstorno(p, env)); }
  else if (aprovadoAgora) ctx.waitUntil(avisar(env, `⚠️ Pedido ${p.id}: pagamento aprovado de ${brl(pg.transaction_amount)}, menor que o total ${brl(p.total)}. Conferir antes de enviar.`));
  return p;
}

/* Estorno do valor dos produtos: com o frete em shipments, o Mercado Pago chama de "parcial" a devolução
   que não inclui o frete (status continua approved, status_detail partially_refunded). */
export function produtosDevolvidos(pg) {
  const valor = Number(pg.transaction_amount) || 0;
  return valor > 0 && (Number(pg.transaction_amount_refunded) || 0) + 0.01 >= valor;
}

/* Trava "uma vez só" por chave (Durable Object: uma instância por chave, sem corrida entre avisos simultâneos).
   Sem a trava configurada, ou se ela falhar, deixa passar (melhor e-mail em dobro do que nenhum). */
export class Trava {
  constructor(state) { this.state = state; }
  async fetch() {
    if (await this.state.storage.get("feito")) return new Response("já", { status: 409 });
    await this.state.storage.put("feito", Date.now());
    return new Response("ok");
  }
}

async function primeiraVez(env, chave) {
  if (!env.TRAVA) return true;
  try {
    const r = await env.TRAVA.get(env.TRAVA.idFromName(chave)).fetch("https://trava/", { method: "POST" });
    return r.status !== 409;
  } catch (e) { console.log("trava:", e && e.message); return true; }
}

/* Na aprovação: confere se ainda há unidade para os itens de pronta entrega (outro comprador pode
   ter pago antes). Se acabou, o item passa para encomenda e o comprador é avisado no e-mail.
   Depois guarda a venda para descontar do estoque do site. */
async function reservarEstoque(p, env) {
  try {
    const cat = await catalogo(env);
    const disp = await disponiveis(env, cat, p.modo);
    for (const it of p.itens) {
      if (it.prazo || !(it.id in disp) || disp[it.id] >= it.qtd) continue;
      const prod = cat.produtos[it.id] || {};
      it.prazo = prod.prazo || PRAZO_ENCOMENDA; it.prazoMudou = true; p.prazoMudou = true;
    }
    await registrarVendaSite(env, p);
  } catch (e) { console.log("estoque:", e && e.message); }
}

async function depoisDoPagamento(p, env) {
  const c = p.comprador;
  const linhas = [
    `✅ Pedido pago ${p.id}${p.modo === "teste" ? " (TESTE)" : ""}`,
    ...p.itens.map((i) => `• ${i.qtd}× ${i.nome} — ${brl(i.unit)}${i.prazoMudou ? " ⚠️ estoque acabou: passou para encomenda" : ""}`),
    `Frete: ${p.frete.empresa} ${p.frete.nome} ${brl(p.frete.preco)}`,
    `Total: ${brl(p.total)} (${p.forma === "pix" ? "Pix" : "cartão/boleto"})`,
    "", `${c.nome} · ${c.doc.length === 11 ? "CPF" : "CNPJ"} ${c.doc}${c.ie ? " · IE " + c.ie : ""}`, `${c.email} · ${c.telefone}`,
    `${c.rua}, ${c.numero}${c.complemento ? " – " + c.complemento : ""} – ${c.bairro}`, `${c.cidade}/${c.uf} – CEP ${c.cep}`,
  ];
  await Promise.allSettled([avisar(env, linhas.join("\n")), baixarEstoqueML(p, env), emailVenda(p, env, "venda"), emailCliente(p, env)]);
}

async function depoisDoEstorno(p, env) {
  await Promise.allSettled([avisar(env, `↩️ Pedido ${p.id} estornado (${brl(p.total)}).`), emailVenda(p, env, "estorno")]);
}

async function avisar(env, texto) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: texto }),
  });
}

/* ---------------- e-mail (Gmail por SMTP) ----------------
   Envia pela conta EMAIL_DL (padrão dlelectronic2025@gmail.com) com a senha de app GMAIL_APP_PASSWORD.
   Sem a senha, não envia nada. */

const emailDL = (env) => env.EMAIL_DL || "dlelectronic2025@gmail.com";
/* Avisos de venda/estorno: EMAIL_AVISOS (segredo, um ou mais e-mails separados por vírgula) e a DL em cópia. */
const emailsAvisos = (env) => [...new Set(String(env.EMAIL_AVISOS || "").split(/[,;\s]+/).filter(Boolean).concat(emailDL(env)))];
const mascarar = (e) => e.replace(/^(.{2})[^@]*/, "$1***");
const emailContato = (env) => env.EMAIL_CONTATO || "contato@dlelectronic.com.br"; // e-mail público, para o cliente responder

function b64utf8(t) {
  const b = new TextEncoder().encode(t);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function montarMensagem({ de, para, assunto, texto, responderPara }) {
  const corpoB64 = b64utf8(texto).replace(/.{1,76}/g, "$&\r\n");
  return [
    `From: =?UTF-8?B?${b64utf8("DL Electronic")}?= <${de}>`,
    `To: ${[].concat(para).join(", ")}`,
    responderPara ? `Reply-To: ${responderPara}` : null,
    `Subject: =?UTF-8?B?${b64utf8(assunto)}?=`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${aleatorio(12)}@dlelectronic.com.br>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    corpoB64,
  ].filter((x) => x !== null).join("\r\n");
}

export async function enviarEmail(env, msg, conectar = connect) {
  const senha = String(env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  if (!senha) return false;
  const de = emailDL(env);
  const para = [].concat(msg.para).filter((x) => /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]{2,}$/.test(x));
  if (!para.length) return false;
  const sock = conectar({ hostname: "smtp.gmail.com", port: 465 }, { secureTransport: "on" });
  const w = sock.writable.getWriter(), r = sock.readable.getReader();
  const enc = new TextEncoder(), dec = new TextDecoder();
  let buf = "";
  async function resposta() {
    for (;;) {
      const linhas = buf.split("\r\n");
      for (let i = 0; i < linhas.length - 1; i++) {
        if (/^\d{3} /.test(linhas[i])) {
          buf = linhas.slice(i + 1).join("\r\n");
          return { code: Number(linhas[i].slice(0, 3)), texto: linhas.slice(0, i + 1).join(" ") };
        }
      }
      const { value, done } = await r.read();
      if (done) throw new Error("SMTP encerrou a conexão");
      buf += dec.decode(value, { stream: true });
    }
  }
  async function cmd(linha, ok) {
    if (linha != null) await w.write(enc.encode(linha + "\r\n"));
    const res = await resposta();
    if (!ok.includes(res.code)) throw new Error("SMTP: " + res.texto.slice(0, 200));
    return res;
  }
  try {
    await cmd(null, [220]);
    await cmd("EHLO dl-checkout", [250]);
    await cmd("AUTH PLAIN " + btoa("\0" + de + "\0" + senha), [235]);
    await cmd(`MAIL FROM:<${de}>`, [250]);
    for (const d of para) await cmd(`RCPT TO:<${d}>`, [250, 251]);
    await cmd("DATA", [354]);
    const m = montarMensagem({ ...msg, de, para }).replace(/\r\n\./g, "\r\n..");
    await cmd(m + "\r\n.", [250]);
    await w.write(enc.encode("QUIT\r\n")).catch(() => {});
    return true;
  } finally {
    try { await sock.close(); } catch { /* já fechado */ }
  }
}

async function enviarComAviso(env, msg) {
  try { return await enviarEmail(env, msg); }
  catch (e) { console.log("email:", e && e.message); await avisar(env, "⚠️ Falha ao enviar e-mail: " + msg.assunto); return false; }
}

const tipoItem = (i) => (i.prazo ? "Encomenda" : "Estoque");

/* Venda ou estorno para a caixa da DL, no formato lido pelo app Controle de vendas. Só pedidos reais. */
export function textoVenda(p, evento) {
  const c = p.comprador;
  const dados = {
    evento, pedido: p.id, pagoEm: p.pagoEm || null, status: p.status, forma: p.forma, total: p.total,
    frete: { empresa: p.frete.empresa, nome: p.frete.nome, preco: p.frete.preco },
    cliente: { nome: c.nome, doc: c.doc, ie: c.ie || "", email: c.email, telefone: c.telefone, cidade: c.cidade, uf: c.uf },
    itens: p.itens.map((i) => ({ id: i.id, sku: i.sku || "", marca: i.marca || "", modelo: i.modelo || "", nome: i.nome, qtd: i.qtd, unit: i.unit, tipo: tipoItem(i) })),
  };
  const resumo = [
    `${evento === "estorno" ? "Estorno" : "Venda"} no site — pedido ${p.id}`,
    ...p.itens.map((i) => `${i.qtd}× ${i.nome}${i.sku ? " (SKU " + i.sku + ")" : ""} — ${brl(i.unit)} (${tipoItem(i)})${i.prazoMudou ? " — ATENÇÃO: o estoque acabou antes deste pagamento; o comprador foi avisado do prazo de encomenda" : ""}`),
    `Frete: ${p.frete.empresa} ${p.frete.nome} ${brl(p.frete.preco)}`,
    `Total: ${brl(p.total)} (${p.forma === "pix" ? "Pix" : "cartão/boleto"})`,
    ...(evento === "estorno" && p.devolvido ? [`Devolvido ao cliente: ${brl(p.devolvido)}${p.devolvido + 0.01 < p.total ? ` (faltam ${brl(p.total - p.devolvido)}, normalmente o frete; dá para devolver no Mercado Pago)` : ""}`] : []),
    `Cliente: ${c.nome} · ${c.doc.length === 11 ? "CPF" : "CNPJ"} ${c.doc}${c.doc.length === 14 ? " · IE " + (c.ie || "não informada") : ""} · ${c.email} · ${c.telefone}`,
    `Entrega: ${c.rua}, ${c.numero}${c.complemento ? " – " + c.complemento : ""} – ${c.bairro} – ${c.cidade}/${c.uf} – CEP ${c.cep}`,
  ];
  return resumo.join("\n") + "\n\n---JSON---\n" + JSON.stringify(dados) + "\n---FIM---\n";
}

async function emailVenda(p, env, evento) {
  if (p.modo !== "producao") return;
  await enviarComAviso(env, { para: emailsAvisos(env), assunto: `${evento === "estorno" ? "Estorno" : "Venda"} no site ${p.id}`, texto: textoVenda(p, evento) });
}

/* Confirmação para o comprador (Decreto 7.962, art. 4º, III). */
export function textoCliente(p, env) {
  const c = p.comprador, site = siteUrl(env);
  const encomenda = Math.max(0, ...p.itens.map((i) => i.prazo || 0));
  return [
    `Olá, ${c.nome.split(" ")[0]}!`, "",
    `Recebemos o pagamento do seu pedido ${p.id}. Obrigado pela compra.`, "",
    ...p.itens.map((i) => `${i.qtd}× ${i.nome} — ${brl(i.unit)}`),
    `Frete: ${p.frete.empresa} ${p.frete.nome} — ${brl(p.frete.preco)}`,
    `Total pago: ${brl(p.total)} (${p.forma === "pix" ? "Pix" : "cartão/boleto"})`, "",
    encomenda ? `Prazo: item sob encomenda, prazo médio de ${encomenda} dias para o envio, mais o prazo da transportadora (${p.frete.prazo || "?"} dias úteis).`
      : `Prazo: postagem em até 2 dias úteis, mais o prazo da transportadora (${p.frete.prazo || "?"} dias úteis).`,
    ...(p.prazoMudou ? ["",
      `Aviso importante: a última unidade em estoque de ${p.itens.filter((i) => i.prazoMudou).map((i) => i.nome).join(", ")} foi vendida pouco antes da aprovação do seu pagamento. Por isso o item passou para encomenda, com o prazo acima. Se preferir não esperar, você pode cancelar e receber o valor de volta: ${site}/cancelar/?pedido=${encodeURIComponent(p.id)}`] : []),
    `Entrega em: ${c.rua}, ${c.numero}${c.complemento ? " – " + c.complemento : ""} – ${c.bairro} – ${c.cidade}/${c.uf} – CEP ${c.cep}`, "",
    "A nota fiscal e o código de rastreio seguem por e-mail quando o pedido for postado.",
    `Acompanhe o pedido: ${site}/pedido/?id=${encodeURIComponent(p.id)}&t=${p.token}`,
    `Cancelar ou desistir da compra: ${site}/cancelar/`,
    `Políticas de compra, troca e privacidade: ${site}/politicas/`, "",
    "DL Electronic Solutions LTDA · CNPJ 66.814.414/0001-62",
    "Rua São Gonçalo, 8-25 · Vila Altinópolis · Bauru/SP · CEP 17012-170",
    `WhatsApp (14) 99871-4561 · ${emailContato(env)}`,
  ].join("\n");
}

async function emailCliente(p, env) {
  if (p.modo !== "producao") return;
  await enviarComAviso(env, { para: p.comprador.email, assunto: `Pedido ${p.id} confirmado — DL Electronic`, texto: textoCliente(p, env), responderPara: emailContato(env) });
}

/* ---------------- cancelamento e arrependimento pelo site ---------------- */

async function rotaSolicitacao(b, env, ctx) {
  if (!env.PEDIDOS) throw new Error("KV PEDIDOS não configurado.");
  if (b.website) return { protocolo: "SOL-0", confere: false }; // campo-isca contra robôs
  const t = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
  const s = {
    tipo: ["cancelar", "arrependimento", "outro"].includes(b.tipo) ? b.tipo : falha("Escolha o tipo de solicitação."),
    pedido: t(b.pedido, 20).toUpperCase(), nome: t(b.nome, 120), email: t(b.email, 120).toLowerCase(),
    telefone: soDigitos(b.telefone).slice(0, 11), mensagem: t(b.mensagem, 1500),
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.email)) falha("E-mail inválido.");
  if (s.nome.length < 3) falha("Informe o seu nome.");
  let ped = null;
  if (/^DL\d{6}-[A-Z0-9]{5}$/.test(s.pedido)) {
    const raw = await env.PEDIDOS.get("pedido:" + s.pedido);
    ped = raw && JSON.parse(raw);
  }
  const confere = !!(ped && ped.comprador && ped.comprador.email === s.email);
  const protocolo = "SOL" + novoId().slice(2);
  const reg = { protocolo, criado: new Date().toISOString(), confere, ...s };
  await env.PEDIDOS.put("solicitacao:" + protocolo, JSON.stringify(reg));
  if (confere) {
    ped.solicitacoes = (ped.solicitacoes || []).concat(protocolo);
    await env.PEDIDOS.put("pedido:" + ped.id, JSON.stringify(ped));
  }
  const nomes = { cancelar: "Cancelamento antes do envio", arrependimento: "Desistência (arrependimento, 7 dias)", outro: "Outra solicitação" };
  const resumo = [
    `${nomes[s.tipo]} — protocolo ${protocolo}`,
    `Pedido: ${s.pedido || "não informado"}${s.pedido ? (confere ? " (confere com o e-mail do pedido)" : " (não confere com nenhum pedido do site)") : ""}`,
    `Nome: ${s.nome} · ${s.email}${s.telefone ? " · " + s.telefone : ""}`, "", s.mensagem || "(sem mensagem)",
  ].join("\n");
  ctx.waitUntil(Promise.allSettled([
    avisar(env, "📝 " + resumo),
    enviarComAviso(env, { para: emailDL(env), assunto: `Solicitação no site ${protocolo}`, texto: resumo, responderPara: s.email }),
    confere ? enviarComAviso(env, {
      para: s.email, assunto: `Recebemos sua solicitação ${protocolo} — DL Electronic`, responderPara: emailContato(env),
      texto: `Olá, ${s.nome.split(" ")[0]}!\n\nRecebemos sua solicitação (${nomes[s.tipo].toLowerCase()}) referente ao pedido ${s.pedido}.\nProtocolo: ${protocolo}\n\nVamos responder em até 2 dias úteis com as instruções. O reembolso, quando houver, é feito pelo mesmo meio de pagamento.\n\nDL Electronic Solutions LTDA · CNPJ 66.814.414/0001-62\nWhatsApp (14) 99871-4561 · ${emailContato(env)}`,
    }) : null,
  ]));
  return { protocolo, confere };
}

/* Pede ao GitHub Actions (workflow "Baixar estoque no ML") para reduzir a quantidade dos anúncios.
   Desligado até BAIXAR_ESTOQUE_ML = "sim". Vai só o código do pedido e os itens, sem dados do comprador. */
async function baixarEstoqueML(p, env) {
  if (env.BAIXAR_ESTOQUE_ML !== "sim" || !env.GH_DISPATCH_TOKEN || p.modo !== "producao") return;
  const r = await fetch(`https://api.github.com/repos/${env.GH_REPO || "DLelectronic/site"}/dispatches`, {
    method: "POST",
    headers: {
      "authorization": "Bearer " + env.GH_DISPATCH_TOKEN, "accept": "application/vnd.github+json",
      "user-agent": "dl-checkout", "content-type": "application/json",
    },
    body: JSON.stringify({ event_type: "venda-site", client_payload: { pedido: p.id, itens: p.itens.map((i) => ({ id: i.id, qtd: i.qtd })) } }),
  });
  if (!r.ok) await avisar(env, `⚠️ Pedido ${p.id}: não consegui pedir a baixa de estoque no ML (GitHub ${r.status}). Baixe manualmente.`);
}

/* ---------------- painel simples ---------------- */

function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

function adminOk(req, env) {
  const auth = req.headers.get("authorization") || "";
  let senha = "";
  try { senha = auth.startsWith("Basic ") ? atob(auth.slice(6)).split(":").slice(1).join(":") : ""; } catch { senha = ""; }
  return !!env.ADMIN_SENHA && senha === env.ADMIN_SENHA;
}
const pedeSenha = () => new Response("Senha necessária", { status: 401, headers: { "www-authenticate": 'Basic realm="Pedidos DL"' } });

/* Só em modo de teste: simula a resposta do Mercado Pago para um pedido (aprovado ou recusado),
   passando pelo mesmo código do aviso real. Serve para testar sem contas de teste do MP. */
async function rotaSimular(req, env, ctx) {
  if (!adminOk(req, env)) return pedeSenha();
  if (modoMP(env) !== "teste") return json({ erro: "Simulação só funciona em modo de teste." }, 403);
  const tipo = req.headers.get("content-type") || "";
  const dados = tipo.includes("json") ? await req.json().catch(() => ({})) : Object.fromEntries(await req.formData());
  const raw = await env.PEDIDOS.get("pedido:" + String(dados.pedido || ""));
  if (!raw) return json({ erro: "Pedido não encontrado." }, 404);
  const p = JSON.parse(raw);
  const status = dados.status === "rejected" ? "rejected" : "approved";
  const pagId = "SIM" + Date.now();
  const pg = {
    status, status_detail: status === "approved" ? "accredited" : "cc_rejected_other_reason",
    transaction_amount: p.total, payment_method_id: p.forma === "pix" ? "pix" : "master",
    payment_type_id: p.forma === "pix" ? "bank_transfer" : "credit_card", installments: 1,
    date_approved: new Date().toISOString(), date_last_updated: new Date().toISOString(),
  };
  const r = await aplicarPagamento(p, pagId, pg, env, ctx);
  if (tipo.includes("json")) return json({ pedido: r.id, status: r.status });
  return new Response(null, { status: 303, headers: { location: "/admin" } });
}

/* Envia um e-mail de teste para a caixa da DL e devolve o resultado (para conferir a senha de app). */
async function rotaTesteEmail(req, env) {
  if (!adminOk(req, env)) return pedeSenha();
  if (!env.GMAIL_APP_PASSWORD) return json({ ok: false, erro: "GMAIL_APP_PASSWORD não configurado" });
  try {
    const para = emailsAvisos(env);
    const ok = await enviarEmail(env, { para, assunto: "Teste de e-mail do site DL", texto: "E-mail de teste do servidor de checkout. Pode apagar.\n" + new Date().toISOString() });
    return json({ ok, para: para.map(mascarar) }); /* mascarado: a resposta aparece no log público do GitHub Actions */
  } catch (e) {
    return json({ ok: false, erro: String(e && e.message || e).slice(0, 300) });
  }
}

async function rotaAdmin(req, env) {
  if (!adminOk(req, env)) return pedeSenha();
  const teste = modoMP(env) === "teste";
  const listaSol = await env.PEDIDOS.list({ prefix: "solicitacao:" });
  const sols = (await Promise.all(listaSol.keys.map((k) => env.PEDIDOS.get(k.name)))).filter(Boolean).map((x) => JSON.parse(x))
    .sort((a, b) => b.criado.localeCompare(a.criado)).slice(0, 50);
  const linhasSol = sols.map((x) => `<tr><td>${esc(x.protocolo)}<br><small>${esc(new Date(x.criado).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }))}</small></td><td><b>${esc(x.tipo)}</b></td><td>${esc(x.pedido || "–")}${x.confere ? "" : (x.pedido ? " <small>(não confere)</small>" : "")}</td><td>${esc(x.nome)}<br><small>${esc(x.email)} ${esc(x.telefone)}</small></td><td>${esc(x.mensagem)}</td></tr>`).join("");
  const lista = await env.PEDIDOS.list({ prefix: "pedido:" });
  const pedidos = (await Promise.all(lista.keys.map((k) => env.PEDIDOS.get(k.name)))).filter(Boolean).map((x) => JSON.parse(x))
    .sort((a, b) => b.criado.localeCompare(a.criado)).slice(0, 100);
  const linhas = pedidos.map((p) => {
    const c = p.comprador;
    return `<tr class="${esc(p.status)}"><td>${esc(p.id)}${p.modo === "teste" ? " <small>teste</small>" : ""}<br><small>${esc(new Date(p.criado).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }))}</small></td>
<td><b>${esc(p.status)}</b><br><small>${esc(p.forma)}</small></td>
<td>${p.itens.map((i) => `${i.qtd}× ${esc(i.nome)}`).join("<br>")}<br><small>${esc(p.frete.empresa)} ${esc(p.frete.nome)} ${brl(p.frete.preco)}</small></td>
<td>${brl(p.total)}${teste && p.modo === "teste" && !p.pago ? `<form method="post" action="/admin/simular"><input type="hidden" name="pedido" value="${esc(p.id)}"><button name="status" value="approved">Simular pago</button> <button name="status" value="rejected">Simular recusa</button></form>` : ""}</td>
<td>${esc(c.nome)}<br><small>${esc(c.doc)} · ${esc(c.email)} · ${esc(c.telefone)}<br>${esc(c.rua)}, ${esc(c.numero)} ${esc(c.complemento)} – ${esc(c.bairro)} – ${esc(c.cidade)}/${esc(c.uf)} – ${esc(c.cep)}</small></td></tr>`;
  }).join("");
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pedidos DL</title>
<style>body{font:14px system-ui,sans-serif;margin:16px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:8px;vertical-align:top;text-align:left}form{margin-top:6px}button{font:inherit;font-size:12px;padding:3px 8px;cursor:pointer}small{color:#666}.pago td{background:#eef7e6}.verificar td{background:#fff4d6}</style>
${linhasSol ? `<h1>Cancelamentos e desistências</h1><table><tr><th>Protocolo</th><th>Tipo</th><th>Pedido</th><th>Cliente</th><th>Mensagem</th></tr>${linhasSol}</table>` : ""}<h1>Pedidos do site</h1>${teste ? "<p><b>Modo de teste.</b> Os botões “Simular” fazem o mesmo caminho do aviso do Mercado Pago, sem cobrar nada.</p>" : ""}<table><tr><th>Pedido</th><th>Situação</th><th>Itens</th><th>Total</th><th>Comprador</th></tr>${linhas || '<tr><td colspan="5">Nenhum pedido ainda.</td></tr>'}</table>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
