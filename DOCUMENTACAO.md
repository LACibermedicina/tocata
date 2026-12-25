# Tocata — documentação técnica (v0.15.0-alpha)

## 1. Estrutura
```
server.js              API, contas, RBAC, LGPD, estáticos (Node 22, sem npm)
lib/music.mjs          núcleo musical (notação Tocata, várias músicas por arquivo, resumo) — navegador e servidor
lib/omr.js             leitura de partitura no servidor: Claude, Gemini, OpenAI, OpenAI compatível, Pollinations (AI_ORDER, com continuação e fallback); OMR_URL opcional
lib/senha.js           política de senhas, tokens de link (servidor e testes)
lib/omr-prompt.mjs     instrução de transcrição (várias músicas por arquivo) — fonte única para navegador e servidor
front/src/*.js         interface (ES modules) → front/build.mjs → public/index.html (um arquivo)
  main.js              seções, estação de prática, interface do player (app.listen/pause/seek)
  biblioteca.js        anexar e transcrever, lista estilo playlist, playlists, menus, janelas, revisão, player
  library.js           armazenamento: LocalLibrary (localStorage) e ServerLibrary (API)
  covers.js            capas e forma de onda geradas da música
  music.js             reexporta lib/music.mjs
  importers.js         MusicXML, MXL (zip via DecompressionStream), MIDI
  instruments.js       extensões, transposição, tabelas de dedilhado, caminhos de corda (Viterbi)
  synth.js             síntese Web Audio + transporte com loop contínuo + WAV
  pitch.js             MPM (McLeod) + segmentação em ataques + análise offline
  judge.js             avaliação nota a nota, pontuação, estrelas, aluno simulado
  game.js              palco em Canvas: fall notes, pista por corda, partitura rolante
  three-view.js        dedilhado 3D procedural
  omr.js               PDF → imagens (pdf.js) e provedores de leitura (artefato / servidor)
  server-mode.js       login, link de convite/nova senha, troca obrigatória, seção Conta (perfil, senha, sessões, turmas, usuários e credenciais, auditoria)
  i18n.js              textos em PT, EN, ES, IT, FR
public/privacidade.html, favicon.svg, robots.txt
tests/music.test.mjs   20 testes · tests/senha.test.js 7 · tests/omr.test.js 14 (provedores simulados, lotes com qpdf, estrutura por pdftotext) · tests/api.test.js 52 testes (sobe uma IA simulada na porta 3998)
deploy/                bootstrap-vps.sh, atualizar.sh, setup-vps.sh, remote-deploy.sh, nginx-tocata.conf, backup.sh
tools/                 publicar-tocata.sh, configurar-secrets.sh (rodam no Mac)
```

## 2. Modelo de notas e notação Tocata
`{ title, composer, tempo, timeSig:[n,d], keyFifths, parts:[{ name, notes:[{ midi, start, dur, measure, lyric? }] }], measureStarts }`
`start` e `dur` em tempos de semínima; `midi` em altura escrita da partitura (para instrumentos transpositores a conversão é feita só na exibição e no dedilhado).

Texto (o que a IA devolve e o editor mostra):
```
@title Ode à Alegria
@tempo 100
@time 4/4
@key 0
@part Melodia
E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:q. D4:e D4:h
```
Durações `w h q e s t`, `.`/`..` pontuadas, `3` quiáltera; pausa `r:q`; acorde `C4+E4+G4:h`; ligadura `E4:q~ E4:e` (inclusive entre compassos); letra `G4_Bri-`. O validador acusa compasso com soma errada (anacruse e último compasso podem ser menores).

## 3. Leitura (OMR) e várias músicas por arquivo
- **Formato:** cada música começa em `@title` e traz `@pages` (páginas do arquivo). `splitPieces(texto)` separa as músicas; `mergePageChunks(páginas)` junta a leitura página a página: linhas antes do primeiro `@title` de uma página continuam a música anterior, partes com o mesmo nome são unidas e títulos iguais em sequência são tratados como continuação. Música sem título recebe o nome do arquivo.
- **claude.ai (artefato):** cada página (até 40, 1400 px) vai à capacidade `sample`; a instrução da página seguinte diz em que música e com quais partes a anterior terminou (`pageNote`).
- **Servidor (assíncrono):** `POST /api/importacoes` (corpo bruto PDF/PNG/JPG/WEBP até 20 MB, `X-Arquivo` com o nome) responde 202 e grava o arquivo em `DATA_DIR/uploads/imp-<id>.<ext>`. Uma fila (`OMR_CONCORRENCIA`, padrão 2) manda o PDF inteiro ao primeiro provedor de IA disponível (ver 4.1); se a resposta parar por tamanho, pede até 3 continuações a partir da última linha completa; se o provedor falhar, tenta o próximo. Cada música vira uma linha em `partituras` (com `importacao_id`, `paginas`, `resumo`, `revisar`). `GET /api/importacoes/:id` dá o estado e as músicas criadas; leituras interrompidas por reinício voltam para a fila. `POST /api/omr` (síncrono) continua disponível e devolve também `pecas`.
- **Revisão:** a janela "Revisar transcrição" mostra as páginas do original (cache da sessão ou `GET /api/importacoes/:id/arquivo`, renderizado com pdf.js só no intervalo `@pages`) ao lado do texto, com validação ao vivo.

