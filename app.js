(function () {
  var cfg = window.DL_CONFIG || {};
  var itens = (window.DL_PRODUTOS || []).filter(function (p) { return !p.pausado; });
  var brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
  var grid = document.getElementById("grid");
  var home = document.querySelectorAll("[data-home]");
  var det = document.getElementById("detalhe");
  var paginaPid = det && det.dataset.pagina; /* página própria de produto (/produto/<id>/) */

  /* ---------- contador de visitas (GoatCounter, sem cookies) ---------- */
  var gcFila = [];
  function conta(path, title, evento) {
    if (!cfg.goatcounter) return;
    var d = { path: path, title: title || path, event: !!evento };
    if (window.goatcounter && window.goatcounter.count) window.goatcounter.count(d);
    else gcFila.push(d);
  }
  if (cfg.goatcounter) {
    window.goatcounter = { no_onload: true };
    var gs = document.createElement("script");
    gs.async = true; gs.src = "https://gc.zgo.at/count.js";
    gs.setAttribute("data-goatcounter", "https://" + cfg.goatcounter + ".goatcounter.com/count");
    gs.onload = function () { gcFila.splice(0).forEach(function (d) { window.goatcounter.count(d); }); };
    document.head.appendChild(gs);
    document.addEventListener("click", function (e) {
      var a = e.target.closest("a"); if (!a) return;
      var pid = paginaPid || (det && !det.hidden ? (det.dataset.pid || "") : "");
      if (/wa\.me/.test(a.href)) conta("clique-whatsapp/" + (pid || "geral"), "WhatsApp" + (pid ? " – " + pid : ""), true);
      else if (/mercadolivre/.test(a.href)) conta("clique-ml/" + (pid || "loja"), "Mercado Livre" + (pid ? " – " + pid : ""), true);
    });
  }

  /* ---------- Google Ads: tag e conversões (clique no WhatsApp / Mercado Livre) ---------- */
  var ga = cfg.gads;
  if (ga && ga.id) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", ga.id);
    var gt = document.createElement("script");
    gt.async = true; gt.src = "https://www.googletagmanager.com/gtag/js?id=" + ga.id;
    document.head.appendChild(gt);
    document.addEventListener("click", function (e) {
      var a = e.target.closest("a"); if (!a) return;
      var lbl = /wa\.me/.test(a.href) ? ga.wa : (/mercadolivre/.test(a.href) ? ga.ml : null);
      if (lbl) window.gtag("event", "conversion", { send_to: ga.id + "/" + lbl });
    });
  }

  function waLink(texto) {
    return "https://wa.me/" + cfg.whatsapp + "?text=" + encodeURIComponent(texto);
  }
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }

  /* ---------- disponibilidade e compra ----------
     estoque > 0: pronta entrega (envio imediato); sem estoque: sob encomenda (prazo médio de 45 dias).
     Painéis (cat "Painéis") são serviço: orçamento pelo WhatsApp, sem botão Comprar. */
  var PRAZO_ENCOMENDA = 45;
  function servico(p) { return p.cat === "Painéis"; }
  function prazoDe(p, qtd) { return (p.estoque || 0) >= (qtd || 1) ? 0 : (p.prazo || PRAZO_ENCOMENDA); }
  function textoDispo(p) {
    var pz = prazoDe(p);
    return pz ? "Sob encomenda · prazo médio de " + pz + " dias" : "Pronta entrega · envio imediato";
  }
  function dispo(p, tag) {
    var d = el(tag || "p", tag === "li" ? "js-dispo" : "dispo js-dispo " + (prazoDe(p) ? "dispo-enc" : "dispo-ok"), textoDispo(p));
    d.dataset.id = p.id;
    return d;
  }
  /* Estoque ao vivo (servidor de checkout: estoque do app menos as vendas do site ainda não lançadas). */
  function aplicarEstoque(mapa) {
    if (!mapa) return;
    itens.forEach(function (p) { if (Object.prototype.hasOwnProperty.call(mapa, p.id)) p.estoque = mapa[p.id]; });
    document.querySelectorAll(".js-dispo").forEach(function (d) {
      var p = itens.find(function (x) { return x.id === d.dataset.id; });
      if (!p) return;
      d.textContent = textoDispo(p);
      if (d.classList.contains("dispo")) { d.classList.toggle("dispo-ok", !prazoDe(p)); d.classList.toggle("dispo-enc", !!prazoDe(p)); }
    });
  }
  var fatorCartao = 1.05, parcelas = 12; /* atualizados com /checkout.json */
  function precoCartao(p) { return p.precoCartao || Math.round(p.precoDireto * fatorCartao / 5) * 5; }
  function textoCartao(p) { return "ou " + brl.format(precoCartao(p)) + " em até " + parcelas + "x no cartão"; }
  function linhaCartao(p, cls, extra) {
    var t = el("span", (cls || "") + " js-pcartao", textoCartao(p) + (extra || ""));
    t.dataset.id = p.id; if (extra) t.dataset.extra = extra;
    return t;
  }
  function botaoComprar(p, txt) {
    var b = el("button", "btn js-comprar", txt || "Comprar");
    b.type = "button"; b.dataset.id = p.id;
    b.setAttribute("aria-label", "Comprar " + p.nome);
    return b;
  }
  function waPainel(p) { return waLink(p.waMsg || ("Olá! Tenho interesse no " + p.nome + ".")); }
  /* Botão Comprar (cards, detalhe e páginas próprias): põe no carrinho e abre o carrinho. */
  document.addEventListener("click", function (e) {
    var b = e.target.closest(".js-comprar");
    if (!b || !window.DLLoja) return;
    e.preventDefault();
    window.DLLoja.adicionar(b.dataset.id);
    conta("carrinho/adicionar/" + b.dataset.id, "Carrinho – " + b.dataset.id, true);
    location.href = "/carrinho/";
  });

  /* ---------- lista ---------- */
  function card(p) {
    var c = el("div", "card");
    c.dataset.busca = [p.id, p.nome, p.marca, p.cat, p.resumo].concat((p.ficha || []).map(function (r) { return r[1]; })).join(" ").toLowerCase();
    c.dataset.cat = p.cat;
    var a = el("a", "card-hit");
    a.href = p.pagina ? "produto/" + p.id + "/" : "#p-" + p.id;
    var fig = el("div", "card-img" + (p.imgs ? " is-photo" : ""));
    var img = el("img"); img.src = p.img; img.alt = p.nome; img.loading = "lazy"; img.width = 400; img.height = 400;
    fig.appendChild(img);
    var body = el("div", "card-body");
    body.append(
      el("span", "tag", p.marca + " · " + p.cat),
      el("h3", null, p.nome),
      el("p", "resumo", p.resumo)
    );
    var acts = el("div", "card-acts");
    var pd = el("p", "preco", brl.format(p.precoDireto));
    if (servico(p)) {
      pd.appendChild(el("span", "preco-tag", " painel sob projeto"));
      body.append(pd, el("p", "preco-wa", "Serviço: orçamento, prazo e pagamento pelo WhatsApp"));
      var w = el("a", "btn btn-wa", "Orçamento pelo WhatsApp");
      w.href = waPainel(p); w.target = "_blank"; w.rel = "noopener";
      acts.appendChild(w);
    } else {
      pd.appendChild(el("span", "preco-tag", " no Pix"));
      var cartao = el("p", "preco-wa"); cartao.appendChild(linhaCartao(p));
      body.append(pd, cartao, dispo(p));
      acts.appendChild(botaoComprar(p));
    }
    body.appendChild(el("span", "card-link", "Ver detalhes →"));
    a.append(fig, body);
    c.append(a, acts);
    return c;
  }
  var gridAudio = document.getElementById("grid-audio");
  var ordem = cfg.ordemHome || [];
  function pos(p) { var i = ordem.indexOf(p.id); return i < 0 ? ordem.length + itens.indexOf(p) : i; }
  if (grid) itens.slice().sort(function (a, b) { return pos(a) - pos(b); })
    .forEach(function (p) { (p.cat === "Áudio" && gridAudio ? gridAudio : grid).appendChild(card(p)); });

  /* ---------- busca por código ---------- */
  var catAtual = "todos";
  var busca = document.getElementById("busca");
  function norm(t) { return (t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s\-_.\/]+/g, ""); }
  function filtra() {
    var q = norm(busca && busca.value), vis = 0;
    document.querySelectorAll(".card").forEach(function (c) {
      var okCat = c.closest("#grid-audio") ? true : (catAtual === "todos" || c.dataset.cat === catAtual);
      var okQ = !q || norm(c.dataset.busca).indexOf(q) >= 0;
      c.hidden = !(okCat && okQ); if (!c.hidden) vis++;
    });
    var secA = document.getElementById("audio");
    if (secA) secA.classList.toggle("sem-itens", !!q && !secA.querySelector(".card:not([hidden])"));
    var vz = document.getElementById("busca-vazio");
    if (vz) {
      vz.hidden = !(q && vis === 0);
      if (!vz.hidden) {
        document.getElementById("busca-termo").textContent = busca.value;
        document.getElementById("busca-wa").href = waLink("Olá! Vocês têm o modelo " + busca.value + "?");
      }
    }
  }
  if (busca) busca.addEventListener("input", filtra);

  document.querySelectorAll(".chip").forEach(function (b) {
    b.addEventListener("click", function () {
      var cat = b.dataset.cat;
      document.querySelectorAll(".chip").forEach(function (c) {
        var on = c === b; c.classList.toggle("is-on", on); c.setAttribute("aria-selected", String(on));
      });
      catAtual = cat; filtra();
    });
  });

  /* ---------- detalhe ---------- */
  function renderDetalhe(p) {
    det.replaceChildren();
    var wrap = el("div", "wrap");
    var back = el("a", "back", "← Todos os produtos"); back.href = "#produtos";
    var grid2 = el("div", "det-grid");

    var fig = el("div", "det-media");
    var frame = el("div", "det-img" + (p.imgs ? " is-photo" : ""));
    var img = el("img"); img.src = p.img; img.alt = p.nome; img.width = 800; img.height = 800;
    frame.appendChild(img); fig.appendChild(frame);
    if (p.imgs && p.imgs.length > 1) {
      var th = el("div", "det-thumbs");
      p.imgs.forEach(function (src, i) {
        var b = el("button", "det-thumb" + (i === 0 ? " is-on" : ""));
        b.type = "button"; b.setAttribute("aria-label", "Foto " + (i + 1));
        var ti = el("img"); ti.src = src; ti.alt = ""; ti.loading = "lazy"; b.appendChild(ti);
        b.addEventListener("click", function () {
          img.src = src; th.querySelectorAll(".det-thumb").forEach(function (x) { x.classList.toggle("is-on", x === b); });
        });
        th.appendChild(b);
      });
      fig.appendChild(th);
    }
    if (p.fotoNota) fig.appendChild(el("p", "note foto-nota", p.fotoNota));

    var info = el("div", "det-info");
    info.append(el("span", "tag", p.marca + " · " + p.cat), el("h1", "det-title", p.nome), el("p", "det-resumo", p.resumo));

    var buy = el("div", "buy");
    if (servico(p)) {
      var so = el("div", "buy-opt buy-direct");
      so.append(el("span", "buy-lbl", "Painel sob projeto · DL Electronic"), el("strong", "buy-price", brl.format(p.precoDireto)),
        el("span", "buy-sub", "Serviço: orçamento, prazo e pagamento pelo WhatsApp"));
      var w2 = el("a", "btn btn-wa", "Solicitar orçamento pelo WhatsApp");
      w2.href = waPainel(p); w2.target = "_blank"; w2.rel = "noopener"; so.appendChild(w2);
      buy.appendChild(so);
    } else {
      var box = el("div", "buy-opt buy-site-principal");
      var pr = el("strong", "buy-price", brl.format(p.precoDireto));
      pr.appendChild(el("small", "buy-price-tag", " no Pix"));
      box.append(el("span", "buy-lbl", "Compre direto no site"), pr,
        linhaCartao(p, "buy-sub buy-sub-cartao", ", ou boleto · frete calculado pelo CEP"),
        dispo(p), botaoComprar(p));
      buy.appendChild(box);
      if (p.preco && !p.soDireto) {
        var ml = el("a", "ml-alt");
        ml.href = p.link || cfg.loja; ml.target = "_blank"; ml.rel = "noopener";
        ml.append("Também no Mercado Livre: ", el("b", null, brl.format(p.preco)), " em até 12x →");
        buy.appendChild(ml);
      }
    }
    info.appendChild(buy);
    var selos = el("ul", "selos");
    selos.append(el("li", null, "Nota fiscal"), el("li", null, "Garantia de 90 dias"), servico(p) ? el("li", null, "Prazo combinado no orçamento") : dispo(p, "li"));
    info.appendChild(selos);

    if (p.software) {
      var sw = p.software, sb = el("div", "soft-box");
      var top = el("div", "soft-top");
      top.append(el("span", "soft-marca", sw.marca), el("span", "soft-sep", "·"), el("span", "soft-lbl", "Software de configuração"));
      var nm = el("p", "soft-nome"); nm.append(el("strong", null, sw.nome), el("span", "soft-free", sw.tag || "gratuito"));
      sb.append(top, nm, el("p", "soft-desc", sw.desc));
      var sl = el("a", "btn btn-ghost soft-btn", "Baixar o " + sw.nome + " no site da " + sw.fab + " →");
      sl.href = sw.link; sl.target = "_blank"; sl.rel = "noopener";
      sb.appendChild(sl);
      if (sw.dica) sb.appendChild(el("p", "note soft-dica", sw.dica));
      info.appendChild(sb);
    }

    grid2.append(fig, info);
    wrap.append(back, grid2);

    var tec = el("div", "det-tec");
    if (p.aplicacao) {
      var ap = el("section", "det-bloco");
      ap.append(el("h2", "det-h", "Aplicação"), el("p", "det-aplic", p.aplicacao));
      tec.appendChild(ap);
    }
    if (p.componentes) {
      var cp = el("section", "det-bloco det-comp");
      cp.appendChild(el("h2", "det-h", "Componentes"));
      p.componentes.forEach(function (g) {
        var gr = el("div", "comp-grupo");
        gr.appendChild(el("h3", "comp-h", g[0]));
        var ul = el("ul", "comp-lista");
        g[1].forEach(function (t) { ul.appendChild(el("li", null, t)); });
        gr.appendChild(ul); cp.appendChild(gr);
      });
      tec.appendChild(cp);
    }
    if (p.ficha && p.ficha.length) {
      var fs = el("section", "det-bloco");
      fs.appendChild(el("h2", "det-h", "Ficha técnica"));
      var sc = el("div", "ficha-wrap");
      var tb = el("table", "ficha");
      var tbody = el("tbody");
      p.ficha.forEach(function (r) {
        var tr = el("tr");
        tr.append(el("th", null, r[0]), el("td", null, r[1]));
        tr.firstChild.scope = "row";
        tbody.appendChild(tr);
      });
      tb.appendChild(tbody); sc.appendChild(tb); fs.appendChild(sc);
      fs.appendChild(el("p", "note", p.fichaNota || "Dados conforme a documentação do fabricante. Confirme o código do modelo antes de comprar."));
      if (p.datasheet) {
        var ds = el("a", "btn btn-ghost btn-ds", "Baixar datasheet (PDF)");
        ds.href = p.datasheet; ds.target = "_blank"; ds.rel = "noopener"; ds.setAttribute("download", "");
        fs.appendChild(ds);
      }
      tec.appendChild(fs);
    }
    wrap.appendChild(tec);
    if (p.nota) {
      var nt = el("div", "det-nota");
      nt.append(el("h2", "det-h", p.notaTitulo || "Programação"), el("p", null, p.nota));
      wrap.appendChild(nt);
    }
    det.appendChild(wrap);
    document.title = p.nome + " | DL Electronic";
  }

  function route() {
    var h = location.hash.replace("#", "");
    var p = h.indexOf("p-") === 0 && itens.find(function (x) { return "p-" + x.id === h; });
    if (p && p.pagina && /^http/.test(location.protocol)) { location.replace("produto/" + p.id + "/"); return; }
    if (p) {
      renderDetalhe(p);
      det.dataset.pid = p.id;
      conta("/produto/" + p.id, p.nome);
      home.forEach(function (s) { s.hidden = true; });
      det.hidden = false;
      window.scrollTo(0, 0);
    } else {
      det.hidden = true;
      home.forEach(function (s) { s.hidden = false; });
      document.title = "DL Electronic | IHMs, CLPs e hardware de automação";
      conta("/", "Início");
      if (h) { var t = document.getElementById(h); if (t) t.scrollIntoView(); }
    }
  }
  if (paginaPid) {
    var pp = itens.find(function (x) { return x.id === paginaPid; });
    conta("/produto/" + paginaPid, pp ? pp.nome : paginaPid);
  } else if (grid) {
    window.addEventListener("hashchange", route);
    route();
  } else {
    conta(location.pathname, document.title);
  }

  /* ---------- compra pelo site (carrinho + Mercado Pago) ----------
     Configuração em /checkout.json. Com "ativo": false, só aparece em modo de teste:
     abra qualquer página com ?teste=1 (e ?teste=0 para sair). */
  (function () {
    try {
      var q = new URLSearchParams(location.search).get("teste");
      if (q === "1") localStorage.setItem("dl_teste", "1");
      if (q === "0") localStorage.removeItem("dl_teste");
    } catch (e) {}
    var CHAVE = "dl_carrinho", ck = null;
    function ler() {
      try { var c = JSON.parse(localStorage.getItem(CHAVE) || "[]"); return Array.isArray(c) ? c : []; } catch (e) { return []; }
    }
    function salvar(c) { try { localStorage.setItem(CHAVE, JSON.stringify(c)); } catch (e) {} contador(); }
    function ativa() { var t = false; try { t = localStorage.getItem("dl_teste") === "1"; } catch (e) {} return !!(ck && (ck.ativo || t)); }
    /* "teste": servidor com credenciais de teste (nada é cobrado); "previa": carrinho ainda
       escondido do público, mas o servidor já cobra de verdade; "": aberto ao público. */
    function aviso() { return !ck || ck.ativo ? "" : (ck._mp === "producao" ? "previa" : "teste"); }
    function modoTeste() { return aviso() === "teste"; }
    function vendavel(p) {
      return !!(p && p.precoDireto && !servico(p) && (!ck || (ck.semCarrinho || []).indexOf(p.id) < 0));
    }
    function adicionar(id) {
      var c = ler(), it = c.find(function (x) { return x.id === id; });
      if (it) it.qtd = Math.min((it.qtd || 1) + 1, 5); else c.push({ id: id, qtd: 1 });
      salvar(c);
    }
    function contador() {
      if (!ck || !ativa()) return;
      var n = ler().reduce(function (s, x) { return s + (x.qtd || 0); }, 0);
      document.querySelectorAll(".nav").forEach(function (nav) {
        var a = nav.querySelector(".nav-carrinho");
        if (!a) {
          a = el("a", "nav-carrinho"); a.href = "/carrinho/";
          nav.insertBefore(a, nav.querySelector(".btn") || null);
        }
        a.textContent = "Carrinho" + (n ? " (" + n + ")" : "");
      });
    }
    /* Depois de ler /checkout.json: acerta o preço no cartão e, se a loja estiver fechada
       (ativo=false fora do modo de teste), troca o botão Comprar pelo WhatsApp. */
    function ajustarBotoes() {
      if (!ck) return;
      fatorCartao = ck.fatorCartao || fatorCartao; parcelas = ck.parcelas || parcelas;
      document.querySelectorAll(".js-pcartao").forEach(function (t) {
        var p = itens.find(function (x) { return x.id === t.dataset.id; });
        if (p) t.textContent = textoCartao(p) + (t.dataset.extra || "");
      });
      document.querySelectorAll(".js-comprar").forEach(function (b) {
        var p = itens.find(function (x) { return x.id === b.dataset.id; });
        if (ativa() && vendavel(p)) {
          if (aviso() && !b.nextElementSibling) {
            b.insertAdjacentElement("afterend", el("span", "buy-sub buy-teste", aviso() === "teste"
              ? "Modo de teste: pagamentos não são cobrados." : "Pré-visualização: ainda não aberto ao público. Pagamentos são reais."));
          }
          return;
        }
        var w = el("a", "btn btn-wa", "Comprar pelo WhatsApp");
        w.href = waLink("Olá! Quero comprar o produto " + (p ? p.nome + " por " + brl.format(p.precoDireto) : b.dataset.id) + ".");
        w.target = "_blank"; w.rel = "noopener";
        b.replaceWith(w);
      });
    }
    window.DLLoja = { ler: ler, salvar: salvar, adicionar: adicionar, ativa: ativa, modoTeste: modoTeste,
      vendavel: vendavel, precoCartao: precoCartao, prazoDe: prazoDe, aviso: aviso, cfg: function () { return ck; }, pronto: null };
    window.DLLoja.pronto = fetch("/checkout.json?v=" + Math.floor(Date.now() / 60000), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        ck = j;
        if (!ck || !ck.api || ck.ativo) return ck;
        return fetch(ck.api.replace(/\/+$/, "") + "/saude", { cache: "no-store" })
          .then(function (r) { return r.json(); }).then(function (sd) { ck._mp = sd.mp; return ck; })
          .catch(function () { return ck; });
      })
      .then(function () {
        contador(); ajustarBotoes();
        if (!ck || !ck.api) return ck;
        return fetch(ck.api.replace(/\/+$/, "") + "/estoque", { cache: "no-store" })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (e) { aplicarEstoque(e && e.itens); return ck; })
          .catch(function () { return ck; });
      })
      .catch(function () { return null; });
  })();

  /* ---------- WhatsApp geral ---------- */
  if (cfg.whatsapp) {
    document.querySelectorAll(".js-wa").forEach(function (a) {
      a.href = waLink(a.dataset.waMsg || "Olá! Vim pelo site da DL Electronic."); a.hidden = false;
    });
    document.querySelectorAll(".js-wa-foot").forEach(function (s) { s.hidden = false; });
  }
})();
