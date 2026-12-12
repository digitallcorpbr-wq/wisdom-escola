// Central de atendimento por voz — servidor.
// A chave da API fica SÓ aqui no servidor (arquivo .env), nunca no navegador.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { BaseConhecimento } from "./lib/conhecimento.mjs";
import { DEFINICOES, executar, gravarLinha, lerLinhas } from "./lib/ferramentas.mjs";
import { montarPrompt, saudacao } from "./lib/prompt.mjs";
import { ControleCusto } from "./lib/custo.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PUBLICO = path.join(AQUI, "public");
const empresa = JSON.parse(fs.readFileSync(path.join(AQUI, "config", "empresa.json"), "utf8"));

const CONFIG = {
  porta: Number(process.env.PORTA ?? 3000),
  modelo: process.env.MODELO || "claude-opus-5-5",
  esforco: process.env.ESFORCO || "low",
  maxTurnos: Number(process.env.MAX_TURNOS_POR_CONVERSA ?? 30),
  temChave: Boolean(process.env.ANTHROPIC_API_KEY),
};

const base = BaseConhecimento.carregar();
const promptSistema = montarPrompt(empresa, base);
const custo = new ControleCusto();
const cliente = CONFIG.temChave ? new Anthropic() : null;
const sessoes = new Map(); // sessaoId -> { mensagens, turnos, inicio }

function enviarJSON(res, status, dados) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(dados));
}

async function lerCorpo(req) {
  let corpo = "";
  for await (const parte of req) {
    corpo += parte;
    if (corpo.length > 20_000) throw new Error("mensagem grande demais");
  }
  return JSON.parse(corpo || "{}");
}

// ---------- Modo demonstração (sem chave, sem custo) ----------
function respostaDemo(texto) {
  const achados = base.buscar(texto, 1);
  if (base.vazia) {
    return "Estou no modo demonstração e a base de conhecimento ainda está vazia. Coloque os sites em config barra sites ponto txt e rode a coleta.";
  }
  if (achados.length === 0) {
    return "Modo demonstração: não encontrei nada sobre isso nos sites. Com o Claude ligado, eu ofereceria o retorno de um consultor.";
  }
  const trecho = achados[0].texto.split("\n").slice(0, 3).join(" ").slice(0, 400);
  return `Modo demonstração. Encontrei isto em ${achados[0].titulo}: ${trecho}`;
}

// ---------- Atendimento com o Claude ----------
async function atenderComClaude(sessao, enviar) {
  let novasTentativas = 0;
  for (let passo = 0; passo < 6; passo++) {
    const stream = cliente.beta.messages.stream({
      model: CONFIG.modelo,
      max_tokens: 4000, // respostas faladas são curtas
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // se o modelo recusar por segurança, outro modelo continua
      cache_control: { type: "ephemeral" },
      output_config: { effort: CONFIG.esforco },
      system: [{ type: "text", text: promptSistema, cache_control: { type: "ephemeral" } }],
      tools: DEFINICOES,
      messages: sessao.mensagens,
    });
    stream.on("text", (delta) => enviar({ tipo: "texto", delta }));

    let mensagem;
    try {
      mensagem = await stream.finalMessage();
      novasTentativas = 0;
    } catch (erro) {
      if (erro instanceof Anthropic.APIError || novasTentativas++ >= 2) throw erro;
      continue; // conexão caiu ou entrada de ferramenta ilegível: tenta de novo
    }

    custo.registrar(mensagem.usage, CONFIG.modelo);

    if (mensagem.stop_reason === "refusal") {
      enviar({ tipo: "texto", delta: " Desculpe, não posso ajudar com isso. Posso te ajudar com nossos cursos?" });
      return;
    }

    sessao.mensagens.push({ role: "assistant", content: mensagem.content });

    if (mensagem.stop_reason === "pause_turn") continue;
    const usos = mensagem.content.filter((b) => b.type === "tool_use");
    if (usos.length === 0) return; // resposta final
    if (mensagem.stop_reason === "max_tokens") throw new Error("resposta cortada (max_tokens)");

    const resultados = [];
    for (const uso of usos) {
      enviar({ tipo: "ferramenta", nome: uso.name });
      const r = executar(uso.name, uso.input, { base, empresa, sessaoId: sessao.id });
      if (r.evento) enviar(r.evento);
      resultados.push({ type: "tool_result", tool_use_id: uso.id, content: r.conteudo, ...(r.erro ? { is_error: true } : {}) });
    }
    sessao.mensagens.push({ role: "user", content: resultados });
  }
}

