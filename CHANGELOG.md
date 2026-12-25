# Changelog

## v0.15.0-alpha — 2026-12-25
- **Canto e piano do mesmo número numa música só, também quando a leitura os separa:** se a leitura devolve o canto e o acompanhamento como músicas diferentes ("001" e "001 (2)", "001 – Canto" e "001 – Piano", "004 – Nome" e "004"), eles entram como uma música, com as tracks Canto e Piano tocando juntas desde o compasso 1; o título fica o do hino, sem "(2)" nem "Piano". Vale para a leitura por lotes (PDF digitalizado ou sem títulos no texto) e para o canto e o piano que caem em lotes diferentes: a música já gravada só com o canto recebe o piano quando ele chega (se a pessoa ainda não a editou ou aprovou).
- **Painel de prática para celular:** abaixo das tracks, abas Prática · Dedilhado · Professor · Estudo mostram um painel por vez, e o palco ocupa a altura que sobra da tela. A barra de controles continua embaixo em todas as abas. Quando o professor comenta algo com outra aba aberta, aparece um ponto na aba dele. No computador, tudo continua à vista.
- Testes: 22 de música, 56 de API.

## v0.14.2-alpha — 2026-12-25
- **Prática no celular com todas as funções numa linha, sem rolar:** tocar, recomeçar, andamento (com o valor no botão), visual, som, trecho, entrada e ajustes cabem na barra presa embaixo, também no iPhone SE. Andamento + modo (tempo real/espera), visual (notas caindo, pista, partitura) e som (ouvir a melodia, acompanhamento, metrônomo) abrem em painéis na largura da tela, com nomes por extenso. No computador, a barra continua igual.
- **Placar fora da partitura:** no celular, pontos, combo, precisão, compasso e estrelas ficam numa faixa acima do palco, sem cobrir as pautas e a letra; o aviso "Toque ▶ para começar" fica no alto, sem ser coberto pela barra.
- Cabeçalho da prática mais curto no celular (sem capa; título e dados numa linha), e a barra de título da estação some para dar espaço ao palco.

## v0.14.1-alpha — 2026-12-24
- **Celular:** as seções (Biblioteca, Praticar, Progresso, Conta, Ajuda) ficam numa barra de abas embaixo, com ícone e nome, ao alcance do polegar; o cabeçalho fica só com o logo, o idioma, os créditos, o sino e Sair. O player fica logo acima das abas e ganhou o botão "Praticar" também no celular. A biblioteca perdeu a capa grande e os botões ficam numa linha; os itens da fila de importação empilham os botões embaixo; notificações e painéis de ajustes abrem na largura da tela. Respeita a área segura do iPhone (entalhe e barra de gestos).
- **Prática no celular:** o player da biblioteca sai da tela de prática e a barra de controles fica presa embaixo, numa linha que rola para o lado, sem cobrir a partitura.
- **Áudio:** limitador na saída (os acordes do piano passavam de 0,98 do teto e distorciam no alto-falante do celular; agora ficam por volta de 0,77). iPhone com iOS anterior ao 17: o som sai mesmo com a chave do silencioso ligada. Ao voltar para a aba ou desbloquear o celular, o áudio suspenso pelo sistema é religado.

## v0.14.0-alpha — 2026-12-22
- **Importação dividida em canções:** cada música entra na biblioteca assim que é lida (no modo por música, uma a uma; no modo por lotes, a cada lote, guardando a última até saber se continua no próximo). A lista se atualiza enquanto o resto do arquivo é lido. Um erro no meio, uma pausa ou um reinício do servidor não levam o que já foi lido: o ponto de parada fica salvo.
- **Continuar:** uma leitura que parou com erro (ou pausada) tem o botão "Continuar" — na fila e no histórico de importações —, que retoma do ponto salvo sem ler de novo o que já entrou. "Ler de novo o arquivo" continua recomeçando do zero.
- **Arquivos grandes:** acima de 8 MB, o arquivo sobe em pedaços (até 300 MB, `UPLOAD_MAX_MB`), com o andamento do envio na fila; um pedaço que falha é reenviado sozinho, sem recomeçar o envio. O limite anterior era 20 MB por arquivo.
- Simulação com o hinário de 10 MB e 394 páginas enviado em pedaços e o servidor derrubado no meio da leitura: 15 músicas já estavam na biblioteca; depois do reinício a leitura continuou e terminou com 196 músicas, sem repetir nenhuma.
- Testes: 18 de leitura por IA, 55 de API.