### 3.1 Biblioteca e playlists
- Música: `{ id, title, composer, origin (arquivo), kind: mine|class|demo, summary, pages, importId, review }`. `summary` (= coluna `resumo`) tem duração, compassos, andamento, compasso, partes, 48 pontos de contorno da melodia (forma de onda) e as 3 classes de altura mais longas (cores da capa).
- Playlists fixas: Minhas músicas, Da minha turma (servidor), Exemplos. Playlists do usuário guardam ids em ordem (`demo:<id>` para exemplos). API: `GET/POST /api/playlists`, `PUT /api/playlists/:id` (nome e/ou itens, substitui a ordem), `DELETE`. Itens são validados: só músicas que o usuário pode ver, sem repetição, até 1000.
- Sem servidor (claude.ai ou arquivo local), a mesma interface grava em `localStorage` (`tocata.lib.songs`, `tocata.lib.playlists`).
- Player: `app.listen(fração | 'resume')`, `pause`, `seek`, `progress`; ao terminar uma música a fila segue (repetir lista/música, aleatório).

## 4. Áudio e avaliação
- **Detecção:** MPM com NSDF, clareza ≥ 0,85 (ao vivo) / 0,8 (offline), faixa 70–1500 Hz. Janela 2048 (ao vivo) e 1024 @ 22 050 Hz com salto 128 (offline).
- **Ataques:** 3 quadros estáveis no mesmo semitom; nota repetida detectada por queda de energia abaixo de 45 % do pico e retomada acima de 70 %.
- **Janela de tempo:** perfeito ±80 ms, bom ±150 ms (intermediário). Iniciante ±100/±180 ms, avançado ±60/±110 ms.
- **Afinação:** nota certa = mesmo semitom; perfeito exige |cents| ≤ 50/35/20 conforme o nível; dica de afinação acima de 60 % da tolerância.
- **Pontos:** 100 perfeito, 60 bom, multiplicador 1 + ⌊combo/10⌋ até ×4. Estrelas: ≥ 60 %, ≥ 80 %, ≥ 95 % de precisão ((perfeitos + 0,6·bons) / avaliadas). XP = pontos / 10.
- **Latência:** ajuste em Ajustes (padrão 120 ms) descontado dos ataques do microfone.
- **Modo Espera:** o relógio para em cada nota até o acerto; acerto na 2ª tentativa vale "bom".


## 4.0.1 Formação e adaptação para instrumento
- **Notação:** `@instrumentation <formação>` (ex.: "Canto e piano", "Piano", "Coral SATB") no cabeçalho da música; `@clef G|F|C` logo depois de cada `@part`; `@instrument <id>` marca uma adaptação (a estação de prática abre nesse instrumento, sem mudar a preferência salva).
- **Reconhecimento:** a leitura por IA informa a formação e a clave de cada pauta. Sem essa informação, `detectarFormacao()` deduz pelas alturas (mediana abaixo de Lá2 → clave de fá) e pelos nomes das pautas (Mão direita/esquerda → piano; Canto/Voz + piano → canto e piano; Soprano/Contralto/Tenor/Baixo → coral). O resumo da música guarda `formacao`, `claves` e `sugerido`; a lista mostra "Canto e piano 𝄞𝄢" e o seletor de pauta da prática mostra a clave.
- **Adaptar (menu "…" → "Adaptar para instrumento…"):** cria uma nova música a partir desta, escolhendo instrumento, fonte (melodia = voz mais aguda da pauta do canto ou da pauta mais aguda; baixo = voz mais grave; uma pauta; todas as pautas para instrumentos polifônicos) e tonalidade (ajustar para caber, preferindo o tom original; manter o tom mudando só de oitava; ou ±1–5 semitons). Mostra a extensão resultante e quantas notas ficam fora. A cópia não é apagada se o arquivo original for lido de novo. Função: `adaptar(score, instrumento, { fonte, transpor })` em `lib/music.mjs`.

