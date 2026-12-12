// Testa o ciclo completo do servidor com uma API da Anthropic SIMULADA (sem custo).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function sse(res, eventos) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const e of eventos) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
}
const inicio = (id) => ({ type: "message_start", message: { id, type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0 } } });
const fimMsg = (motivo) => [{ type: "message_delta", delta: { stop_reason: motivo, stop_sequence: null }, usage: { output_tokens: 50 } }, { type: "message_stop" }];

test("servidor: busca na base, responde em streaming e registra custo", async () => {
  const pedidos = [];
  const api = http.createServer(async (req, res) => {
    let corpo = "";
    for await (const p of req) corpo += p;
    const b = JSON.parse(corpo);
    pedidos.push(b);
    const ultima = b.messages.at(-1);
    if (Array.isArray(ultima.content) && ultima.content[0]?.type === "tool_result") {
      return sse(res, [inicio("m2"), { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Temos o curso de informática. " } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Quer se matricular?" } },
        { type: "content_block_stop", index: 0 }, ...fimMsg("end_turn")]);
    }
    sse(res, [inicio("m1"), { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "tu1", name: "buscar_conhecimento", input: {} } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"consulta":"curso informática"}' } },
      { type: "content_block_stop", index: 0 }, ...fimMsg("tool_use")]);
  });
  await new Promise((r) => api.listen(0, r));

  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "central-"));
  fs.cpSync(path.resolve("."), pasta, { recursive: true, filter: (s) => !s.includes(`${path.sep}dados${path.sep}`) && !s.endsWith(".env") });
  fs.writeFileSync(path.join(pasta, "conhecimento", "manual", "cursos.md"), "Curso de Informática: 6 meses, com certificado.");
  const porta = 3900 + Math.floor(Math.random() * 90);
  const srv = spawn(process.execPath, ["server.mjs"], {
    cwd: pasta,
    env: { ...process.env, ANTHROPIC_API_KEY: "teste", ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.address().port}`, PORTA: String(porta) },
  });
  await new Promise((r) => srv.stdout.on("data", (d) => String(d).includes("Base de conhecimento") && r()));

  try {
    const resp = await fetch(`http://127.0.0.1:${porta}/api/conversa`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessaoId: "s1", texto: "Tem curso de informática?" }) });
    const corpo = await resp.text();
    const eventos = corpo.split("\n\n").filter(Boolean).map((l) => JSON.parse(l.slice(6)));
    const texto = eventos.filter((e) => e.tipo === "texto").map((e) => e.delta).join("");
    assert.equal(texto, "Temos o curso de informática. Quer se matricular?");
    assert.ok(eventos.some((e) => e.tipo === "ferramenta" && e.nome === "buscar_conhecimento"));
    assert.equal(pedidos.length, 2);
    assert.equal(pedidos[0].model, "claude-opus-5-5");
    assert.equal(pedidos[0].fallbacks, "default");
    assert.equal(pedidos[0].output_config.effort, "low");
    assert.match(pedidos[1].messages.at(-1).content[0].content, /6 meses/); // resultado veio da base
    const painel = await (await fetch(`http://127.0.0.1:${porta}/api/painel`)).json();
    assert.equal(painel.conversas, 1);
    assert.ok(painel.custo.estimadoTotalUSD > 0);
  } finally {
    srv.kill();
    api.close();
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});
