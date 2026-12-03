// PDF da conta corrente (botão "Exportar PDF" da tela da conta corrente): as mesmas colunas da planilha,
// em folha deitada, com o resumo do mês em cima e as cargas do período (total e % de cada produtor). Bom para imprimir ou mandar para o produtor.
import { Documento, COR, MARGEM, reais } from '../../lib/exportar-pdf.js';
import { dataCompleta } from '../../lib/format.js';
import { descricaoDaLinha, textoInsumoPadrao } from './exportar-conta.js';
import { codigoCarga } from './calculos.js';

/** Valor sem o "R$" (a tabela avisa que os valores são em reais, como na planilha) */
const moeda = (v) => reais(v || 0).replace('R$ ', '');
const numero = (v, casas = 0) => (v || 0).toLocaleString('pt-BR', { maximumFractionDigits: casas });
const media = (v) => (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v) => `${numero(v, 1)}%`;
const situacao = (v) => (v < -0.004 ? 'Falta receber' : v > 0.004 ? 'Recebido a mais' : 'Em dia');
const corSaldo = (v) => (v < -0.004 ? COR.ambar : COR.marca);

/**
 * @param {{conta: string, periodo: string, produtor?: string, inicio: string, extrato: object,
 *   nomeProdutor: (id) => string, textoInsumo?: (linha) => string, escolhido?: boolean, cargas?: object, produtorId?: string}} p
 *   escolhido = período De/Até (o "periodo" vem como "15/07/2026 a 15/08/2026") em vez do mês inteiro
 *   cargas = cargasDoPeriodo(...) de todos os produtores da conta; produtorId = o produtor escolhido (só as cargas dele)
 * @returns {Uint8Array}
 */
