// Conta corrente do arrendamento: uma conta para o CNPJ e outra para o CPF da proprietária.
// Débito = arrendamento de cada produtor em cada carga e os insumos descontados dele (o que ela tem para receber).
// Crédito = o que já foi recebido (lançado aqui). Saldo negativo = ainda falta receber.
import { brl, esc, dataCompleta, nomeMes, mesISO, hojeISO, lerValor, valorParaCampo, VALOR_MAXIMO, valorMaximoTexto } from '../../lib/format.js';
import { store } from '../../lib/store.js';
import { icone, estadoVazio, toast, confirmar, dialogo, mascaraDinheiro, erroNoCampo, limparErros, semRepetir } from '../../lib/ui.js';
import { desfazendo } from '../../components/lancamento.js';
import { entregar } from '../../components/backup.js';
import { todasAsCargas, lerMovimentos, movimentosComCaixa, salvarMovimento, excluirMovimento, insumosEntre } from './dados.js';
import { nomeProduto, quantidade, abrirEntrega } from './insumos.js';
import { importarQualquerPlanilha } from '../../components/importar.js';
import { camposRecebimento, ligarRecebimento, lerRecebimento, gravarRecebimento, desligar, lerLigacao, idsLigados } from './ligacao-caixa.js';

let ligados = { movimentos: new Set(), entregas: new Set() }; // o que já foi lançado no Caixa
import { linhasContaCorrente, extratoContaCorrente, cargasDoPeriodo, codigoCarga } from './calculos.js';
import { gerarExcelConta, descricaoDaLinha } from './exportar-conta.js';
import { gerarPdfConta } from './exportar-conta-pdf.js';
import { filtroProdutor } from './extrato-produtor.js';
import { TIPOS_MOVIMENTO } from './tabelas.js';
import { numero, media, pct, quadro, bolinha, nomeProdutor, corProdutor, titular, nomeTitular, seDesligado } from './comum.js';

