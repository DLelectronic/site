/* Formulário de cancelamento / arrependimento (Decreto 7.962, art. 5º): envia ao servidor de checkout e mostra o protocolo. */
(function () {
  var f = document.getElementById("form-sol"), erro = document.getElementById("erro"), bt = document.getElementById("enviar");
  var q = new URLSearchParams(location.search);
  if (q.get("pedido")) f.elements.pedido.value = q.get("pedido");
  function mostraErro(m) { erro.textContent = m || ""; erro.hidden = !m; }
  f.addEventListener("submit", function (ev) {
    ev.preventDefault(); mostraErro("");
    var e = f.elements;
    if (!e.nome.value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.email.value.trim())) { mostraErro("Informe seu nome e um e-mail válido."); return; }
    bt.disabled = true; bt.textContent = "Enviando…";
    window.DLLoja.pronto.then(function (ck) {
      if (!ck || !ck.api) throw new Error("Formulário indisponível agora. Fale com a gente pelo WhatsApp.");
      return fetch(ck.api.replace(/\/+$/, "") + "/solicitacao", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ tipo: e.tipo.value, pedido: e.pedido.value, email: e.email.value, nome: e.nome.value,
          telefone: e.telefone.value, mensagem: e.mensagem.value, website: e.website.value }),
      }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.erro || "Não foi possível enviar. Tente de novo."); return j; }); });
    }).then(function (j) {
      f.hidden = true;
      document.getElementById("protocolo").textContent = j.protocolo;
      document.getElementById("ok-txt").textContent = j.confere
        ? "Enviamos uma confirmação para o seu e-mail. Respondemos em até 2 dias úteis com as instruções; o reembolso, quando houver, é feito pelo mesmo meio de pagamento."
        : "Guarde este protocolo. Respondemos em até 2 dias úteis pelo e-mail ou telefone informado. Se tiver o número do pedido, informe-o na resposta.";
      document.getElementById("ok").hidden = false;
    }).catch(function (x) { mostraErro(x.message); bt.disabled = false; bt.textContent = "Enviar solicitação"; });
  });
})();