## v0.13.1-alpha — 2026-12-18
- **Chaves reserva do Gemini:** além de `GEMINI_API_KEY`, o servidor aceita `GEMINI_API_KEY_2` … `GEMINI_API_KEY_9` e `GEMINI_API_KEYS` (várias, separadas por vírgula). Cada chave (projeto do Google) tem a sua cota: quando uma esgota ou é recusada, ela descansa até liberar e a leitura segue na próxima, sem pausa. Só quando todas estão sem cota a leitura espera ou pausa (até a primeira liberar). Depois do Gemini, os outros provedores de `AI_ORDER` continuam como reserva.
- Testes: 18 de leitura por IA.

## v0.13.0-alpha — 2026-12-18
- **Passo a passo da importação:** cada leitura registra o que está sendo feito, e o item da fila mostra a etapa atual ("Música 37 de 196: 037 (p. 75–76: canto + piano)…"). "Etapas" abre a lista completa, com hora e cor por tipo (andamento, concluído, aviso, erro); "ver detalhes" expande cada etapa: a estrutura encontrada (que páginas formam cada música, canto/piano/instrumento, letra por sistema, andamento), o resumo de cada música lida (tracks, compassos, notas, se tem letra), as páginas puladas, as que ficaram de fora e por quê, as pausas pelo limite de uso e a lista final de músicas gravadas. O administrador vê também o detalhe técnico de cada falha.
- **O resultado não some mais:** ao terminar, o item fica na lista com o resumo (músicas gravadas, pausada até que horas, ou o erro com o código) até a pessoa fechar; se nada foi gravado, as etapas já abrem sozinhas.
- **Histórico das importações** (ícone de relógio na biblioteca): as últimas 30 leituras, com o estado, as músicas, os avisos e as etapas de cada uma.
- Quando a divisão das músicas não pode ser lida pelo texto do PDF, a etapa diz por quê (PDF digitalizado sem texto, poucas páginas com título, cabeçalho repetido…).
- Biblioteca cheia: a mensagem diz que o limite foi atingido (em vez de "nenhuma nota"); o limite passou de 500 para 2000 músicas por pessoa (`MAX_MUSICAS`).
- Testes: 17 de leitura por IA, 53 de API.

## v0.12.0-alpha — 2026-12-18
- **Todas as músicas do PDF, mesmo com o limite de uso da IA:** a leitura parava na cota do provedor (o Gemini gratuito limita as chamadas por minuto e por dia) e o resto das músicas era dado como perdido — por isso só 31 de 196 apareciam. Agora o limite por minuto é esperado ali mesmo (com o tempo que o provedor indica) e a leitura segue; na cota do dia, ou sem crédito em nenhum provedor, a importação **pausa**: as músicas já lidas entram na biblioteca na hora, o ponto de parada fica salvo e a leitura continua sozinha na hora marcada (aviso e notificação com a hora; nova notificação quando termina). As músicas seguintes entram sem duplicar as já gravadas. Simulação com o hinário de 394 páginas e limites no meio: 196 de 196 músicas.
- **Cada pauta pelo que ela é:** a página é classificada pelas claves no início das linhas, pela chave "{" e pela letra: duas pautas (sol e fá) ligadas pela chave = piano (uma track de duas pautas); uma pauta com letra = canto; uma pauta sem letra = instrumento, com o nome impresso à esquerda da pauta ("Violino", "Flauta") ou o da clave; várias pautas no mesmo sistema (canto + piano, quarteto) = cada uma no seu @part. Páginas de vozes diferentes da mesma música tocam juntas desde o compasso 1; páginas seguidas da mesma voz são continuação.
- PDF de uma música só (com título) também usa a estrutura do arquivo.
- Testes: 17 de leitura por IA, 53 de API.

