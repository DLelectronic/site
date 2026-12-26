/* Página do carrinho: itens, frete pelo CEP, dados do comprador e envio para o Mercado Pago.
   Preço e frete são recalculados no servidor de checkout (ferramentas/checkout). */
(function () {
  var L = window.DLLoja, cfgSite = window.DL_CONFIG || {};
  var produtos = {};
  (window.DL_PRODUTOS || []).forEach(function (p) { if (!p.pausado) produtos[p.id] = p; });
  var brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  var $ = function (id) { return document.getElementById(id); };
  var form = $("checkout"), lista = $("itens"), erroEl = $("erro");
  var ck = null, frete = null, cotando = false;

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function digitos(s) { return String(s || "").replace(/\D+/g, ""); }
  function forma() { var r = form.querySelector('input[name="forma"]:checked'); return r ? r.value : "pix"; }
  function unit(p, f) { return f === "cartao" ? L.precoCartao(p) : p.precoDireto; }
  function erro(msg) { erroEl.textContent = msg || ""; erroEl.hidden = !msg; }
  function api(caminho, dados) {
    return fetch(ck.api.replace(/\/+$/, "") + caminho, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(dados),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.erro || "Não foi possível concluir agora. Tente de novo.");
        return j;
      });
    });
  }

  function itensValidos() {
    var c = L.ler().filter(function (x) { return L.vendavel(produtos[x.id]) && x.qtd >= 1; });
    c.forEach(function (x) { x.qtd = Math.min(Math.max(parseInt(x.qtd, 10) || 1, 1), 5); });
    return c;
  }

  function render() {
    var c = itensValidos();
    L.salvar(c);
    $("vazio").hidden = c.length > 0;
    form.hidden = c.length === 0;
    if (!c.length) return;
    var f = forma(), sub = 0, subPix = 0, subCartao = 0, encomenda = 0;
    lista.replaceChildren();
    c.forEach(function (x) {
      var p = produtos[x.id];
      sub += unit(p, f) * x.qtd; subPix += unit(p, "pix") * x.qtd; subCartao += unit(p, "cartao") * x.qtd;
      var pz = L.prazoDe(p, x.qtd);
      encomenda = Math.max(encomenda, pz);
      var li = el("li", "loja-item");
      var img = el("img"); img.src = "/" + p.img; img.alt = ""; img.width = 64; img.height = 64;
      var info = el("div", "loja-item-info");
      info.append(el("b", null, p.nome), el("small", null, brl.format(unit(p, f)) + " cada" + (pz ? (p.estoque > 0 ? " · " + p.estoque + " em estoque, o restante sob encomenda (prazo médio de " + pz + " dias)" : " · sob encomenda, prazo médio de " + pz + " dias para envio") : " · pronta entrega")));
      var qtd = el("div", "loja-qtd");
      var menos = el("button", "btn btn-ghost btn-sm", "−"); menos.type = "button"; menos.setAttribute("aria-label", "Diminuir");
      var mais = el("button", "btn btn-ghost btn-sm", "+"); mais.type = "button"; mais.setAttribute("aria-label", "Aumentar");
      var rem = el("button", "loja-remover", "remover"); rem.type = "button";
      menos.onclick = function () { muda(x.id, x.qtd - 1); };
      mais.onclick = function () { muda(x.id, x.qtd + 1); };
      rem.onclick = function () { muda(x.id, 0); };
      qtd.append(menos, el("span", null, String(x.qtd)), mais, rem);
      li.append(img, info, qtd);
      lista.appendChild(li);
    });
    $("tot-pix").textContent = brl.format(subPix);
    $("tot-cartao").textContent = brl.format(subCartao);
    $("parc-txt").textContent = "Em até " + (ck.parcelas || 12) + "x pelo Mercado Pago (juros conforme o parcelamento).";
    $("prazo-txt").textContent = encomenda
      ? "Itens sob encomenda: prazo médio de " + encomenda + " dias para o envio após a aprovação do pagamento, mais o prazo da transportadora."
      : "Postagem em até " + (ck.postagemDias || 2) + " dias úteis após a aprovação do pagamento, mais o prazo da transportadora.";
    $("r-sub").textContent = brl.format(sub);
    $("r-frete").textContent = frete ? brl.format(frete.preco) : "calcule pelo CEP";
    $("r-total").textContent = frete ? brl.format(sub + frete.preco) : "–";
  }

  function muda(id, q) {
    var c = L.ler().map(function (x) { return x.id === id ? { id: id, qtd: Math.min(q, 5) } : x; }).filter(function (x) { return x.qtd > 0; });
    L.salvar(c);
    if (frete) { frete = null; $("fretes").replaceChildren(); }
    render();
    if (digitos($("cep").value).length === 8) cotar();
  }

  function cotar() {
    var cep = digitos($("cep").value);
    if (cep.length !== 8) { erro("Informe um CEP com 8 dígitos."); return; }
    if (!ck.api) { erro("Servidor de pagamento ainda não configurado."); return; }
    if (cotando) return;
    cotando = true; erro(""); frete = null; render();
    var box = $("fretes"); box.replaceChildren(el("p", "note", "Calculando frete…"));
    api("/frete", { cep: cep, itens: itensValidos() }).then(function (r) {
      box.replaceChildren();
      r.opcoes.forEach(function (o, i) {
        var lb = el("label", "loja-opcao");
        var inp = el("input"); inp.type = "radio"; inp.name = "frete"; inp.value = o.id;
        inp.onchange = function () { frete = o; render(); };
        var sp = el("span");
        sp.append(el("b", null, (o.empresa ? o.empresa + " " : "") + o.nome), el("em", null, brl.format(o.preco)),
          el("small", null, o.prazo ? "Entrega em até " + o.prazo + " dias úteis após a postagem" : ""));
        lb.append(inp, sp); box.appendChild(lb);
        if (i === 0) { inp.checked = true; frete = o; }
      });
      render();
    }).catch(function (e) { box.replaceChildren(); erro(e.message); })
      .then(function () { cotando = false; });
  }

  function endereco() {
    var cep = digitos($("cep").value);
    if (cep.length !== 8) return;
    fetch("https://viacep.com.br/ws/" + cep + "/json/").then(function (r) { return r.json(); }).then(function (d) {
      if (!d || d.erro) return;
      [["rua", d.logradouro], ["bairro", d.bairro], ["cidade", d.localidade], ["uf", d.uf]].forEach(function (x) {
        var i = form.elements[x[0]]; if (i && !i.value && x[1]) i.value = x[1];
      });
    }).catch(function () {});
  }

  function enviar(ev) {
    ev.preventDefault();
    erro("");
    if (!frete) { erro("Calcule o frete e escolha uma opção."); return; }
    var e = form.elements;
    var faltando = ["nome", "doc", "telefone", "email", "rua", "numero", "bairro", "cidade", "uf"].filter(function (n) { return !e[n].value.trim(); });
    if (faltando.length) { erro("Preencha todos os dados de entrega."); e[faltando[0]].focus(); return; }
    if (!e.aceite.checked) { erro("Para continuar, aceite as políticas da loja."); return; }
    var bt = $("pagar"); bt.disabled = true; bt.textContent = "Abrindo o Mercado Pago…";
    api("/pedido", {
      forma: forma(), frete: frete.id, aceite: true, itens: itensValidos(),
      comprador: {
        nome: e.nome.value, doc: e.doc.value, ie: digitos(e.doc.value).length > 11 ? e.ie.value : "",
        telefone: e.telefone.value, email: e.email.value,
        cep: $("cep").value, rua: e.rua.value, numero: e.numero.value, complemento: e.complemento.value,
        bairro: e.bairro.value, cidade: e.cidade.value, uf: e.uf.value,
      },
    }).then(function (r) {
      try { localStorage.setItem("dl_ultimo_pedido", JSON.stringify({ id: r.pedido, t: r.token })); } catch (x) {}
      location.href = r.url;
    }).catch(function (x) {
      erro(x.message); bt.disabled = false; bt.textContent = "Ir para o pagamento";
    });
  }

  L.pronto.then(function (c) {
    ck = c;
    if (!c || !L.ativa()) {
      $("vazio").hidden = false;
      $("vazio").firstElementChild.textContent = "A compra pelo site ainda não está disponível. Compre pelo Mercado Livre ou pelo WhatsApp.";
      return;
    }
    var av = L.aviso();
    $("aviso-teste").hidden = !av;
    if (av === "previa") $("aviso-teste").textContent = "Pré-visualização: a compra pelo site ainda não está aberta ao público, mas os pagamentos são reais.";
    form.addEventListener("change", function (ev) { if (ev.target.name === "forma") render(); });
    $("calc-frete").onclick = cotar;
    /* Inscrição estadual: só para quem compra no CNPJ (vai no e-mail da venda, para a nota). */
    form.elements.doc.addEventListener("input", function () {
      $("campo-ie").hidden = digitos(form.elements.doc.value).length <= 11;
    });
    $("cep").addEventListener("input", function () {
      var d = digitos(this.value);
      if (d.length === 8) { endereco(); cotar(); }
    });
    form.addEventListener("submit", enviar);
    render();
  });
})();
