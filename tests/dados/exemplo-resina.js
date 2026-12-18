// =====================================================================
// Dados de exemplo do módulo Resina (entram junto com "Começar com dados de exemplo").
// Fictícios, mas com cara de verdade: 2 safras e meia, produção mais alta no calor,
// produtores com arrendamento diferente, insumos todo mês e recebimentos na conta corrente.
// Sempre os mesmos números (sorteio com semente fixa), para os testes repetirem.
// =====================================================================
import { CORES_PRODUTOR } from '../../src/modulos/resina/tabelas.js';

function sorteio(semente = 42) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const centavos = (v) => Math.round(v * 100) / 100;

/** Quanto cada mês rende (janeiro = 0). A resina escorre mais no calor. */
const SAZONAL = [1.15, 1.1, 1.0, 0.85, 0.65, 0.45, 0.4, 0.5, 0.7, 0.9, 1.05, 1.15];

/** `inserir(tabela, obj)` devolve a linha gravada (com id). `hoje` = Date. */
export function exemplosResina(inserir, hoje = new Date()) {
  const r = sorteio(2026);
  const entre = (a, b) => a + r() * (b - a);

  const fazendas = ['Fazenda Boa Vista', 'Sítio Santa Rita', 'Fazenda Pinheiral'].map((nome, i) =>
    inserir('resina_fazendas', { nome, proprietario: i === 1 ? 'Família Souza' : '' }).id);
  const titulares = [
    inserir('resina_titulares', { nome: 'Agropecuária Pinhal', documento: '12.345.678/0001-90' }).id,
    inserir('resina_titulares', { nome: 'Maria Souza', documento: '123.456.789-00' }).id,
  ];
  const produtores = [
    ['Antônio Pereira', 40, 0, 1.15], ['Benedito Lima', 35, 0, 0.9], ['Carlos e Filhos', 40, 1, 1.35],
    ['Dirceu Ramos', 30, 1, 0.7], ['Edson Moraes', 45, 2, 1.0], ['Francisco Alves', 35, 2, 0.55],
  ].map(([nome, arrendamento, fazenda, forca], i) => ({
    id: inserir('resina_produtores', { nome, arrendamento, cor: CORES_PRODUTOR[i] }).id, arrendamento, fazenda, forca,
  }));
  const motoristas = ['Zé do Caminhão', 'Valdir', 'Rogério'].map((nome) => inserir('resina_motoristas', { nome, telefone: '' }).id);
  const caminhoes = [['ABC-1D23', 'Mercedes 1113', 190], ['XYZ-9K87', 'VW 24.250', 230]].map(([nome, descricao, capacidade]) =>
    inserir('resina_caminhoes', { nome, descricao, capacidade }).id);
  const produtos = [
    ['Estimulante (pasta ácida)', 'kg', 9.8, 'kg'], ['Saco plástico coletor', 'un', 0.45, 'un'], ['Fita de estria', 'pacote', 32, 'pacote'],
  ].map(([nome, unidade, valor_unitario]) => ({ id: inserir('resina_produtos', { nome, unidade, valor_unitario }).id, valor_unitario }));
  const destinos = ['Resinas do Sul · Itapeva', 'Química Paraná · Ponta Grossa'];

  // safras: duas inteiras para trás e a atual até hoje
  const anoSafra = hoje.getMonth() >= 7 ? hoje.getFullYear() : hoje.getFullYear() - 1;
  const inicio = new Date(anoSafra - 2, 7, 1);
  const precoDaSafra = (d) => {
    const s = (d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1) - (anoSafra - 2);
    return [6.2, 7.1, 7.85][Math.min(2, Math.max(0, s))];
  };
  for (let s = 0; s < 3; s++) inserir('resina_precos', { inicio: `${anoSafra - 2 + s}-08-01`, valor_kg: [6.2, 7.1, 7.85][s] });

  let numero = {};
  let vez = 0;
  const arrPorMes = new Map(); // arrendamento a receber por conta e mês (para os recebimentos)
  for (let d = new Date(inicio); d <= hoje; d.setDate(d.getDate() + Math.round(entre(6, 11)))) {
    const sazonal = SAZONAL[d.getMonth()];
    const fazenda = (vez++ + (r() < 0.2 ? 1 : 0)) % 3;
    const daFazenda = produtores.filter((p) => p.fazenda === fazenda);
    const naCarga = daFazenda.filter(() => r() < 0.85);
    if (!naCarga.length) naCarga.push(daFazenda[0]);
    const caminhao = r() < 0.6 ? 0 : 1;
    const capacidade = caminhao ? 230 : 190;
    const itens = naCarga.map((p) => ({ p, tbs: Math.max(3, Math.round(entre(18, 55) * sazonal * p.forca * 2) / 2) }));
    // não passa da capacidade do caminhão
    let tbs = itens.reduce((s, i) => s + i.tbs, 0);
    if (tbs > capacidade) { const k = capacidade / tbs; itens.forEach((i) => { i.tbs = Math.max(1, Math.round(i.tbs * k * 2) / 2); }); tbs = itens.reduce((s, i) => s + i.tbs, 0); }
    const kgTb = entre(188, 206);
    const peso_chegada = Math.round(tbs * kgTb);
    const pesouNaFazenda = r() < 0.4;
    const data = iso(d);
    const ano = data.slice(0, 4);
    numero[ano] = (numero[ano] || 0) + 1;
    const titular_id = fazenda === 1 ? titulares[1] : titulares[0];
    const preco_kg = precoDaSafra(d);
    const carga = inserir('resina_cargas', {
      data, numero: numero[ano], fazenda_id: fazendas[fazenda], motorista_id: motoristas[Math.floor(r() * 3)], caminhao_id: caminhoes[caminhao],
      preco_kg, peso_chegada, peso_fazenda: pesouNaFazenda ? Math.round(peso_chegada * entre(1.0, 1.025)) : null, peso_base: 'chegada',
      kg_nota: null, nota: String(1000 + Object.values(numero).reduce((a, b) => a + b, 0)), destino: destinos[r() < 0.7 ? 0 : 1], titular_id, obs: '',
      criado_em: new Date(`${data}T10:00:00`).toISOString(),
    });
    let arr = 0;
    for (const { p, tbs: t } of itens) {
      inserir('resina_carga_itens', { carga_id: carga.id, produtor_id: p.id, tbs: t, arrendamento: p.arrendamento, kg_manual: null, preco_produtor: null, preco_arrendamento: null });
      arr += (peso_chegada * (t / tbs)) * preco_kg * p.arrendamento / 100;
    }
    const chave = `${titular_id}|${data.slice(0, 7)}`;
    arrPorMes.set(chave, (arrPorMes.get(chave) || 0) + arr);
  }

  // insumos: uma entrega por mês para cada produtor (menos no inverno, quando a produção cai)
  for (let d = new Date(inicio.getFullYear(), inicio.getMonth(), 5); d <= hoje; d = new Date(d.getFullYear(), d.getMonth() + 1, 5)) {
    const sazonal = SAZONAL[d.getMonth()];
    for (const p of produtores) {
      if (r() < 0.12) continue;
      const entrega_id = crypto.randomUUID();
      const data = iso(new Date(d.getFullYear(), d.getMonth(), 3 + Math.floor(r() * 20)));
      if (new Date(`${data}T00:00:00`) > hoje) continue; // nada no futuro
      const titular_id = p.fazenda === 1 ? titulares[1] : titulares[0];
      // Francisco gasta insumo demais para o que produz (para o alerta do painel ter o que mostrar)
      const exagero = p.fazenda === 2 && p.forca < 0.6 ? 2.1 : 1;
      const linhas = [
        [0, Math.round(entre(60, 110) * sazonal * p.forca * exagero)],
        [1, Math.round(entre(300, 700) * sazonal * p.forca)],
        [2, Math.max(1, Math.round(entre(1, 4) * p.forca))],
      ];
      for (const [n, quantidade] of linhas) {
        if (quantidade <= 0) continue;
        const valor_unitario = produtos[n].valor_unitario;
        inserir('resina_insumos', {
          data, produtor_id: p.id, produto_id: produtos[n].id, quantidade, valor_unitario, valor_total: centavos(quantidade * valor_unitario),
          titular_id, entrega_id, pct_produtor: n === 0 ? 50 : 100, nota: '', obs: '', criado_em: new Date(`${data}T11:00:00`).toISOString(),
        });
      }
    }
  }

  // recebimentos do arrendamento: no mês seguinte, quase tudo (fica sempre um pouco a receber)
  for (const [chave, valor] of arrPorMes) {
    const [titular_id, mes] = chave.split('|');
    const [a, m] = mes.split('-').map(Number);
    const quando = new Date(a, m, 10);
    if (quando > hoje) continue;
    inserir('resina_movimentos', {
      data: iso(quando), tipo: 'credito', valor: centavos(valor * entre(0.97, 1.0)), titular_id, produtor_id: null,
      descricao: `Arrendamento de ${p2(m)}/${a}`, nota: '', criado_em: new Date(`${iso(quando)}T12:00:00`).toISOString(),
    });
  }
}