## v0.11.0-alpha — 2026-12-13
- **Músicas separadas pelo título impresso no alto da página:** além do texto, o servidor lê o leiaute do PDF (`pdftohtml -xml`: fonte, tamanho e negrito de cada texto). O título de cada música é o texto maior — de preferência em negrito — no alto da página (número ou nome: "001", "Ave Maria"); páginas seguidas com o mesmo título, ou sem título (continuação), formam a mesma música. Números quebrados pelo espaçamento das letras ("1" + "15") voltam a ser "115". No hinário de teste: 196 músicas, todas canto + piano; capa e "Aos Pianistas" puladas.
- **Letra do canto no compasso certo:** a letra impressa em cada página de canto é extraída do PDF (1ª estrofe, um trecho por sistema de pautas, com as sílabas separadas por hífen) e vai junto para a IA, que põe uma sílaba por nota no compasso em que é cantada, sem inventar nem pular sílabas. A letra aparece embaixo da pauta do canto na partitura, também quando a track escolhida é outra.
- **Uma track por instrumento:** cada pauta vira uma track (canto, violino, flauta…), e o piano (também órgão e harpa) une as duas pautas numa track só (`@track Piano`), com a chave ligando as pautas na partitura. Escolhendo a track Piano, pratica-se com as duas mãos (o instrumento passa a ser o piano, na altura escrita); as outras tracks acompanham e cada uma pode ser silenciada. Partituras antigas com "Mão direita"/"Mão esquerda" já se juntam na track Piano.
- Testes: 21 de música, 15 de leitura por IA.

## v0.10.0-alpha — 2026-12-08
- **Erros sem detalhes do sistema para o usuário:** falhas de leitura por IA, de importação e erros internos não mostram mais provedor, chave, modelo ou mensagem técnica. O usuário vê só o código do erro (ex.: `E00042`), também numa notificação; o detalhe fica no log de erros, que o administrador consulta pelo código em Conta → Erros do sistema (e marca como resolvido). Cada administrador recebe a notificação com o mesmo código. Quais provedores de IA estão configurados só o administrador vê.
- **Notificações:** sino no alto da tela, com o número de avisos novos (erros com código, créditos, estrelas).
- **Melodia e harmonia na mesma música (tracks):** vários PDFs ou fotos anexados juntos podem ser marcados como "Mesma música": são lidos como um projeto e as partes entram juntas, desde o compasso 1 (ex.: a melodia numa foto e o acompanhamento em outra; ou um livro de melodias e outro de acompanhamentos, casados pelo título/número — "002" e "2" são o mesmo). "Ler de novo" relê todas as partes.
- **Escolha da track na prática:** cada parte da música é uma track no alto da tela de prática; escolhe-se a que vai ser tocada e as outras acompanham, cada uma podendo ser silenciada.
- **Painel de prática mais leve:** os controles viraram uma barra de ícones numa só tela (tocar, recomeçar, andamento, tempo real/espera, visual, ouvir a melodia, acompanhamento, metrônomo); trecho, entrada e ajustes abrem em painéis pequenos. Ao passar o mouse aparece o nome do recurso; se o ponteiro fica parado, a dica cresce com uma explicação e uma seta (também pelo teclado).
- **Créditos de uso (tm3d):** cada usuário começa com 100 tm3d; leitura por IA (por página), arquivos guardados (por MB), práticas e partituras criadas/editadas consomem uma média do que usam da chave de API e do servidor (`TM3D_CUSTOS` ajusta). Saldo e estrelas no alto da tela (uma estrela a cada 100 tm3d usados); em Conta, o consumo por recurso, a média por dia e por uso e os últimos usos. Sem saldo, novas leituras por IA ficam bloqueadas até o administrador recarregar (Usuários → Gerenciar). Código de teste no cadastro: créditos renovados (+100) sempre que acabam. Códigos criados em Conta → Créditos e códigos de teste, ou na variável `TM3D_CODIGOS`.
- Testes: 20 de música, 14 de leitura por IA e 52 de API.

