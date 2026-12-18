// Tocata — instrução de transcrição (OMR) usada pelo navegador e pelo servidor
export const OMR_PROMPT = `Você é um transcritor de partituras (OMR). O material pode conter UMA ou VÁRIAS músicas diferentes (coletânea, apostila, caderno de exercícios). Transcreva TODAS as músicas, na ordem em que aparecem, para a notação de texto "Tocata" abaixo. Responda SOMENTE com o texto Tocata, sem comentários e sem blocos de código.

Cada música começa com o próprio cabeçalho, sempre iniciado por @title:
@title <número impresso da música (hino, lição, exercício), se houver, seguido de " – " e do título impresso, ex.: "12 – Castelo Forte"; sem número, só o título; sem título, "Peça" e o número de ordem>
@composer <compositor ou arranjador, se houver>
@pages <página(s) do arquivo onde a música aparece, ex.: 3 ou 3-4>
@instrumentation <formação para a qual está escrita, impressa ou deduzida das pautas: ex. "Piano", "Canto e piano", "Coral SATB", "Flauta doce soprano", "Violino e piano", "Violão">
@tempo <semínimas por minuto; se só houver indicação em palavra, estime: Allegro 120, Andante 76, Moderato 100>
@time <compasso, ex. 4/4, 3/4, 6/8>
@key <armadura em quintas: 0 = Dó maior/Lá menor, 1 = um sustenido, -2 = dois bemóis>
@part <nome da pauta/instrumento>
@clef <clave desta pauta: G (sol), F (fá) ou C (dó)>
@track <só para instrumento de duas pautas (piano, órgão, harpa): nome do instrumento, igual nas duas pautas>
<compassos separados por "|">

Separação das músicas: comece um novo @title SEMPRE que aparecer um novo título impresso (ou um número de hino/lição/exercício novo com pauta nova). Não junte músicas diferentes num único @title e não divida em duas uma música que só continua na página seguinte: em hinários e coletâneas uma música costuma ocupar duas ou mais páginas, e a continuação (sem título novo) pertence à mesma música. Páginas sem partitura (capa, índice, prefácio, só texto) não geram música. Transcreva a música inteira, todos os compassos de todas as pautas, com as repetições como escritas.
Mesmo número/título em páginas seguidas: há dois casos. (1) CONTINUAÇÃO: a numeração dos compassos segue (o 1º sistema da página começa no compasso 15, por exemplo): mesma música, mesmos nomes de @part, os compassos continuam. (2) OUTRA FORMA DA MESMA MÚSICA: a página recomeça do compasso 1 com outras pautas, como num hinário que traz numa página a melodia com a letra (uma pauta) e na seguinte o acompanhamento de piano (duas pautas, clave de sol e de fá). Também é a MESMA música: repita o mesmo @title, e transcreva a página com partes de nomes diferentes (ex.: "@part Canto" na página da melodia; "@part Mão direita" e "@part Mão esquerda" na página do piano), desde o compasso 1; essas partes vão soar juntas, não uma depois da outra. No início do conteúdo de cada página escreva "@compasso N", com o número do primeiro compasso daquela página (1 se a música começa ou recomeça ali; o número impresso no início do 1º sistema, se houver).

Tokens: altura em notação científica (C4 = dó central), acidentes # ou b ESCRITOS EXPLICITAMENTE em cada nota afetada pela armadura ou por acidente (ex.: na armadura de Sol maior, todo Fá é F#). Duração após ":": w semibreve, h mínima, q semínima, e colcheia, s semicolcheia, t fusa; "." pontuada; "3" quiáltera (e3). Sem duração = semínima.
Pausa: r:q. Acorde: C4+E4+G4:h. Ligadura de valor: E4:q~ E4:e. Letra (opcional): G4:q_Bri-.
Para piano (duas pautas, normalmente clave de sol em cima e clave de fá embaixo) use duas partes: "@part Mão direita" e "@part Mão esquerda", cada uma com o seu @clef e com "@track Piano" logo depois do @part (as duas pautas formam um instrumento só; o mesmo vale para órgão e harpa, com "@track Órgão"/"@track Harpa"). Cada outra pauta (canto, violino, flauta…) é um @part próprio, sem @track. Na pauta de canto, ponha a letra (1ª estrofe) nas notas, uma sílaba por nota, no compasso em que é cantada (G4:q_Gló A4:q_ria). Se houver uma pauta só para o canto, transcreva-a como "@part Canto" antes das pautas do piano. Em hinos escritos em duas pautas a quatro vozes (soprano e contralto na clave de sol, tenor e baixo na clave de fá), escreva as vozes como acordes em cada pauta, com a nota da melodia (soprano) sempre como a mais aguda da Mão direita. Cada compasso deve somar o valor do compasso (exceto anacruse).
Leia clave, armadura e acidentes com cuidado; se uma nota estiver ilegível, use a mais provável.`;