## 4.0.2 Seleção múltipla, pastas e partitura de concerto
- **Seleção:** botão "Selecionar" no topo da lista; clique (ou Espaço na caixa) marca, Shift+clique marca o intervalo. A barra de ações oferece selecionar todas da vista, limpar, adicionar à playlist, pastas, fundir em concerto, remover da playlist (numa playlist) e excluir (só as próprias músicas).
- **Pastas:** etiquetas das músicas (`partituras.etiquetas`, JSON; até 12 por música, 40 caracteres cada). Aparecem em "Pastas" na barra lateral, cada uma como uma vista própria; uma música pode estar em várias. `POST /api/partituras/lote` com `{ acao: 'excluir'|'etiquetar'|'desetiquetar', ids, etiquetas }` (até 1000 ids; ignora as de outros donos, exceto para admin); `PUT /api/partituras/:id` aceita `etiquetas` (substitui).
- **Concerto:** `fundir(itens, { titulo })` em `lib/music.mjs` junta as músicas como partes de uma partitura (cada pauta de cada música vira uma parte), com `@instrument` por parte; usa compasso, andamento e tom da primeira e a grade de compassos da mais longa, e avisa quando compasso, andamento, tom ou número de compassos diferem. Na prática, cada parte do acompanhamento toca com a voz do próprio instrumento, e escolher uma parte troca para o instrumento dela.

## 4.0.3 Partitura na prática e verificação da transcrição
- **Sincronia:** o cursor e a partitura acompanham o som que sai do alto-falante: o desenho desconta a latência de saída do áudio (`AudioContext.outputLatency + baseLatency`, ~10–40 ms com fio, 150–300 ms no Bluetooth). O julgamento das notas tocadas continua no relógio do áudio, com a latência do microfone ajustável à parte.
- **Partitura completa:** na vista "Partitura", todas as pautas da música, com clave (sol/fá/dó), armadura, acordes completos, linhas suplementares e barras atravessando o sistema; a parte escolhida fica destacada e as notas tocadas ganham a cor do resultado. "Pautas na partitura" (grupo Visual) isola: todas as pautas, só a parte escolhida ou só a voz que se toca (a vista antiga, com a melodia na oitava do instrumento).
- **Verificação:** `diagnosticar(texto)` (lib/music.mjs) aponta compassos cuja soma não fecha (opções: pôr/tirar ponto, metade da duração, prolongar/encurtar a última, completar com pausa), notas fora do campo harmônico do tom, em choque de 2ª menor/7ª maior com o que soa junto ou que não formam acorde (maior, menor, com sétima, diminuto) com as notas atacadas junto, quando um vizinho de ±1–2 semitons encaixa claramente melhor (numa dupla em choque, só a de fora do tom é apontada), e saltos isolados de mais de uma oitava. Cada opção traz edições `{ line, col, len, novo }` que `aplicarEdicoes` aplica só ao token, preservando o resto do texto. É uma heurística: passagens cromáticas curtas e retardos ficam de fora para evitar alarmes falsos.
- **Tela "Verificar transcrição"** (menu "…"): páginas do original à esquerda; à direita, cada ponto com o compasso "como foi transcrito" e "com a correção" em pauta, as opções, "Manter como está" e "Ver no original" (rola até a página proporcional ao compasso); o texto completo também pode ser editado. "Aprovar transcrição" marca como verificada.
- **Status:** `partituras.verificada` (NULL = não se aplica, 0 = não verificada, 1 = verificada) e `verificada_em`. Lidas por IA nascem com 0 (inclusive as antigas, migradas); adaptações e fusões de uma não verificada também; `PUT /api/partituras/:id { verificada }` marca ou desmarca (auditado como `transcricao_verificada`). A lista mostra "Transcrição não verificada · N pontos a conferir" ou "✓ Verificada"; a prática mostra o aviso no subtítulo. O resumo traz `pontos` (número de pontos suspeitos).

## 4.1 Provedores de IA (leitura de partituras)
Tentados na ordem de `AI_ORDER` (padrão `anthropic,gemini,openai,openai_alt,pollinations,pollinations_free`); entram só os configurados, e `OMR_URL` (Audiveris) vem sempre antes. Se um falha (chave, cota, sobrecarga, tempo) ou responde sem nenhuma nota reconhecível (texto comum, só a letra, recusa), o próximo é tentado; o início da resposta descartada vai para o log (`[omr] … resposta sem notas`); a mensagem final lista o erro de cada um (sem as chaves). O motor usado fica na auditoria (`omr`, `importacao_concluida`).

| Nome em AI_ORDER | Variáveis | PDF | Observações |
|---|---|---|---|
| `anthropic` | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (`claude-sonnet-5-5`), `ANTHROPIC_BASE_URL` | sim | até 64 mil tokens por resposta |
| `gemini` | `GEMINI_API_KEY` (AIza… ou AQ.…, no cabeçalho `x-goog-api-key`), `GEMINI_MODEL` (`gemini-flash-latest`), `GEMINI_FALLBACK_MODELS` (lista), `GEMINI_BASE_URL` | sim (inline, até 20 MB) | modelo reserva quando o principal dá erro; chave recusada (401/403) pula direto para o próximo provedor |
| `openai` | `OPENAI_API_KEY`, `OPENAI_MODEL` (`gpt-4o-mini`), `OPENAI_BASE_URL`, `OPENAI_MAX_TOKENS` (16000) | sim (`file`) | |
| `openai_alt` | `OPENAI_ALT_API_KEY`, `OPENAI_ALT_BASE_URL`, `OPENAI_ALT_MODEL`, `OPENAI_ALT_MAX_TOKENS` | depende | qualquer API compatível com OpenAI (OpenRouter, Groq, DeepSeek, Azure…) |
| `pollinations` | `POLLINATIONS_API_KEY` (sk_…), `POLLINATIONS_MODEL` (`openai`), `POLLINATIONS_BASE_URL` (`https://gen.pollinations.ai/v1`) | depende do modelo | imagens funcionam; PDF depende do modelo por trás |
| `pollinations_free` | `AI_POLLINATIONS_ANON=true`, `POLLINATIONS_FREE_MODEL` | depende | sem chave, limitada por IP: último recurso |

