// Testes do painel de análise (modelo, filtros e medidas). Rode com: node tests/bi.test.js
import { exemploComResina } from './dados/com-resina.js';
import { montarModelo, safraDe, mesDaSafra } from '../src/modulos/resina/bi/modelo.js';
import { filtrar, filtroVazio, calcular, agrupar, mesesEntre, serieMensal, comparativoSafras, mesmoPeriodoAnoAnterior, variacao, periodosRapidos } from '../src/modulos/resina/bi/medidas.js';
import { resumoDasCargas, comparativoInsumos } from '../src/modulos/resina/calculos.js';

let ok = 0; const falhas = [];
const t = (nome, obtido, esperado) => { const a = JSON.stringify(obtido), b = JSON.stringify(esperado); a === b ? ok++ : falhas.push(`${nome}: obtido ${a}, esperado ${b}`); };
const perto = (nome, a, b, tol = 0.02) => (Math.abs(a - b) <= tol ? ok++ : falhas.push(`${nome}: ${a} ≠ ${b}`));

// ---------- datas e safras
t('safra março', safraDe('2025-03-10'), '2024/2025');
t('safra agosto', safraDe('2025-08-01'), '2025/2026');
t('mês da safra agosto', mesDaSafra('2025-08-15'), 0);
t('mês da safra julho', mesDaSafra('2026-07-15'), 11);
t('meses entre', mesesEntre('2025-11-20', '2026-02-03'), ['2025-11', '2025-12', '2026-01', '2026-02']);
t('ano anterior bissexto', mesmoPeriodoAnoAnterior({ de: '2028-02-29', ate: '2028-03-31' }), { de: '2027-02-28', ate: '2027-03-31' });
t('variação', variacao(110, 100), 10);
t('variação sem base', variacao(5, 0), null);

// ---------- modelo com um caso pequeno feito à mão
const mini = {
  resina_cargas: [
    { id: 'c1', data: '2025-09-10', numero: 1, preco_kg: 7, peso_chegada: 1000, peso_base: 'chegada', fazenda_id: 'f1', titular_id: 't1' },
    { id: 'c2', data: '2026-01-05', numero: 1, preco_kg: 8, peso_chegada: 600, peso_base: 'chegada', fazenda_id: 'f2', titular_id: 't1' },
  ],
  resina_carga_itens: [
    { id: 'i1', carga_id: 'c1', produtor_id: 'p1', tbs: 3, arrendamento: 40 },
    { id: 'i2', carga_id: 'c1', produtor_id: 'p2', tbs: 2, arrendamento: 30 },
    { id: 'i3', carga_id: 'c2', produtor_id: 'p1', tbs: 3, arrendamento: 40 },
  ],
  resina_insumos: [
    { id: 'n1', data: '2025-09-02', produtor_id: 'p1', produto_id: 'x', quantidade: 10, valor_unitario: 10, valor_total: 100, pct_produtor: 50, titular_id: 't1' },
  ],
};
const m = montarModelo(mini);
t('linhas de produção', m.producao.length, 3);
t('kg dividido pelos Tbs', m.producao.map((l) => l.kg), [600, 400, 600]);
const tudo = calcular(filtrar(m, filtroVazio('2000-01-01', '2100-01-01')));
t('total kg', tudo.kg, 1600);
t('cargas distintas', tudo.cargas, 2);
t('valor', tudo.valor, 1000 * 7 + 600 * 8);
t('arrendamento', tudo.arrendamento, 600 * 7 * 0.4 + 400 * 7 * 0.3 + 600 * 8 * 0.4);
perto('preço médio ponderado', tudo.preco_medio, 11800 / 1600);
t('insumos pagos pela proprietária', tudo.insumos_proprietaria, 50);
t('resultado', tudo.resultado, tudo.arrendamento - 50);
t('kg por tambor', tudo.kg_tb, 200);

const soP1 = calcular(filtrar(m, { ...filtroVazio('2000-01-01', '2100-01-01'), produtor_id: ['p1'] }));
t('filtro produtor kg', soP1.kg, 1200);
t('filtro produtor insumos', soP1.insumos, 100);
const soF2 = filtrar(m, { ...filtroVazio('2000-01-01', '2100-01-01'), fazenda_id: ['f2'] });
t('filtro fazenda', calcular(soF2).kg, 600);
t('insumos não têm fazenda: avisa', soF2.insumosParciais, true);
const soSet = calcular(filtrar(m, filtroVazio('2025-09-01', '2025-09-30')));
t('filtro período', soSet.kg, 1000);

const porProd = agrupar(filtrar(m, filtroVazio('2000-01-01', '2100-01-01')), 'produtor_id', ['kg', 'insumos']);
t('agrupar por produtor', porProd.map((g) => [g.chave, g.kg, g.insumos]).sort(), [['p1', 1200, 100], ['p2', 400, 0]]);
t('agrupar por fazenda (insumos não entram)', agrupar(filtrar(m, filtroVazio('2000-01-01', '2100-01-01')), 'fazenda_id', ['kg']).map((g) => g.chave).sort(), ['f1', 'f2']);

const serie = serieMensal(filtrar(m, filtroVazio('2025-09-01', '2026-01-31')), '2025-09-01', '2026-01-31', 'kg');
t('série com meses vazios', serie.map((s) => s.valor), [1000, 0, 0, 0, 600]);
const comp = comparativoSafras(filtrar(m, filtroVazio('2000-01-01', '2100-01-01'), { semData: true }), 'kg', { acumulado: true, hoje: '2026-02-10' });
t('safras', comp.map((s) => s.safra), ['2025/2026']);
t('acumulado para no mês de hoje', comp[0].valores, [0, 1000, 1000, 1000, 1000, 1600, 1600, null, null, null, null, null]);

// ---------- os dados de exemplo batem com as contas que o sistema já usava
const ex = exemploComResina();
const me = montarModelo(ex);
t('exemplo tem 3 safras', me.safras.length >= 3, true);
const itensPorCarga = new Map(ex.resina_cargas.map((c) => [c.id, ex.resina_carga_itens.filter((i) => i.carga_id === c.id)]));
const antigo = resumoDasCargas(ex.resina_cargas, itensPorCarga);
const novo = calcular(filtrar(me, filtroVazio('0000-01-01', '9999-12-31')));
perto('kg igual ao resumo antigo', novo.kg, antigo.total.kg, 0.5);
perto('valor igual ao resumo antigo', novo.valor, antigo.total.valor, 0.05);
perto('arrendamento igual ao resumo antigo', novo.arrendamento, antigo.total.arrendamento, 0.05);
t('cargas iguais', novo.cargas, antigo.total.cargas);
const compAntigo = comparativoInsumos(antigo.produtores, ex.resina_insumos);
perto('insumos iguais ao comparativo antigo', novo.insumos, compAntigo.total.gasto, 0.05);
const presets = periodosRapidos('2026-12-15', me);
t('preset safra', presets[0], { id: 'safra', nome: 'Safra 2026/2027', de: '2026-08-01', ate: '2027-07-31' });

console.log(`${ok} testes ok${falhas.length ? `, ${falhas.length} falharam:\n` + falhas.join('\n') : ''}`);
if (falhas.length) process.exit(1);
