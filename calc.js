/*
 * Calculadora de prescrição previdenciária — motor de cálculo.
 *
 * Funções puras, sem dependência da página, para que possam ser testadas
 * no Node (node --test) e usadas no navegador (window.CalcPresc).
 *
 * Critérios:
 * - Datas representadas como número de dias desde 01/01/1970 (UTC), o que
 *   elimina qualquer efeito de fuso horário ou horário de verão.
 * - Marco simples: mesmo dia, cinco anos antes do ajuizamento. Faltando o dia
 *   correspondente (29/02), usa-se o dia imediato, 01/03 (art. 132, §3º, CC).
 * - Requerimento de concessão: as parcelas vencidas durante a tramitação só
 *   passam a prescrever após a decisão administrativa (art. 4º do Decreto
 *   20.910/32; Súmula 74/TNU). Pendente no ajuizamento: não há prescrição.
 * - Pedido de revisão: suspende a prescrição das parcelas do requerimento a
 *   que se refere (modelo B). Se a tramitação alcança o marco, este recua pelo
 *   número de dias da tramitação; revisões mais antigas são verificadas contra
 *   o marco já recuado. Pendente no ajuizamento: tramitação até o ajuizamento.
 * - Há prescrição quando a decisão do requerimento é anterior ao marco assim
 *   apurado; prescrevem as parcelas vencidas antes do marco.
 * - A data da decisão administrativa é tomada como data da ciência.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CalcPresc = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MS_DIA = 86400000;
  const MAX_REQUERIMENTOS = 5;
  const MAX_REVISOES = 2; // por requerimento

  // ── Datas ────────────────────────────────────────────────────

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  /** "dd/mm/aaaa" → número do dia, ou null se inválida. */
  function parseData(texto) {
    const m = String(texto || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    const d = Number(m[1]), mes = Number(m[2]), a = Number(m[3]);
    if (a < 1900 || a > 2999) return null;
    const dt = new Date(Date.UTC(a, mes - 1, d));
    if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== d) return null;
    return dt.getTime() / MS_DIA;
  }

  function fmt(dia) {
    const dt = new Date(dia * MS_DIA);
    return pad(dt.getUTCDate()) + "/" + pad(dt.getUTCMonth() + 1) + "/" + dt.getUTCFullYear();
  }

  function hojeLocal() {
    const n = new Date();
    return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / MS_DIA;
  }

  /** Cinco anos antes; 29/02 sem correspondente vira 01/03 (art. 132, §3º, CC). */
  function marcoSimples(ajuizamento) {
    const dt = new Date(ajuizamento * MS_DIA);
    return Date.UTC(dt.getUTCFullYear() - 5, dt.getUTCMonth(), dt.getUTCDate()) / MS_DIA;
  }

  function digitos(v) {
    return String(v || "").replace(/\D/g, "");
  }

  function mascaraData(v) {
    const d = digitos(v).slice(0, 8);
    if (d.length <= 2) return d;
    if (d.length <= 4) return d.slice(0, 2) + "/" + d.slice(2);
    return d.slice(0, 2) + "/" + d.slice(2, 4) + "/" + d.slice(4);
  }

  /** NB no formato 000.000.000-0. */
  function mascaraNB(v) {
    const d = digitos(v).slice(0, 10);
    let s = d.slice(0, 3);
    if (d.length > 3) s += "." + d.slice(3, 6);
    if (d.length > 6) s += "." + d.slice(6, 9);
    if (d.length > 9) s += "-" + d.slice(9);
    return s;
  }

  function dias(n) {
    return n.toLocaleString("pt-BR") + (n === 1 ? " dia" : " dias");
  }

  // ── Validação ────────────────────────────────────────────────
  //
  // Entrada (como digitada na tela):
  // {
  //   ajuizamento: "dd/mm/aaaa",
  //   requerimentos: [{
  //     nb, der, decisao, pendente,
  //     revisoes: [{ protocolo, decisao, pendente }]
  //   }]
  // }
  // Saída: { ok, erros: { chave: mensagem }, dados }
  // Chaves: "ajuizamento", "geral", "r0.nb", "r0.der", "r0.decisao",
  //         "r0.v1.protocolo", "r0.v1.decisao".

  function validar(entrada, hoje) {
    const h = hoje == null ? hojeLocal() : hoje;
    const erros = {};
    const multi = entrada.requerimentos.length > 1;

    function data(chave, texto, obrigatoria) {
      const t = String(texto || "").trim();
      if (!t) {
        if (obrigatoria) erros[chave] = "Informe a data.";
        return null;
      }
      if (digitos(t).length < 8) { erros[chave] = "Data incompleta."; return null; }
      const d = parseData(t);
      if (d == null) { erros[chave] = "Data inválida."; return null; }
      if (d > h) { erros[chave] = "Data futura."; return null; }
      return d;
    }

    const aj = data("ajuizamento", entrada.ajuizamento, true);
    const posteriorAoAjuizamento = "Posterior ao ajuizamento. Se a decisão veio depois, marque “sem decisão até o ajuizamento”.";

    const dados = { ajuizamento: aj, requerimentos: [] };
    const nbs = new Map();
    const ders = new Map();
    let revisoesValidas = 0;

    entrada.requerimentos.forEach((req, i) => {
      const k = "r" + i;
      const r = { nb: multi ? mascaraNB(req.nb) : "", der: null, decisao: null, pendente: !!req.pendente, revisoes: [] };

      if (multi) {
        const nb = digitos(req.nb);
        if (!nb) erros[k + ".nb"] = "Informe o NB.";
        else if (nb.length !== 10) erros[k + ".nb"] = "NB incompleto (10 dígitos).";
        else if (nbs.has(nb)) {
          erros[k + ".nb"] = "NB repetido.";
          erros["r" + nbs.get(nb) + ".nb"] = "NB repetido.";
        } else nbs.set(nb, i);
      }

      r.der = data(k + ".der", req.der, true);
      if (r.der != null && aj != null && r.der > aj) erros[k + ".der"] = "Posterior ao ajuizamento.";
      if (r.der != null) {
        if (ders.has(r.der)) {
          erros[k + ".der"] = "DER repetida.";
          erros["r" + ders.get(r.der) + ".der"] = "DER repetida.";
        } else ders.set(r.der, i);
      }

      if (!r.pendente) {
        r.decisao = data(k + ".decisao", req.decisao, true);
        if (r.decisao != null && r.der != null && r.decisao < r.der) erros[k + ".decisao"] = "Anterior à DER.";
        else if (r.decisao != null && aj != null && r.decisao > aj) erros[k + ".decisao"] = posteriorAoAjuizamento;
      }

      // Revisões só existem para requerimento decidido.
      const revs = r.pendente ? [] : (req.revisoes || []);
      revs.forEach((rev, j) => {
        const kv = k + ".v" + j;
        const v = { protocolo: null, decisao: null, pendente: !!rev.pendente };
        v.protocolo = data(kv + ".protocolo", rev.protocolo, true);
        if (v.protocolo != null) {
          if (r.decisao != null && v.protocolo < r.decisao) erros[kv + ".protocolo"] = "Anterior à decisão do requerimento.";
          else if (aj != null && v.protocolo > aj) erros[kv + ".protocolo"] = "Posterior ao ajuizamento.";
          else if (j > 0) {
            const ant = r.revisoes[j - 1];
            if (ant.pendente) erros[kv + ".protocolo"] = "O pedido anterior está sem decisão; informe a decisão dele ou remova este.";
            else if (ant.decisao != null && v.protocolo < ant.decisao) erros[kv + ".protocolo"] = "Anterior à decisão do pedido de revisão anterior.";
          }
        }
        if (!v.pendente) {
          v.decisao = data(kv + ".decisao", rev.decisao, true);
          if (v.decisao != null && v.protocolo != null && v.decisao < v.protocolo) erros[kv + ".decisao"] = "Anterior ao protocolo.";
          else if (v.decisao != null && aj != null && v.decisao > aj) erros[kv + ".decisao"] = posteriorAoAjuizamento;
        }
        r.revisoes.push(v);
        revisoesValidas++;
      });

      dados.requerimentos.push(r);
    });

    if (revisoesValidas === 0) {
      erros.geral = "Informe ao menos um pedido de revisão. Sem revisão, basta contar cinco anos para trás a partir do ajuizamento.";
    }

    return { ok: Object.keys(erros).length === 0, erros, dados };
  }

  // ── Cálculo ──────────────────────────────────────────────────

  /**
   * Calcula um requerimento com as suas próprias revisões.
   * motivo: "prescricao" | "decisao_posterior" | "der_posterior" | "pendente"
   */
  function calcularRequerimento(req, aj) {
    const ms = marcoSimples(aj);
    const revisoes = req.revisoes.map((v, j) => {
      const fim = v.pendente ? aj : v.decisao;
      return { ordem: j, protocolo: v.protocolo, decisao: v.decisao, pendente: v.pendente, fim, dias: fim - v.protocolo, efetiva: false };
    });

    let marco = ms;
    if (!req.pendente) {
      const porFim = revisoes.slice().sort((a, b) => b.fim - a.fim);
      for (const v of porFim) {
        if (v.fim < marco) break; // as demais terminaram ainda antes
        if (v.dias > 0) {
          marco -= v.dias;
          v.efetiva = true;
        }
      }
    }

    let motivo;
    if (req.pendente) motivo = "pendente";
    else if (req.der >= marco) motivo = "der_posterior";
    else if (req.decisao >= marco) motivo = "decisao_posterior";
    else motivo = "prescricao";

    return {
      nb: req.nb,
      der: req.der,
      decisao: req.decisao,
      pendente: req.pendente,
      revisoes,
      marcoSimples: ms,
      marco,
      suspensao: ms - marco,
      motivo,
      prescricao: motivo === "prescricao",
    };
  }

  function calcular(dados) {
    const aj = dados.ajuizamento;
    return {
      ajuizamento: aj,
      marcoSimples: marcoSimples(aj),
      multi: dados.requerimentos.length > 1,
      requerimentos: dados.requerimentos.map((r) => calcularRequerimento(r, aj)),
    };
  }

  // ── Texto ────────────────────────────────────────────────────

  /** Linhas esquemáticas de um requerimento (sem marcador). */
  function linhasRequerimento(r) {
    const L = [];
    L.push("requerimento de concessão: DER em " + fmt(r.der) +
      (r.pendente ? ", sem decisão administrativa até o ajuizamento" : ", com decisão administrativa em " + fmt(r.decisao)));

    if (!r.pendente) {
      if (r.revisoes.length === 0) {
        L.push("pedido de revisão: não houve");
      } else {
        r.revisoes.forEach((v, j) => {
          const rot = r.revisoes.length > 1 ? (j + 1) + "º pedido de revisão" : "pedido de revisão";
          let t;
          if (v.dias === 0) {
            t = v.pendente
              ? "protocolado na data do ajuizamento, sem efeito sobre o marco"
              : "protocolado e decidido em " + fmt(v.protocolo) + ", sem efeito sobre o marco";
          }
          else if (v.pendente) t = "de " + fmt(v.protocolo) + " até o ajuizamento, sem decisão (" + dias(v.dias) + " de suspensão)";
          else if (v.efetiva) t = "de " + fmt(v.protocolo) + " a " + fmt(v.decisao) + " (" + dias(v.dias) + " de suspensão)";
          else t = "de " + fmt(v.protocolo) + " a " + fmt(v.decisao) + ", encerrado antes do marco prescricional, sem efeito sobre ele";
          L.push(rot + ": " + t);
        });
      }
      L.push(r.suspensao > 0
        ? "marco prescricional: " + fmt(r.marcoSimples) + ", recuado em " + dias(r.suspensao) + " para " + fmt(r.marco)
        : "marco prescricional: " + fmt(r.marco));
    }

    const resultado = {
      prescricao: "prescritas as parcelas vencidas antes de " + fmt(r.marco),
      decisao_posterior: "não há parcelas prescritas, pois o requerimento foi decidido " +
        (r.decisao === r.marco ? "na data do marco" : "após o marco"),
      der_posterior: "não há parcelas prescritas, pois a DER " +
        (r.der === r.marco ? "coincide com o marco" : "é posterior ao marco"),
      pendente: "não há parcelas prescritas, pois o requerimento estava pendente de decisão no ajuizamento",
    }[r.motivo];
    L.push("resultado: " + resultado);
    return L;
  }

  function tituloRequerimento(r) {
    return "Requerimento NB " + r.nb;
  }

  /** Bloco em lista: itens com ";" e o último com ".". */
  function lista(linhas) {
    return linhas.map((l, i) => "– " + l + (i === linhas.length - 1 ? "." : ";")).join("\n");
  }

  const FUNDAMENTO =
    "O direito ao benefício previdenciário não se sujeita à prescrição do fundo de direito, ainda que tenha havido indeferimento administrativo (STF, ADI 6.096). A prescrição quinquenal (art. 1º do Decreto nº 20.910/32 e art. 103, parágrafo único, da Lei nº 8.213/91) alcança apenas as parcelas vencidas antes do quinquênio que precede o ajuizamento (Súmula 85 do STJ).\n\n" +
    "O prazo não corre enquanto a Administração examina o pedido do interessado (art. 4º do Decreto nº 20.910/32). Nos termos da Súmula 74 da TNU, “O prazo de prescrição fica suspenso pela formulação de requerimento administrativo e volta a correr pelo saldo remanescente após a ciência da decisão administrativa final”. Assim, as parcelas vencidas durante a tramitação do requerimento de concessão somente passam a prescrever após a decisão administrativa, e o pedido de revisão suspende a prescrição das parcelas do requerimento a que se refere: quando sua tramitação alcança o marco prescricional, este recua pelo número de dias da tramitação. Há prescrição, portanto, apenas quando a decisão do requerimento de concessão é anterior ao marco assim apurado.";

  function gerarMinuta(res) {
    const partes = [
      "Prejudicial de mérito: prescrição.",
      FUNDAMENTO,
      "Ajuizamento da ação: " + fmt(res.ajuizamento) + ". Quinquênio anterior ao ajuizamento: desde " + fmt(res.marcoSimples) + ".",
    ];
    if (res.multi) {
      res.requerimentos.forEach((r) => partes.push(tituloRequerimento(r) + ":\n" + lista(linhasRequerimento(r))));
    } else {
      partes.push(lista(linhasRequerimento(res.requerimentos[0])));
    }
    return partes.join("\n\n");
  }

  function gerarDispositivo(res) {
    const frase = (r) => r.prescricao
      ? "declaro a prescrição das parcelas vencidas antes de " + fmt(r.marco) + "."
      : null;
    if (!res.multi) {
      return frase(res.requerimentos[0]) || "Não há prescrição a declarar.";
    }
    return res.requerimentos.map((r) =>
      "NB " + r.nb + " (DER " + fmt(r.der) + "): " + (frase(r) || "não há prescrição a declarar.")
    ).join("\n");
  }

  return {
    MAX_REQUERIMENTOS,
    MAX_REVISOES,
    parseData,
    fmt,
    marcoSimples,
    mascaraData,
    mascaraNB,
    validar,
    calcular,
    calcularRequerimento,
    linhasRequerimento,
    tituloRequerimento,
    gerarMinuta,
    gerarDispositivo,
  };
});