**PDFs com camada de texto (estrutura pelo próprio arquivo):** antes de qualquer chamada à IA, o servidor roda `pdftotext -layout` (pacote `poppler-utils`, na imagem Docker; `PDFTOTEXT_BIN` muda o caminho) e analisa cada página: título = primeira linha curta no alto (ex.: "001"); andamento impresso (`q = 120 | 4X`, `h = 120`, `q. = 110`) convertido para semínimas por minuto; página com partitura = glifos de fonte musical ou andamento; papel = `piano` se há chave `{` (duas pautas ligadas), `canto` se há linhas de letra, senão `partitura`. Páginas seguidas com o mesmo título formam uma música; páginas sem partitura (capa, prefácio, índice) são puladas. A estrutura é usada quando é confiável (≥ 80% das páginas com partitura têm título, títulos não se repetem como cabeçalho corrido, nenhuma música com mais de 8 páginas). Nesse modo (`lerPorMusica`), cada música é extraída com `qpdf` e enviada sozinha à IA com `grupoNote` (título exato, papel de cada página, andamento); na montagem (`montarMusica`) o `@title` e o `@tempo` vêm do PDF, e a troca de papel (canto → piano) recomeça no compasso 1, então canto e piano ficam na mesma música, sincronizados. Página que a IA deixar de fora é relida sozinha. O checkpoint (`modo: 'musica'`) permite retomar depois de um reinício. Sem `pdftotext`, ou com estrutura não confiável (PDF digitalizado), vale a leitura em lotes abaixo.

**PDFs longos (hinários, coletâneas):** com mais de `OMR_PAGINAS_POR_LOTE` páginas (padrão 4), o servidor divide o PDF com `qpdf` (instalado na imagem Docker) e lê um lote de cada vez, informando à IA as páginas reais do arquivo e a música em andamento (título e pautas), para que a continuação na página seguinte não vire outra música. Cada página da resposta começa com `@pagina N`; página que faltar na resposta é relida sozinha, e páginas sem partitura vêm como `@vazio`. Página que começa sem título, ou que repete no alto o título ou o número da música anterior (cabeçalho repetido), é continuação; na montagem, "12", "Hino 12", "12 – Castelo Forte" e "Castelo Forte" seguidos são a mesma música, mas "12 – A" e "12 – B" não. Cada página começa também com `@compasso N` (primeiro compasso da página): numeração seguindo = continuação (mesmos nomes de parte, compassos emendados); `@compasso 1` numa música que já tem notas = a mesma música recomeçando com outras pautas, como o hinário que traz a melodia com a letra numa página e o piano na seguinte: as partes soam juntas (nome repetido vira "Canto (2)"). O andamento fica em `importacoes.progresso` ("lidas/total") e aparece na tela; o ponto de retomada (textos dos lotes já lidos) fica em `importacoes.parcial`, e depois de um reinício do servidor a leitura continua do último lote salvo, sem reler nem pagar de novo as páginas anteriores. Um lote que falhe em todos os provedores não derruba a importação: as páginas vão no aviso final. Provedor sem crédito, com chave inválida ou modelo inexistente sai da fila no resto da importação. `POST /api/importacoes/:id/reler` lê de novo o arquivo guardado e substitui as músicas só quando a nova leitura termina; `DELETE /api/importacoes/:id/partituras` apaga as músicas do arquivo e mantém o original (ambos no menu "…" de uma música importada).

Comuns: `OMR_MAX_TOKENS` (teto por resposta, 32000), `OMR_TIMEOUT_MS` (300000), `AI_PER_HOUR` (leituras por usuário por hora). `ADMIN_EMAIL`, se definido, aparece como contato no "Esqueci a senha".

## 5. Instrumentos e dedilhados
| Instrumento | Extensão (altura real) | Transposição | Tabela |
|---|---|---|---|
| Piano | Dó3–Dó6 (vista) | — | dedo 1–5 por posição de mão |
| Flauta doce soprano | Dó5–Ré7 | soa 8ª acima | barroca, 8 furos (polegar e meio-furo) |
| Flauta transversal | Dó4–Lá6 | — | Boehm simplificado, 11 chaves |
| Sax alto / tenor | Ré♭3–Lá♭5 / Lá♭2–Mi♭5 | Mi♭ / Si♭ | 18 chaves, palmas e oitava |
| Clarinete | Ré3–Si♭5 | Si♭ | chalumeau + clarim (registro) |
| Violão / ukulele | Mi2–Sol5 / Dó4–Lá5 | — | corda, casa e dedo por menor deslocamento (Viterbi) |
| Violino | Sol3–Mi6 | — | 1ª posição, dedos 1–4 |
| Voz | Dó3–Sol5 | — | escala de alturas com bola da afinação ao vivo |

