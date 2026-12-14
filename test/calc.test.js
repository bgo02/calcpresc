// Executar com: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../calc.js");

const HOJE = C.parseData("14/12/2026");

function req(der, decisao, revisoes = [], extra = {}) {
  return { nb: "", der, decisao, pendente: false, revisoes, ...extra };
}
function rev(protocolo, decisao, pendente = false) {
  return { protocolo, decisao, pendente };
}
function rodar(entrada) {
  const v = C.validar(entrada, HOJE);
  if (!v.ok) return { v };
  const res = C.calcular(v.dados);
  return { v, res, minuta: C.gerarMinuta(res), dispositivo: C.gerarDispositivo(res) };
}

test("marco simples: mesmo dia cinco anos antes; 29/02 vira 01/03 (art. 132, §3º, CC)", () => {
  assert.equal(C.fmt(C.marcoSimples(C.parseData("01/03/2024"))), "01/03/2019");
  assert.equal(C.fmt(C.marcoSimples(C.parseData("29/02/2024"))), "01/03/2019");
});

test("confere com TRF6, AC 1000171-76.2018.4.01.3804: marco em 06/06/2013", () => {
  const { res } = rodar({
    ajuizamento: "05/07/2018",
    requerimentos: [req("07/10/2008", "01/11/2008", [rev("04/07/2013", "02/08/2013")])],
  });
  const r = res.requerimentos[0];
  assert.equal(r.suspensao, 29);
  assert.equal(C.fmt(r.marco), "06/06/2013");
  assert.equal(r.motivo, "prescricao");
});

test("revisão que atravessa o marco recua o marco pela tramitação inteira", () => {
  const { res, minuta, dispositivo } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2017", "01/06/2017", [rev("01/01/2018", "01/06/2019")])],
  });
  const r = res.requerimentos[0];
  assert.equal(r.suspensao, 516);
  assert.equal(C.fmt(r.marco), "01/10/2017");
  assert.match(minuta, /– pedido de revisão: de 01\/01\/2018 a 01\/06\/2019 \(516 dias de suspensão\);/);
  assert.match(minuta, /– marco prescricional: 01\/03\/2019, recuado em 516 dias para 01\/10\/2017;/);
  assert.match(minuta, /– resultado: prescritas as parcelas vencidas antes de 01\/10\/2017\./);
  assert.doesNotMatch(minuta, /NB/);
  assert.equal(dispositivo, "declaro a prescrição das parcelas vencidas antes de 01/10/2017.");
});

test("revisão encerrada antes do quinquênio não altera o marco", () => {
  const { res, minuta } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2017", "01/06/2017", [rev("01/01/2018", "01/01/2019")])],
  });
  assert.equal(C.fmt(res.requerimentos[0].marco), "01/03/2019");
  assert.match(minuta, /encerrado antes do marco prescricional, sem efeito sobre ele/);
  assert.match(minuta, /– marco prescricional: 01\/03\/2019;/);
});

test("segunda revisão recua o marco e torna a primeira também alcançada", () => {
  // 2ª revisão (2019-06 a 2019-12, 183 dias) leva o marco a 29/08/2018,
  // que passa a ser alcançado pela 1ª (2018-03 a 2018-09, 184 dias).
  const { res } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2016", "01/06/2016", [rev("01/03/2018", "01/09/2018"), rev("01/06/2019", "01/12/2019")])],
  });
  const r = res.requerimentos[0];
  assert.deepEqual(r.revisoes.map((v) => v.efetiva), [true, true]);
  assert.equal(r.suspensao, 184 + 183);
});

test("dois requerimentos: cada revisão afeta só o seu requerimento (modelo B)", () => {
  const { res, minuta, dispositivo } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [
      req("10/01/2015", "01/06/2015", [rev("01/01/2018", "01/06/2019")], { nb: "1872726353" }),
      req("01/08/2017", "01/10/2018", [rev("01/02/2019", "01/08/2019")], { nb: "1931175400" }),
    ],
  });
  const [r1, r2] = res.requerimentos;
  assert.equal(C.fmt(r1.marco), "01/10/2017");
  assert.equal(r1.motivo, "prescricao");
  assert.equal(r2.suspensao, 181);
  assert.equal(C.fmt(r2.marco), "01/09/2018");
  assert.equal(r2.motivo, "decisao_posterior");
  assert.match(minuta, /Requerimento NB 187\.272\.635-3:\n– requerimento de concessão: DER em 10\/01\/2015, com decisão administrativa em 01\/06\/2015;/);
  assert.match(minuta, /Requerimento NB 193\.117\.540-0:/);
  assert.equal(dispositivo,
    "NB 187.272.635-3 (DER 10/01/2015): declaro a prescrição das parcelas vencidas antes de 01/10/2017.\n" +
    "NB 193.117.540-0 (DER 01/08/2017): não há prescrição a declarar.");
});

