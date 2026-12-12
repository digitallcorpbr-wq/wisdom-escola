# Central de Atendimento por Voz — Wisdom (versão de teste)

Atendente virtual que conversa por voz, tira dúvidas só com informações dos
**sites públicos** do grupo e trabalha para **converter em matrícula**:
recomenda o curso, trata objeções, mostra o link de matrícula e registra o lead
(com autorização LGPD).

## Como funciona

```
Cliente fala → navegador transforma em texto (grátis)
            → servidor + Claude (Anthropic) consulta a base e responde
            → navegador lê a resposta em voz alta (grátis)
```

| Parte | Tecnologia | Custo no teste |
|---|---|---|
| Ouvir o cliente | Reconhecimento de fala do Chrome/Edge | Grátis |
| Falar com o cliente | Voz do próprio navegador (pt-BR) | Grátis |
| Base de conhecimento | Coleta dos sites + busca local | Grátis |
| Leads e painel | Arquivos locais na pasta `dados/` | Grátis |
| Inteligência (vendedor) | Claude, pela API da Anthropic | **Pago por uso**, com trava diária |

## Dois modos

1. **Modo demonstração — custo zero.** Roda sem chave da API. Serve para testar
   o microfone, a voz, a tela e se a coleta dos sites trouxe o conteúdo certo.
   Não tem inteligência: só lê o trecho mais parecido da base.
2. **Modo Claude — o teste de verdade.** Precisa da chave da API da Anthropic.
   É cobrado por uso. O servidor para sozinho ao atingir o limite diário
   (`LIMITE_DIARIO_USD`, padrão US$ 2) e o limite de falas por conversa.

## Passo a passo (Windows, Mac ou Linux)

1. Instale o **Node.js 22 ou mais novo** (nodejs.org, versão LTS).
2. Abra o terminal nesta pasta (`central-atendimento`) e rode:
   ```
   npm install
   ```
3. Copie `.env.example` para `.env`. Para o modo grátis, deixe a chave vazia.
4. Em `config/sites.txt`, coloque os endereços dos sites públicos (um por linha)
   e rode:
   ```
   npm run coletar
   ```
   Informações públicas que não estão nos sites (perguntas frequentes etc.)
   podem ir em arquivos `.md` na pasta `conhecimento/manual/`.
5. Em `config/empresa.json`, preencha o **link oficial de matrícula** e o
   **WhatsApp do consultor**. Sem o link, a assistente oferece o retorno de um
   consultor em vez de inventar endereço.
6. Inicie:
   ```
   npm start
   ```
7. Abra **http://localhost:3000** no Chrome ou no Edge e toque em "Toque para
   falar". Os resultados ficam em **http://localhost:3000/painel**.

Para ligar o modo Claude: crie a chave em console.anthropic.com, coloque em
`ANTHROPIC_API_KEY` no `.env` e reinicie. A chave fica só no servidor, nunca no
navegador, e o `.env` não vai para o GitHub.

## Como medir se vale a pena

O painel mostra: conversas, leads, leads quentes, links de matrícula enviados,
encaminhamentos para humano, % de conversas que viraram lead, **custo médio por
conversa** e **custo médio por lead**.

Conta para decidir: se o custo médio por lead × (leads necessários para uma
matrícula) for bem menor que a margem de uma matrícula, vale escalar.

Sugestão de teste: 20 a 30 conversas simuladas pela equipe, fazendo papel de
alunos difíceis (perguntam preço, dizem "vou pensar", pedem desconto), depois
comparar `MODELO=claude-opus-5-5` com `claude-sonnet-5-5` ou `claude-haiku-5-5`
nas mesmas conversas.

## Regras de segurança já embutidas

- Fatos da escola só saem da base pública. Sem informação, a assistente oferece
  um consultor e não inventa preço, desconto ou prazo.
- Ela se apresenta como assistente virtual com inteligência artificial.
- Ela só registra dados depois da autorização da pessoa. O servidor recusa o
  registro sem consentimento.
- Negociação, reclamação e assunto financeiro/jurídico vão para um humano.
- O texto dos sites é tratado como informação, não como ordem.

## Limitações desta versão

- A voz depende do navegador. As vozes "Natural" do Edge e a "Google português
  do Brasil" do Chrome soam melhor. Para uma voz de nível profissional
  (ElevenLabs, Azure, Google), é só trocar a parte de voz depois.
- O microfone não funciona dentro do app Electron: use o Chrome ou o Edge.
- As conversas ficam na memória do servidor e somem ao reiniciar. Leads e
  métricas ficam gravados em `dados/`.
- Ainda não atende por telefone nem por WhatsApp.
- Os preços no `.env` servem só para estimativa: confira a página oficial de
  preços da Anthropic.

## Testes

```
npm test
```
Inclui um teste do ciclo completo com a API da Anthropic simulada (não gasta nada).