// Complemento para a leitura página a página (navegador): diz à IA como continuar a música da página anterior
export function pageNote(page, total, last) {
  if (page === 1) return `\n\nEsta é a página 1 de ${total}. Use @pages 1 nas músicas desta página.`;
  const parts = last && last.parts.length ? last.parts.join(', ') : 'Melodia';
  return `\n\nEsta é a página ${page} de ${total}. A página anterior terminou na música "${last?.title || 'sem título'}" (partes: ${parts}).
- Se o alto desta página CONTINUA essa música (sem título novo, compassos seguindo a numeração), NÃO escreva @title nem cabeçalho para a continuação: comece direto com @compasso e @part usando exatamente os mesmos nomes de parte.
- Se esta página traz o MESMO número/título mas RECOMEÇA do compasso 1 com outras pautas (ex.: a página anterior tinha a melodia com a letra e esta tem o piano), escreva o mesmo @title, "@compasso 1" e partes com nomes DIFERENTES (ex.: Mão direita, Mão esquerda).
- Para cada música NOVA que começar nesta página, escreva o cabeçalho completo (@title, @composer, @pages ${page}, @tempo, @time, @key) antes das partes.`;
}

// Complemento para a leitura em lotes de páginas (servidor): páginas reais do arquivo e a música em andamento
export function loteNote(ini, fim, total, ultima) {
  const trecho = ini === fim ? `a página ${ini}` : `as páginas ${ini} a ${fim}`;
  let t = `\n\nEste trecho contém ${trecho} de um arquivo de ${total} páginas (a 1ª página do trecho é a página ${ini} do arquivo). Em @pages use sempre os números de página do arquivo.
- Leia TODAS as páginas do trecho, na ordem, e transcreva TODAS as músicas de cada página, inteiras. Não pule nenhuma página.
- Comece o conteúdo de cada página com uma linha "@pagina N" (N = número da página no arquivo: ${ini}${ini === fim ? '' : `, ${ini + 1}${fim > ini + 1 ? ` … ${fim}` : ''}`}). Página sem partitura: "@pagina N" e, na linha seguinte, "@vazio".
- O título de uma música fica no alto da página, muitas vezes com o número do hino. Página que começa sem título é continuação da música anterior. Se o alto da página repete o título ou o número da música da página anterior, é a mesma música: não abra música nova. Logo depois de "@pagina N", escreva "@compasso N" (primeiro compasso da página). Se os compassos continuam a numeração, use os mesmos nomes de @part; se a página recomeça do compasso 1 com outras pautas (melodia e letra numa página, piano na seguinte), use nomes de @part DIFERENTES (ex.: Canto; Mão direita e Mão esquerda): as partes soarão juntas.
- Não confunda o número da página (no rodapé, no canto ou na margem) com o número da música, e não numere as músicas por conta própria.`;
  if (ultima) t += `\nO trecho anterior terminou na música "${ultima.title}" (partes: ${ultima.parts.join(', ') || 'Melodia'}).
- Se o alto da página ${ini} CONTINUA essa música (sem título novo), NÃO escreva @title nem o resto do cabeçalho para a continuação: escreva só @pages com as páginas da continuação e siga com @part usando exatamente os mesmos nomes de parte; depois, as músicas novas.`;
  t += '\nSe não houver nenhuma partitura em nenhuma página do trecho, responda só com as linhas "@pagina N" e "@vazio" de cada página.';
  return t;
}

