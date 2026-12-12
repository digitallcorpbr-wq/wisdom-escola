// Base de conhecimento local: trechos dos sites públicos + arquivos manuais.
// Busca por palavras-chave (BM25) — roda no próprio servidor, sem custo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const PASTA_CONHECIMENTO = path.resolve(AQUI, "..", "conhecimento");
export const ARQUIVO_BASE = path.join(PASTA_CONHECIMENTO, "base.json");
const PASTA_MANUAL = path.join(PASTA_CONHECIMENTO, "manual");

const PALAVRAS_VAZIAS = new Set(
  ("a o as os um uma uns umas de da do das dos em na no nas nos por para pra com sem " +
    "e ou que se como mais menos muito pouco ser ter estar foi era sao sou esta isso isto " +
    "esse essa este esta aquele aquela me te lhe nos vos meu minha seu sua qual quais quando " +
    "onde quanto quero queria gostaria saber voce voces eu ele ela eles elas tem ha vai")
    .split(/\s+/),
);

export function normalizar(texto) {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ");
}

export function tokenizar(texto) {
  return normalizar(texto)
    .split(/\s+/)
    .filter((t) => t.length > 1 && !PALAVRAS_VAZIAS.has(t))
    .map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t)); // plural simples
}

export function dividirEmTrechos(texto, tamanho = 900) {
  const paragrafos = texto
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0);
  const trechos = [];
  let atual = "";
  for (const p of paragrafos) {
    if (atual && (atual + " " + p).length > tamanho) {
      trechos.push(atual);
      atual = "";
    }
    if (p.length > tamanho) {
      for (let i = 0; i < p.length; i += tamanho) trechos.push(p.slice(i, i + tamanho));
    } else {
      atual = atual ? atual + "\n" + p : p;
    }
  }
  if (atual) trechos.push(atual);
  return trechos;
}

function carregarManuais() {
  if (!fs.existsSync(PASTA_MANUAL)) return [];
  const itens = [];
  for (const nome of fs.readdirSync(PASTA_MANUAL)) {
    if (!/\.(md|txt)$/i.test(nome) || /^leia-me/i.test(nome)) continue;
    const texto = fs.readFileSync(path.join(PASTA_MANUAL, nome), "utf8");
    for (const t of dividirEmTrechos(texto)) {
      itens.push({ url: `manual/${nome}`, titulo: nome.replace(/\.(md|txt)$/i, ""), texto: t });
    }
  }
  return itens;
}

export class BaseConhecimento {
  constructor(trechos) {
    this.trechos = trechos;
    this.docs = trechos.map((t) => tokenizar(`${t.titulo} ${t.texto}`));
    this.df = new Map();
    for (const d of this.docs) for (const termo of new Set(d)) this.df.set(termo, (this.df.get(termo) ?? 0) + 1);
    this.mediaTam = this.docs.reduce((s, d) => s + d.length, 0) / Math.max(1, this.docs.length);
  }

  static carregar() {
    let doSite = [];
    if (fs.existsSync(ARQUIVO_BASE)) {
      doSite = JSON.parse(fs.readFileSync(ARQUIVO_BASE, "utf8")).trechos ?? [];
    }
    return new BaseConhecimento([...carregarManuais(), ...doSite]);
  }

  get vazia() {
    return this.trechos.length === 0;
  }

  /** Lista de páginas (título + endereço), para o índice no prompt. */
  indicePaginas(max = 60) {
    const vistos = new Map();
    for (const t of this.trechos) if (!vistos.has(t.url)) vistos.set(t.url, t.titulo);
    return [...vistos.entries()].slice(0, max).map(([url, titulo]) => ({ url, titulo }));
  }

  buscar(consulta, quantidade = 4) {
    const termos = [...new Set(tokenizar(consulta))];
    if (termos.length === 0 || this.vazia) return [];
    const N = this.docs.length;
    const k1 = 1.4;
    const b = 0.75;
    const pontuados = this.docs.map((doc, i) => {
      let pontos = 0;
      for (const termo of termos) {
        const freq = doc.filter((x) => x === termo).length;
        if (!freq) continue;
        const df = this.df.get(termo) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        pontos += (idf * freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * doc.length) / this.mediaTam));
      }
      return { i, pontos };
    });
    return pontuados
      .filter((p) => p.pontos > 0)
      .sort((a, b2) => b2.pontos - a.pontos)
      .slice(0, quantidade)
      .map((p) => ({ ...this.trechos[p.i], relevancia: Number(p.pontos.toFixed(2)) }));
  }
}
