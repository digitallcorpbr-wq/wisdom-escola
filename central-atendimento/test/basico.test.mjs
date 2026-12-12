import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { BaseConhecimento, dividirEmTrechos, tokenizar } from "../lib/conhecimento.mjs";
import { coletarSite, extrairTexto, lerSites } from "../scripts/coletar-sites.mjs";
import { executar } from "../lib/ferramentas.mjs";
import { ControleCusto } from "../lib/custo.mjs";

const base = new BaseConhecimento([
  { url: "https://x/informatica", titulo: "Curso de Informática", texto: "Curso de informática básica com 6 meses de duração e certificado." },
  { url: "https://x/ingles", titulo: "Inglês", texto: "Aulas de inglês para iniciantes, turmas à noite." },
]);

test("tokenizar remove acentos e palavras vazias", () => {
  assert.deepEqual(tokenizar("Quero saber do curso de Informática"), ["curso", "informatica"]);
});

test("busca encontra o trecho certo", () => {
  const r = base.buscar("informática certificado");
  assert.equal(r[0].url, "https://x/informatica");
  assert.equal(base.buscar("culinária japonesa").length, 0);
});

test("dividir em trechos respeita o tamanho", () => {
  const t = dividirEmTrechos("a".repeat(2000));
  assert.ok(t.every((x) => x.length <= 900));
});

test("extrair texto ignora scripts e pega o título", () => {
  const { titulo, texto } = extrairTexto("<html><title>Cursos &amp; Matr&iacute;cula</title><script>x=1</script><p>Ol&aacute; mundo</p></html>");
  assert.equal(titulo, "Cursos & Matrícula");
  assert.equal(texto, "Olá mundo");
  assert.deepEqual(lerSites("# comentário\nhttps://a.com\n\n"), ["https://a.com"]);
});

test("coleta segue links do mesmo site e respeita robots.txt", async () => {
  const srv = http.createServer((req, res) => {
    const paginas = {
      "/": '<title>Início</title><p>Bem-vindo</p><a href="/cursos">Cursos</a><a href="/admin">x</a><a href="https://outro.com">fora</a>',
      "/cursos": "<title>Cursos</title><p>Informática e inglês</p>",
      "/admin": "<title>Admin</title><p>secreto</p>",
    };
    if (req.url === "/robots.txt") { res.end("User-agent: *\nDisallow: /admin"); return; }
    if (!paginas[req.url]) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(paginas[req.url]);
  });
  await new Promise((r) => srv.listen(0, r));
  const trechos = await coletarSite(`http://127.0.0.1:${srv.address().port}/`, 10);
  srv.close();
  const textos = trechos.map((t) => t.texto).join(" ");
  assert.match(textos, /Informática/);
  assert.doesNotMatch(textos, /secreto/);
});

test("lead sem consentimento não é registrado", () => {
  const r = executar("registrar_lead", { nome: "Ana", curso_interesse: "Inglês", temperatura: "quente", consentimento_lgpd: false, resumo: "x" }, { base, empresa: {}, sessaoId: "t" });
  assert.equal(r.erro, true);
});

test("entrada inválida de ferramenta é recusada", () => {
  assert.equal(executar("buscar_conhecimento", {}, { base, empresa: {} }).erro, true);
  assert.equal(executar("registrar_lead", { nome: "A", curso_interesse: "B", temperatura: "fervendo", consentimento_lgpd: true, resumo: "r" }, { base, empresa: {} }).erro, true);
});

test("link de matrícula sem configuração não inventa endereço", () => {
  const r = executar("enviar_link_matricula", { curso: "Inglês" }, { base, empresa: { linkMatricula: "" } });
  assert.equal(r.evento, undefined);
});

test("cálculo de custo", () => {
  const c = new ControleCusto({ PRECO_ENTRADA: "4", PRECO_SAIDA: "20", PRECO_CACHE_LEITURA: "0.2", PRECO_CACHE_ESCRITA: "5" });
  const usd = c.calcular({ input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0 });
  assert.equal(Number(usd.toFixed(4)), 6.2); // 4 + 2 + 0.2
});