A peça é deslocada por oitavas para caber na extensão, perto da região confortável de cada instrumento. Ajuste fino: Ajustes → Transpor.

## 6. API
Todas as rotas que alteram dados exigem o cabeçalho `X-Tocata: 1` (proteção contra envio cruzado). Sessão em cookie `tocata_sid` (teste: `tocata_sid_teste`), HttpOnly, SameSite=Lax, 30 dias.

| Método e rota | Quem | Função |
|---|---|---|
| GET /healthz · /versao | todos | saúde e versão |
| GET /api/sessao | todos | usuário atual |
| POST /api/auth/cadastro | todos | nome, email, senha (8+), `consentimento: true` |
| POST /api/auth/login · /sair · /senha | todos / logado | login por e-mail ou usuário; 10 tentativas/15 min por login; 5 senhas erradas seguidas bloqueiam a conta 15 min; trocar a senha encerra as outras sessões |
| POST /api/auth/link/consultar · /api/auth/link/usar | todos | `{ token }` do link de convite/nova senha; usar define a senha (e o consentimento, se faltar) e abre a sessão |
| GET /api/omr/status · POST /api/omr | logado | leitura por IA (síncrona) |
| POST /api/importacoes · GET /api/importacoes · GET/DELETE /api/importacoes/:id | dono (admin) | anexar e transcrever em segundo plano; até 5 leituras em andamento por usuário |
| GET /api/importacoes/:id/arquivo | dono, turma, admin | arquivo original para a revisão |
| GET/POST /api/playlists · PUT/DELETE /api/playlists/:id | dono | playlists |
| GET/POST /api/partituras · GET/PUT/DELETE /api/partituras/:id | dono, turma (leitura), admin | biblioteca |
| GET/POST /api/praticas | logado | resultados das práticas |
| GET/POST /api/turmas · POST /api/turmas/:id/alunos · DELETE …/alunos/:aluno · POST …/partituras · GET …/progresso | professor (as suas), admin (todas) | turmas |
| GET /api/admin/usuarios?q=&papel=&situacao= | admin, root | lista com situação (ativo, desativado, convite pendente, bloqueado), último acesso e nº de sessões |
| POST /api/admin/usuarios | admin, root | `{ nome, email?, usuario?, papel }` → conta sem senha + link de convite (72 h) |
| GET · PATCH /api/admin/usuarios/:id | admin, root | detalhe (sessões, links pendentes, turmas, eventos) · nome, e-mail, usuário, papel, ativo, trocar_senha |
| POST · DELETE /api/admin/usuarios/:id/link | admin, root | gera link de nova senha (24 h; encerra as sessões, salvo `encerrar_sessoes:false`) · revoga |
| DELETE /api/admin/usuarios/:id/sessoes · POST …/desbloquear · POST …/excluir | admin, root | encerrar sessões · desbloquear · excluir a conta (`{ senha }` de quem exclui) |
| GET /api/admin/auditoria?usuario_id=&acao=&limite= | admin, root | registros com o nome de quem fez |
| PATCH /api/eu/perfil · GET /api/eu/sessoes · DELETE /api/eu/sessoes/:id · POST /api/eu/sessoes/encerrar-outras | logado | corrigir nome/e-mail (e-mail exige a senha) · sessões ativas |
| GET /api/eu/exportar · POST /api/eu/excluir | logado | LGPD: portabilidade e eliminação |

## 7. Papéis
| Ação | aluno | professor | admin | root |
|---|---|---|---|---|
| Praticar, biblioteca própria, exportar/excluir conta | ✓ | ✓ | ✓ | (não exclui) |
| Criar turma, atribuir partitura, ver progresso | | as suas | todas | todas |
| Criar usuário, editar, desativar, gerar link de senha, encerrar sessões, desbloquear, excluir | | | aluno e professor | inclui admin |

Ninguém altera a própria conta nem o root pela administração (o root muda só por `npm run reset-root`).