## v0.9.0-alpha — 2026-12-08
- **Importação estruturada de PDFs com texto (hinários, cancioneiros):** o servidor lê a camada de texto do PDF (`pdftotext`) e monta a estrutura sozinho, sem depender da IA: o número/título no alto de cada página (001, 002 … 200) vira o título da música, páginas seguidas com o mesmo título formam uma música, capa, prefácio e páginas sem partitura são puladas, e cada página é reconhecida como canto (pauta única com letra) ou piano (duas pautas com chave). A IA recebe uma música por vez, já sabendo qual página é o canto e qual é o piano; as duas partes entram juntas, sincronizadas desde o compasso 1 ("Canto", "Mão direita", "Mão esquerda"). O andamento impresso (q = 120, h = 120, q. = 110) é aplicado. Página que a IA deixar de fora é relida sozinha. A leitura pode ser retomada de onde parou.
- PDFs sem camada de texto (digitalizados) continuam lidos em lotes, como antes.
- Imagem Docker com `poppler-utils`.
- Testes: 14 de leitura por IA.

## v0.8.2-alpha — 2026-12-08
- **Hinários com canto e piano em páginas separadas:** quando a mesma música (mesmo número/título) aparece em duas páginas seguidas, o Tocata distingue continuação (a numeração dos compassos segue: os compassos são emendados) de outra forma da mesma música (a página recomeça do compasso 1 com outras pautas, como a melodia com a letra numa página e o acompanhamento de piano na seguinte): nesse caso as partes ficam juntas, tocando ao mesmo tempo, e a música aparece como "Canto e piano". O número seguinte (ex.: 002) abre outra música. A IA marca o primeiro compasso de cada página (`@compasso N`).
- **Som na prática com microfone:** escolher o microfone desligava o "Ouvir a melodia" sem aviso, e o play ficava mudo. Agora a melodia continua (um pouco mais baixa) e aparece a recomendação de usar fone de ouvido.
- Testes: 20 de música e 13 de leitura por IA.

## v0.8.1-alpha — 2026-12-08
- **Som no Safari (Mac, iPhone, iPad):** o áudio passa a ser ligado no primeiro toque ou tecla na página, dentro do próprio gesto. Antes, tocar uma música da biblioteca buscava o texto no servidor antes de ligar o som, e o Safari, considerando que o clique já tinha passado, deixava o áudio mudo. No iPhone/iPad o som também sai com a chave do silencioso ligada. Se o navegador ainda bloquear, aparece um aviso pedindo um toque na tela.
- **Todas as páginas transcritas:** na leitura em lotes, a IA marca cada página (`@pagina N`); página que faltar na resposta é relida sozinha, em vez de sumir. Instruções mais claras: ler todas as páginas e todas as músicas, título no alto da página, número da página não é número da música.
- **Continuação na página seguinte:** página que começa sem título, ou que repete no alto o título ou o número da música anterior, continua a mesma música ("12", "Hino 12", "12 – Castelo Forte" e "Castelo Forte" seguidos juntam; números iguais com nomes diferentes, não).
- Testes: 19 de música e 12 de leitura por IA.

