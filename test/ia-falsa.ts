// IA falsa para os testes: devolve respostas programadas e guarda os pedidos recebidos.

import type { ModeloIA, PedidoJSON, RespostaJSON } from '../src/ia/cliente.ts';
import { ErroIA } from '../src/ia/cliente.ts';

export type Roteiro = (pedido: PedidoJSON, indice: number) => unknown;

export class IAFalsa implements ModeloIA {
  readonly pedidos: PedidoJSON[] = [];
  private readonly roteiro: Roteiro;
  constructor(respostas: unknown[] | Roteiro) {
    this.roteiro = Array.isArray(respostas)
      ? (_p, i) => {
          if (i >= respostas.length) throw new Error('IAFalsa: acabaram as respostas programadas');
          return respostas[i];
        }
      : respostas;
  }
  async gerarJSON(pedido: PedidoJSON): Promise<RespostaJSON> {
    const i = this.pedidos.length;
    this.pedidos.push(pedido);
    const valor = this.roteiro(pedido, i);
    if (valor instanceof Error) throw valor;
    return { valor, uso: { chamadas: 1, tokensEntrada: 1000, tokensSaida: 500 } };
  }
}

export const recusa = (etapa = 'teste'): ErroIA => new ErroIA(etapa, 'o modelo recusou o pedido.');