## 7.1 Credenciais
- **Senhas:** scrypt (N=16384). Mínimo de 8 caracteres (aluno), 10 (professor), 12 (admin e root), máximo 128; recusadas senhas comuns (também com acento, pontuação ou número no fim), sequências e repetições, e senhas que contêm o nome, o usuário ou o e-mail (`lib/senha.js`). Sem exigência de símbolos nem troca periódica (NIST SP 800-63B).
- **Troca obrigatória:** `trocar_senha` (senha inicial do root ou exigida pelo admin) faz a API responder 403 `{ trocar_senha: true }` a tudo, exceto sessão, `/api/auth/*`, `/api/eu/*` e `/api/omr/status`.
- **Links de uso único:** convite (72 h) ou nova senha (24 h). Só o SHA-256 do token fica em `credenciais_temp`; o token vai no fragmento `#definir-senha=` (não chega aos logs do Nginx) e a interface o apaga da barra de endereço. Gerar um link novo invalida o anterior; trocar a senha invalida os pendentes.
- **Sessões:** guardam IP, navegador e último uso (gravado a cada 5 min). O identificador mostrado é o prefixo do hash, nunca o token. Desativar a conta, receber link de nova senha ou definir senha por link encerra todas; trocar a senha encerra as outras.
- **Bloqueio:** 5 senhas erradas seguidas → `bloqueado_ate` (+15 min), auditado como `conta_bloqueada`; o admin pode desbloquear. Somam-se os limites em memória (30/15 min por IP, 10/15 min por login).

## 8. LGPD
Consentimento versionado (`2026-12-01`) gravado no cadastro ou no aceite do convite (conta criada pelo admin começa sem consentimento); áudio do microfone nunca sai do aparelho; arquivos anexados ficam em `uploads/` com permissão 600 e só o dono (ou alunos da turma da música, ou admin) os vê; exportação JSON completa (inclui playlists e importações); exclusão em cascata (arquivos enviados, músicas, playlists, importações, práticas, vínculos, sessões) e remoção do IP na auditoria; backups por 14 dias; política em `/privacidade`.


## v0.10 — erros, notificações, créditos tm3d, projetos (tracks)

**Log de erros.** `registrarErro()` grava em `erros` (rota, status, mensagem, detalhe técnico) e devolve o código `E` + id com 5 dígitos. A resposta ao usuário traz só `Não foi possível concluir agora. Código do erro: E00042.` (`{ erro, codigo }`); a importação guarda `Código do erro: …` em `importacoes.erro`. Usuário e administradores ativos recebem notificação (`notificacoes`). Rotas: `GET /api/admin/erros?codigo=E00042&pendentes=1`, `POST /api/admin/erros/:codigo/resolver`. Todo erro sem `status` capturado no roteador vira código. `GET /api/omr/status` só lista `engines` para administradores.

**Notificações.** `GET /api/eu/notificacoes` (50 últimas + `nao_lidas`), `POST /api/eu/notificacoes/lidas`. Guardam-se até 200 por usuário.

**Créditos (tm3d).** Colunas `usuarios.creditos` (padrão 100), `creditos_usados`, `promocional`, `renovacoes`, `codigo_teste`; tabela `consumo`. `debitar(uid, recurso, quantidade)` com `CUSTOS` padrão: `ia_pagina` 0,2 (por página lida pela IA; na importação, cobrada pelo progresso, sem cobrar de novo na retomada — `importacoes.cobrado`), `armazenamento_mb` 0,05 (por MB enviado), `pratica` 0,01, `partitura` 0,02 (criar, ou editar o texto). `TM3D_CUSTOS='{"ia_pagina":0.3}'` ajusta. Sem saldo (e não administrador nem promocional): `402` em `/api/omr`, `/api/importacoes` e `reler`. Promocional: quando o saldo chega a 0, soma 100 e conta uma renovação. Estrelas = `floor(creditos_usados / 100)`. Avisos por notificação: recarga, saldo ≤ 10, saldo esgotado, renovação, nova estrela. Rotas: `GET /api/eu/creditos` (saldo, usados, médias por dia e por uso, por recurso, custos, últimos usos), `GET /api/admin/creditos`, `GET|POST /api/admin/codigos`, `DELETE /api/admin/codigos/:codigo`; `PATCH /api/admin/usuarios/:id` aceita `creditos_ajuste` e `promocional`; `POST /api/auth/cadastro` aceita `codigo` (tabela `codigos_teste` com limite de usos, ou `TM3D_CODIGOS` separados por vírgula). `/api/sessao` traz `usuario.creditos` para o cabeçalho.

**Projetos (melodia + harmonia).** `POST /api/importacoes` com `X-Projeto` (8–40 caracteres), `X-Projeto-Total` e `X-Projeto-Ordem`. Cada parte é lida sozinha e guarda o texto em `importacoes.resultado`; quando todas terminam (lidas ou com erro), `fecharProjeto` junta com `juntarPartes()` (lib/music.mjs): arquivos com uma música cada viram uma música; com várias, casam pelo título/número (`mesmaMusica`, números comparados como número). As partes dos arquivos seguintes entram com `@compasso 1` (paralelas). As músicas ficam na primeira parte lida; `GET /api/importacoes/:id` de qualquer parte devolve o estado do conjunto (`projeto.partes`). Reler relê todas as partes.