export function gerarPdfConta({ conta, periodo, produtor = '', inicio, extrato, nomeProdutor, textoInsumo = textoInsumoPadrao, escolhido = false, cargas = null, produtorId = '' }) {
  const doc = new Documento({ paisagem: true, titulo: `Conta corrente - ${conta} - ${periodo}` });
  const UTIL = doc.util;
  const geradoEm = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

  // Cabeçalho
  doc.texto(MARGEM, doc.y - 14, 'Conta corrente do arrendamento', { tam: 16, negrito: true, c: COR.marca });
  doc.texto(MARGEM, doc.y - 30, conta, { tam: 11, negrito: true, largura: UTIL });
  doc.y -= 44;
  doc.texto(MARGEM, doc.y, `${periodo}${produtor ? `   ·   Produtor: ${produtor}` : ''}   ·   Gerado em ${geradoEm}`, { tam: 8.5, c: COR.suave, largura: UTIL });
  doc.y -= 12;

  // Quadros do resumo
  const doPeriodo = escolhido ? 'do período' : `de ${periodo.split(' ')[0].toLowerCase()}`;
  const quadros = [
    ['Saldo anterior', extrato.saldoAnterior, situacao(extrato.saldoAnterior), corSaldo(extrato.saldoAnterior), true],
    [`Débitos ${doPeriodo}`, extrato.debito, 'Arrendamento e insumos', COR.ambar],
    [`Créditos ${doPeriodo}`, extrato.credito, 'Recebido', COR.verde],
    [escolhido ? 'Saldo no fim do período' : 'Saldo no fim do mês', extrato.saldoFinal, situacao(extrato.saldoFinal), corSaldo(extrato.saldoFinal), true],
  ];
  const esp = 8, lq = (UTIL - esp * 3) / 4;
  quadros.forEach(([rotulo, valor, legenda, c, ehSaldo], i) => {
    const x = MARGEM + i * (lq + esp);
    doc.retangulo(x, doc.y - 52, lq, 52, COR.zebra);
    doc.retangulo(x, doc.y - 52, 3, 52, c);
    doc.texto(x + 10, doc.y - 15, rotulo, { tam: 8, c: COR.suave, largura: lq - 14 });
    doc.texto(x + 10, doc.y - 32, reais(Math.abs(valor)), { tam: 12.5, negrito: true, c: ehSaldo ? c : COR.texto });
    doc.texto(x + 10, doc.y - 45, legenda, { tam: 7.5, negrito: ehSaldo, c: ehSaldo ? c : COR.suave, largura: lq - 14 });
  });
  doc.y -= 58;

  // Cargas do período: por produtor (todos) ou as cargas do produtor escolhido
  if (cargas) cargasNoPdf(doc, cargas, produtorId, nomeProdutor, escolhido ? periodo : periodo.toLowerCase());

  // Movimento do mês
  doc.titulo(`Movimento de ${escolhido ? periodo : periodo.toLowerCase()} (valores em R$)`);
  const larguras = [58, 0, 64, 58, 30, 38, 52, 42, 52, 62, 62, 64];
  larguras[1] = UTIL - larguras.reduce((s, l) => s + l, 0);
  const titulos = ['Data', 'Descrição', 'Nota', 'Destino', 'Tbs', '% arr.', 'Quant.', 'Média', 'R$ unit.', 'Crédito', 'Débito', 'Saldo'];
  // descrição, nota e destino longos continuam na linha de baixo (não são cortados)
  const colunas = titulos.map((titulo, i) => ({ titulo, largura: larguras[i], direita: i >= 4, quebrar: i >= 1 && i <= 3 }));

  const linhas = [
    [dataCompleta(inicio), 'Saldo anterior', '', '', '', '', '', '', '', '', '', moeda(extrato.saldoAnterior)],
    ...extrato.linhas.map((l) => {
      const c = l.tipo === 'carga', ins = l.tipo === 'insumo';
      const parte = ins && l.pct_produtor < 100 ? ` (${numero(l.pct_produtor, 2)}% de ${reais(l.total)})` : '';
      return [
        dataCompleta(l.data), descricaoDaLinha(l, nomeProdutor, textoInsumo) + parte, l.nota || '', l.destino || '',
        c ? numero(l.tbs, 1) : '', c ? pct(l.pct) : '',
        c ? numero(l.kg, 2) : ins ? numero(l.quantidade, 3) : '',
        c && l.media != null ? media(l.media) : '',
        c ? moeda(l.preco) : ins ? moeda(l.valor_unitario) : '',
        l.credito ? moeda(l.credito) : '', l.debito ? moeda(l.debito) : '', moeda(l.saldo),
      ];
    }),
  ];
  const saldos = [extrato.saldoAnterior, ...extrato.linhas.map((l) => l.saldo)];
  doc.tabela(colunas, linhas, {
    cores: (i, j) => (j === 9 ? COR.verde : j === 10 ? COR.ambar : j === 11 ? corSaldo(saldos[i]) : null),
    total: ['', escolhido ? 'Total do período' : 'Total do mês', '', '', '', '', '', '', '', moeda(extrato.credito), moeda(extrato.debito), moeda(extrato.saldoFinal)],
  });
  if (!extrato.linhas.length) {
    doc.y -= 14;
    doc.texto(MARGEM, doc.y, `Nenhuma carga, insumo ou recebimento nesta conta ${escolhido ? 'no período' : 'no mês'}.`, { tam: 8.5, c: COR.suave });
  }

  // Situação e legenda
  doc.espaco(40);
  doc.y -= 20;
  const fim = extrato.saldoFinal;
  const frase = fim < -0.004 ? `Falta receber: ${reais(-fim)}` : fim > 0.004 ? `Recebido a mais: ${reais(fim)}` : 'Nada a receber: a conta está em dia.';
  doc.texto(MARGEM, doc.y, frase, { tam: 11, negrito: true, c: corSaldo(fim) });
  doc.y -= 14;
  doc.texto(MARGEM, doc.y, 'Débito = arrendamento e insumos descontados do produtor (o que a proprietária tem para receber). Crédito = o que já foi recebido. Saldo negativo = ainda falta receber.', { tam: 7.5, c: COR.suave, largura: UTIL });

  const rodape = `Conta corrente  ·  ${conta}  ·  ${periodo}`;
  return doc.arquivo((pag, total) => ({ esquerda: rodape.length > 120 ? `${rodape.slice(0, 118)}…` : rodape, direita: `Página ${pag} de ${total}` }));
}

