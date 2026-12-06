# Tocata — partitura em PDF vira estação de prática · v0.1.0-alpha

**PROJETO_NOME:** Tocata · **SUBDOMINIO:** tocata.m3d.pro · **Homologação:** tocata.m3d.pro/teste/ · **VPS:** 159.223.22.82 · **Repo:** LACibermedicina/tocata

O aluno envia o PDF (ou foto, MusicXML, MIDI) da partitura. O Tocata lê as notas com IA, monta uma playlist de estudo e abre uma estação de prática gamificada: as notas caem, o aluno toca ou canta, o microfone confere nota, afinação e tempo, e o dedilhado 3D do instrumento mostra a posição certa antes de cada nota.

| Módulo | O que faz |
|---|---|
| Importar e revisar | PDF → páginas (pdf.js) → leitura por IA (Claude) → notação Tocata editável, com a página ao lado. Também MusicXML/MXL e MIDI |
| Playlist | Peça a 100/75/50%, melodia isolada, play-along e frases em loop; síntese Web Audio; exporta WAV |
| Estação de prática | Fall notes, pista por corda e partitura rolante; modos Tempo real e Espera; trecho A–B; 3 níveis de tolerância |
| Análise de áudio | Microfone (MPM no próprio aparelho), Web MIDI, teclado do computador, ou gravação enviada |
| Dedilhado 3D | Three.js procedural: piano, flauta doce, flauta transversal, saxofones alto e tenor, clarinete, violão, ukulele, violino e voz |
| Professor virtual | Dicas na hora: nota errada (o que tocou × o que era + dedilhado), afinação em cents por família, adiantou/atrasou |
| Progresso | Pontos, combo, estrelas, XP, nível, sequência de dias, acerto por compasso (clique para repetir em loop) |
| Conta (servidor) | Login, LGPD, biblioteca de partituras, turmas do professor, administração de usuários, auditoria |

- Mudanças: [`CHANGELOG.md`](CHANGELOG.md) · Documentação técnica: [`DOCUMENTACAO.md`](DOCUMENTACAO.md) · Política: `/privacidade`
- 5 idiomas (PT, EN, ES, IT, FR) pelas bandeiras, inclusive antes do login.

## Rodar localmente
```bash
node --version          # 22.13+
make front              # compila a interface em public/index.html (baixa three, pdf.js e esbuild só para o build)
make run                # http://127.0.0.1:3000  (root / dev-root-123456)
make test               # 12 testes de música + 28 de API
```
O servidor não usa dependências npm (Node puro + `node:sqlite`). A pasta `front/` tem as fontes da interface; o Docker compila tudo sozinho.

## Publicar e atualizar (VPS puxa do GitHub)
O código já está em `LACibermedicina/tocata` (branches `main` e `teste`). A VPS se atualiza sozinha:

1. **Uma vez, na VPS (root):**
   ```bash
   curl -fsSL https://raw.githubusercontent.com/LACibermedicina/tocata/main/deploy/bootstrap-vps.sh | sudo bash
   ```
   Clona o repositório, instala o timer `tocata-atualizar` (a cada 2 min), sobe `/teste/` e `/` com Docker + Nginx. Não mexe no firewall nem nos outros sites.
2. **DNS na Hostinger:** registro **A** `tocata` → `159.223.22.82` (não cadastre como site/subdomínio da Hostinger). O HTTPS é emitido sozinho na hora em que o DNS apontar para a VPS.
3. **Atualizações:** push na branch `teste` → GitHub Actions roda os testes → a VPS publica `/teste/` em até ~2 min. Para produção: Actions → **promover** → `PROMOVER` (avança `main`), e a VPS publica `/`. Commits reprovados nos testes não são publicados.
4. **Leitura de PDF por IA:** `ANTHROPIC_API_KEY=sk-ant-api…` em `/opt/tocata/.env.segredos` e `/opt/tocata-teste/.env.segredos` (vale no próximo deploy; para já: `sudo bash /opt/tocata/deploy/remote-deploy.sh --ambiente producao`).

Acompanhar: `tail -f /var/log/tocata-atualizar.log` · `systemctl list-timers tocata-atualizar.timer`.

Modo alternativo (push por SSH a partir do GitHub, como no Somnia): `bash tools/configurar-secrets.sh` e a variável de repositório `DEPLOY_SSH=true`.

Senha inicial do root na VPS: `sudo cat /opt/tocata-teste/.env.gerado` (ou `/opt/tocata/.env.gerado`). O primeiro acesso pede a troca.

| Ambiente | Branch | URL | Pasta | Porta (127.0.0.1) | Dados |
|---|---|---|---|---|---|
| teste | teste | /teste/ | /opt/tocata-teste | 3502 | /var/lib/tocata-teste |
| producao | main | / | /opt/tocata | 3501 | /var/lib/tocata |

Na VPS já rodam Pratica (3101 e 32xx), Gusto (3301/3302) e Somnia (3401/3402). O `setup-vps.sh` recusa porta abaixo de 1000 ou ocupada por outro serviço.

Sem `ANTHROPIC_API_KEY` tudo funciona, menos a leitura de PDF/foto por IA: MusicXML, MIDI e o editor de notas continuam disponíveis.

> Nunca coloque senhas ou chaves em conversas, e-mails ou no repositório: use os secrets do GitHub.

## Pendências conhecidas
- Validar as tabelas de dedilhado com professores de cada instrumento antes do Portão 1.
- Definir o e-mail do encarregado de dados (LGPD) na página `/privacidade`.
- v0.2: serviço Audiveris (`OMR_URL`) ao lado da IA; editor visual de notas; piano polifônico pelo microfone.