**Interface.** `front/src/dicas.js`: rótulo ao passar o mouse/focar (350 ms) e explicação com seta (`data-explica`, 1,5 s); abre e fecha os painéis `.pop` da barra de prática. A barra de tracks (`#trk-bar`) substitui o seletor de parte (que continua oculto, como fonte do estado); `st.mudas` silencia tracks do acompanhamento.


## v0.11 — título pelo leiaute, letra por sistema, tracks por instrumento

**Leiaute (`leiauteDoXml`).** `pdftohtml -xml -i` (poppler-utils; `PDFTOHTML_BIN` muda o caminho) dá, para cada texto, posição, fonte e tamanho (negrito pela família da fonte ou `<b>`). Fontes musicais (Opus, Maestro, Petrucci, Bravura…) e glifos são ignorados. Título = maior fonte no alto (28% superiores) da página, acima de 1,15× o tamanho do corpo do texto, ou negrito; pedaços colados juntam sem espaço. Letra = linhas de texto do tamanho do corpo, com hífens e prolongamentos (`_`) entre as sílabas; linhas próximas formam o bloco de um sistema e a 1ª linha de cada bloco é a 1ª estrofe (`letra: [por sistema]`, `estrofes`). Uma página com letra e sem chave é de canto. `estruturaDoTexto(texto, leiaute)` usa o título do leiaute e, sem ele, a 1ª linha curta do `pdftotext`. `grupoNote` passa à IA a letra por sistema.

**Tracks.** Diretiva `@track <instrumento>` na parte: pautas com o mesmo `@track` formam uma track (piano, órgão, harpa). `tracksDe(score)` → `[{ nome, partes, instrumento }]`; sem `@track`, "Mão direita/esquerda", "Piano MD/ME", "RH/LH" viram a track Piano. `parteDaTrack(score, tk)` soma as notas das pautas numa parte (`pautas: [índices]`). Na prática, `st.trk` é a track escolhida; `#part` lista as tracks; a partitura destaca as pautas da track (`game.minhas`) e desenha a chave entre pautas da mesma track. Track de piano tocada no piano fica na altura escrita (sem ajuste de oitava).


## v0.12 — limite de uso da IA (pausa e retomada) e pautas por clave

**Limite de uso.** `postJSON` guarda `status`, `codigo` (ex.: `RESOURCE_EXHAUSTED`, `insufficient_quota`), `espera` (RetryInfo `retryDelay` do Gemini ou cabeçalho `Retry-After`) e `porDia` (cota diária). `lerPartitura(…, { limites })` trata 429/503 (que não sejam falta de crédito) como limite passageiro: o motor fica de fora até `agora + espera` (mínimo `OMR_ESPERA_MIN_MS`, 20 s; cota do dia `OMR_ESPERA_DIA_MS`, 1 h) e os outros motores são tentados; se todos estão no limite, lança `{ pausa: ms }`. `comEspera()` espera ali mesmo pausas de até `OMR_ESPERA_MAX_MS` (150 s). Pausa maior — ou nenhum provedor com crédito (`semCredito`, 3 h) — sai de `lerEmLotes` com `parcial` (o texto já lido), `feitas`, `total` e, no modo por música, `musicas`/`lidas`. O ponto de parada já está no checkpoint (`aoSalvar`).

**Importação pausada.** `processar` → `pausar()`: grava as músicas já lidas (`gravarMusicas(…, { final: false })`), põe `status='pausada'`, `retomar_em`, `pausas`, aviso com a hora (fuso `TZ`, padrão America/Sao_Paulo) e o código do erro, notifica na 1ª pausa e agenda a retomada (também no início do servidor). Depois de `OMR_PAUSAS_MAX` (48) pausas, fica o que foi lido. `gravarMusicas` grava aos poucos: `importacoes.gravadas` guarda `[{ id, k }]` (k = título normalizado + ordem) desta leitura; músicas já gravadas não se repetem, cada nova substitui a de mesmo título da leitura anterior, e no fim saem as que sobraram da anterior. O status `pausada` entrou no CHECK da tabela (a migração refaz a tabela `importacoes` preservando dados e índices). No navegador, "pausada" conclui o trabalho da fila com o aviso; quando chega a notificação de importação, a biblioteca se atualiza.

**Pautas por clave (`leiauteDoXml`).** Claves no início das linhas (fonte musical, margem esquerda): Maestro/Opus `&` sol, `V` sol 8ª abaixo, `?` fá, `B` dó; SMuFL `U+E050/E052/E062/E05C`; Unicode 𝄞 𝄢 𝄡. Chaves `{` na margem = sistemas com piano. Rótulos = texto à esquerda de uma clave, na altura da pauta. Papel: `piano` (chave, ou sol+fá em pares sem letra), `misto` (mais pautas que 2× chaves: canto/instrumentos + piano), `canto` (letra), `instrumento` (uma clave sem letra), `partitura` (sem informação). `vozDaPagina` decide continuação (mesma voz) ou partes paralelas (`@compasso 1`). `grupoNote` descreve cada caso à IA (nome do @part pelo rótulo, @clef, @track Piano).