/** Quadro "Cargas por produtor" (ou "Cargas de Fulano"), igual ao da tela */
function cargasNoPdf(doc, r, produtorId, nomeProdutor, periodo) {
  const UTIL = doc.util;
  const colunasDe = (titulos, larguras, esquerda) => {
    const soma = larguras.reduce((s, l) => s + l, 0);
    return titulos.map((titulo, i) => ({ titulo, largura: larguras[i] * (UTIL / soma), direita: i >= esquerda, quebrar: i < esquerda }));
  };
  if (!produtorId) {
    if (!r.produtores.length) return;
    doc.titulo(`Cargas por produtor · ${periodo} (valores em R$)`);
    const t = r.total;
    doc.tabela(
      colunasDe(['Produtor', 'Cargas', 'Tbs', 'kg', 'Total da resina', 'Arrendamento', 'Parte do produtor', '% do total'], [150, 50, 50, 70, 95, 90, 100, 70], 1),
      r.produtores.map((p) => [nomeProdutor(p.produtor_id), String(p.cargas), numero(p.tbs, 1), numero(p.kg, 2), moeda(p.valor), moeda(p.arrendamento), moeda(p.parte), pct(p.pct)]),
      { total: ['Total', String(t.cargas), numero(t.tbs, 1), numero(t.kg, 2), moeda(t.valor), moeda(t.arrendamento), moeda(t.parte), '100%'] },
    );
    doc.y -= 12;
    doc.texto(MARGEM, doc.y, 'Total da resina = kg × R$ do kg. A % é quanto cada produtor representa do total das cargas desta conta no período.', { tam: 7.5, c: COR.suave, largura: UTIL });
    doc.y -= 4;
    return;
  }
  const nome = nomeProdutor(produtorId);
  const p = r.produtores.find((x) => x.produtor_id === produtorId);
  doc.titulo(`Cargas de ${nome} · ${periodo} (valores em R$)`);
  if (!p) {
    doc.y -= 14;
    doc.texto(MARGEM, doc.y, `Nenhuma carga de ${nome} nesta conta no período.`, { tam: 8.5, c: COR.suave, largura: UTIL });
    doc.y -= 4;
    return;
  }
  doc.y -= 14;
  doc.texto(MARGEM, doc.y, `${nome} representa ${pct(p.pct)} do total das cargas desta conta no período (${reais(p.valor)} de ${reais(r.total.valor)}). Parte dele: ${reais(p.parte)}.`, { tam: 9, negrito: true, largura: UTIL });
  doc.y -= 6;
  doc.tabela(
    colunasDe(['Data', 'Carga', 'Destino', 'Tbs', 'kg', 'R$ do kg', 'Total', '% arr.', 'Arrendamento', 'Parte dele'], [60, 80, 110, 40, 60, 55, 75, 45, 80, 80], 3),
    p.linhas.map((l) => [dataCompleta(l.data), codigoCarga(l.carga), l.destino || '', numero(l.tbs, 1), numero(l.kg, 2), moeda(l.preco), moeda(l.valor), pct(l.pct), moeda(l.debito), moeda(l.parte)]),
    { total: ['Total', `${p.cargas} ${p.cargas === 1 ? 'carga' : 'cargas'}`, '', numero(p.tbs, 1), numero(p.kg, 2), '', moeda(p.valor), '', moeda(p.arrendamento), moeda(p.parte)] },
  );
  doc.y -= 4;
}