const SEM_CONTA = 'sem';
const filtro = { conta: null, produtor: '', de: '', ate: '', periodoMes: '' }; // conta e produtor continuam ao trocar de mês
const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && d >= '2000-01-01' && d <= '2100-12-31';
/** Último dia do mês de uma data "AAAA-MM-DD" */
const fimDoMes = (iso) => { const [a, m] = iso.split('-').map(Number); return `${iso.slice(0, 8)}${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`; };
/** Dia seguinte de uma data "AAAA-MM-DD" */
const diaSeguinte = (iso) => {
  const [a, m, d] = iso.split('-').map(Number);
  const x = new Date(a, m - 1, d + 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

/**
 * Período da conta corrente: o mês do topo inteiro ou as datas escolhidas em "De" e "Até" (podem pegar mais de um mês),
 * como no Extrato do Caixa. Trocar o mês no topo volta para o mês inteiro.
 */
function periodoDaTela() {
  const inicio = mesISO(store.mes);
  if (filtro.periodoMes !== inicio) { filtro.de = ''; filtro.ate = ''; filtro.periodoMes = inicio; }
  let de = dataValida(filtro.de) ? filtro.de : inicio;
  let ate = dataValida(filtro.ate) ? filtro.ate : fimDoMes(inicio);
  if (de > ate) [de, ate] = [ate, de];
  return { de, ate, escolhido: de !== inicio || ate !== fimDoMes(inicio) };
}

/** Saldo em palavras: negativo = falta receber */
const situacao = (v) => (v < -0.004 ? 'Falta receber' : v > 0.004 ? 'Recebido a mais' : 'Em dia');
const corSaldo = (v) => (v < -0.004 ? 'text-amber-800 dark:text-amber-300' : 'text-brand-800 dark:text-brand-300');

export default {
  titulo: 'Conta corrente',
  usaMes: true,
  ajuda: `
    <p>A conta corrente do <strong>arrendamento</strong>, no mesmo formato da planilha da empresa. Existe uma conta para cada cadastro em <em>Cadastros &gt; Contas</em> (o CNPJ e o CPF da proprietária).</p>
    <p><strong>Débito</strong>: cada produtor de cada carga vira uma linha, e o débito é o arrendamento dele, ou seja, o que a proprietária tem para receber. Dos <strong>insumos</strong>, entra como débito só a parte cobrada do produtor (o % escolhido na entrega, por exemplo 50%). O resto fica com a proprietária.</p>
    <p><strong>Crédito</strong>: o que ela já recebeu. A parte do produtor nos insumos vira um "a receber" no Caixa: quando ele pagar, marque como recebido no <strong>Extrato</strong> e o crédito aparece aqui sozinho. Outros recebimentos, lance em <strong>Lançar recebimento</strong>. Ali também dá para lançar um valor a receber que não veio de carga.</p>
    <p><strong>Ligado ao Caixa</strong>: o recebimento pode entrar também como <strong>entrada</strong> numa conta do Caixa da Família (marque "Lançar também como entrada no Caixa"). Mudar ou excluir aqui muda ou exclui lá. As linhas lançadas no Caixa mostram "no Caixa".</p>
    <p><strong>Período</strong>: a conta corrente abre com o mês inteiro. Para ver só alguns dias, mude as datas em <strong>De</strong> e <strong>Até</strong> e toque em <strong>Filtrar</strong> (pode pegar mais de um mês, por exemplo de 15/07 a 15/08). O saldo anterior passa a ser o do dia antes do "De". <strong>Mês inteiro</strong> volta ao normal; trocar o mês no topo também. O Excel e o PDF saem com o período escolhido.</p>
    <p><strong>Cargas do período</strong>: acima do movimento aparecem as cargas da conta no período, somadas por produtor: o <strong>total da resina</strong> (kg × R$ do kg), o arrendamento, a parte que fica com o produtor e a <strong>%</strong> que cada um representa do total. Escolha um produtor (ou toque no nome dele) para ver as cargas dele, uma por linha, com a % dele.</p>
    <p><strong>Extrato do produtor</strong>: aqui aparece a parte da proprietária (o que vai para o Caixa). Para mandar ao produtor o lado <em>dele</em> (a parte dele nas cargas e os insumos, de todas as contas), toque em <strong>Extrato do produtor</strong>: abre com o produtor e o período escolhidos.</p>
    <p><strong>Saldo</strong>: vem desde a primeira carga. Negativo quer dizer que ainda falta receber.</p>
    <p><strong>UNI.</strong> é o valor de um tambor (média de kg por tambor × preço do kg). Assim, débito = tambores × UNI. × % do arrendamento.</p>
    <p><strong>Exportar Excel</strong> gera a planilha do mês com as mesmas colunas da planilha da empresa, com o saldo em fórmula. <strong>Exportar PDF</strong> gera o mesmo movimento em PDF, com o resumo do mês e as cargas do período (total e % de cada produtor) em cima, bom para imprimir ou mandar para o produtor. Os dois respeitam a conta e o produtor escolhidos.</p>
    <p><strong>Importar planilha</strong> lê a planilha "Conta corrente arrendo" da empresa. Antes de gravar, mostra como cada linha foi entendida (carga, insumo ou PIX/lançamento) para você conferir e corrigir.</p>`,

  async render(el, ctx) {
    if (seDesligado(el)) return;
    const [{ cargas, itensPorCarga }, movimentos, insumos] = await Promise.all([todasAsCargas(), movimentosComCaixa(), insumosEntre('0000-01-01', '9999-12-31')]);
    if (!ctx.aindaAtual()) return;

    // contas que aparecem: as em uso, as que já têm dados e "Sem conta" se houver cargas sem conta
    const usadas = new Set([...cargas, ...movimentos, ...insumos].map((x) => x.titular_id));
    const contas = store.resina_titulares.filter((t) => t.ativo !== false || usadas.has(t.id)).map((t) => t.id);
    if (cargas.some((c) => !c.titular_id) || insumos.some((i) => !i.titular_id)) contas.push(SEM_CONTA);

    let aviso = '';
    if (!store.resina_titulares.length) {
      aviso = `<div class="card mx-auto w-full max-w-xl">${estadoVazio('Cadastre as contas da proprietária',
        'A conta corrente é separada por conta: uma para o CNPJ da empresa e outra para o CPF dela. Cadastre as duas e escolha a conta em cada carga.',
        `<a href="#resina-cadastros" class="btn-primario">${icone('cadastros')} Abrir os cadastros</a>`)}
        ${cargas.length ? '<p class="dica mt-3 text-center">As cargas já registradas aparecem como "Sem conta" até você escolher a conta nelas.</p>' : ''}</div>`;
      if (!cargas.length && !insumos.length) { el.innerHTML = `<div class="animate-entrar">${aviso}</div>`; return; }
    }
    if (!contas.includes(filtro.conta)) filtro.conta = contas[0] ?? null;
    if (filtro.produtor && !store.resina_produtores.some((p) => p.id === filtro.produtor)) filtro.produtor = '';

    const titularId = filtro.conta === SEM_CONTA ? null : filtro.conta;
    ligados = idsLigados();
    const todas = linhasContaCorrente(cargas, itensPorCarga, movimentos, titularId, insumos);
    const periodo = periodoDaTela();
    const ext = extratoContaCorrente(todas, periodo.de, diaSeguinte(periodo.ate), filtro.produtor || null);
    // cargas do período de todos os produtores (a % de cada um é sobre o total da conta)
    const cargasPer = cargasDoPeriodo(extratoContaCorrente(todas, periodo.de, diaSeguinte(periodo.ate)).linhas);
    const produtoresDaConta = [...new Set(todas.map((l) => l.produtor_id).filter(Boolean))]
      .sort((a, b) => nomeProdutor(a).localeCompare(nomeProdutor(b), 'pt-BR'));
    const nomeConta = (id) => (id === SEM_CONTA ? 'Sem conta' : titular(id)?.nome ?? 'Conta excluída');
    const avisoCargas = filtro.produtor && !cargasPer.produtores.some((p) => p.produtor_id === filtro.produtor)
      ? ondeEstaoAsCargas(filtro.produtor, cargas, itensPorCarga, periodo, filtro.conta, nomeConta) : '';
    const mes = nomeMes(store.mes).toLowerCase();
    // textos que mudam quando há um período escolhido
    const textoPeriodo = periodo.escolhido ? `${dataCompleta(periodo.de)} a ${dataCompleta(periodo.ate)}` : nomeMes(store.mes);
    const doPeriodo = periodo.escolhido ? 'do período' : `de ${mes.split(' ')[0]}`;

    el.innerHTML = `<div class="grid gap-4 animate-entrar">
      ${aviso}
      <section class="card grid gap-3" aria-label="Escolher conta e produtor">
        <div class="flex flex-wrap items-end gap-3">
          ${contas.length > 1 ? `<div role="group" aria-label="Conta" class="flex flex-wrap gap-2">${contas.map((id) =>
            `<button type="button" class="${id === filtro.conta ? 'btn-primario' : 'btn-neutro'} min-h-10 px-4 py-2" data-conta="${id}" aria-pressed="${id === filtro.conta}">${esc(nomeConta(id))}</button>`).join('')}</div>`
          : `<p class="font-semibold">${esc(filtro.conta ? nomeConta(filtro.conta) : '')}</p>`}
          <div class="w-full sm:w-64"><label class="rotulo text-xs" for="cc-produtor">Produtor</label>
            <select id="cc-produtor" class="campo" data-produtor><option value="">Todos os produtores</option>${produtoresDaConta.map((id) =>
              `<option value="${id}" ${id === filtro.produtor ? 'selected' : ''}>${esc(nomeProdutor(id))}</option>`).join('')}</select></div>
          <span class="flex-1"></span>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn-neutro" data-extrato-produtor>${icone('relatorio')} Extrato do produtor</button>
            ${filtro.conta && filtro.conta !== SEM_CONTA ? `<button type="button" class="btn-primario" data-lancar>${icone('mais')} Lançar recebimento</button>` : ''}
            <button type="button" class="btn-sec" data-exportar ${filtro.conta ? '' : 'disabled'}>${icone('planilha')} Exportar Excel</button>
            <button type="button" class="btn-sec" data-exportar-pdf ${filtro.conta ? '' : 'disabled'}>${icone('documento')} Exportar PDF</button>
            <button type="button" class="btn-neutro" data-importar>${icone('enviar')} Importar planilha</button>
          </div>
        </div>
        <fieldset class="flex flex-wrap items-end gap-2" data-periodo>
          <legend class="sr-only">Período da conta corrente</legend>
          <div class="min-w-36 flex-1 sm:flex-none"><label for="cc-de" class="rotulo text-xs">De</label><input id="cc-de" type="date" class="campo" data-periodo-campo="de" value="${periodo.de}"></div>
          <div class="min-w-36 flex-1 sm:flex-none"><label for="cc-ate" class="rotulo text-xs">Até</label><input id="cc-ate" type="date" class="campo" data-periodo-campo="ate" value="${periodo.ate}"></div>
          <button type="button" class="btn-sec" data-filtrar-periodo>${icone('busca')} Filtrar</button>
          ${periodo.escolhido ? `<button type="button" class="btn-neutro" data-mes-inteiro>${icone('x')} Mês inteiro</button>` : ''}
          <p class="dica w-full" data-periodo-erro hidden role="alert"></p>
        </fieldset>
        ${periodo.escolhido ? `<p class="text-sm text-stone-600 dark:text-stone-400" data-periodo-aviso>Mostrando de <strong>${dataCompleta(periodo.de)}</strong> até <strong>${dataCompleta(periodo.ate)}</strong>.</p>` : ''}
        ${titularId && titular(titularId)?.documento ? `<p class="text-sm text-stone-600 dark:text-stone-400">${esc(nomeTitular(titularId))}</p>` : ''}
        ${filtro.conta === SEM_CONTA ? '<p class="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">Estas cargas e insumos ainda não têm conta. Abra cada um e escolha a conta (CNPJ ou CPF).</p>' : ''}
      </section>

      <div class="grid grid-cols-2 gap-2 lg:grid-cols-4">
        ${quadro('Saldo anterior', `<span class="${corSaldo(ext.saldoAnterior)}">${brl(Math.abs(ext.saldoAnterior))}</span>`, `<p class="text-xs text-stone-600 dark:text-stone-400">${situacao(ext.saldoAnterior)}</p>`)}
        ${quadro(`Débitos ${esc(doPeriodo)}`, brl(ext.debito), '<p class="text-xs text-stone-600 dark:text-stone-400">Arrendamento e insumos</p>')}
        ${quadro(`Créditos ${esc(doPeriodo)}`, brl(ext.credito), '<p class="text-xs text-stone-600 dark:text-stone-400">Recebido</p>')}
        ${quadro(periodo.escolhido ? 'Saldo no fim do período' : 'Saldo no fim do mês', `<span class="${corSaldo(ext.saldoFinal)}">${brl(Math.abs(ext.saldoFinal))}</span>`, `<p class="text-xs font-semibold ${corSaldo(ext.saldoFinal)}">${situacao(ext.saldoFinal)}</p>`)}
      </div>

      ${secaoCargas(cargasPer, filtro.produtor, periodo.escolhido ? textoPeriodo : mes, avisoCargas)}

      <section class="card p-0" aria-labelledby="t-extrato">
        <h2 id="t-extrato" class="card-titulo px-4 pt-4">Movimento de ${esc(periodo.escolhido ? textoPeriodo : mes)} <span class="text-sm font-normal text-stone-600 dark:text-stone-400">· valores em R$</span></h2>
        ${ext.linhas.length ? `
        <div class="hidden overflow-x-auto md:block">
          <table class="w-full min-w-[52rem] text-sm tabular-nums">
            <thead class="border-y border-stone-200 bg-stone-50 text-left text-xs uppercase text-stone-600 dark:border-stone-800 dark:bg-stone-800/50 dark:text-stone-400">
              <tr>${['Data', 'Descrição', 'Nota', 'Destino', 'Tbs', '% arr.', 'Quant.', 'Média', 'R$ unit.', 'Crédito', 'Débito', 'Saldo'].map((c, i) =>
                `<th scope="col" class="px-1.5 py-2 font-semibold ${i >= 4 ? 'text-right' : ''}">${c}</th>`).join('')}</tr>
            </thead>
            <tbody class="divide-y divide-stone-100 dark:divide-stone-800">
              <tr class="bg-stone-50/60 dark:bg-stone-800/30"><td class="px-1.5 py-2">${dataCompleta(periodo.de)}</td><td class="px-1.5 py-2 font-semibold" colspan="10">Saldo anterior</td><td class="whitespace-nowrap px-1.5 py-2 text-right font-semibold ${corSaldo(ext.saldoAnterior)}">${moeda(ext.saldoAnterior)}</td></tr>
              ${ext.linhas.map((l, i) => linhaTabela(l, i)).join('')}
            </tbody>
            <tfoot class="border-t-2 border-stone-200 font-semibold dark:border-stone-700">
              <tr><td class="px-1.5 py-2" colspan="9">${periodo.escolhido ? 'Total do período' : 'Total do mês'}</td><td class="whitespace-nowrap px-1.5 py-2 text-right">${moeda(ext.credito)}</td><td class="whitespace-nowrap px-1.5 py-2 text-right">${moeda(ext.debito)}</td><td class="whitespace-nowrap px-1.5 py-2 text-right ${corSaldo(ext.saldoFinal)}">${moeda(ext.saldoFinal)}</td></tr>
            </tfoot>
          </table>
        </div>
        <ul class="grid gap-2 px-4 pb-4 md:hidden">${ext.linhas.map((l, i) => linhaCartao(l, i)).join('')}</ul>`
        : `<div class="px-4 pb-4">${estadoVazio(periodo.escolhido ? 'Nada nesta conta neste período' : 'Nada nesta conta em ' + mes, 'As cargas desta conta, os insumos e os recebimentos lançados aparecem aqui.', filtro.conta && filtro.conta !== SEM_CONTA ? '<a href="#carga" class="btn-sec">Registrar carga</a>' : '')}</div>`}
      </section>
    </div>`;

    // ---------- eventos
    el.onchange = (e) => {
      if (e.target.matches('[data-produtor]')) { filtro.produtor = e.target.value; ctx.atualizar(); }
    };
    // o período só vale ao tocar em Filtrar (ou Enter): enquanto digita a data, a tela não muda
    const filtrarPeriodo = () => {
      const de = el.querySelector('#cc-de'), ate = el.querySelector('#cc-ate'), erro = el.querySelector('[data-periodo-erro]');
      const ruim = [de, ate].find((x) => !dataValida(x.value));
      [de, ate].forEach((x) => x.toggleAttribute('aria-invalid', x === ruim));
      if (ruim) { erro.textContent = 'Escolha uma data válida em "De" e em "Até".'; erro.hidden = false; return ruim.focus(); }
      filtro.de = de.value; filtro.ate = ate.value;
      return ctx.atualizar();
    };
    el.querySelectorAll('[data-periodo-campo]').forEach((x) => x.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); filtrarPeriodo(); } }));
    el.onclick = async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.filtrarPeriodo !== undefined) {
        filtrarPeriodo();
      } else if (b.dataset.mesInteiro !== undefined) {
        filtro.de = ''; filtro.ate = '';
        ctx.atualizar();
      } else if (b.dataset.verProdutor) {
        filtro.produtor = b.dataset.verProdutor;
        await ctx.atualizar();
        el.querySelector('#cc-produtor')?.focus();
      } else if (b.dataset.irConta) {
        filtro.conta = b.dataset.irConta; // muda a conta e continua no mesmo produtor e período
        await ctx.atualizar();
        el.querySelector('[data-cargas-periodo]')?.scrollIntoView({ block: 'start' });
      } else if (b.dataset.conta) {
        filtro.conta = b.dataset.conta;
        filtro.produtor = '';
        await ctx.atualizar();
        document.querySelector(`[data-conta="${filtro.conta}"]`)?.focus();
      } else if (b.dataset.extratoProdutor !== undefined) {
        // abre o lado do produtor com o mesmo produtor e o mesmo período
        Object.assign(filtroProdutor, { produtor: filtro.produtor || filtroProdutor.produtor, de: periodo.de, ate: periodo.ate, periodoMes: mesISO(store.mes) });
        ctx.irPara('extrato-produtor');
      } else if (b.dataset.lancar !== undefined) {
        editarMovimento({ titular_id: titularId }, ctx);
      } else if (b.dataset.movimento) {
        editarMovimento(movimentos.find((m) => m.id === b.dataset.movimento), ctx);
      } else if (b.dataset.entrega) {
        abrirEntrega(insumos, b.dataset.entrega, ctx);
      } else if (b.dataset.importar !== undefined) {
        importarQualquerPlanilha(ctx.atualizar, { contaAtual: titularId });
      } else if (b.dataset.exportar !== undefined) {
        const conta = filtro.conta === SEM_CONTA ? 'Sem conta' : nomeTitular(titularId);
        const rotulo = `${textoPeriodo}${filtro.produtor ? ` · ${nomeProdutor(filtro.produtor)}` : ''}`;
        try {
          const bytes = gerarExcelConta({ conta, periodo: rotulo, inicio: periodo.de, extrato: ext, nomeProdutor, textoInsumo });
          const nome = `conta-corrente-${nomeConta(filtro.conta)}-${sufixoArquivo(periodo)}.xlsx`.replace(/[\\/:*?"<>|\s]+/g, '-');
          const arquivo = new File([bytes], nome, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
          if (await entregar(arquivo, 'Conta corrente')) toast(`Planilha gerada: ${nome}`);
        } catch { toast('Não foi possível gerar a planilha. Tente de novo.', { tipo: 'erro' }); }
      } else if (b.dataset.exportarPdf !== undefined) {
        const conta = filtro.conta === SEM_CONTA ? 'Sem conta' : nomeTitular(titularId);
        const produtor = filtro.produtor ? nomeProdutor(filtro.produtor) : '';
        try {
          const bytes = gerarPdfConta({ conta, periodo: textoPeriodo, produtor, inicio: periodo.de, extrato: ext, nomeProdutor, textoInsumo, escolhido: periodo.escolhido, cargas: cargasPer, produtorId: filtro.produtor });
          const nome = `conta-corrente-${nomeConta(filtro.conta)}${produtor ? `-${produtor}` : ''}-${sufixoArquivo(periodo)}.pdf`.replace(/[\\/:*?"<>|\s]+/g, '-');
          const arquivo = new File([bytes], nome, { type: 'application/pdf' });
          if (await entregar(arquivo, 'Conta corrente')) toast(`PDF gerado: ${nome}`);
        } catch { toast('Não foi possível gerar o PDF. Tente de novo.', { tipo: 'erro' }); }
      }
    };
  },
};

/** Final do nome do arquivo: "2026-11" para o mês inteiro, "2026-07-15-a-2026-08-15" para um período */
const sufixoArquivo = (p) => (p.escolhido ? `${p.de}-a-${p.ate}` : p.de.slice(0, 7));

// ---------- cargas do período (total de cada produtor e a % dele)
/**
 * Sem produtor escolhido: uma linha por produtor, com o total da resina, o arrendamento, a parte dele
 * e quanto ele representa das cargas da conta. Com produtor: as cargas dele, uma por linha.
 */
function secaoCargas(r, produtorId, textoPeriodo, aviso = '') {
  const th = (c, i, direita = 1) => `<th scope="col" class="px-1.5 py-2 font-semibold ${i >= direita ? 'text-right' : ''}">${c}</th>`;
  const td = 'whitespace-nowrap px-1.5 py-2 text-right';
  const cabeca = 'border-y border-stone-200 bg-stone-50 text-left text-xs uppercase text-stone-600 dark:border-stone-800 dark:bg-stone-800/50 dark:text-stone-400';
  const pe = 'border-t-2 border-stone-200 font-semibold dark:border-stone-700';
  const titulo = (t) => `<h2 id="t-cargas" class="card-titulo px-4 pt-4">${t} <span class="text-sm font-normal text-stone-600 dark:text-stone-400">· ${esc(textoPeriodo)}</span></h2>`;

  if (!produtorId) {
    if (!r.produtores.length) return '';
    const t = r.total;
    return `<section class="card p-0" aria-labelledby="t-cargas" data-cargas-periodo>
      ${titulo('Cargas por produtor')}
      <p class="dica px-4 pt-1">Total da resina = kg × R$ do kg. A % é quanto cada produtor representa do total das cargas desta conta no período. Toque no nome para ver as cargas dele.</p>
      <div class="hidden overflow-x-auto md:block">
        <table class="w-full min-w-[48rem] text-sm tabular-nums">
          <thead class="${cabeca}"><tr>${['Produtor', 'Cargas', 'Tbs', 'kg', 'Total da resina', 'Arrendamento', 'Parte do produtor', '% do total'].map((c, i) => th(c, i)).join('')}</tr></thead>
          <tbody class="divide-y divide-stone-100 dark:divide-stone-800">${r.produtores.map((p) => `<tr>
            <td class="px-1.5 py-2">${botaoProdutor(p.produtor_id)}</td>
            <td class="${td}">${p.cargas}</td><td class="${td}">${numero(p.tbs, 1)}</td><td class="${td}">${numero(p.kg, 2)}</td>
            <td class="${td}">${moeda(p.valor)}</td><td class="${td}">${moeda(p.arrendamento)}</td><td class="${td}">${moeda(p.parte)}</td>
            <td class="${td} font-semibold">${pct(p.pct)}</td></tr>`).join('')}</tbody>
          <tfoot class="${pe}"><tr><td class="px-1.5 py-2">Total</td><td class="${td}">${t.cargas}</td><td class="${td}">${numero(t.tbs, 1)}</td><td class="${td}">${numero(t.kg, 2)}</td>
            <td class="${td}">${moeda(t.valor)}</td><td class="${td}">${moeda(t.arrendamento)}</td><td class="${td}">${moeda(t.parte)}</td><td class="${td}">100%</td></tr></tfoot>
        </table>
      </div>
      <ul class="grid gap-2 px-4 pb-4 pt-2 md:hidden">${r.produtores.map((p) => `<li class="rounded-xl border border-stone-200 p-3 text-sm dark:border-stone-800">
        <div class="flex items-start justify-between gap-3">${botaoProdutor(p.produtor_id)}<span class="shrink-0 font-semibold tabular-nums">${pct(p.pct)}</span></div>
        <p class="mt-1 tabular-nums text-stone-600 dark:text-stone-400">${p.cargas} ${p.cargas === 1 ? 'carga' : 'cargas'} · ${numero(p.tbs, 1)} Tbs · ${numero(p.kg, 2)} kg</p>
        <p class="mt-0.5 tabular-nums">Total ${brl(p.valor)} · Arrendamento ${brl(p.arrendamento)} · Parte dele ${brl(p.parte)}</p></li>`).join('')}
        <li class="px-1 text-sm font-semibold tabular-nums">Total: ${t.cargas} ${t.cargas === 1 ? 'carga' : 'cargas'} · ${brl(t.valor)}</li></ul>
    </section>`;
  }

  const p = r.produtores.find((x) => x.produtor_id === produtorId);
  const nome = esc(nomeProdutor(produtorId));
  if (!p) return `<section class="card" aria-labelledby="t-cargas" data-cargas-periodo><h2 id="t-cargas" class="card-titulo">Cargas de ${nome}</h2><p class="dica">Nenhuma carga de ${nome} nesta conta no período.</p>${aviso}</section>`;
  return `<section class="card p-0" aria-labelledby="t-cargas" data-cargas-periodo>
    ${titulo(`Cargas de ${nome}`)}
    <div class="grid grid-cols-2 gap-2 px-4 pt-3 lg:grid-cols-4">
      ${quadro('Cargas', `${p.cargas}`, `<p class="text-xs text-stone-600 dark:text-stone-400">${numero(p.tbs, 1)} Tbs · ${numero(p.kg, 2)} kg</p>`)}
      ${quadro('Total da resina', brl(p.valor), '<p class="text-xs text-stone-600 dark:text-stone-400">kg × R$ do kg</p>')}
      ${quadro('Arrendamento', brl(p.arrendamento), '<p class="text-xs text-stone-600 dark:text-stone-400">Fica com a proprietária</p>')}
      ${quadro('Parte do produtor', brl(p.parte), '<p class="text-xs text-stone-600 dark:text-stone-400">Fica com ele</p>')}
    </div>
    <p class="px-4 pt-3 text-sm" data-pct-produtor><strong>${nome}</strong> representa <strong>${pct(p.pct)}</strong> do total das cargas desta conta no período (${brl(p.valor)} de ${brl(r.total.valor)}).</p>
    <div class="hidden overflow-x-auto pt-2 md:block">
      <table class="w-full min-w-[48rem] text-sm tabular-nums">
        <thead class="${cabeca}"><tr>${['Data', 'Carga', 'Destino', 'Tbs', 'kg', 'R$ do kg', 'Total', '% arr.', 'Arrendamento', 'Parte dele'].map((c, i) => th(c, i, 3)).join('')}</tr></thead>
        <tbody class="divide-y divide-stone-100 dark:divide-stone-800">${p.linhas.map((l) => `<tr>
          <td class="whitespace-nowrap px-1.5 py-2">${dataCompleta(l.data)}</td>
          <td class="whitespace-nowrap px-1.5 py-2"><a href="#carga/${l.carga_id}" class="font-medium underline-offset-2 hover:underline">${codigoCarga(l.carga)}</a></td>
          <td class="px-1.5 py-2">${esc(l.destino || '')}</td>
          <td class="${td}">${numero(l.tbs, 1)}</td><td class="${td}">${numero(l.kg, 2)}</td><td class="${td}">${moeda(l.preco)}</td>
          <td class="${td}">${moeda(l.valor)}</td><td class="${td}">${pct(l.pct)}</td><td class="${td}">${moeda(l.debito)}</td><td class="${td}">${moeda(l.parte)}</td></tr>`).join('')}</tbody>
        <tfoot class="${pe}"><tr><td class="px-1.5 py-2" colspan="3">Total</td><td class="${td}">${numero(p.tbs, 1)}</td><td class="${td}">${numero(p.kg, 2)}</td><td></td>
          <td class="${td}">${moeda(p.valor)}</td><td></td><td class="${td}">${moeda(p.arrendamento)}</td><td class="${td}">${moeda(p.parte)}</td></tr></tfoot>
      </table>
    </div>
    <ul class="grid gap-2 px-4 pb-4 pt-2 md:hidden">${p.linhas.map((l) => `<li class="rounded-xl border border-stone-200 p-3 text-sm dark:border-stone-800">
      <a href="#carga/${l.carga_id}" class="font-medium underline-offset-2 hover:underline">${codigoCarga(l.carga)}</a>
      <p class="mt-0.5 text-stone-600 dark:text-stone-400">${[dataCompleta(l.data), l.destino].filter(Boolean).map(esc).join(' · ')}</p>
      <p class="mt-0.5 tabular-nums text-stone-600 dark:text-stone-400">${numero(l.tbs, 1)} Tbs · ${numero(l.kg, 2)} kg · ${brl(l.preco)}/kg · ${pct(l.pct)} arr.</p>
      <p class="mt-0.5 tabular-nums">Total ${brl(l.valor)} · Arrendamento ${brl(l.debito)} · Parte dele ${brl(l.parte)}</p></li>`).join('')}</ul>
    <div class="pb-4 max-md:hidden"></div>
  </section>`;
}

/** Nome sem acento e sem diferença de maiúscula, para achar cadastros repetidos */
const nomeSimples = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/**
 * O produtor não tem carga nesta conta no período: procura onde estão as cargas dele (outra conta,
 * "Sem conta") e se há outro cadastro com o mesmo nome que tem cargas. Devolve o aviso (ou '').
 */
function ondeEstaoAsCargas(produtorId, cargas, itensPorCarga, periodo, contaAtual, nomeConta) {
  const nome = nomeSimples(nomeProdutor(produtorId));
  const mesmos = store.resina_produtores.filter((p) => p.id !== produtorId && nomeSimples(p.nome) === nome).map((p) => p.id);
  const outrasContas = new Map(); // conta → nº de cargas dele
  const deOutroCadastro = new Map(); // conta → nº de cargas do outro cadastro com o mesmo nome
  for (const c of cargas) {
    if (c.data < periodo.de || c.data > periodo.ate) continue;
    const ids = (itensPorCarga.get(c.id) || []).map((i) => i.produtor_id);
    const conta = c.titular_id || SEM_CONTA;
    if (ids.includes(produtorId) && conta !== contaAtual) outrasContas.set(conta, (outrasContas.get(conta) || 0) + 1);
    if (ids.some((id) => mesmos.includes(id))) deOutroCadastro.set(conta, (deOutroCadastro.get(conta) || 0) + 1);
  }
  const qtd = (n) => `${n} ${n === 1 ? 'carga' : 'cargas'}`;
  const partes = [...outrasContas].map(([conta, n]) =>
    `<p class="mt-2 flex flex-wrap items-center gap-2"><span>${qtd(n)} de <strong>${esc(nomeProdutor(produtorId))}</strong> neste período ${n === 1 ? 'está' : 'estão'} na conta <strong>${esc(nomeConta(conta))}</strong>.</span>
      <button type="button" class="btn-sec min-h-10 px-3 py-1.5" data-ir-conta="${esc(conta)}">Ver na conta ${esc(nomeConta(conta))}</button></p>`);
  if (deOutroCadastro.size) {
    const onde = [...deOutroCadastro].map(([conta, n]) => `${qtd(n)} na conta ${esc(nomeConta(conta))}`).join(' e ');
    partes.push(`<p class="mt-2">Existe <strong>outro cadastro com o nome ${esc(nomeProdutor(produtorId))}</strong> que tem cargas neste período (${onde}). Os insumos e as cargas estão em cadastros diferentes: abra as cargas e escolha o mesmo produtor dos insumos, ou peça ajuda para juntar os dois cadastros.</p>`);
  }
  return partes.length ? `<div class="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200" data-aviso-cargas>${partes.join('')}</div>` : '';
}

const botaoProdutor = (id) => `<button type="button" class="flex cursor-pointer items-center gap-2 text-left font-medium underline-offset-2 hover:underline" data-ver-produtor="${esc(id)}" aria-label="Ver as cargas de ${esc(nomeProdutor(id))}">${bolinha(corProdutor(id))}<span>${esc(nomeProdutor(id))}</span></button>`;

// ---------- linhas do extrato
/** Valor sem o "R$" (a tabela avisa que os valores são em reais, como na planilha) */
const moeda = (v) => (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const valorOuTraco = (v, f = moeda) => (v ? f(v) : '<span class="text-stone-400">—</span>');

/** "125 kg Pasta" */
const textoInsumo = (l) => `${quantidade(l.quantidade, l.produto_id)} ${nomeProduto(l.produto_id)}`;

function descricaoHTML(l) {
  const texto = esc(descricaoDaLinha(l, nomeProdutor, textoInsumo));
  const cor = l.produtor_id ? bolinha(corProdutor(l.produtor_id)) : '';
  const noCaixa = (sim) => (sim ? '<span class="selo selo-neutro shrink-0">no Caixa</span>' : '');
  if (l.tipo === 'insumo') return `<button type="button" class="flex cursor-pointer items-center gap-2 text-left font-medium underline-offset-2 hover:underline" data-entrega="${esc(l.insumo.entrega_id || l.insumo.id)}" aria-label="Mudar a entrega de insumos ${texto}">${cor}<span>${texto}</span>${noCaixa(ligados.entregas.has(l.insumo.entrega_id))}${icone('editar', 'size-4 shrink-0 text-stone-500')}</button>`;
  if (l.tipo === 'carga') return `<a href="#carga/${l.carga_id}" class="flex items-center gap-2 font-medium underline-offset-2 hover:underline">${cor}<span>${texto}</span></a>`;
  if (l.movimento.caixa_id) return `<a href="#extrato" class="flex items-center gap-2 font-medium underline-offset-2 hover:underline" title="Recebido no Extrato do Caixa: para mudar, abra o lançamento lá">${cor}<span>${texto}</span>${noCaixa(true)}</a>`;
  return `<button type="button" class="flex cursor-pointer items-center gap-2 text-left font-medium underline-offset-2 hover:underline" data-movimento="${l.movimento.id}" aria-label="Mudar o lançamento ${texto}">${cor}<span>${texto}</span>${noCaixa(ligados.movimentos.has(l.movimento.id))}${icone('editar', 'size-4 shrink-0 text-stone-500')}</button>`;
}

function linhaTabela(l) {
  const c = l.tipo === 'carga';
  const ins = l.tipo === 'insumo';
  const td = 'whitespace-nowrap px-1.5 py-2 text-right';
  return `<tr class="align-top">
    <td class="whitespace-nowrap px-1.5 py-2">${dataCompleta(l.data)}</td>
    <td class="min-w-40 px-1.5 py-2">${descricaoHTML(l)}${ins && l.pct_produtor < 100 ? `<span class="mt-0.5 block text-xs text-stone-600 dark:text-stone-400">${numero(l.pct_produtor, 2)}% de ${brl(l.total)} cobrado do produtor</span>` : ''}</td>
    <td class="min-w-28 px-1.5 py-2">${esc(l.nota || '')}</td>
    <td class="px-1.5 py-2">${esc(l.destino || '')}</td>
    <td class="${td}">${c ? numero(l.tbs, 1) : ''}</td>
    <td class="${td}">${c ? pct(l.pct) : ''}</td>
    <td class="${td}">${c ? numero(l.kg, 2) : ins ? numero(l.quantidade, 3) : ''}</td>
    <td class="${td}">${c && l.media != null ? media(l.media) : ''}</td>
    <td class="${td}">${c ? moeda(l.preco) : ins ? moeda(l.valor_unitario) : ''}</td>
    <td class="${td} text-brand-800 dark:text-brand-300">${valorOuTraco(l.credito)}</td>
    <td class="${td} text-amber-800 dark:text-amber-300">${valorOuTraco(l.debito)}</td>
    <td class="${td} font-semibold ${corSaldo(l.saldo)}">${moeda(l.saldo)}</td>
  </tr>`;
}

function linhaCartao(l) {
  const c = l.tipo === 'carga';
  return `<li class="rounded-xl border border-stone-200 p-3 text-sm dark:border-stone-800">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">${descricaoHTML(l)}
        <p class="mt-0.5 text-stone-600 dark:text-stone-400">${[dataCompleta(l.data), l.nota ? `Nota ${l.nota}` : '', l.destino].filter(Boolean).map(esc).join(' · ')}</p>
        ${l.tipo === 'insumo' ? `<p class="mt-0.5 tabular-nums text-stone-600 dark:text-stone-400">Insumo · ${l.pct_produtor < 100 ? `${numero(l.pct_produtor, 2)}% de ${brl(l.total)} cobrado do produtor` : 'descontado do produtor'} · ${brl(l.valor_unitario)} cada</p>` : ''}
        ${c ? `<p class="mt-0.5 tabular-nums text-stone-600 dark:text-stone-400">${numero(l.tbs, 1)} Tbs · ${pct(l.pct)} · ${numero(l.kg, 2)} kg${l.media != null ? ` · média ${media(l.media)}` : ''} · ${brl(l.preco)}/kg</p>` : ''}
      </div>
      <p class="shrink-0 text-right tabular-nums">
        ${l.credito ? `<span class="block font-semibold text-brand-800 dark:text-brand-300">+${brl(l.credito)}</span>` : ''}
        ${l.debito ? `<span class="block font-semibold text-amber-800 dark:text-amber-300">−${brl(l.debito)}</span>` : ''}
        <span class="block text-xs ${corSaldo(l.saldo)}">Saldo ${brl(l.saldo)}</span>
      </p>
    </div>
  </li>`;
}

// ---------- lançar ou mudar um recebimento / valor a receber
async function editarMovimento(mov, ctx) {
  const novo = !mov.id;
  const noCaixa = novo ? null : (await lerLigacao('resina_movimento_id', mov.id)).lancamentos[0] || null;
  const m = { tipo: 'credito', data: hojeISO(), valor: 0, descricao: '', nota: '', produtor_id: null, ...mov };
  const titulares = store.resina_titulares.filter((t) => t.ativo !== false || t.id === m.titular_id);
  const produtores = store.resina_produtores.filter((p) => p.ativo !== false || p.id === m.produtor_id);
  const d = dialogo({
    titulo: novo ? 'Lançar na conta corrente' : 'Mudar lançamento',
    corpo: `<form class="grid gap-4" novalidate>
      <fieldset><legend class="rotulo">O que é</legend>
        <div class="grid gap-2 sm:grid-cols-2">${TIPOS_MOVIMENTO.map(([v, t]) => `<label class="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-stone-200 px-3 dark:border-stone-700">
          <input type="radio" name="tipo" value="${v}" class="size-5 accent-brand-600" ${m.tipo === v ? 'checked' : ''}> ${t}</label>`).join('')}</div></fieldset>
      <div class="grid gap-3 sm:grid-cols-2">
        <div data-campo><label class="rotulo" for="mv-conta">Conta</label><select id="mv-conta" name="titular_id" class="campo">${titulares.map((t) =>
          `<option value="${t.id}" ${t.id === m.titular_id ? 'selected' : ''}>${esc(nomeTitular(t.id))}</option>`).join('')}</select></div>
        <div data-campo><label class="rotulo" for="mv-data">Data</label><input id="mv-data" name="data" type="date" class="campo" value="${m.data}"></div>
        <div data-campo><label class="rotulo" for="mv-valor">Valor (R$)</label><input id="mv-valor" name="valor" class="campo tabular-nums" inputmode="numeric" data-dinheiro value="${m.valor ? valorParaCampo(m.valor) : ''}" placeholder="0,00"></div>
        <div data-campo><label class="rotulo" for="mv-nota">Nota <span class="font-normal text-stone-600 dark:text-stone-400">(opcional)</span></label><input id="mv-nota" name="nota" class="campo" maxlength="80" value="${esc(m.nota || '')}"></div>
      </div>
      <div data-campo><label class="rotulo" for="mv-desc">Descrição</label><input id="mv-desc" name="descricao" class="campo" maxlength="120" value="${esc(m.descricao || '')}" placeholder="Ex.: PIX recebido, depósito"></div>
      <div data-campo><label class="rotulo" for="mv-prod">Produtor <span class="font-normal text-stone-600 dark:text-stone-400">(opcional)</span></label><select id="mv-prod" name="produtor_id" class="campo">
        <option value="">Nenhum (vale para a conta toda)</option>${produtores.map((p) => `<option value="${p.id}" ${p.id === m.produtor_id ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></div>
      ${camposRecebimento(noCaixa, novo)}
      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
        ${novo ? '' : `<button type="button" class="btn-neutro text-red-700 dark:text-red-400" data-excluir-mov>${icone('lixo')} Excluir</button>`}
        <span class="flex-1"></span>
        <button type="submit" class="btn-primario">${icone('check')} ${novo ? 'Lançar' : 'Salvar'}</button>
      </div>
    </form>`,
  });
  const f = d.querySelector('form');
  mascaraDinheiro(f.valor);
  ligarRecebimento(f);
  f.valor.focus();

  f.querySelector('[data-excluir-mov]')?.addEventListener('click', async () => {
    d.close();
    if (!(await confirmar(`O lançamento de ${brl(m.valor)} em ${dataCompleta(m.data)} será excluído.${noCaixa ? ' A entrada ligada a ele no Caixa também.' : ''}`, { botao: 'Excluir', perigo: true }))) return;
    try {
      const voltarCaixa = await desligar('resina_movimento_id', m.id);
      const voltarMov = await excluirMovimento(m.id);
      const desfazer = async () => { await voltarMov(); await voltarCaixa(); };
      toast(noCaixa ? 'Lançamento excluído (e a entrada no Caixa)' : 'Lançamento excluído', { acao: desfazendo(desfazer, ctx.atualizar) });
      ctx.atualizar();
    } catch (err) { toast(err.message, { tipo: 'erro' }); }
  });

  f.onsubmit = semRepetir(async (e) => {
    e.preventDefault();
    limparErros(f);
    const valor = lerValor(f.valor.value) || 0;
    if (!f.titular_id.value) return erroNoCampo(f, 'titular_id', 'Escolha a conta.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.data.value)) return erroNoCampo(f, 'data', 'Escolha a data.');
    if (!(valor > 0)) return erroNoCampo(f, 'valor', 'Informe o valor.');
    if (valor > VALOR_MAXIMO) return erroNoCampo(f, 'valor', `O valor máximo é ${valorMaximoTexto()}.`);
    const caixa = lerRecebimento(f, erroNoCampo);
    if (!caixa) return;
    try {
      const salvo = await salvarMovimento({
        ...(novo ? {} : { id: m.id }),
        titular_id: f.titular_id.value, tipo: f.tipo.value === 'debito' ? 'debito' : 'credito', data: f.data.value, valor,
        descricao: f.descricao.value.trim(), nota: f.nota.value.trim(), produtor_id: f.produtor_id.value || null,
      });
      const texto = `Resina · ${salvo.descricao || 'Recebimento'}${salvo.produtor_id ? ` · ${nomeProdutor(salvo.produtor_id)}` : ''} (${titular(salvo.titular_id)?.nome || 'conta'})`;
      const voltarCaixa = await gravarRecebimento(salvo, caixa, texto);
      const desfazer = async () => { await voltarCaixa(); await salvo.desfazer(); };
      d.close();
      filtro.conta = salvo.titular_id;
      const noCaixaAgora = !caixa.semCaixa;
      toast(`${novo ? `Lançado: ${brl(valor)}` : 'Lançamento atualizado'}${noCaixaAgora ? ' (também no Caixa)' : ''}`, { acao: desfazendo(desfazer, ctx.atualizar) });
      ctx.atualizar();
    } catch (err) { toast(err.message, { tipo: 'erro' }); }
  });
}
