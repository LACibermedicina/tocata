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
<compassos separados por "|">

Separação das músicas: comece um novo @title SEMPRE que aparecer um novo título impresso (ou um número de hino/lição/exercício novo com pauta nova). Não junte músicas diferentes num único @title e não divida em duas uma música que só continua na página seguinte: em hinários e coletâneas uma música costuma ocupar duas ou mais páginas, e a continuação (sem título novo) pertence à mesma música. Páginas sem partitura (capa, índice, prefácio, só texto) não geram música. Transcreva a música inteira, todos os compassos de todas as pautas, com as repetições como escritas.

Tokens: altura em notação científica (C4 = dó central), acidentes # ou b ESCRITOS EXPLICITAMENTE em cada nota afetada pela armadura ou por acidente (ex.: na armadura de Sol maior, todo Fá é F#). Duração após ":": w semibreve, h mínima, q semínima, e colcheia, s semicolcheia, t fusa; "." pontuada; "3" quiáltera (e3). Sem duração = semínima.
Pausa: r:q. Acorde: C4+E4+G4:h. Ligadura de valor: E4:q~ E4:e. Letra (opcional): G4:q_Bri-.
Para piano (duas pautas, normalmente clave de sol em cima e clave de fá embaixo) use duas partes: "@part Mão direita" e "@part Mão esquerda", cada uma com o seu @clef. Se houver uma pauta só para o canto, transcreva-a como "@part Canto" antes das pautas do piano. Em hinos escritos em duas pautas a quatro vozes (soprano e contralto na clave de sol, tenor e baixo na clave de fá), escreva as vozes como acordes em cada pauta, com a nota da melodia (soprano) sempre como a mais aguda da Mão direita. Cada compasso deve somar o valor do compasso (exceto anacruse).
Leia clave, armadura e acidentes com cuidado; se uma nota estiver ilegível, use a mais provável.`;

// Complemento para a leitura página a página (navegador): diz à IA como continuar a música da página anterior
export function pageNote(page, total, last) {
  if (page === 1) return `\n\nEsta é a página 1 de ${total}. Use @pages 1 nas músicas desta página.`;
  const parts = last && last.parts.length ? last.parts.join(', ') : 'Melodia';
  return `\n\nEsta é a página ${page} de ${total}. A página anterior terminou na música "${last?.title || 'sem título'}" (partes: ${parts}).
- Se o alto desta página CONTINUA essa música (sem título novo), NÃO escreva @title nem cabeçalho para a continuação: comece direto com @part usando exatamente os mesmos nomes de parte.
- Para cada música NOVA que começar nesta página, escreva o cabeçalho completo (@title, @composer, @pages ${page}, @tempo, @time, @key) antes das partes.`;
}

// Complemento para a leitura em lotes de páginas (servidor): páginas reais do arquivo e a música em andamento
export function loteNote(ini, fim, total, ultima) {
  const trecho = ini === fim ? `a página ${ini}` : `as páginas ${ini} a ${fim}`;
  let t = `\n\nEste trecho contém ${trecho} de um arquivo de ${total} páginas (a 1ª página do trecho é a página ${ini} do arquivo). Em @pages use sempre os números de página do arquivo.
- Leia TODAS as páginas do trecho, na ordem, e transcreva TODAS as músicas de cada página, inteiras. Não pule nenhuma página.
- Comece o conteúdo de cada página com uma linha "@pagina N" (N = número da página no arquivo: ${ini}${ini === fim ? '' : `, ${ini + 1}${fim > ini + 1 ? ` … ${fim}` : ''}`}). Página sem partitura: "@pagina N" e, na linha seguinte, "@vazio".
- O título de uma música fica no alto da página, muitas vezes com o número do hino. Página que começa sem título é continuação da música anterior. Se o alto da página repete o título ou o número da música da página anterior (cabeçalho repetido), também é continuação: não abra música nova.
- Não confunda o número da página (no rodapé, no canto ou na margem) com o número da música, e não numere as músicas por conta própria.`;
  if (ultima) t += `\nO trecho anterior terminou na música "${ultima.title}" (partes: ${ultima.parts.join(', ') || 'Melodia'}).
- Se o alto da página ${ini} CONTINUA essa música (sem título novo), NÃO escreva @title nem o resto do cabeçalho para a continuação: escreva só @pages com as páginas da continuação e siga com @part usando exatamente os mesmos nomes de parte; depois, as músicas novas.`;
  t += '\nSe não houver nenhuma partitura em nenhuma página do trecho, responda só com as linhas "@pagina N" e "@vazio" de cada página.';
  return t;
}