test("requerimento sem revisão, ao lado de outro com revisão, usa o quinquênio simples", () => {
  const { res, minuta } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [
      req("10/01/2015", "01/06/2015", [rev("01/01/2018", "01/06/2019")], { nb: "1111111111" }),
      req("01/08/2017", "01/10/2018", [], { nb: "2222222222" }),
    ],
  });
  assert.equal(C.fmt(res.requerimentos[1].marco), "01/03/2019");
  assert.equal(res.requerimentos[1].motivo, "prescricao");
  assert.match(minuta, /– pedido de revisão: não houve;/);
});

test("revisão pendente no ajuizamento: suspensão até o ajuizamento", () => {
  // como TRF4, AC 5001080-69.2019.4.04.7122: protocolo 22/12/2018, ajuizamento 12/02/2019
  const { res, minuta } = rodar({
    ajuizamento: "12/02/2019",
    requerimentos: [req("06/08/2001", "01/12/2001", [rev("22/12/2018", "", true)])],
  });
  const r = res.requerimentos[0];
  assert.equal(C.fmt(r.marco), "22/12/2013");
  assert.match(minuta, /de 22\/12\/2018 até o ajuizamento, sem decisão \(52 dias de suspensão\)/);
});

test("requerimento pendente no ajuizamento: sem prescrição", () => {
  const { res, minuta } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [
      req("10/01/2015", "01/06/2015", [rev("01/01/2018", "01/06/2019")], { nb: "1111111111" }),
      req("01/08/2017", "", [], { nb: "2222222222", pendente: true }),
    ],
  });
  assert.equal(res.requerimentos[1].motivo, "pendente");
  assert.match(minuta, /, sem decisão administrativa até o ajuizamento;\n– resultado: não há parcelas prescritas, pois o requerimento estava pendente de decisão no ajuizamento\./);
});

test("DER posterior ao marco", () => {
  const { res } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("01/05/2019", "01/06/2019", [rev("01/07/2019", "01/08/2019")])],
  });
  assert.equal(res.requerimentos[0].motivo, "der_posterior");
});

test("validação: NB só é exigido com mais de um requerimento", () => {
  const um = C.validar({ ajuizamento: "01/03/2024", requerimentos: [req("10/01/2017", "01/06/2017", [rev("01/01/2018", "01/06/2019")])] }, HOJE);
  assert.equal(um.ok, true);
  const dois = C.validar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2017", "01/06/2017", [rev("01/01/2018", "01/06/2019")]), req("10/01/2019", "01/06/2019")],
  }, HOJE);
  assert.equal(dois.erros["r0.nb"], "Informe o NB.");
  assert.equal(dois.erros["r1.nb"], "Informe o NB.");
});

test("validação: NB repetido e incompleto", () => {
  const v = C.validar({
    ajuizamento: "01/03/2024",
    requerimentos: [
      req("10/01/2017", "01/06/2017", [rev("01/01/2018", "01/06/2019")], { nb: "123.456.789-0" }),
      req("10/01/2019", "01/06/2019", [], { nb: "1234567890" }),
      req("10/01/2020", "01/06/2020", [], { nb: "12345" }),
    ],
  }, HOJE);
  assert.equal(v.erros["r0.nb"], "NB repetido.");
  assert.equal(v.erros["r1.nb"], "NB repetido.");
  assert.equal(v.erros["r2.nb"], "NB incompleto (10 dígitos).");
});

test("validação: exige ao menos um pedido de revisão", () => {
  const v = C.validar({ ajuizamento: "01/03/2024", requerimentos: [req("10/01/2017", "01/06/2017")] }, HOJE);
  assert.match(v.erros.geral, /ao menos um pedido de revisão/);
});

test("validação: datas fora de ordem", () => {
  const v = C.validar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/05/2024", "01/04/2024", [rev("01/03/2024", "02/03/2024")])],
  }, HOJE);
  assert.equal(v.erros["r0.der"], "Posterior ao ajuizamento.");
  assert.equal(v.erros["r0.decisao"], "Anterior à DER.");
  assert.match(v.erros["r0.v0.decisao"], /Posterior ao ajuizamento/);
});

test("validação: revisão anterior à decisão do requerimento e segunda revisão antes da decisão da primeira", () => {
  const v = C.validar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2017", "01/06/2017", [rev("01/05/2017", "01/06/2018"), rev("01/01/2018", "01/02/2019")])],
  }, HOJE);
  assert.equal(v.erros["r0.v0.protocolo"], "Anterior à decisão do requerimento.");
  assert.equal(v.erros["r0.v1.protocolo"], "Anterior à decisão do pedido de revisão anterior.");
});

