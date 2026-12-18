// Dados de exemplo com a Resina, só para os testes dos painéis.
// O sistema não muda: o exemplo de quem começa do zero continua o mesmo (sem a Resina).
import { dadosIniciais } from '../../src/lib/exemplo.js';
import { criarConsultas } from '../../src/lib/consulta-local.js';
import { exemplosResina } from './exemplo-resina.js';

export function exemploComResina() {
  const banco = { tabelas: dadosIniciais({ comExemplo: true }) };
  const consultar = criarConsultas(banco);
  exemplosResina((tabela, obj) => consultar(tabela).insert(obj).executar().data[0]);
  return banco.tabelas;
}
