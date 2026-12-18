// Testes da análise do Caixa (modelo, filtros e medidas). Rode com: node tests/analise-caixa.test.js
import { dadosIniciais } from '../src/lib/exemplo.js';
import { saidasReais, entradas, somar, mesDeReferencia } from '../src/lib/calculos.js';
import {
  montarModeloCaixa, filtrarCaixa, filtroVazioCaixa, calcularCaixa, agruparCaixa, serieMensalCaixa,
  comparativoAnos, anoAnteriorCaixa, periodosCaixa, mesesEntreCaixa,
} from '../src/lib/analise-caixa.js';

let ok = 0; const falhas = [];
const t = (nome, obtido, esperado) => { const a = JSON.stringify(obtido), b = JSON.stringify(esperado); a === b ? ok++ : falhas.push(`${nome}: obtido ${a}, esperado ${b}`); };
const perto = (nome, a, b, tol = 0.01) => (Math.abs(a - b) <= tol ? ok++ : falhas.push(`${nome}: ${a} ≠ ${b}`));

// ---------- caso pequeno feito à mão
const mini = {
  categorias: [{ id: 'mer', nome: 'Mercado', grupo: 'Casa' }, { id: 'rac', nome: 'Ração', grupo: 'Fazenda' }, { id: 'ven', nome: 'Venda', grupo: 'Fazenda' }],
  lancamentos: [
    { id: 'l1', tipo: 'saida', valor: 100, categoria_id: 'mer', conta_id: 'c1', vencimento: '2026-03-05', pago: true, data_pagamento: '2026-03-06' },
    { id: 'l2', tipo: 'saida', valor: 50, categoria_id: 'rac', conta_id: 'c1', vencimento: '2026-03-20', pago: false, competencia: '2026-02-01' },
    { id: 'l3', tipo: 'entrada', valor: 1000, categoria_id: 'ven', conta_id: 'c1', vencimento: '2026-03-10', pago: true },
    { id: 'l4', tipo: 'saida', valor: 300, conta_id: 'c1', vencimento: '2026-03-10', pago: true, fatura_cartao_id: 'k1' }, // pagamento de fatura: fora
    { id: 'l5', tipo: 'saida', valor: 200, conta_id: 'c1', vencimento: '2026-03-11', pago: true, transferencia: 'x' }, // transferência: fora
    { id: 'l6', tipo: 'entrada', valor: 200, conta_id: 'c2', vencimento: '2026-03-11', pago: true, transferencia: 'x' },
  ],
  compras_cartao: [{ id: 'k', cartao_id: 'k1', categoria_id: 'mer', descricao: 'Geladeira' }, { id: 'e', cartao_id: 'k1', categoria_id: 'mer', descricao: 'Reembolso', tipo: 'estorno' }],
  parcelas: [
    { id: 'p1', compra_id: 'k', valor: 300, fatura_mes: '2026-03-01' }, { id: 'p2', compra_id: 'k', valor: 300, fatura_mes: '2026-04-01' },
    { id: 'p3', compra_id: 'e', valor: -40, fatura_mes: '2026-03-01' },
  ],
};
const m = montarModeloCaixa(mini);
t('fatura e transferência ficam fora', m.fatos.length, 3 + 3);
const mar = calcularCaixa(filtrarCaixa(m, filtroVazioCaixa('2026-03-01', '2026-03-31')));
t('gastos de março (caixa + cartão − reembolso)', mar.gastos, 100 + 50 + 300 - 40);
t('entradas de março', mar.entradas, 1000);
t('resultado', mar.resultado, 1000 - 410);
perto('sobra %', mar.margem, (590 / 1000) * 100);
t('gasto no cartão', mar.cartao, 260);
t('a pagar (só caixa em aberto)', mar.a_pagar, 50);
t('lançamentos', mar.lancamentos, 4);
const soFazenda = calcularCaixa(filtrarCaixa(m, { ...filtroVazioCaixa('2026-01-01', '2026-12-31'), area: ['Fazenda'] }));
t('área Fazenda', [soFazenda.gastos, soFazenda.entradas], [50, 1000]);
const soCartao = calcularCaixa(filtrarCaixa(m, { ...filtroVazioCaixa('2026-01-01', '2026-12-31'), origem: ['cartao'] }));
t('só cartão no ano', soCartao.gastos, 560);
t('por categoria', agruparCaixa(m.fatos, 'categoria_id', ['gastos']).map((g) => [g.chave, g.gastos]).sort(), [['mer', 660], ['rac', 50], ['ven', 0]]);
t('competência joga para fevereiro', calcularCaixa(filtrarCaixa(montarModeloCaixa(mini, 'competencia'), filtroVazioCaixa('2026-02-01', '2026-02-28'))).gastos, 50);
t('pagamento: aberto fica fora', calcularCaixa(filtrarCaixa(montarModeloCaixa(mini, 'pagamento'), filtroVazioCaixa('2026-03-01', '2026-03-31'))).gastos, 100 + 260);
t('série mensal', serieMensalCaixa(m.fatos, '2026-02-01', '2026-04-30', ['gastos']).map((s) => s.gastos), [0, 410, 300]);
t('meses entre', mesesEntreCaixa('2025-12-10', '2026-02-01'), ['2025-12', '2026-01', '2026-02']);
t('ano anterior', anoAnteriorCaixa({ de: '2028-02-29', ate: '2028-03-31' }), { de: '2027-02-28', ate: '2027-03-31' });
const anos = comparativoAnos(m.fatos, 'gastos', { acumulado: true, hoje: '2026-04-15' });
t('acumulado do ano para no mês de hoje', anos[0].valores, [0, 0, 410, 710, null, null, null, null, null, null, null, null]);
t('preset mês passado em janeiro', periodosCaixa('2027-01-10', m)[1], { id: 'mes-anterior', nome: 'Mês passado', de: '2026-12-01', ate: '2026-12-31' });

// ---------- bate com o Relatório nos dados de exemplo, mês a mês e nas 3 bases
const ex = dadosIniciais({ comExemplo: true });
const compras = new Map(ex.compras_cartao.map((c) => [c.id, c]));
const parcelas = ex.parcelas.map((p) => ({ ...p, valor: Number(p.valor), compra: compras.get(p.compra_id) }));
const meses = [...new Set(ex.lancamentos.map((l) => l.vencimento.slice(0, 7)))].sort();
for (const base of ['vencimento', 'competencia', 'pagamento']) {
  const mb = montarModeloCaixa(ex, base);
  for (const mes of meses) {
    const ls = ex.lancamentos.filter((l) => mesDeReferencia(l, base) === mes);
    const ps = parcelas.filter((p) => p.fatura_mes.slice(0, 7) === mes);
    const r = calcularCaixa(filtrarCaixa(mb, filtroVazioCaixa(`${mes}-01`, `${mes}-31`)));
    perto(`${base} ${mes} gastos`, r.gastos, somar(saidasReais(ls)) + somar(ps));
    perto(`${base} ${mes} entradas`, r.entradas, somar(entradas(ls)));
  }
}

console.log(`${ok} testes ok${falhas.length ? `, ${falhas.length} falharam:\n` + falhas.join('\n') : ''}`);
if (falhas.length) process.exit(1);
