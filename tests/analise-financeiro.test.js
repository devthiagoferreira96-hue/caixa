// Testes do painel Financeiro (modelo, filtros, medidas e saldo). Rode com: node tests/analise-financeiro.test.js
import { exemploComResina } from './dados/com-resina.js';
import {
  montarModeloFinanceiro, filtrarFin, filtroVazioFin, calcularFin, agruparFin, saldoEm, saldoPorConta, saldosDoPeriodo,
  porPrazo, abertosDoPrazo, faturasDoPeriodo, fluxoMensal, comparativoAnosFin, periodosFin, anoAnteriorFin,
} from '../src/lib/analise-financeiro.js';

let ok = 0; const falhas = [];
const t = (nome, obtido, esperado) => { const a = JSON.stringify(obtido), b = JSON.stringify(esperado); a === b ? ok++ : falhas.push(`${nome}: obtido ${a}, esperado ${b}`); };
const perto = (nome, a, b, tol = 0.01) => (Math.abs(a - b) <= tol ? ok++ : falhas.push(`${nome}: ${a} ≠ ${b}`));

// ---------- caso pequeno feito à mão (hoje = 15/03/2026)
const HOJE = '2026-03-15';
const mini = {
  contas: [{ id: 'c1', nome: 'Corrente', saldo_inicial: 1000 }, { id: 'c2', nome: 'Poupança', saldo_inicial: 500, no_saldo: false }],
  cartoes: [{ id: 'k1', nome: 'Nu', dia_fechamento: 3, dia_vencimento: 10 }],
  categorias: [{ id: 'mer', nome: 'Mercado', grupo: 'Casa' }, { id: 'tar', nome: 'Tarifas', grupo: 'Financeiro' }, { id: 'ven', nome: 'Venda', grupo: 'Fazenda' }],
  lancamentos: [
    { id: 'l1', tipo: 'saida', valor: 100, categoria_id: 'mer', conta_id: 'c1', vencimento: '2026-03-05', pago: true, data_pagamento: '2026-03-06' },
    { id: 'l2', tipo: 'saida', valor: 50, categoria_id: 'tar', conta_id: 'c1', vencimento: '2026-03-10', pago: false }, // atrasado
    { id: 'l3', tipo: 'entrada', valor: 1000, categoria_id: 'ven', conta_id: 'c1', vencimento: '2026-03-10', pago: true, resina_movimento_id: 'm1' },
    { id: 'l4', tipo: 'saida', valor: 300, conta_id: 'c1', vencimento: '2026-03-10', pago: true, fatura_cartao_id: 'k1', fatura_mes: '2026-03-01' },
    { id: 'l5', tipo: 'saida', valor: 200, conta_id: 'c1', vencimento: '2026-03-11', pago: true, transferencia: 'x', transferencia_conta_id: 'c2' },
    { id: 'l6', tipo: 'entrada', valor: 200, conta_id: 'c2', vencimento: '2026-03-11', pago: true, transferencia: 'x', transferencia_conta_id: 'c1' },
    { id: 'l7', tipo: 'entrada', valor: 80, categoria_id: 'ven', conta_id: 'c1', vencimento: '2026-04-20', pago: false },
    { id: 'l8', tipo: 'saida', valor: 40, categoria_id: 'mer', conta_id: 'c1', vencimento: '2026-03-25', pago: false },
  ],
  compras_cartao: [{ id: 'k', cartao_id: 'k1', categoria_id: 'mer', descricao: 'Geladeira' }],
  parcelas: [{ id: 'p1', compra_id: 'k', valor: 300, fatura_mes: '2026-03-01' }, { id: 'p2', compra_id: 'k', valor: 300, fatura_mes: '2026-04-01' }],
};
const m = montarModeloFinanceiro(mini, HOJE);
const marco = filtroVazioFin('2026-03-01', '2026-03-31');
const fm = filtrarFin(m, marco);
const r = calcularFin(fm);
t('fatura de abril (aberta) vira saída prevista', m.fatos.filter((l) => l.virtual).map((l) => [l.data, l.valor, l.situacao]), [['2026-04-10', 300, 'previsto']]);
t('fatura de março está paga', m.faturas.map((x) => [x.mes, x.estado]), [['2026-03', 'paga'], ['2026-04', 'aberta']]);
t('situações', ['l1', 'l2', 'l7'].map((id) => m.fatos.find((l) => l.id === id).situacao), ['realizado', 'atrasado', 'previsto']);
t('pago entra no dia do pagamento', m.fatos.find((l) => l.id === 'l1').data, '2026-03-06');
t('recebido', r.recebido, 1000);
t('pago (com o pagamento da fatura, sem transferência)', r.pago, 400);
t('fluxo de caixa', r.fluxo, 600);
t('a pagar', r.a_pagar, 90);
t('atrasado', r.atrasado, 50);
t('resultado com previstos', r.resultado_previsto, 510);
t('faturas', r.faturas, 300);
t('bancos e empréstimos', [r.fin_saidas, r.fin_entradas], [50, 0]);
t('vindo da Resina', r.resina_entradas, 1000);
t('movimentos (sem transferência)', r.lancamentos, 5);
t('por área', agruparFin(fm, 'area', ['pago', 'a_pagar']).map((g) => [g.chave, g.pago, g.a_pagar]).sort(),
  [['Cartões', 300, 0], ['Casa', 100, 90], ['Fazenda', 0, 0], ['Transferências', 0, 0]]);