## v0.8.0-alpha — 2026-12-07
- **Partitura sincronizada com o áudio:** o cursor desconta a latência de saída do som (alto-falante, Bluetooth), então o ponto de execução na tela corresponde ao que se ouve.
- **Partitura completa na prática:** todas as pautas da música (claves, armadura, acordes inteiros), com a parte escolhida destacada e as notas tocadas coloridas pelo acerto. "Pautas na partitura" permite isolar a parte escolhida ou só a voz que se toca.
- **Verificação da transcrição:** o Tocata aponta pontos passíveis de correção (compasso cuja soma não fecha, nota fora do tom, dissonância forte ou fora do acorde, salto de oitava) e sugere correções. A tela "Verificar transcrição" mostra o original ao lado, o trecho como foi transcrito e com a correção, e permite aplicar, manter ou editar; "Aprovar transcrição" marca a música como verificada.
- **Status "Transcrição não verificada"** para tudo o que foi lido por IA (inclusive o que já estava na biblioteca) e para adaptações e fusões feitas a partir disso, até alguém aprovar; aparece na lista (com o número de pontos a conferir) e na prática.
- Testes: 18 de música e 48 de API.

## v0.7.1-alpha — 2026-12-07
- **Leitura retomada depois de reinício:** a leitura em lotes salva o andamento a cada lote e, se o servidor reiniciar (por exemplo, numa atualização), continua do ponto em que parou em vez de recomeçar da página 1.
- **Tela tolerante a reinícios:** enquanto o servidor reinicia (respostas 502/503/504 do Nginx ou falta de conexão), o acompanhamento da importação espera e volta sozinho, em vez de mostrar "Erro 502"; erros assim ganham uma mensagem clara.

## v0.7.0-alpha — 2026-12-07
- **Seleção múltipla** na lista de músicas ("Selecionar"; Shift+clique para intervalo; "Selecionar todas"): excluir várias de uma vez, adicionar à playlist, pôr em pasta, remover da playlist.
- **Pastas:** agrupe músicas por pasta (etiqueta); as pastas aparecem na barra lateral e funcionam como playlists automáticas. Menu "…" → "Pastas…" para uma música só.
- **Fundir em concerto:** escolha duas ou mais músicas (por exemplo, a adaptação para flauta e o hino original para piano), defina o instrumento e a ordem de cada uma e crie uma partitura com várias partes. Avisos quando compasso, andamento, tom ou tamanho não batem. Na prática, cada parte soa com o próprio instrumento e escolher a parte troca o instrumento.
- Notação: `@instrument` também dentro de uma `@part`.
- Testes: 17 de música e 47 de API.

## v0.6.0-alpha — 2026-12-07
Formação da partitura e adaptação para instrumento.
- **Reconhecimento da formação:** a leitura por IA informa para que a partitura foi escrita ("Canto e piano", "Piano", "Coral SATB", "Flauta doce"…) e a clave de cada pauta; quando não informa, o Tocata deduz pelas alturas e pelos nomes das pautas. A lista mostra a formação com as claves (ex.: "Canto e piano 𝄞𝄢") e a prática mostra a clave de cada pauta.
- **Adaptar para instrumento** (menu "…"): nova música para o instrumento escolhido, a partir da melodia (voz mais aguda, ex.: o soprano do hino), do baixo, de uma pauta ou de todas as pautas (piano), com a tonalidade ajustada para caber na extensão do instrumento (ou mantida, ou transposta à mão). Mostra a extensão resultante antes de criar; a prática abre direto no instrumento da adaptação.
- Hinos a quatro vozes em duas pautas: a instrução de leitura pede as vozes como acordes, com o soprano sempre no topo da mão direita.
- Testes: 16 de música (formação e adaptação).

