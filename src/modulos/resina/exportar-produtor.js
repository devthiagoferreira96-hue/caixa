// Extrato do produtor em PDF e Excel (botões da tela "Extrato do produtor"): o lado dele, para mandar a ele.
// Cargas = histórico da parte dele (paga direto a ele na nota). Insumos = só informação (a parte dele e se já devolveu).
import { Documento, COR, MARGEM, reais } from '../../lib/exportar-pdf.js';
import { montarXlsx, E, T, N, D } from '../../lib/exportar-excel.js';
import { dataCompleta } from '../../lib/format.js';
import { textoInsumoPadrao, nomeDeAba } from './exportar-conta.js';
import { codigoCarga } from './calculos.js';

const moeda = (v) => reais(v || 0).replace('R$ ', '');
const numero = (v, casas = 0) => (v || 0).toLocaleString('pt-BR', { maximumFractionDigits: casas });
const pct = (v) => `${numero(v, 2)}%`;

/** Situação da parte dele num insumo, em palavras */
export function textoSituacao(s) {
  if (s.estado === 'recebido') return `Devolvido${s.data ? ` em ${dataCompleta(s.data)}` : ''}`;
  if (s.estado === 'pendente') return 'Falta devolver';
  if (s.estado === 'nada') return 'Nada a devolver';
  return 'Não lançado no Caixa';
}

export const TEXTO_CARGAS = 'A parte do produtor em cada carga é paga direto a ele por quem compra a resina, na nota fiscal. Aqui fica só o registro.';
export const TEXTO_INSUMOS = 'Insumos só como informação: a proprietária paga a nota e o produtor devolve a parte dele.';

/**
 * @param {{produtor: string, periodo: string, extrato: object, nomeConta: (id) => string, textoInsumo?: (l) => string}} p
 *   extrato = extratoDoProdutor(...)
 * @returns {Uint8Array}
 */
export function gerarPdfProdutor({ produtor, periodo, extrato, nomeConta, textoInsumo = textoInsumoPadrao }) {
  const doc = new Documento({ paisagem: true, titulo: `Extrato do produtor - ${produtor} - ${periodo}` });
  const UTIL = doc.util;
  const t = extrato.total;
  const geradoEm = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

  doc.texto(MARGEM, doc.y - 14, 'Extrato do produtor', { tam: 16, negrito: true, c: COR.marca });
  doc.texto(MARGEM, doc.y - 30, produtor, { tam: 11, negrito: true, largura: UTIL });
  doc.y -= 44;
  doc.texto(MARGEM, doc.y, `${periodo}   ·   Gerado em ${geradoEm}`, { tam: 8.5, c: COR.suave, largura: UTIL });
  doc.y -= 12;

  const quadros = [
    ['Cargas', `${t.cargas}`, `${numero(t.kg, 2)} kg · ${numero(t.tbs, 1)} Tbs`, COR.marca],
    ['Total da resina', reais(t.valor), 'kg × R$ do kg', COR.marca],
    ['Parte do produtor', reais(t.parte), 'Paga a ele na nota', COR.verde],
    ['Insumos (parte dele)', reais(t.insumosDele), t.aDevolver ? `Falta devolver ${reais(t.aDevolver)}` : 'Nada pendente', COR.ambar],
  ];
  const esp = 8, lq = (UTIL - esp * 3) / 4;
  quadros.forEach(([rotulo, valor, legenda, c], i) => {
    const x = MARGEM + i * (lq + esp);
    doc.retangulo(x, doc.y - 52, lq, 52, COR.zebra);
    doc.retangulo(x, doc.y - 52, 3, 52, c);
    doc.texto(x + 10, doc.y - 15, rotulo, { tam: 8, c: COR.suave, largura: lq - 14 });
    doc.texto(x + 10, doc.y - 32, valor, { tam: 12.5, negrito: true });
    doc.texto(x + 10, doc.y - 45, legenda, { tam: 7.5, c: COR.suave, largura: lq - 14 });
  });
  doc.y -= 58;

  const colunasDe = (titulos, larguras, esquerda) => {
    const soma = larguras.reduce((s, l) => s + l, 0);
    return titulos.map((titulo, i) => ({ titulo, largura: larguras[i] * (UTIL / soma), direita: i >= esquerda, quebrar: i < esquerda }));
  };

  doc.titulo(`Cargas de ${produtor} (valores em R$)`);
  doc.tabela(
    colunasDe(['Data', 'Carga', 'Nota', 'Destino', 'Conta', 'Tbs', 'kg', 'R$ do kg', 'Total', '% dele', 'Parte dele'], [58, 72, 70, 90, 80, 36, 58, 50, 72, 46, 76], 5),
    extrato.cargas.map((l) => [dataCompleta(l.data), codigoCarga(l.carga), l.nota, l.destino, nomeConta(l.titular_id), numero(l.tbs, 1), numero(l.kg, 2), moeda(l.preco), moeda(l.valor), pct(l.pct_dele), moeda(l.parte)]),
    { total: ['Total', `${t.cargas} ${t.cargas === 1 ? 'carga' : 'cargas'}`, '', '', '', numero(t.tbs, 1), numero(t.kg, 2), '', moeda(t.valor), '', moeda(t.parte)], vazio: 'Nenhuma carga dele no período.', cores: (_, j) => (j === 10 ? COR.verde : null) },
  );
  doc.y -= 12;
  doc.texto(MARGEM, doc.y, TEXTO_CARGAS, { tam: 7.5, c: COR.suave, largura: UTIL });
  doc.y -= 6;

  doc.titulo(`Insumos de ${produtor} (valores em R$)`);
  doc.tabela(
    colunasDe(['Data', 'Insumo', 'Nota', 'Conta', 'Total', '% dele', 'Parte dele', 'Situação'], [58, 170, 70, 90, 70, 50, 70, 110], 4),
    extrato.insumos.map((l) => [dataCompleta(l.data), `${textoInsumo(l)}${l.obs ? ` - ${l.obs}` : ''}`, l.nota, nomeConta(l.titular_id), moeda(l.total), pct(l.pct_produtor), moeda(l.parte), textoSituacao(l.situacao)]),
    { total: ['Total', '', '', '', moeda(t.insumos), '', moeda(t.insumosDele), t.aDevolver ? `Falta ${moeda(t.aDevolver)}` : ''], vazio: 'Nenhum insumo dele no período.', cores: (i, j) => (j === 7 && extrato.insumos[i]?.situacao.estado === 'pendente' ? COR.ambar : null) },
  );
  doc.y -= 12;
  doc.texto(MARGEM, doc.y, TEXTO_INSUMOS, { tam: 7.5, c: COR.suave, largura: UTIL });

  const rodape = `Extrato do produtor  ·  ${produtor}  ·  ${periodo}`;
  return doc.arquivo((pag, total) => ({ esquerda: rodape.length > 120 ? `${rodape.slice(0, 118)}…` : rodape, direita: `Página ${pag} de ${total}` }));
}