test("validação: segunda revisão com a primeira ainda pendente", () => {
  const v = C.validar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2017", "01/06/2017", [rev("01/01/2018", "", true), rev("01/01/2019", "01/02/2019")])],
  }, HOJE);
  assert.match(v.erros["r0.v1.protocolo"], /sem decisão/);
});

test("validação: data futura, incompleta e inválida", () => {
  const v = C.validar({
    ajuizamento: "01/01/2027",
    requerimentos: [req("10/01/20", "31/02/2017", [rev("01/01/2018", "01/06/2019")])],
  }, HOJE);
  assert.equal(v.erros.ajuizamento, "Data futura.");
  assert.equal(v.erros["r0.der"], "Data incompleta.");
  assert.equal(v.erros["r0.decisao"], "Data inválida.");
});

test("máscaras", () => {
  assert.equal(C.mascaraNB("1872726353"), "187.272.635-3");
  assert.equal(C.mascaraNB("18727"), "187.27");
  assert.equal(C.mascaraData("01032024"), "01/03/2024");
});

test("decisão na data exata do marco: sem prescrição, com redação exata", () => {
  const { res, minuta } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2017", "01/10/2017", [rev("01/01/2018", "01/06/2019")])],
  });
  assert.equal(C.fmt(res.requerimentos[0].marco), "01/10/2017");
  assert.equal(res.requerimentos[0].motivo, "decisao_posterior");
  assert.match(minuta, /foi decidido na data do marco\./);
});

test("revisão que deixa de alcançar o marco depois do recuo é descrita como sem efeito", () => {
  // 2ª revisão recua o marco para 31/08/2018; a 1ª terminou em 01/01/2018, antes dele.
  const { res, minuta } = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2016", "01/06/2016", [rev("01/07/2017", "01/01/2018"), rev("01/02/2020", "01/08/2020")])],
  });
  const r = res.requerimentos[0];
  assert.deepEqual(r.revisoes.map((v) => v.efetiva), [false, true]);
  assert.match(minuta, /1º pedido de revisão: de 01\/07\/2017 a 01\/01\/2018, encerrado antes do marco prescricional, sem efeito sobre ele;/);
  assert.match(minuta, /2º pedido de revisão: de 01\/02\/2020 a 01\/08\/2020 \(182 dias de suspensão\);/);
});

test("revisão sem dias de tramitação não gera '0 dias' nem frase falsa", () => {
  const a = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2017", "01/06/2017", [rev("01/03/2024", "", true)])],
  });
  assert.match(a.minuta, /– pedido de revisão: protocolado na data do ajuizamento, sem efeito sobre o marco;/);
  const b = rodar({
    ajuizamento: "01/03/2024",
    requerimentos: [req("10/01/2017", "01/06/2017", [rev("01/06/2019", "01/06/2019")])],
  });
  assert.match(b.minuta, /– pedido de revisão: protocolado e decidido em 01\/06\/2019, sem efeito sobre o marco;/);
  assert.doesNotMatch(a.minuta + b.minuta, /\b0 dias/);
});

test("confere com contagem independente, parcela a parcela, em casos aleatórios", () => {
  let seed = 987654;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const D0 = C.parseData("01/01/2012"), D1 = C.parseData("14/12/2026");
  for (let k = 0; k < 500; k++) {
    const aj = ri(D0, D1);
    const der = ri(aj - 5500, aj);
    const decisao = Math.min(aj, der + ri(0, 900));
    const revisoes = [];
    let cur = decisao;
    for (let j = 0; j < ri(0, 2); j++) {
      const p = Math.min(aj, cur + ri(0, 2200));
      const f = Math.min(aj, p + ri(0, 900));
      revisoes.push({ protocolo: p, decisao: f, pendente: false });
      cur = f;
    }
    const r = { nb: "", der, decisao, pendente: false, revisoes };
    const res = C.calcularRequerimento(r, aj);
    const ms = C.marcoSimples(aj);
    let primeiraPreservada = null;
    for (let t = der; t <= aj && primeiraPreservada == null; t++) {
      const s = Math.max(t, decisao);
      const susp = revisoes.reduce((acc, v) => acc + Math.max(0, Math.min(v.decisao, aj) - Math.max(v.protocolo, s)), 0);
      if (s + susp >= ms) primeiraPreservada = t;
    }
    const esperado = primeiraPreservada === der ? null : primeiraPreservada;
    assert.equal(res.prescricao ? res.marco : null, esperado, JSON.stringify({ aj, der, decisao, revisoes }));
  }
});
