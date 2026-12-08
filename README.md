# Tocata — partitura em PDF vira playlist e estação de prática · v0.10.0-alpha

**PROJETO_NOME:** Tocata · **SUBDOMINIO:** tocata.m3d.pro · **Homologação:** tocata.m3d.pro/teste/ · **VPS:** 159.223.22.82 · **Repo:** LACibermedicina/tocata

O aluno anexa o PDF (uma música ou uma coletânea inteira), foto, MusicXML ou MIDI. O Tocata transcreve sozinho com IA, separa cada música pelo título e coloca todas numa lista no estilo de app de streaming. Dali o aluno ouve, monta playlists e abre a estação de prática gamificada: as notas caem, o aluno toca ou canta, o microfone confere nota, afinação e tempo, e o dedilhado 3D do instrumento mostra a posição certa antes de cada nota.

| Módulo | O que faz |
|---|---|
| Biblioteca | Anexar (vários arquivos, arrastar e soltar) → transcrição automática → uma música por título encontrado no PDF, com as páginas de origem. Lista estilo Deezer/SoundCloud (capa, forma de onda, duração), busca e playlists |
| Player | Fixo embaixo: anterior/próxima, aleatório, repetir, barra de posição, fila; síntese Web Audio |
| Revisar transcrição | Páginas do original ao lado do texto Tocata, erros por compasso ao vivo |
| Faixas de estudo | Peça a 100/75/50%, melodia isolada, play-along e frases em loop; exporta WAV |
| Estação de prática | Fall notes, pista por corda e partitura rolante; modos Tempo real e Espera; trecho A–B; 3 níveis de tolerância |
| Análise de áudio | Microfone (MPM no próprio aparelho), Web MIDI, teclado do computador, ou gravação enviada |
| Dedilhado 3D | Three.js procedural: piano, flauta doce, flauta transversal, saxofones alto e tenor, clarinete, violão, ukulele, violino e voz |
| Professor virtual | Dicas na hora: nota errada (o que tocou × o que era + dedilhado), afinação em cents por família, adiantou/atrasou |
| Progresso | Pontos, combo, estrelas, XP, nível, sequência de dias, acerto por compasso (clique para repetir em loop) |
| Conta (servidor) | Login, LGPD, turmas do professor (atribuir a música atual), perfil, sessões ativas |
| Usuários e credenciais | Admin cria contas (com e-mail ou só usuário) e envia convite por link de uso único; link de nova senha; bloqueio por tentativas; exigir troca de senha; encerrar sessões; busca e filtros; auditoria |

- Mudanças: [`CHANGELOG.md`](CHANGELOG.md) · Documentação técnica: [`DOCUMENTACAO.md`](DOCUMENTACAO.md) · Política: `/privacidade`
- 5 idiomas (PT, EN, ES, IT, FR) pelas bandeiras, inclusive antes do login.

## Rodar localmente
```bash
node --version          # 22.13+
make front              # compila a interface em public/index.html (baixa three, pdf.js e esbuild só para o build)
make run                # http://127.0.0.1:3000  (root / dev-root-123456)
make test               # 20 de música + 7 de senha + 13 de provedores de IA + 48 de API (IA simulada)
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
4. **Leitura de PDF por IA:** chaves de um ou mais provedores (Gemini, OpenAI, Anthropic, Pollinations…) e `AI_ORDER` em `/opt/tocata/.env.segredos` e `/opt/tocata-teste/.env.segredos` (`chmod 600`, nunca no git; ver DOCUMENTACAO.md 4.1). Valem no próximo deploy; para já: `sudo bash /opt/tocata/deploy/remote-deploy.sh --ambiente producao`.

Acompanhar: `tail -f /var/log/tocata-atualizar.log` · `systemctl list-timers tocata-atualizar.timer`.

Modo alternativo (push por SSH a partir do GitHub, como no Somnia): `bash tools/configurar-secrets.sh` e a variável de repositório `DEPLOY_SSH=true`.

Senha inicial do root na VPS: `sudo cat /opt/tocata-teste/.env.gerado` (ou `/opt/tocata/.env.gerado`). O primeiro acesso obriga a troca (o servidor recusa o resto da API até lá). Esqueceu a senha do root? `npm run reset-root` com `ROOT_PASSWORD` definido (também encerra as sessões e desbloqueia).

O servidor não envia e-mail: convites e redefinições de senha são links de uso único que o administrador copia em **Conta → Usuários e credenciais** e repassa à pessoa.

| Ambiente | Branch | URL | Pasta | Porta (127.0.0.1) | Dados |
|---|---|---|---|---|---|
| teste | teste | /teste/ | /opt/tocata-teste | 3502 | /var/lib/tocata-teste |
| producao | main | / | /opt/tocata | 3501 | /var/lib/tocata |

Na VPS já rodam Pratica (3101 e 32xx), Gusto (3301/3302) e Somnia (3401/3402). O `setup-vps.sh` recusa porta abaixo de 1000 ou ocupada por outro serviço.

Sem nenhuma chave de IA tudo funciona, menos a leitura de PDF/foto por IA: MusicXML, MIDI e o editor de notas continuam disponíveis.

> Nunca coloque senhas ou chaves em conversas, e-mails ou no repositório: use os secrets do GitHub.

## Pendências conhecidas
- Validar as tabelas de dedilhado com professores de cada instrumento antes do Portão 1.
- Definir o e-mail do encarregado de dados (LGPD) na página `/privacidade`.
- v0.2: serviço Audiveris (`OMR_URL`) ao lado da IA; editor visual de notas; piano polifônico pelo microfone.
