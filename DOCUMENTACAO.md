# Tocata — documentação técnica (v0.1.0-alpha)

## 1. Estrutura
```
server.js              API, contas, RBAC, LGPD, estáticos (Node 22, sem npm)
lib/omr.js             leitura de partitura no servidor (Claude; OMR_URL opcional)
lib/omr-prompt.mjs      instrução de transcrição — fonte única para navegador e servidor
front/src/*.js         interface (ES modules) → front/build.mjs → public/index.html (um arquivo)
  music.js             modelo de notas, notação Tocata, serialização, ajuste de oitava
  importers.js         MusicXML, MXL (zip via DecompressionStream), MIDI
  instruments.js       extensões, transposição, tabelas de dedilhado, caminhos de corda (Viterbi)
  synth.js             síntese Web Audio + transporte com loop contínuo + WAV
  pitch.js             MPM (McLeod) + segmentação em ataques + análise offline
  judge.js             avaliação nota a nota, pontuação, estrelas, aluno simulado
  game.js              palco em Canvas: fall notes, pista por corda, partitura rolante
  three-view.js        dedilhado 3D procedural
  omr.js               PDF → imagens (pdf.js) e provedores de leitura (artefato / servidor)
  server-mode.js       login, Conta, biblioteca, turmas, administração
  i18n.js              textos em PT, EN, ES, IT, FR
public/privacidade.html, favicon.svg, robots.txt
tests/music.test.mjs   12 testes · tests/api.test.js 28 testes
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

## 3. Leitura (OMR)
- **claude.ai (artefato):** cada página renderizada a 1500 px vai à capacidade `sample` com imagem; páginas seguintes recebem os nomes das partes já usados; `mergeChunks` junta por parte.
- **Servidor:** `POST /api/omr` com o arquivo como corpo bruto (`Content-Type` PDF/PNG/JPG/WEBP, até 20 MB). O PDF vai inteiro como bloco `document` para a API Claude (`ANTHROPIC_MODEL`, padrão `claude-sonnet-5-5`). Limite `AI_PER_HOUR` por usuário. Se `OMR_URL` existir, é tentado antes e deve devolver MusicXML.
- A revisão humana é obrigatória no fluxo: o texto lido aparece no editor ao lado da página.

## 4. Áudio e avaliação
- **Detecção:** MPM com NSDF, clareza ≥ 0,85 (ao vivo) / 0,8 (offline), faixa 70–1500 Hz. Janela 2048 (ao vivo) e 1024 @ 22 050 Hz com salto 128 (offline).
- **Ataques:** 3 quadros estáveis no mesmo semitom; nota repetida detectada por queda de energia abaixo de 45 % do pico e retomada acima de 70 %.
- **Janela de tempo:** perfeito ±80 ms, bom ±150 ms (intermediário). Iniciante ±100/±180 ms, avançado ±60/±110 ms.
- **Afinação:** nota certa = mesmo semitom; perfeito exige |cents| ≤ 50/35/20 conforme o nível; dica de afinação acima de 60 % da tolerância.
- **Pontos:** 100 perfeito, 60 bom, multiplicador 1 + ⌊combo/10⌋ até ×4. Estrelas: ≥ 60 %, ≥ 80 %, ≥ 95 % de precisão ((perfeitos + 0,6·bons) / avaliadas). XP = pontos / 10.
- **Latência:** ajuste em Ajustes (padrão 120 ms) descontado dos ataques do microfone.
- **Modo Espera:** o relógio para em cada nota até o acerto; acerto na 2ª tentativa vale "bom".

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
| POST /api/auth/login · /sair · /senha | todos / logado | login por e-mail ou usuário; 10 tentativas/15 min por login |
| GET /api/omr/status · POST /api/omr | logado | leitura por IA |
| GET/POST /api/partituras · GET/PUT/DELETE /api/partituras/:id | dono, turma (leitura), admin | biblioteca |
| GET/POST /api/praticas | logado | resultados das práticas |
| GET/POST /api/turmas · POST /api/turmas/:id/alunos · DELETE …/alunos/:aluno · POST …/partituras · GET …/progresso | professor (as suas), admin (todas) | turmas |
| GET /api/admin/usuarios · PATCH /api/admin/usuarios/:id · GET /api/admin/auditoria | admin, root | papéis e ativação (só o root cria admin) |
| GET /api/eu/exportar · POST /api/eu/excluir | logado | LGPD: portabilidade e eliminação |

## 7. Papéis
| Ação | aluno | professor | admin | root |
|---|---|---|---|---|
| Praticar, biblioteca própria, exportar/excluir conta | ✓ | ✓ | ✓ | (não exclui) |
| Criar turma, atribuir partitura, ver progresso | | as suas | todas | todas |
| Mudar papel / desativar | | | aluno ↔ professor | inclui admin |

## 8. LGPD
Consentimento versionado (`2026-11-30`) gravado no cadastro; áudio do microfone nunca sai do aparelho; exportação JSON completa; exclusão em cascata (partituras, práticas, vínculos, sessões) e remoção do IP na auditoria; backups por 14 dias; política em `/privacidade`.