## v0.5.0-alpha — 2026-12-07
Hinários e coletâneas longas.
- **Leitura em lotes:** PDFs longos são divididos (qpdf) em lotes de 4 páginas (`OMR_PAGINAS_POR_LOTE`) e lidos em sequência. Cada lote recebe as páginas reais do arquivo e a música em andamento, então um hino que continua na página seguinte segue como a mesma música, com as páginas somadas (ex.: 5-8). Antes, o arquivo inteiro ia numa chamada só e a IA inventava a divisão (ex.: um hinário de 103 hinos virou 196 "músicas" de 2 páginas).
- **Títulos:** número impresso + nome ("12 – Castelo Forte"); instrução para transcrever a música inteira e ignorar capa, índice e páginas só de texto.
- **Progresso** na tela: "páginas 13 de 400".
- Lote que falha em todos os provedores não derruba a importação (as páginas aparecem no aviso); provedor sem crédito ou com chave inválida deixa de ser tentado no resto da importação.
- **Menu "…" de uma música importada:** "Ler de novo o arquivo inteiro" (sem reenviar; substitui as músicas só quando a nova leitura termina) e "Excluir as N músicas deste arquivo" (o original continua guardado).
- Testes: 10 de leitura por IA (com um PDF real dividido pelo qpdf) e 46 de API.

## v0.4.1-alpha — 2026-12-07
- Corrige "nenhuma nota encontrada no arquivo" quando o primeiro provedor de IA respondia com algo que não é partitura (texto comum, só a letra, recusa): agora a resposta é validada dentro do fallback e, sem notas, o próximo provedor de `AI_ORDER` é tentado. A mensagem de erro final diz o que cada provedor fez, e o início da resposta descartada fica no log do servidor.

## v0.4.0-alpha — 2026-12-06
- Leitura de partituras com vários provedores de IA, tentados em ordem (`AI_ORDER`) até um responder: Claude (Anthropic), **Gemini** (com modelos reserva em `GEMINI_FALLBACK_MODELS`), **OpenAI**, qualquer API compatível com OpenAI (`openai_alt`), **Pollinations** com chave e a camada gratuita da Pollinations (`AI_POLLINATIONS_ANON=true`). Todos com continuação de respostas longas; a mensagem de erro lista a falha de cada um, sem expor chaves.
- `ADMIN_EMAIL` aparece como contato na ajuda de "Esqueci a senha".
- Testes: 6 de provedores de IA contra um servidor simulado (também no CI).

## v0.3.1-alpha — 2026-12-06
- No servidor, nada do app aparece antes do login: a tela "Carregando…" fica até o servidor responder e, sem sessão (ou com troca de senha obrigatória pendente), o app fica invisível e fora do alcance do teclado e do leitor de tela; só a tela de login, o link de senha ou a troca obrigatória aparecem.
- Rodapé com a versão atual.

## v0.3.0-alpha — 2026-12-05
Controle de credenciais e usuários.

### Usuários (administração)
- Criar conta pela administração com e-mail ou só nome de usuário (alunos sem e-mail); a pessoa recebe um link de convite de uso único (72 h) para definir a própria senha e aceitar a política de privacidade.
- Editar nome, e-mail, usuário e papel; ativar/desativar; exigir troca de senha no próximo acesso; excluir a conta (exige a senha de quem exclui).
- Busca por nome, e-mail ou usuário e filtros por papel e situação (ativo, desativado, convite pendente, bloqueado); último acesso e número de sessões na lista.
- Janela "Gerenciar" com sessões ativas, links pendentes, turmas e eventos recentes do usuário. Auditoria recente com nome de quem fez e filtros na API.
- Hierarquia: admin gere aluno e professor; root gere também admin; ninguém altera a si mesmo nem o root pela administração.

### Credenciais
- Política de senhas (`lib/senha.js`): mínimo por papel (8/10/12), sem senhas comuns, sequências, repetições ou dados pessoais. Aplicada no cadastro, na troca e nos links.
- Link de nova senha (24 h) gerado pelo admin, sem que ele conheça a senha; revogável; encerra as sessões da pessoa. Tela "Esqueci a senha" explica o caminho.
- Bloqueio após 5 senhas erradas seguidas (15 min), com desbloqueio pelo admin.
- Troca de senha obrigatória imposta pelo servidor (antes só um aviso); trocar a senha encerra as outras sessões e invalida links pendentes; a nova senha precisa ser diferente.
- Sessões ativas na Conta (aparelho, IP, entrada, último uso), com "Encerrar" e "Encerrar todas as outras".
- Perfil: corrigir nome e e-mail (o e-mail exige a senha).
- `npm run reset-root` também desbloqueia o root e encerra as sessões dele.