## v0.13 — passo a passo da importação

Tabela `importacao_eventos(importacao_id, quando, nivel: info|ok|aviso|erro, etapa, texto, detalhe, tecnico)`. `lerEmLotes(…, { aoEvento })` emite as etapas da leitura (`arquivo`, `estrutura`, `lote`, `musica`, `pagina`, `limite`, `retomada`, `leitura`); um evento com `texto_musica` é resumido no servidor (`evento()`: tracks, compassos, notas, letra). O servidor acrescenta `fila`, `inicio`, `gravacao`, `pausa` e `fim`. Os textos não citam provedor nem chave; a mensagem do provedor vai em `tecnico`, devolvido só a administradores. `GET /api/importacoes/:id/eventos?desde=<id>` (de um projeto, os eventos de todas as partes); "Ler de novo" apaga os eventos anteriores. No navegador, `puxarEventos` acompanha a fila a cada 2,5 s; o item terminado fica com o resumo e as etapas; o botão de histórico (`#pl-imports`, só no servidor) lista `GET /api/importacoes`. `estruturaDoTexto` devolve `motivo` quando a estrutura não serve. Limite de músicas por usuário: `MAX_MUSICAS` (2000).


## v0.13.1 — chaves reserva do Gemini

`chavesGemini()` junta `GEMINI_API_KEY`, `GEMINI_API_KEYS` (vírgula) e `GEMINI_API_KEY_2…9`, sem repetir. `chamarGemini` tenta as chaves em ordem (e, em cada uma, `GEMINI_MODEL` e `GEMINI_FALLBACK_MODELS`); 429 deixa a chave descansando (`descansoGemini`, motivo "limite") pelo `retryDelay`/mínimo, ou 1 h na cota diária; 401/403 por 6 h (motivo "recusada"). Se todas estão descansando e alguma por limite, lança 429 com `espera` até a primeira liberar — a leitura espera ou pausa; se todas foram recusadas, é erro de chave. O estado de descanso fica na memória do processo.


## v0.14 — importação em canções, continuar, envio em pedaços

**Gravação aos poucos.** `lerEmLotes(…, { aoMusicas(texto, { completa }) })`: no modo por música, chamado depois de cada música (texto acumulado, `completa: true`); no modo por lotes, depois de cada lote (`completa: false`: a última peça pode continuar no lote seguinte e fica para depois). O servidor chama `gravarMusicas(…, { final: false, silencioso: true })`, que grava só as peças ainda não gravadas desta leitura (`importacoes.gravadas`). Num erro, o checkpoint (`parcial`) e as músicas ficam; `musicas` diz quantas já entraram.

**Continuar.** `POST /api/importacoes/:id/continuar` (dono ou administrador; só `erro` ou `pausada`): volta para a fila com o checkpoint; a leitura pula o que já foi lido. "Ler de novo" (`reler`) apaga o checkpoint e recomeça.

**Envio em pedaços.** `POST /api/envios { nome, tipo, tamanho }` → `{ token, pedaco }` (8 MB); `PUT /api/envios/:token/:n` (pedaços em ordem; um pedaço já recebido responde 200 sem gravar de novo; fora de ordem, 409); `POST /api/envios/:token/fim` (com os mesmos cabeçalhos de projeto) cria a importação a partir do arquivo montado. Total até `UPLOAD_MAX_MB` (300). Os pedaços ficam em `uploads/envio-<token>/`; envios abandonados há mais de um dia são apagados. O nginx continua com 25 MB por pedido (cada pedaço tem até 8 MB). No navegador, `ServerLibrary.startImport` usa pedaços acima de 8 MB e reenvia um pedaço até 6 vezes.


## v0.15 — mesmo número, uma música; abas da prática no celular

`juntarMesmoNumero(pecas)` (lib/music.mjs): agrupa peças pelo número do título e o resto sem palavras de papel (canto, voz, melodia, letra, piano, acompanhamento…) e sem "(n)"; peça só com o número entra na do mesmo número com nome. Cada grupo vira uma peça via `juntarPartes` (partes paralelas), com o título mais completo e `membros` (os títulos originais). `assemble` não troca mais o título por um que, sem o número, só diz a parte (`soPapel`). `gravarMusicas` aplica `juntarMesmoNumero` e, na gravação aos poucos, guarda um resumo (`h`) do texto de cada música: se a mesma música (pelo título ou pelo de uma das partes) volta com outro texto, a linha é atualizada — só se `verificada` não for 1 e `atualizado_em` for igual a `criado_em`.

Celular: `.pr-tabs` (role=tablist; setas trocam de aba) define `#sec-praticar[data-pt]` = palco | maos | prof | estudo; os painéis têm `data-painel` e só o da aba aparece (abaixo de 720 px). O palco e o 3D ocupam `100dvh − 380px` (mínimo 300 px).