/** Planilha: aba "Cargas" e aba "Insumos" @returns {Uint8Array} */
export function gerarExcelProdutor({ produtor, periodo, extrato, nomeConta, textoInsumo = textoInsumoPadrao }) {
  const t = extrato.total;
  const cab = (cs) => cs.map((c) => T(c, E.cabecalho));
  const cargas = [
    [T(`CARGAS DE ${produtor.toUpperCase()} · ${periodo}`, E.tituloCentro)],
    cab(['DATA', 'CARGA', 'NOTA', 'DESTINO', 'CONTA', 'TAMBORES', 'KG', 'R$ DO KG', 'TOTAL DA RESINA', '% DELE', 'PARTE DELE']),
    ...extrato.cargas.map((l) => [D(l.data), T(codigoCarga(l.carga)), T(l.nota), T(l.destino), T(nomeConta(l.titular_id)),
      N(l.tbs, E.normal), N(l.kg, E.numero), N(l.preco), N(l.valor), N(l.pct_dele / 100, E.porcento), N(l.parte)]),
    [T('TOTAL', E.negrito), T(`${t.cargas} cargas`, E.negrito), T(''), T(''), T(''), N(t.tbs, E.normal), N(t.kg, E.numero), T(''), N(t.valor, E.totalDinheiro), T(''), N(t.parte, E.totalDinheiro)],
    [], [T(TEXTO_CARGAS)],
  ];
  const insumos = [
    [T(`INSUMOS DE ${produtor.toUpperCase()} · ${periodo}`, E.tituloCentro)],
    cab(['DATA', 'INSUMO', 'NOTA', 'CONTA', 'TOTAL', '% DELE', 'PARTE DELE', 'SITUAÇÃO']),
    ...extrato.insumos.map((l) => [D(l.data), T(`${textoInsumo(l)}${l.obs ? ` - ${l.obs}` : ''}`), T(l.nota), T(nomeConta(l.titular_id)),
      N(l.total), N(l.pct_produtor / 100, E.porcento), N(l.parte), T(textoSituacao(l.situacao))]),
    [T('TOTAL', E.negrito), T(''), T(''), T(''), N(t.insumos, E.totalDinheiro), T(''), N(t.insumosDele, E.totalDinheiro), T(t.aDevolver ? `Falta devolver R$ ${moeda(t.aDevolver)}` : '', E.negrito)],
    [], [T(TEXTO_INSUMOS)],
  ];
  return montarXlsx([
    { nome: nomeDeAba('Cargas'), linhas: cargas, congelar: 2, mesclar: ['A1:K1'], larguras: [11, 14, 18, 18, 18, 10, 12, 10, 15, 9, 14] },
    { nome: nomeDeAba('Insumos'), linhas: insumos, congelar: 2, mesclar: ['A1:H1'], larguras: [11, 40, 18, 18, 13, 9, 13, 24] },
  ], `Extrato do produtor - ${produtor} - ${periodo}`);
}
