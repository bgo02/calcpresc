# Calculadora de Prescrição Previdenciária

Página estática (sem build e sem dependências) para os casos com pedido administrativo de revisão.

- `index.html` — tela.
- `calc.js` — motor de cálculo, validação e textos (minuta e dispositivo).
- `test/calc.test.js` — testes: `node --test`.

Critérios: marco de cinco anos antes do ajuizamento (29/02 → 01/03, art. 132, §3º, CC); cada pedido de revisão suspende a prescrição só das parcelas do requerimento a que se refere e, se alcança o quinquênio, recua o marco pelos dias de tramitação; há prescrição quando a decisão do requerimento é anterior ao marco. A data da decisão administrativa é tomada como data da ciência.
