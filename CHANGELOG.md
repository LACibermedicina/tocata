# Changelog

## v0.1.0-alpha — 2026-11-30
Primeira versão.

### Interface
- Importação de PDF (pdf.js, até 6 páginas), foto, MusicXML/MXL (descompactação nativa), MIDI e texto Tocata.
- Leitura por IA: no claude.ai pela capacidade `sample` (página a página); no servidor pela API Claude com o PDF inteiro.
- Editor da notação Tocata com validação por compasso e a página original ao lado.
- Playlist gerada: peça a 100/75/50%, melodia isolada, play-along, frases de 2–4 compassos; exportação WAV.
- Estação de prática: fall notes (teclado para piano, raias por nota para os demais), pista por corda, partitura rolante; modos Tempo real e Espera; trecho A–B com repetição; níveis ±50/±35/±20 cents.
- Entradas: microfone (MPM + segmentação com rearticulação), Web MIDI, teclado do computador, aluno simulado e análise de gravação com revisão no jogo.
- Dedilhado 3D (Three.js): piano, flauta doce barroca, flauta transversal (Boehm), sax alto/tenor, clarinete em Si♭, violão, ukulele, violino (1ª posição) e voz; destaque da próxima posição e do erro em vermelho.
- Professor virtual com dicas por família de instrumento; medidores de afinação e tempo.
- Pontos, combo ×4, estrelas, XP, nível, sequência de dias, conquistas, acerto por compasso.
- 5 idiomas (PT, EN, ES, IT, FR).

### Servidor
- Node 22 sem dependências, SQLite (`node:sqlite`), sessões em cookie HttpOnly, CSRF por cabeçalho, CSP.
- RBAC: root, admin, professor, aluno. Turmas, atribuição de partituras e progresso por aluno.
- LGPD: consentimento versionado no cadastro, exportação e exclusão da conta, auditoria, política em `/privacidade`.
- Deploy: Docker Compose atrás do Nginx da VPS, homologação em `/teste/`, rollback automático, workflow `promover`.
- Atualização automática: `deploy/bootstrap-vps.sh` (um comando) instala o timer `tocata-atualizar`, que puxa o GitHub a cada 2 min, só publica commits aprovados nos testes e emite o HTTPS quando o DNS fica pronto.
- Testes: 12 de música e 28 de API.
