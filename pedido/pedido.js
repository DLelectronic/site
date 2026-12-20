/* Página de volta do Mercado Pago: mostra a situação do pedido. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var q = new URLSearchParams(location.search);
  var id = q.get("id"), t = q.get("t");
  var brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  var textos = {
    pago: ["Pagamento aprovado!", "Recebemos o seu pagamento. Vamos separar o pedido e emitir a nota fiscal; o código de rastreio chega por e-mail."],
    pendente: ["Aguardando o pagamento", "Assim que o Mercado Pago confirmar, o pedido segue para separação. Se pagou por Pix, a confirmação costuma levar poucos segundos; por boleto, até 2 dias úteis."],
    aguardando: ["Aguardando o pagamento", "Ainda não recebemos a confirmação do Mercado Pago. Se você já pagou, esta página atualiza sozinha."],
    recusado: ["Pagamento não aprovado", "O pagamento foi recusado ou cancelado. Você pode tentar de novo pelo carrinho, com outra forma de pagamento."],
    verificar: ["Pagamento em análise", "Recebemos um pagamento e estamos conferindo. Entraremos em contato."],
    estornado: ["Pagamento estornado", "O valor foi devolvido pelo Mercado Pago."],
  };
  function mostra(d) {
    var tx = textos[d.status] || textos.aguardando;
    $("titulo").textContent = tx[0];
    $("status").textContent = tx[1] + (d.modo === "teste" ? " (Pedido de teste.)" : "");
    $("num").textContent = d.id;
    var ul = $("itens"); ul.replaceChildren();
    d.itens.forEach(function (i) {
      var li = document.createElement("li");
      li.textContent = i.qtd + "× " + i.nome + (i.prazo ? " · sob encomenda, prazo médio de " + i.prazo + " dias para envio" : "");
      ul.appendChild(li);
    });
    $("entrega").textContent = "Entrega: " + [d.frete.empresa, d.frete.nome].join(" ").trim() + (d.frete.prazo ? ", até " + d.frete.prazo + " dias úteis após a postagem" : "");
    $("total").textContent = brl.format(d.total) + (d.forma === "pix" ? " no Pix" : " no cartão/boleto");
    $("detalhes").hidden = false;
    $("link-cancelar").href = "/cancelar/?pedido=" + encodeURIComponent(d.id);
    if (d.status === "pago" || d.status === "pendente") { try { localStorage.removeItem("dl_carrinho"); } catch (e) {} }
    conversao(d);
    return d.status;
  }
  /* Google Ads: conversão "Compra no site" quando o pagamento é aprovado (uma vez por pedido;
     o transaction_id também evita contagem dupla no Ads). Rótulo em DL_CONFIG.gads.compra. */
  function conversao(d) {
    var ga = (window.DL_CONFIG || {}).gads;
    if (d.status !== "pago" || d.modo === "teste" || !ga || !ga.id || !ga.compra || !window.gtag) return;
    var chave = "dl_conv_" + d.id;
    try { if (localStorage.getItem(chave)) return; localStorage.setItem(chave, "1"); } catch (e) {}
    window.gtag("event", "conversion", { send_to: ga.id + "/" + ga.compra, value: d.total, currency: "BRL", transaction_id: d.id });
  }
  window.DLLoja.pronto.then(function (ck) {
    if (!id || !t || !ck || !ck.api) { $("status").textContent = "Pedido não encontrado."; return; }
    var tentativas = 0;
    (function consulta() {
      fetch(ck.api.replace(/\/+$/, "") + "/pedido/" + encodeURIComponent(id) + "?t=" + encodeURIComponent(t))
        .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
        .then(function (d) {
          var s = mostra(d);
          if ((s === "aguardando" || s === "pendente") && ++tentativas < 40) setTimeout(consulta, tentativas < 10 ? 3000 : 15000);
        })
        .catch(function () { $("status").textContent = "Não foi possível consultar o pedido agora. Guarde o número " + id + " e fale com a gente se precisar."; });
    })();
  });
})();
