// Ferramentas que o Claude pode usar durante o atendimento.
// Todas gravam em arquivos locais (pasta dados/), sem custo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const PASTA_DADOS = path.resolve(AQUI, "..", "dados");

export function gravarLinha(arquivo, registro) {
  fs.mkdirSync(PASTA_DADOS, { recursive: true });
  fs.appendFileSync(path.join(PASTA_DADOS, arquivo), JSON.stringify(registro) + "\n");
}

export function lerLinhas(arquivo) {
  const p = path.join(PASTA_DADOS, arquivo);
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

export const DEFINICOES = [
  {
    name: "buscar_conhecimento",
    description:
      "Busca nos sites públicos e nos materiais públicos da escola. Use SEMPRE antes de falar de cursos, preços, " +
      "formas de pagamento, duração, certificado, endereço, horários ou qualquer fato da escola. " +
      "Se não encontrar, diga que vai confirmar com um consultor.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        consulta: { type: "string", description: "O que procurar, em poucas palavras. Ex.: 'curso de informática preço'" },
      },
      required: ["consulta"],
      additionalProperties: false,
    },
  },
  {
    name: "registrar_lead",
    description:
      "Registra o interessado para a equipe comercial. Só use depois que a pessoa AUTORIZAR o uso dos dados " +
      "(consentimento_lgpd = true). Chame de novo para atualizar se surgirem dados novos.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        nome: { type: "string" },
        telefone: { type: "string", description: "Com DDD. Vazio se não informado." },
        email: { type: "string", description: "Vazio se não informado." },
        curso_interesse: { type: "string" },
        melhor_horario: { type: "string", description: "Melhor horário para retorno. Vazio se não informado." },
        temperatura: { type: "string", enum: ["quente", "morno", "frio"], description: "quente = quer se matricular já" },
        objecoes: { type: "string", description: "Dúvidas ou objeções que a pessoa levantou. Vazio se nenhuma." },
        consentimento_lgpd: { type: "boolean", description: "true só se a pessoa autorizou expressamente" },
        resumo: { type: "string", description: "Resumo curto da conversa" },
      },
      required: ["nome", "curso_interesse", "temperatura", "consentimento_lgpd", "resumo"],
      additionalProperties: false,
    },
  },
  {
    name: "enviar_link_matricula",
    description: "Mostra na tela o link oficial de matrícula quando a pessoa quiser se matricular.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: { curso: { type: "string" } },
      required: ["curso"],
      additionalProperties: false,
    },
  },
  {
    name: "transferir_para_humano",
    description:
      "Encaminha para um consultor humano: quando a pessoa pedir, quando a dúvida não estiver na base, " +
      "em reclamação, negociação de valores ou assunto financeiro/jurídico.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        motivo: { type: "string" },
        contato: { type: "string", description: "Como o consultor deve falar com a pessoa. Vazio se não informado." },
      },
      required: ["motivo"],
      additionalProperties: false,
    },
  },
];

// Validação simples das entradas (o modelo pode mandar dados incompletos).
function validar(nome, entrada) {
  const def = DEFINICOES.find((d) => d.name === nome);
  if (!def) return `Ferramenta desconhecida: ${nome}`;
  if (typeof entrada !== "object" || entrada === null) return "Entrada inválida";
  for (const campo of def.input_schema.required) {
    if (!(campo in entrada)) return `Campo obrigatório ausente: ${campo}`;
  }
  for (const [campo, valor] of Object.entries(entrada)) {
    const tipo = def.input_schema.properties[campo]?.type;
    if (!tipo) return `Campo não esperado: ${campo}`;
    if (typeof valor !== tipo) return `Campo ${campo} deveria ser ${tipo}`;
    const opcoes = def.input_schema.properties[campo].enum;
    if (opcoes && !opcoes.includes(valor)) return `Valor inválido em ${campo}`;
  }
  return null;
}

/**
 * Executa uma ferramenta. Retorna { conteudo, erro, evento } — "evento" vai para a tela do cliente.
 */
export function executar(nome, entrada, { base, empresa, sessaoId }) {
  const problema = validar(nome, entrada);
  if (problema) return { conteudo: problema, erro: true };
  const agora = new Date().toISOString();

  switch (nome) {
    case "buscar_conhecimento": {
      const achados = base.buscar(entrada.consulta);
      if (achados.length === 0) {
        return { conteudo: "Nada encontrado na base pública sobre isso. Não invente: ofereça o retorno de um consultor." };
      }
      return {
        conteudo: JSON.stringify(achados.map(({ url, titulo, texto }) => ({ fonte: url, titulo, texto }))),
      };
    }
    case "registrar_lead": {
      if (entrada.consentimento_lgpd !== true) {
        return { conteudo: "Não registrado: falta a autorização da pessoa para usar os dados. Peça antes.", erro: true };
      }
      gravarLinha("leads.jsonl", { quando: agora, sessaoId, ...entrada });
      return { conteudo: "Lead registrado para a equipe comercial.", evento: { tipo: "lead" } };
    }
    case "enviar_link_matricula": {
      if (!empresa.linkMatricula) {
        return { conteudo: "Link de matrícula ainda não configurado. Ofereça o retorno de um consultor." };
      }
      gravarLinha("conversoes.jsonl", { quando: agora, sessaoId, curso: entrada.curso, etapa: "link_enviado" });
      return {
        conteudo: "Link mostrado na tela da pessoa.",
        evento: { tipo: "link", url: empresa.linkMatricula, rotulo: `Matricular-se: ${entrada.curso}` },
      };
    }
    case "transferir_para_humano": {
      gravarLinha("encaminhamentos.jsonl", { quando: agora, sessaoId, ...entrada });
      const whats = empresa.whatsappConsultor;
      return {
        conteudo: whats
          ? `Encaminhado. Informe que um consultor vai falar com a pessoa e que ela também pode chamar no WhatsApp ${whats}.`
          : "Encaminhado. Informe que um consultor vai retornar o contato.",
        evento: whats ? { tipo: "link", url: `https://wa.me/${whats.replace(/\D/g, "")}`, rotulo: "Falar com um consultor no WhatsApp" } : undefined,
      };
    }
  }
  return { conteudo: "Ferramenta não implementada", erro: true };
}
