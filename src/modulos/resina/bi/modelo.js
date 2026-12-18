// =====================================================================
// Painel de análise (estilo Power BI) — 1) TRATAMENTO e MODELAGEM dos dados.
//
// Pega as tabelas do sistema e monta um "modelo estrela":
//   - Fato de produção: uma linha por produtor em cada carga (o menor grão que existe).
//   - Fato de insumos: uma linha por produto entregue a um produtor.
//   - Dimensões: data (dia, mês, ano, safra), produtor, fazenda, conta, motorista, caminhão, destino.
// Sem tela e sem banco: fácil de testar (tests/bi.test.js).
// =====================================================================
import { calcularCarga, totalDoInsumo, parteDoProdutor } from '../calculos.js';

/** Safra: agosto a julho. "2025-03-10" → "2024/2025" */
export function safraDe(data) {
  const a = Number(data.slice(0, 4));
  return Number(data.slice(5, 7)) >= 8 ? `${a}/${a + 1}` : `${a - 1}/${a}`;
}
/** Posição do mês dentro da safra: agosto = 0 … julho = 11 */
export const mesDaSafra = (data) => (Number(data.slice(5, 7)) + 4) % 12;
/** Primeiro e último dia de uma safra "2024/2025" */
export const limitesDaSafra = (safra) => {
  const a = Number(safra.slice(0, 4));
  return { de: `${a}-08-01`, ate: `${a + 1}-07-31` };
};

/**
 * Monta o modelo a partir das tabelas (as mesmas do backup).
 * Linhas com dados quebrados (carga sem data, produtor inexistente) ficam de fora sem travar.
 */
export function montarModelo(t) {
  const itensPorCarga = new Map();
  for (const i of t.resina_carga_itens || []) {
    if (!itensPorCarga.has(i.carga_id)) itensPorCarga.set(i.carga_id, []);
    itensPorCarga.get(i.carga_id).push(i);
  }

  const producao = [];
  const cargas = [];
  for (const c of t.resina_cargas || []) {
    if (typeof c.data !== 'string' || c.data.length < 10) continue;
    const itens = itensPorCarga.get(c.id) || [];
    const r = calcularCarga(c, itens);
    const dims = {
      carga_id: c.id, data: c.data, mes: c.data.slice(0, 7), ano: c.data.slice(0, 4), safra: safraDe(c.data), mes_safra: mesDaSafra(c.data),
      fazenda_id: c.fazenda_id || null, titular_id: c.titular_id || null, motorista_id: c.motorista_id || null,
      caminhao_id: c.caminhao_id || null, destino: (c.destino || '').trim() || null,
    };
    cargas.push({ ...dims, numero: c.numero, peso: r.peso, dif_kg: r.diferenca?.kg ?? null, dif_valor: r.diferenca ? Math.sign(r.diferenca.kg) * r.diferenca.valor : null, avisos: r.avisos.length });
    r.itens.forEach((l, n) => {
      producao.push({
        ...dims, produtor_id: l.produtor_id, pct_arr: itens[n].arrendamento || 0,
        tbs: l.tbs || 0, kg: l.kg || 0, valor: l.valor || 0, arrendamento: l.arrendamento || 0, parte: l.produtor || 0,
      });
    });
  }

  const insumos = [];
  for (const i of t.resina_insumos || []) {
    if (typeof i.data !== 'string' || i.data.length < 10) continue;
    const total = totalDoInsumo(i);
    const cobrado = parteDoProdutor(i);
    insumos.push({
      data: i.data, mes: i.data.slice(0, 7), ano: i.data.slice(0, 4), safra: safraDe(i.data), mes_safra: mesDaSafra(i.data),
      produtor_id: i.produtor_id, produto_id: i.produto_id, titular_id: i.titular_id || null,
      quantidade: i.quantidade || 0, total, cobrado, proprietaria: Math.round((total - cobrado) * 100) / 100,
    });
  }

  const datas = [...producao.map((l) => l.data), ...insumos.map((l) => l.data)].sort();
  return {
    producao, cargas, insumos,
    primeiraData: datas[0] || null, ultimaData: datas[datas.length - 1] || null,
    safras: [...new Set(producao.map((l) => l.safra))].sort(),
  };
}
