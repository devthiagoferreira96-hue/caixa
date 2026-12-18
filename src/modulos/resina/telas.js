// Telas do módulo Resina (registradas no roteador junto com as do Caixa)
import producao from './producao.js';
import painel from './painel.js';
import cargas from './cargas.js';
import carga from './carga.js';
import cadastros from './cadastros.js';
import contaCorrente from './conta-corrente.js';
import insumos from './insumos.js';
import extratoProdutor from './extrato-produtor.js';

export const TELAS_RESINA = { painel, resina: producao, cargas, carga, 'resina-cadastros': cadastros, 'conta-corrente': contaCorrente, 'extrato-produtor': extratoProdutor, insumos };