async function conversa(req, res) {
  const { sessaoId, texto } = await lerCorpo(req);
  if (typeof sessaoId !== "string" || typeof texto !== "string" || !texto.trim()) {
    return enviarJSON(res, 400, { erro: "envie sessaoId e texto" });
  }

  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
  const enviar = (evento) => res.write(`data: ${JSON.stringify(evento)}\n\n`);

  let sessao = sessoes.get(sessaoId);
  if (!sessao) {
    sessao = { id: sessaoId, mensagens: [], turnos: 0, inicio: new Date().toISOString() };
    sessoes.set(sessaoId, sessao);
    gravarLinha("conversas.jsonl", { quando: sessao.inicio, sessaoId, modo: cliente ? "claude" : "demo" });
  }
  sessao.turnos++;

  try {
    if (!cliente) {
      enviar({ tipo: "texto", delta: respostaDemo(texto) });
    } else if (sessao.turnos > CONFIG.maxTurnos) {
      enviar({ tipo: "texto", delta: "Nossa conversa ficou longa. Vou pedir para um consultor continuar com você. Obrigada!" });
    } else if (custo.estourouLimite()) {
      enviar({ tipo: "texto", delta: "O limite de teste de hoje foi atingido. Um consultor vai continuar o seu atendimento." });
    } else {
      sessao.mensagens.push({ role: "user", content: texto.slice(0, 2000) });
      await atenderComClaude(sessao, enviar);
    }
  } catch (erro) {
    console.error("Erro no atendimento:", erro);
    let msg = "Tive um problema técnico agora. Pode repetir, por favor?";
    if (erro instanceof Anthropic.AuthenticationError) msg = "A chave da API está inválida. Confira o arquivo ponto env.";
    else if (erro instanceof Anthropic.RateLimitError) msg = "Estou com muitas conversas ao mesmo tempo. Tente de novo em instantes.";
    // desfaz a última fala para o histórico não ficar quebrado
    while (sessao.mensagens.length && sessao.mensagens.at(-1).role === "user") sessao.mensagens.pop();
    enviar({ tipo: "texto", delta: msg });
  }
  enviar({ tipo: "fim" });
  res.end();
}

function painel() {
  const conversas = lerLinhas("conversas.jsonl");
  const leads = lerLinhas("leads.jsonl");
  const links = lerLinhas("conversoes.jsonl");
  const encaminhamentos = lerLinhas("encaminhamentos.jsonl");
  return {
    modo: cliente ? "claude" : "demo",
    modelo: CONFIG.modelo,
    conversas: conversas.length,
    leads: leads.length,
    leadsQuentes: leads.filter((l) => l.temperatura === "quente").length,
    linksMatriculaEnviados: links.length,
    encaminhamentosHumano: encaminhamentos.length,
    taxaLead: conversas.length ? Number(((leads.length / conversas.length) * 100).toFixed(1)) : 0,
    custo: custo.resumo(),
    ultimosLeads: leads.slice(-20).reverse(),
  };
}

const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

const servidor = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "POST" && url.pathname === "/api/conversa") return await conversa(req, res);
    if (url.pathname === "/api/config") {
      return enviarJSON(res, 200, { modo: cliente ? "claude" : "demo", saudacao: saudacao(empresa), assistente: empresa.nomeAssistente, empresa: empresa.nome, trechosNaBase: base.trechos.length });
    }
    if (url.pathname === "/api/painel") return enviarJSON(res, 200, painel());

    const arquivo = url.pathname === "/" ? "index.html" : url.pathname === "/painel" ? "painel.html" : url.pathname.slice(1);
    const caminho = path.resolve(PUBLICO, arquivo);
    if (!caminho.startsWith(PUBLICO + path.sep) || !fs.existsSync(caminho)) {
      res.writeHead(404);
      return res.end("não encontrado");
    }
    res.writeHead(200, { "content-type": TIPOS[path.extname(caminho)] ?? "application/octet-stream" });
    fs.createReadStream(caminho).pipe(res);
  } catch (erro) {
    console.error(erro);
    if (!res.headersSent) enviarJSON(res, 500, { erro: "erro interno" });
    else res.end();
  }
});

servidor.listen(CONFIG.porta, () => {
  console.log(`\nCentral de atendimento: http://localhost:${CONFIG.porta}`);
  console.log(`Painel de resultados:   http://localhost:${CONFIG.porta}/painel`);
  console.log(`Modo: ${cliente ? `CLAUDE (${CONFIG.modelo}, esforço ${CONFIG.esforco})` : "DEMONSTRAÇÃO (sem chave, sem custo)"}`);
  console.log(`Base de conhecimento: ${base.trechos.length} trechos\n`);
});
