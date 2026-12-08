(function () {
  var cfg = window.DL_CONFIG || {};
  var itens = window.DL_PRODUTOS || [];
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

  /* ---------- lista ---------- */
  function card(p) {
    var a = el("a", "card");
    a.dataset.busca = [p.id, p.nome, p.marca, p.cat, p.resumo].concat((p.ficha || []).map(function (r) { return r[1]; })).join(" ").toLowerCase();
    a.href = p.pagina ? "produto/" + p.id + "/" : "#p-" + p.id;
    a.dataset.cat = p.cat;
    var fig = el("div", "card-img" + (p.imgs ? " is-photo" : ""));
    var img = el("img"); img.src = p.img; img.alt = p.nome; img.loading = "lazy"; img.width = 400; img.height = 400;
    fig.appendChild(img);
    if (p.chegando) fig.appendChild(el("span", "badge-chegando", "Chegando em " + p.chegando));
    else if (p.esgotado && !p.soDireto) fig.appendChild(el("span", "badge-chegando badge-esgotado", "Esgotado"));
    var body = el("div", "card-body");
    body.append(
      el("span", "tag", p.marca + " · " + p.cat),
      el("h3", null, p.nome),
      el("p", "resumo", p.resumo)
    );
    if (p.soDireto) {
      var pd = el("p", "preco", brl.format(p.precoDireto));
      pd.appendChild(el("span", "preco-tag", " venda direta"));
      body.appendChild(pd);
      body.appendChild(el("p", "preco-wa", "Orçamento e pagamento pelo WhatsApp"));
    } else if (!p.chegando && !p.esgotado) {
    var preco = el("p", "preco", brl.format(p.preco));
    preco.appendChild(el("span", "preco-tag", " no Mercado Livre"));
    body.appendChild(preco);
    }
    if (p.chegando) {
      body.appendChild(el("p", "preco-wa chegando-txt", "Chegando em " + p.chegando + " · reserve pelo WhatsApp"));
    } else if (p.esgotado && !p.soDireto) {
      body.appendChild(el("p", "preco-wa chegando-txt esgotado-txt", "Esgotado · consulte pelo WhatsApp"));
    }
    if (p.precoDireto && !p.soDireto && !p.esgotado) {
      var dir = el("p", "preco-wa");
      dir.append(el("strong", null, brl.format(p.precoDireto)), el("span", "preco-dir-txt", " no WhatsApp · Pix"));
      body.appendChild(dir);
    }
    body.appendChild(el("span", "card-link", "Ver detalhes →"));
    a.append(fig, body);
    return a;
  }
  var gridAudio = document.getElementById("grid-audio");
  if (grid) itens.forEach(function (p) { (p.cat === "Áudio" && gridAudio ? gridAudio : grid).appendChild(card(p)); });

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
  var detAtual = null; /* produto aberto no detalhe (para o botão de compra pelo site) */
  function renderDetalhe(p) {
    detAtual = p;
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
    if (p.chegando) {
      var rs = el("div", "buy-opt buy-direct buy-chegando");
      rs.append(el("span", "buy-lbl", "Chegando em " + p.chegando + " · reserve já"),
        el("strong", "buy-price", brl.format(p.precoDireto)),
        el("span", "buy-sub", "Preço da venda direta (Pix). Garanta a sua unidade do próximo lote; avisamos assim que chegar."));
      var wr = el("a", "btn btn-wa", "Reservar pelo WhatsApp");
      wr.href = waLink("Olá! Quero reservar o produto " + p.nome + " (chegada em " + p.chegando + ") por " + brl.format(p.precoDireto) + ".");
      wr.target = "_blank"; wr.rel = "noopener"; rs.appendChild(wr);
      buy.appendChild(rs); info.appendChild(buy);
    } else if (p.esgotado && !p.soDireto) {
      var eg = el("div", "buy-opt buy-direct buy-chegando buy-esgotado");
      eg.append(el("span", "buy-lbl", "Esgotado no momento"),
        el("span", "buy-sub", "Fale com a gente pelo WhatsApp para saber o prazo do próximo lote ou pedir sob encomenda."));
      var we = el("a", "btn btn-wa", "Consultar pelo WhatsApp");
      we.href = waLink("Olá! Vi que o produto " + p.nome + " está esgotado. Qual o prazo para o próximo lote?");
      we.target = "_blank"; we.rel = "noopener"; eg.appendChild(we);
      buy.appendChild(eg); info.appendChild(buy);
    } else if (p.soDireto) {
      var so = el("div", "buy-opt buy-direct");
      so.append(el("span", "buy-lbl", "Venda direta DL Electronic"), el("strong", "buy-price", brl.format(p.precoDireto)),
        el("span", "buy-sub", "Pix ou transferência · frete e prazo sob consulta"));
      var w2 = el("a", "btn btn-wa", "Solicitar orçamento pelo WhatsApp");
      w2.href = waLink(p.waMsg || ("Olá! Tenho interesse no " + p.nome + "."));
      w2.target = "_blank"; w2.rel = "noopener"; so.appendChild(w2);
      buy.appendChild(so); info.appendChild(buy);
    } else {
    // Mercado Livre
    var ml = el("div", "buy-opt");
    ml.append(el("span", "buy-lbl", "No Mercado Livre"), el("strong", "buy-price", brl.format(p.preco)),
      el("span", "buy-sub", "Em até 12x · compra garantida"));
    var mlBtn = el("a", "btn", "Comprar no Mercado Livre");
    mlBtn.href = p.link || cfg.loja; mlBtn.target = "_blank"; mlBtn.rel = "noopener";
    ml.appendChild(mlBtn);
    // Direto
    var dir = el("div", "buy-opt buy-direct");
    dir.append(el("span", "buy-lbl", "Direto com a DL Electronic"), el("strong", "buy-price", brl.format(p.precoDireto)),
      el("span", "buy-sub", "Pagamento via Pix · frete a combinar"));
    if (cfg.whatsapp) {
      var wa = el("a", "btn btn-wa", "Comprar pelo WhatsApp");
      wa.href = waLink("Olá! Quero comprar o produto " + p.nome + " por " + brl.format(p.precoDireto) + " (compra direta).");
      wa.target = "_blank"; wa.rel = "noopener";
      dir.appendChild(wa);
    } else {
      var off = el("span", "btn btn-off", "WhatsApp em breve");
      off.setAttribute("aria-disabled", "true");
      dir.appendChild(off);
    }
    buy.append(ml, dir);
    info.appendChild(buy);
    }
    var selos = el("ul", "selos");
    selos.append(el("li", null, "Nota fiscal"), el("li", null, "Garantia de 90 dias"), el("li", null, p.chegando ? "Envio logo após a chegada do lote" : (p.esgotado && !p.soDireto ? "Sob encomenda" : (p.prazo ? "Sob encomenda · envio em até " + p.prazo + " dias" : "Postagem em até 2 dias úteis"))));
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
      nt.append(el("h2", "det-h", "Programação"), el("p", null, p.nota));
      wrap.appendChild(nt);
    }
    det.appendChild(wrap);
    document.title = p.nome + " | DL Electronic";
    if (window.DLLoja) window.DLLoja.botaoDetalhe();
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
    detAtual = pp || null;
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
      return !!(p && p.precoDireto && !p.chegando && !(p.esgotado && !p.soDireto) && (ck.semCarrinho || []).indexOf(p.id) < 0);
    }
    function precoCartao(p) { return p.precoCartao || Math.round(p.precoDireto * (ck.fatorCartao || 1.05) / 5) * 5; }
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
    function botaoDetalhe() {
      if (!ck || !ativa() || !det || !detAtual || !vendavel(detAtual)) return;
      var alvo = det.querySelector(".buy-direct");
      if (!alvo || alvo.querySelector(".js-comprar-site")) return;
      var p = detAtual;
      var box = el("div", "buy-site js-comprar-site");
      var b = el("button", "btn", "Comprar no site");
      b.type = "button";
      b.addEventListener("click", function () {
        adicionar(p.id);
        conta("carrinho/adicionar/" + p.id, "Carrinho – " + p.id, true);
        location.href = "/carrinho/";
      });
      var resumo = "Pix " + brl.format(p.precoDireto) + " · cartão em até " + (ck.parcelas || 12) + "x ou boleto " + brl.format(precoCartao(p)) + " · frete calculado pelo CEP";
      var wa = alvo.querySelector(".btn-wa");
      if (ck.ativo) {
        /* aberto ao público: compra no site em destaque, WhatsApp como alternativa */
        var sub = alvo.querySelector(".buy-sub");
        if (sub) sub.textContent = resumo;
        box.classList.add("buy-site-principal");
        box.appendChild(b);
        if (wa) { wa.className = "btn btn-ghost btn-wa-alt"; wa.textContent = "Prefiro comprar pelo WhatsApp"; alvo.insertBefore(box, wa); }
        else alvo.appendChild(box);
        return;
      }
      box.append(b, el("span", "buy-sub", resumo));
      if (aviso() === "teste") box.appendChild(el("span", "buy-sub buy-teste", "Modo de teste: pagamentos não são cobrados."));
      if (aviso() === "previa") box.appendChild(el("span", "buy-sub buy-teste", "Pré-visualização: ainda não aberto ao público. Pagamentos são reais."));
      alvo.appendChild(box);
    }
    function textosLista() {
      if (!ck || !ck.ativo) return;
      document.querySelectorAll(".preco-dir-txt").forEach(function (t) { t.textContent = " direto no site · Pix"; });
    }
    window.DLLoja = { ler: ler, salvar: salvar, adicionar: adicionar, ativa: ativa, modoTeste: modoTeste,
      vendavel: vendavel, precoCartao: precoCartao, aviso: aviso, cfg: function () { return ck; }, botaoDetalhe: botaoDetalhe, pronto: null };
    window.DLLoja.pronto = fetch("/checkout.json?v=" + Math.floor(Date.now() / 60000), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        ck = j;
        if (!ck || !ck.api || ck.ativo) return ck;
        return fetch(ck.api.replace(/\/+$/, "") + "/saude", { cache: "no-store" })
          .then(function (r) { return r.json(); }).then(function (sd) { ck._mp = sd.mp; return ck; })
          .catch(function () { return ck; });
      })
      .then(function () { contador(); botaoDetalhe(); textosLista(); return ck; })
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
