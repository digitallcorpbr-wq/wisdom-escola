// Tela da central: voz do próprio navegador (grátis) para ouvir e falar.
// Reconhecimento de fala: Chrome ou Edge. Síntese de voz: qualquer navegador moderno.
(() => {
  const $ = (id) => document.getElementById(id);
  const conversaEl = $("conversa");
  const botaoMic = $("microfone");
  const rotuloMic = $("rotuloMic");
  const seletorVoz = $("voz");
  const velocidade = $("velocidade");
  const continua = $("continua");
  const acoes = $("acoes");

  const sessaoId = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now() + Math.random());
  let ocupado = false;
  let ouvindo = false;
  let filaFala = 0;

  // ---------- Exibição ----------
  function adicionarFala(quem, texto = "") {
    const el = document.createElement("div");
    el.className = `fala ${quem}`;
    el.textContent = texto;
    conversaEl.appendChild(el);
    conversaEl.scrollTop = conversaEl.scrollHeight;
    return el;
  }

  function estado(novo) {
    botaoMic.classList.toggle("ouvindo", novo === "ouvindo");
    botaoMic.classList.toggle("falando", novo === "falando");
    botaoMic.disabled = novo === "pensando";
    rotuloMic.textContent =
      { ouvindo: "Ouvindo… (toque para parar)", falando: "Falando… (toque para interromper)", pensando: "Pensando…" }[novo] ||
      "Toque para falar";
  }

  // ---------- Voz (síntese) ----------
  const sintese = window.speechSynthesis;
  let vozes = [];
  function carregarVozes() {
    if (!sintese) return;
    vozes = sintese.getVoices().filter((v) => v.lang && v.lang.toLowerCase().startsWith("pt"));
    const nota = (v) =>
      (/natural|online/i.test(v.name) ? 4 : 0) +
      (/google/i.test(v.name) ? 3 : 0) +
      (/francisca|thalita|antonio|luciana|daniel/i.test(v.name) ? 2 : 0) +
      (v.lang.toLowerCase() === "pt-br" || v.lang.toLowerCase() === "pt_br" ? 2 : 0);
    vozes.sort((a, b) => nota(b) - nota(a));
    const salva = localStorage.getItem("voz");
    seletorVoz.innerHTML = "";
    for (const v of vozes) {
      const op = document.createElement("option");
      op.value = v.name;
      op.textContent = `${v.name} (${v.lang})`;
      if (v.name === salva) op.selected = true;
      seletorVoz.appendChild(op);
    }
  }
  if (sintese) {
    carregarVozes();
    sintese.onvoiceschanged = carregarVozes;
  }
  seletorVoz.onchange = () => localStorage.setItem("voz", seletorVoz.value);

  function falar(texto) {
    const limpo = texto.replace(/[*_#`>]/g, "").trim();
    if (!sintese || !limpo) return;
    const u = new SpeechSynthesisUtterance(limpo);
    u.lang = "pt-BR";
    u.rate = Number(velocidade.value);
    const voz = vozes.find((v) => v.name === seletorVoz.value) || vozes[0];
    if (voz) u.voice = voz;
    filaFala++;
    estado("falando");
    u.onend = u.onerror = () => {
      filaFala = Math.max(0, filaFala - 1);
      if (filaFala === 0 && !ocupado) aoTerminarDeFalar();
    };
    sintese.speak(u);
  }

  function pararDeFalar() {
    if (sintese) sintese.cancel();
    filaFala = 0;
  }

  function aoTerminarDeFalar() {
    estado("livre");
    if (continua.checked && reconhecimento) setTimeout(ouvir, 300);
  }

  // Divide o texto em frases enquanto chega, para começar a falar mais cedo.
  function criarLeitorDeFrases() {
    let pendente = "";
    return {
      adicionar(delta) {
        pendente += delta;
        let m;
        while ((m = pendente.match(/^([\s\S]*?[.!?…])(\s+)/))) {
          falar(m[1]);
          pendente = pendente.slice(m[0].length);
        }
      },
      finalizar() {
        if (pendente.trim()) falar(pendente);
        pendente = "";
      },
    };
  }

  // ---------- Conversa com o servidor ----------
  async function enviar(texto) {
    if (!texto.trim() || ocupado) return;
    pararDeFalar();
    ocupado = true;
    estado("pensando");
    adicionarFala("cliente", texto);
    const balao = adicionarFala("assistente", "");
    const leitor = criarLeitorDeFrases();
    try {
      const resp = await fetch("/api/conversa", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessaoId, texto }),
      });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
      const leitorStream = resp.body.getReader();
      const decodificador = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await leitorStream.read();
        if (done) break;
        buffer += decodificador.decode(value, { stream: true });
        let fim;
        while ((fim = buffer.indexOf("\n\n")) >= 0) {
          const bloco = buffer.slice(0, fim);
          buffer = buffer.slice(fim + 2);
          if (!bloco.startsWith("data: ")) continue;
          const ev = JSON.parse(bloco.slice(6));
          if (ev.tipo === "texto") {
            balao.textContent += ev.delta;
            leitor.adicionar(ev.delta);
            conversaEl.scrollTop = conversaEl.scrollHeight;
          } else if (ev.tipo === "ferramenta") {
            const nomes = { buscar_conhecimento: "consultando a base…", registrar_lead: "anotando seus dados…", enviar_link_matricula: "preparando o link…", transferir_para_humano: "chamando um consultor…" };
            adicionarFala("status", nomes[ev.nome] || ev.nome);
          } else if (ev.tipo === "link") {
            const a = document.createElement("a");
            a.href = ev.url;
            a.target = "_blank";
            a.rel = "noopener";
            a.textContent = ev.rotulo;
            acoes.appendChild(a);
          }
        }
      }
    } catch (e) {
      balao.textContent = "Não consegui falar com o servidor. Verifique se ele está rodando.";
      console.error(e);
    } finally {
      leitor.finalizar();
      ocupado = false;
      if (filaFala === 0) aoTerminarDeFalar();
    }
  }

  // ---------- Microfone (reconhecimento de fala) ----------
  const Reconhecimento = window.SpeechRecognition || window.webkitSpeechRecognition;
  const reconhecimento = Reconhecimento ? new Reconhecimento() : null;
  if (reconhecimento) {
    reconhecimento.lang = "pt-BR";
    reconhecimento.interimResults = true;
    reconhecimento.continuous = false;
    let parcial = null;
    reconhecimento.onresult = (e) => {
      let texto = "";
      let final = false;
      for (const r of e.results) {
        texto += r[0].transcript;
        if (r.isFinal) final = true;
      }
      if (!parcial) parcial = adicionarFala("status", "");
      parcial.textContent = texto;
      if (final) {
        parcial.remove();
        parcial = null;
        enviar(texto);
      }
    };
    reconhecimento.onend = () => {
      ouvindo = false;
      if (parcial) { parcial.remove(); parcial = null; }
      if (!ocupado && filaFala === 0) estado("livre");
    };
    reconhecimento.onerror = (e) => {
      if (e.error === "not-allowed") adicionarFala("status", "Permita o uso do microfone no navegador.");
    };
  } else {
    rotuloMic.textContent = "Microfone indisponível neste navegador — use o Chrome ou o Edge, ou digite abaixo";
  }

  function ouvir() {
    if (!reconhecimento || ouvindo || ocupado) return;
    pararDeFalar(); // interrompe a assistente quando o cliente quer falar
    try {
      reconhecimento.start();
      ouvindo = true;
      estado("ouvindo");
    } catch { /* já estava ouvindo */ }
  }

  botaoMic.onclick = () => {
    if (!reconhecimento) return;
    if (ouvindo) { reconhecimento.stop(); return; }
    ouvir();
  };

  $("formTexto").onsubmit = (e) => {
    e.preventDefault();
    const campo = $("texto");
    enviar(campo.value);
    campo.value = "";
  };

  // ---------- Início ----------
  fetch("/api/config")
    .then((r) => r.json())
    .then((cfg) => {
      document.title = `Atendimento — ${cfg.empresa}`;
      $("titulo").textContent = cfg.empresa;
      const modo = $("modo");
      if (cfg.modo === "demo") {
        modo.textContent = `Modo demonstração (sem custo, sem IA) · ${cfg.trechosNaBase} trechos na base`;
        modo.classList.add("demo");
      } else {
        modo.textContent = `Atendimento com ${cfg.assistente} · ${cfg.trechosNaBase} trechos na base`;
      }
      adicionarFala("assistente", cfg.saudacao);
      // O navegador só deixa falar depois de um clique; a saudação é lida na primeira interação.
      let saudou = false;
      const saudar = () => { if (!saudou) { saudou = true; falar(cfg.saudacao); } };
      document.addEventListener("click", saudar, { once: true, capture: true });
    });
})();
