#!/usr/bin/env python3
"""Gera estoque.json (estoque disponível do site) a partir do app Controle de vendas.

Uso:  python3 -I ferramentas/estoque_do_app.py <estoque.jsonl> <vendas.jsonl> [saida]

Os dois arquivos são as coleções "estoque" e "vendas" do app, uma linha JSON por documento
({"id": ..., "data": {...}}), como o db_list salva com as_file. Linhas que não são JSON são ignoradas.

Regra do app (combinada com o thread do Controle de vendas em 20/12/2026):
  disponível = estoque.qtd − soma de vendas.qtd das vendas em aberto que apontam para o item
  em aberto  = status fora de "Enviada ao cliente", "Entregue" e "Cancelada", e estoqueId vazio
  apontamento = vendas.estoqueRef (id do doc de estoque); disponível abaixo de 0 vale 0.
Os pedidos do site já lançados no app (canal "Site DL", numero = pedido ou pedido-n) vão em
"registrados": o servidor de checkout para de descontar essas vendas por conta própria.
Produtos do site sem doc no app (kits, CS020, CS060...) não entram: ficam com o campo estoque de produtos.js.
"""
import datetime, json, os, re, sys

# id do produto no site -> id do doc na coleção estoque do app
MAPA = {
    "dop-107bv": "e-dop107bv",
    "dop-107dv": "e-dop107dv",
    "dtk-delta": "e-dtk4848r01",
    "kinco-gl070e": "e-kinco-gl070e",
    "topping-dx3-pro-plus": "e-dx3proplus",
    "topping-dx5-ii": "e-dx5ii",
    "ktp700-basic": "e-ktp700",
    "smart-700-ie-v4": "e-smart700",
    "s7-200-smart": "e-sr40",
    "hikrobot-mv-cs016": "e-cs016-10uc",
    "hikrobot-cs016-10gc": "e-cs016-10gc",
    "hikrobot-cs050-10gc": "e-cs050-10gc",
}
FECHADAS = {"enviada ao cliente", "entregue", "cancelada"}
PEDIDO = re.compile(r"DL\d{6}-[A-Z0-9]{5}")


def ler(caminho):
    docs = {}
    with open(caminho, encoding="utf-8") as f:
        for linha in f:
            linha = linha.strip()
            if not linha.startswith("{"):
                continue
            try:
                d = json.loads(linha)
            except ValueError:
                continue
            if isinstance(d, dict) and d.get("id") and isinstance(d.get("data"), dict):
                docs[d["id"]] = d["data"]
    return docs


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def calcular(estoque, vendas):
    reservas = {}
    registrados = set()
    for v in vendas.values():
        if str(v.get("canal", "")).strip().lower() == "site dl":
            m = PEDIDO.search(str(v.get("numero", "")))
            if m:
                registrados.add(m.group(0))
        if str(v.get("status", "")).strip().lower() in FECHADAS or v.get("estoqueId"):
            continue
        ref = v.get("estoqueRef")
        if ref:
            reservas[ref] = reservas.get(ref, 0) + num(v.get("qtd", 1) or 1)
    itens = {}
    for site_id, doc_id in MAPA.items():
        if doc_id in estoque:
            itens[site_id] = max(0, int(num(estoque[doc_id].get("qtd")) - reservas.get(doc_id, 0)))
    return itens, sorted(registrados)


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    estoque, vendas = ler(sys.argv[1]), ler(sys.argv[2])
    if not estoque:
        sys.exit("Coleção estoque vazia ou ilegível: nada foi gravado.")
    itens, registrados = calcular(estoque, vendas)
    saida = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "estoque.json")
    antes = None
    if os.path.exists(saida):
        with open(saida, encoding="utf-8") as f:
            antes = json.load(f)
    if antes and antes.get("itens") == itens and antes.get("registrados") == registrados:
        print("Sem mudanças no estoque.")
        return
    dados = {
        "_leia": "Gerado por ferramentas/estoque_do_app.py a partir do app Controle de vendas. Não edite à mão.",
        "em": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "itens": itens,
        "registrados": registrados,
    }
    with open(saida, "w", encoding="utf-8") as f:
        json.dump(dados, f, ensure_ascii=False, indent=1)
        f.write("\n")
    for k, v in itens.items():
        ant = (antes or {}).get("itens", {}).get(k)
        if ant != v:
            print(f"{k}: {ant} -> {v}")
    print("estoque.json atualizado.")


if __name__ == "__main__":
    main()
