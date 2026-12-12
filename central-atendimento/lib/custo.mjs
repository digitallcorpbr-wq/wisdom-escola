// Estimativa de custo e trava diária. Os preços vêm do .env (US$ por milhão de tokens)
// e servem só para ESTIMAR. O valor oficial é o que aparece no console da Anthropic.
import { gravarLinha, lerLinhas } from "./ferramentas.mjs";

const n = (v, padrao) => (v === undefined || v === "" ? padrao : Number(v));

export class ControleCusto {
  constructor(env = process.env) {
    this.precos = {
      entrada: n(env.PRECO_ENTRADA, 4),
      saida: n(env.PRECO_SAIDA, 20),
      cacheLeitura: n(env.PRECO_CACHE_LEITURA, 0.2),
      cacheEscrita: n(env.PRECO_CACHE_ESCRITA, 5),
    };
    this.limiteDiario = n(env.LIMITE_DIARIO_USD, 2);
  }

  calcular(uso) {
    const p = this.precos;
    return (
      ((uso.input_tokens ?? 0) * p.entrada +
        (uso.output_tokens ?? 0) * p.saida +
        (uso.cache_read_input_tokens ?? 0) * p.cacheLeitura +
        (uso.cache_creation_input_tokens ?? 0) * p.cacheEscrita) /
      1_000_000
    );
  }

  registrar(uso, modelo) {
    const usd = this.calcular(uso);
    gravarLinha("uso.jsonl", {
      quando: new Date().toISOString(),
      modelo,
      entrada: uso.input_tokens ?? 0,
      saida: uso.output_tokens ?? 0,
      cacheLeitura: uso.cache_read_input_tokens ?? 0,
      cacheEscrita: uso.cache_creation_input_tokens ?? 0,
      usd,
    });
    return usd;
  }

  gastoHoje() {
    const hoje = new Date().toISOString().slice(0, 10);
    return lerLinhas("uso.jsonl")
      .filter((r) => r.quando.startsWith(hoje))
      .reduce((s, r) => s + r.usd, 0);
  }

  estourouLimite() {
    return this.gastoHoje() >= this.limiteDiario;
  }

  resumo() {
    const linhas = lerLinhas("uso.jsonl");
    const total = linhas.reduce((s, r) => s + r.usd, 0);
    return {
      estimadoHojeUSD: Number(this.gastoHoje().toFixed(4)),
      estimadoTotalUSD: Number(total.toFixed(4)),
      limiteDiarioUSD: this.limiteDiario,
      chamadas: linhas.length,
    };
  }
}