// PDF com camada de texto: o servidor já sabe quais páginas formam cada música e o papel de cada página
export function grupoNote(titulo, paginas, total, tempo) {
  const CL = { G: 'clave de sol', G8: 'clave de sol 8ª abaixo (tenor)', F: 'clave de fá', F8: 'clave de fá 8ª abaixo', C: 'clave de dó' };
  const papel = p => ({
    canto: `partitura de CANTO (melodia com a letra, uma pauta${p.clave ? ` em ${CL[p.clave] || 'clave de ' + p.clave}` : ''}; pode trocar de clave no meio, por exemplo num trecho só para homens em clave de fá)`,
    piano: 'partitura de PIANO (duas pautas ligadas por chave: clave de sol em cima, clave de fá embaixo)',
    instrumento: `parte de UM INSTRUMENTO, uma pauta${p.clave ? ` em ${CL[p.clave] || 'clave de ' + p.clave}` : ''} sem letra${p.rotulos?.length ? `, com o rótulo impresso "${p.rotulos[0]}"` : ''}: use "@part ${p.rotulos?.[0] || (p.clave === 'F' ? 'Baixo' : 'Melodia')}"${p.clave ? ` e "@clef ${p.clave[0]}"` : ''}`,
    misto: `página com ${p.pautas || 'várias'} pautas por sistema${Object.keys(p.claves || {}).length ? ` (${Object.entries(p.claves).map(([k, v]) => `${v}× ${CL[k] || k}`).join(', ')} no início das linhas)` : ''}${p.rotulos?.length ? `, rótulos impressos: ${p.rotulos.map(r => `"${r}"`).join(', ')}` : ''}: a pauta com letra é o canto ("@part Canto"); as duas pautas ligadas pela chave são o piano ("@part Mão direita" e "@part Mão esquerda", ambas com "@track Piano"); cada outra pauta é um @part com o nome impresso (ou do instrumento da clave), todas desde o compasso 1 e tocando juntas`,
    partitura: 'partitura'
  })[p.papel] || 'partitura';
  const ps = paginas.map(p => `- Página ${p.n} do arquivo: ${papel(p)}.` + (p.letra?.length ? `
  Letra impressa nesta página (texto exato do PDF; 1ª estrofe, um trecho por sistema de pautas, sílabas separadas por hífen${p.estrofes > 1 ? `; a página traz ${p.estrofes} estrofes, use só a 1ª` : ''}):
${p.letra.map((l, k) => `    sistema ${k + 1}: ${l}`).join('\n')}` : '')).join('\n');
  const voz = p => p.papel === 'instrumento' ? `i|${p.rotulos?.[0] || p.clave || ''}` : p.papel;
  const vozes = new Set(paginas.map(voz));
  return `\n\nESTRUTURA JÁ CONHECIDA (lida do texto do PDF): estas ${paginas.length} página(s), de um arquivo de ${total} páginas, formam UMA ÚNICA música, de título "${titulo}"${tempo ? `, andamento ${tempo}` : ''}.
${ps}
- Escreva um único cabeçalho, com "@title ${titulo}" (exatamente este título), e depois o conteúdo de cada página começando com "@pagina N" e "@compasso N" (número do primeiro compasso da página).
- Página de canto: "@part Canto" (com @clef; se a clave mudar no meio, escreva as notas na altura real). Ponha a letra da 1ª estrofe nas notas, uma sílaba por nota, no compasso em que ela é cantada (token como G4:q_Gló, e a sílaba seguinte na nota seguinte: A4:q_ria); nota prolongada ou em ligadura sem sílaba nova fica sem letra. Use exatamente as sílabas da letra impressa acima, na ordem, sem pular nem inventar.
- Página de piano: as duas pautas ligadas pela chave são UM instrumento: "@part Mão direita", "@track Piano", "@clef G" e depois "@part Mão esquerda", "@track Piano", "@clef F".${vozes.size > 1 ? `
- Páginas de vozes diferentes (canto, piano, cada instrumento) são a MESMA música, cada uma desde o compasso 1: as partes soam JUNTAS, sincronizadas compasso a compasso. Não emende uma página de outra voz depois da outra; páginas seguidas da mesma voz são continuação dela.` : `
- Se a numeração dos compassos continua de uma página para a outra, é continuação: use os mesmos nomes de @part.`}
- Transcreva TODOS os compassos de todas as pautas de cada página, do início ao fim, com a anacruse (compasso incompleto inicial), se houver.`;
}
