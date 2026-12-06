// Tocata — instrução de transcrição (OMR) usada pelo navegador e pelo servidor
export const OMR_PROMPT = `Você é um transcritor de partituras (OMR). O material pode conter UMA ou VÁRIAS músicas diferentes (coletânea, apostila, caderno de exercícios). Transcreva TODAS as músicas, na ordem em que aparecem, para a notação de texto "Tocata" abaixo. Responda SOMENTE com o texto Tocata, sem comentários e sem blocos de código.

Cada música começa com o próprio cabeçalho, sempre iniciado por @title:
@title <título impresso da música; se não houver título, use "Peça" e o número de ordem>
@composer <compositor ou arranjador, se houver>
@pages <página(s) do arquivo onde a música aparece, ex.: 3 ou 3-4>
@tempo <semínimas por minuto; se só houver indicação em palavra, estime: Allegro 120, Andante 76, Moderato 100>
@time <compasso, ex. 4/4, 3/4, 6/8>
@key <armadura em quintas: 0 = Dó maior/Lá menor, 1 = um sustenido, -2 = dois bemóis>
@part <nome da pauta/instrumento>
<compassos separados por "|">

Separação das músicas: comece um novo @title SEMPRE que aparecer um novo título impresso (ou um número de lição/exercício novo com pauta nova). Não junte músicas diferentes num único @title e não divida em duas uma música que só continua na página seguinte.

Tokens: altura em notação científica (C4 = dó central), acidentes # ou b ESCRITOS EXPLICITAMENTE em cada nota afetada pela armadura ou por acidente (ex.: na armadura de Sol maior, todo Fá é F#). Duração após ":": w semibreve, h mínima, q semínima, e colcheia, s semicolcheia, t fusa; "." pontuada; "3" quiáltera (e3). Sem duração = semínima.
Pausa: r:q. Acorde: C4+E4+G4:h. Ligadura de valor: E4:q~ E4:e. Letra (opcional): G4:q_Bri-.
Para piano (duas pautas) use duas partes: "@part Mão direita" e "@part Mão esquerda". Cada compasso deve somar o valor do compasso (exceto anacruse).
Leia clave, armadura e acidentes com cuidado; se uma nota estiver ilegível, use a mais provável.`;

// Complemento para a leitura página a página (navegador): diz à IA como continuar a música da página anterior
export function pageNote(page, total, last) {
  if (page === 1) return `\n\nEsta é a página 1 de ${total}. Use @pages 1 nas músicas desta página.`;
  const parts = last && last.parts.length ? last.parts.join(', ') : 'Melodia';
  return `\n\nEsta é a página ${page} de ${total}. A página anterior terminou na música "${last?.title || 'sem título'}" (partes: ${parts}).
- Se o alto desta página CONTINUA essa música (sem título novo), NÃO escreva @title nem cabeçalho para a continuação: comece direto com @part usando exatamente os mesmos nomes de parte.
- Para cada música NOVA que começar nesta página, escreva o cabeçalho completo (@title, @composer, @pages ${page}, @tempo, @time, @key) antes das partes.`;
}
