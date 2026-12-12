// Coleta o texto dos SITES PÚBLICOS listados em config/sites.txt
// e grava a base em conhecimento/base.json. Uso: npm run coletar
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ARQUIVO_BASE, dividirEmTrechos } from "../lib/conhecimento.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const ARQUIVO_SITES = path.resolve(AQUI, "..", "config", "sites.txt");
const MAX_PAGINAS_POR_SITE = Number(process.env.MAX_PAGINAS_POR_SITE ?? 60);
const AGENTE = "WisdomCentralColetor/0.1";

export function lerSites(texto) {
  return texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

const ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ccedil: "ç", atilde: "ã", otilde: "õ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", acirc: "â", ecirc: "ê", ocirc: "ô", agrave: "à" };

export function decodificar(t) {
  return t
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n.toLowerCase()] ?? m);
}

export function extrairTexto(html) {
  const titulo = decodificar((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim());
  const corpo = html
    .replace(/<(script|style|noscript|svg|iframe|template|title|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|br|header|footer)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const texto = decodificar(corpo)
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 2)
    .join("\n");
  return { titulo, texto };
}

export function extrairLinks(html, base) {
  const links = new Set();
  for (const m of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(m[1], base);
      if (u.host !== base.host || !/^https?:$/.test(u.protocol)) continue;
      if (/\.(jpg|jpeg|png|gif|webp|svg|pdf|zip|mp4|mp3|css|js|ico|woff2?)$/i.test(u.pathname)) continue;
      u.hash = "";
      links.add(u.toString());
    } catch {
      /* link inválido */
    }
  }
  return links;
}

async function regrasRobots(origem) {
  try {
    const r = await fetch(new URL("/robots.txt", origem), { headers: { "user-agent": AGENTE } });
    if (!r.ok) return [];
    const proibidos = [];
    let valeParaTodos = false;
    for (const linha of (await r.text()).split(/\r?\n/)) {
      const [chave, ...resto] = linha.split(":");
      const valor = resto.join(":").trim();
      if (/^user-agent$/i.test(chave.trim())) valeParaTodos = valor === "*";
      else if (valeParaTodos && /^disallow$/i.test(chave.trim()) && valor) proibidos.push(valor);
    }
    return proibidos;
  } catch {
    return [];
  }
}

export async function coletarSite(inicio, maxPaginas = MAX_PAGINAS_POR_SITE) {
  const origem = new URL(inicio);
  const proibidos = await regrasRobots(origem);
  const fila = [origem.toString()];
  const visitados = new Set();
  const trechos = [];
  while (fila.length && visitados.size < maxPaginas) {
    const url = fila.shift();
    if (visitados.has(url)) continue;
    visitados.add(url);
    if (proibidos.some((p) => new URL(url).pathname.startsWith(p))) continue;
    try {
      const r = await fetch(url, { headers: { "user-agent": AGENTE }, redirect: "follow" });
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("text/html")) continue;
      const html = await r.text();
      const { titulo, texto } = extrairTexto(html);
      for (const t of dividirEmTrechos(texto)) trechos.push({ url, titulo: titulo || url, texto: t });
      for (const l of extrairLinks(html, new URL(url))) if (!visitados.has(l)) fila.push(l);
      console.log(`  ✓ ${url}`);
    } catch (e) {
      console.log(`  ✗ ${url} (${e.message})`);
    }
  }
  return trechos;
}

async function principal() {
  const sites = lerSites(fs.existsSync(ARQUIVO_SITES) ? fs.readFileSync(ARQUIVO_SITES, "utf8") : "");
  if (sites.length === 0) {
    console.log("Nenhum site em config/sites.txt. Coloque um endereço por linha e rode de novo.");
    process.exit(1);
  }
  const todos = [];
  for (const site of sites) {
    console.log(`Coletando ${site} ...`);
    todos.push(...(await coletarSite(site)));
  }
  // remove trechos repetidos (menus e rodapés que aparecem em todas as páginas)
  const contagem = new Map();
  for (const t of todos) contagem.set(t.texto, (contagem.get(t.texto) ?? 0) + 1);
  const unicos = [];
  const jaUsado = new Set();
  for (const t of todos) {
    if (contagem.get(t.texto) > 3 && jaUsado.has(t.texto)) continue;
    jaUsado.add(t.texto);
    unicos.push(t);
  }
  fs.mkdirSync(path.dirname(ARQUIVO_BASE), { recursive: true });
  fs.writeFileSync(
    ARQUIVO_BASE,
    JSON.stringify({ geradoEm: new Date().toISOString(), sites, trechos: unicos }, null, 1),
  );
  console.log(`\nPronto: ${unicos.length} trechos salvos em conhecimento/base.json`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) principal();