### Outros
- Professor adiciona aluno à turma por e-mail ou nome de usuário.
- Exportação LGPD inclui sessões ativas e datas de último acesso e troca de senha. Política de privacidade descreve sessões, bloqueio e convites.
- Tabelas/colunas novas: `credenciais_temp`; `usuarios.ultimo_login`, `senha_trocada_em`, `falhas_login`, `bloqueado_ate`, `criado_por`; `sessoes.ip`, `agente`, `ultimo_uso` (migração automática).
- Testes: 7 de senha e 45 de API (12 novos de credenciais).

## v0.2.0-alpha — 2026-12-01
Biblioteca em estilo playlist, PDF com várias músicas e interface reorganizada por função.

### Partituras
- Um PDF pode trazer várias músicas: a leitura separa cada uma pelo título impresso, guarda as páginas de onde veio (`@pages`) e junta a música que continua na página seguinte (inclusive quando a IA repete o título).
- Transcrição automática: anexar (botão, campo de arquivo ou arrastar para a Biblioteca; vários arquivos de uma vez) já transcreve e grava cada música como item novo da lista. MusicXML, MXL, MIDI e `.txt` com vários `@title` entram na hora.
- Servidor: leitura em segundo plano (`/api/importacoes`) com fila, retomada depois de reinício, continuação automática quando a resposta da IA é cortada por tamanho e arquivo original guardado para a revisão (`/api/importacoes/:id/arquivo`, só para quem pode ver).
- Revisar transcrição: janela com as páginas do original ao lado do texto e erros por compasso ao vivo; músicas de exemplo ou da turma são salvas como cópia nas minhas músicas. Músicas com compassos que não fecham recebem o aviso "Revisar".
- Sem IA disponível: "Transcrever à mão" abre o editor com as páginas renderizadas.

### Biblioteca e player
- Lista no estilo Deezer/SoundCloud: número que vira ▶, capa gerada das cores das notas, título, compositor, arquivo e página de origem, forma de onda da melodia (clique para ir a um ponto), duração, Praticar e menu ⋯.
- Playlists: Minhas músicas, Da minha turma, Exemplos e playlists do usuário (criar, renomear, excluir, adicionar, tirar, reordenar), capa em mosaico, busca, Tocar tudo e Aleatório.
- Player fixo embaixo em todas as seções: anterior/próxima, aleatório, repetir (lista ou música), barra de posição, tempo e atalho para Praticar; fila com "Tocar em seguida"; a lista segue sozinha para a próxima música.

### Interface (UX e acessibilidade)
- Seções por tipo de função: Biblioteca, Praticar, Progresso, Conta (servidor) e Ajuda.
- Praticar com controles agrupados: Tocar, Trecho, Entrada, Visual e "Som e dificuldade"; faixas de estudo e análise de gravação no rodapé da estação.
- Link "Pular para o conteúdo", foco visível, menus com setas/Home/End/Esc, janelas com foco preso e Esc, anúncios para leitores de tela, rótulos em todos os botões de ícone, alvos de 40–44 px, `prefers-reduced-motion`; Espaço toca/pausa conforme a seção e não interfere em botões.
- Celular: playlists em faixa rolável, player compacto, sem rolagem lateral.

### Servidor
- Tabelas `importacoes`, `playlists` e `playlist_itens`; migração de `partituras` (importação, páginas, resumo, revisar). O núcleo musical (`lib/music.mjs`) é o mesmo no navegador e no servidor.
- LGPD: exportação inclui playlists e importações; a exclusão da conta apaga os arquivos enviados. Política de privacidade e consentimento na versão 2026-12-01.
- Testes: 14 de música e 33 de API (com IA simulada em `ANTHROPIC_BASE_URL`).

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