t('só a Resina', calcularFin(filtrarFin(m, { ...marco, sistema: ['resina'] }), ['recebido', 'pago']), { recebido: 1000, pago: 0 });

// ---------- saldo
t('saldo hoje (só contas no saldo)', saldoEm(m, marco, HOJE), 1000 - 100 + 1000 - 300 - 200);
t('saldo antes do período', saldoEm(m, marco, '2026-02-28'), 1000);
t('saldo previsto fim de março', saldoEm(m, marco, '2026-03-31', { previsto: true }), 1400 - 50 - 40);
t('saldo previsto fim de abril (tira a fatura)', saldoEm(m, marco, '2026-04-30', { previsto: true }), 1310 + 80 - 300);
t('filtro de conta: poupança', saldoEm(m, { ...marco, conta_id: ['c2'] }, HOJE), 700);
t('com filtro de conta, a fatura sem conta fica fora do previsto', saldoEm(m, { ...marco, conta_id: ['c1'] }, '2026-04-30', { previsto: true }), 1310 + 80);
t('saldo por conta', saldoPorConta(m, marco, HOJE).map((c) => [c.conta_id, c.saldo]), [['c1', 1400], ['c2', 700]]);
const sp = saldosDoPeriodo(m, marco, fm);
t('saldos do período', [sp.inicial, sp.final], [1000, 1400]);
perto('fôlego (1 mês até hoje)', sp.folego, 1400 / 400);
t('fluxo mensal com saldo previsto', fluxoMensal(m, filtroVazioFin('2026-02-01', '2026-04-30'), filtrarFin(m, filtroVazioFin('2026-02-01', '2026-04-30'))).map((x) => [x.mes, x.recebido, x.pago, x.a_pagar, x.saldo]),
  [['2026-02', 0, 0, 0, 1000], ['2026-03', 1000, 400, 90, 1310], ['2026-04', 0, 0, 300, 1090]]);

// ---------- prazos e faturas
t('por prazo (tudo em aberto)', porPrazo(m, marco).map((p) => [p.id, p.a_pagar, p.a_receber]),
  [['atrasado', 50, 0], ['7', 0, 0], ['30', 340, 0], ['60', 0, 80], ['mais', 0, 0]]);
t('abertos do prazo 30', abertosDoPrazo(m, marco, '30').map((l) => l.id).sort(), ['fatura:k1:2026-04-01', 'l8']);
t('prazo respeita filtro de área', porPrazo(m, { ...marco, area: ['Casa'] })[2].a_pagar, 40);
t('faturas do período', faturasDoPeriodo(m, filtroVazioFin('2026-03-01', '2026-04-30')).map((x) => [x.mes, x.total, x.falta]), [['2026-03', 300, 0], ['2026-04', 300, 300]]);

// ---------- tempo
t('ano anterior', anoAnteriorFin({ de: '2028-02-29', ate: '2028-03-31' }), { de: '2027-02-28', ate: '2027-03-31' });
t('acumulado para no mês de hoje', comparativoAnosFin(m.fatos, 'pago', { hoje: HOJE })[0].valores.slice(0, 4), [0, 0, 400, null]);
t('próximos 3 meses', periodosFin('2026-11-20', m).find((p) => p.id === 'proximos-3m'), { id: 'proximos-3m', nome: 'Próximos 3 meses', de: '2026-11-01', ate: '2027-01-31' });

// ---------- dados de exemplo: o saldo bate com a regra do Início (saldo inicial + tudo o que foi pago)
const ex = exemploComResina();
const hojeEx = new Date().toISOString().slice(0, 10);
const mx = montarModeloFinanceiro(ex, '9999-12-31');
const todas = filtroVazioFin('0000-01-01', '9999-12-31');
for (const c of ex.contas) {
  const esperado = Number(c.saldo_inicial || 0) + ex.lancamentos.filter((l) => l.pago && l.conta_id === c.id).reduce((s, l) => s + (l.tipo === 'entrada' ? 1 : -1) * Number(l.valor), 0);
  perto(`saldo da conta ${c.nome}`, saldoEm(mx, { ...todas, conta_id: [c.id] }, '9999-12-31'), esperado);
}
const rx = calcularFin(filtrarFin(montarModeloFinanceiro(ex, hojeEx), todas));
t('exemplo sem número quebrado', Object.values(rx).every((v) => v == null || Number.isFinite(v)), true);
const pagoEx = ex.lancamentos.filter((l) => l.pago && l.tipo === 'saida' && !l.transferencia).reduce((s, l) => s + Number(l.valor), 0);
perto('pago no exemplo = saídas pagas sem transferência', rx.pago, pagoEx);

console.log(`${ok} testes ok${falhas.length ? `, ${falhas.length} falharam:\n` + falhas.join('\n') : ''}`);
if (falhas.length) process.exit(1);
