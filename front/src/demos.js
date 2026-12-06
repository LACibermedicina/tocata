// Peças de domínio público (melodias tradicionais e obras anteriores a 1900), em notação Tocata
export const DEMOS = [
  {
    id: 'estrela', title: 'Brilha, Brilha, Estrelinha', composer: 'Melodia tradicional francesa (séc. XVIII)',
    text: `@title Brilha, Brilha, Estrelinha
@composer Melodia tradicional francesa (séc. XVIII)
@tempo 96
@time 4/4
@key 0
@part Melodia
C4_Dó C4_Dó G4_Sol G4_Sol | A4_Lá A4_Lá G4:h_Sol | F4_Fá F4_Fá E4_Mi E4_Mi | D4_Ré D4_Ré C4:h_Dó
G4_Sol G4_Sol F4_Fá F4_Fá | E4_Mi E4_Mi D4:h_Ré | G4_Sol G4_Sol F4_Fá F4_Fá | E4_Mi E4_Mi D4:h_Ré
C4_Dó C4_Dó G4_Sol G4_Sol | A4_Lá A4_Lá G4:h_Sol | F4_Fá F4_Fá E4_Mi E4_Mi | D4_Ré D4_Ré C4:h_Dó
@part Baixo
C3:h E3:h | F3:h C3:h | D3:h C3:h | G2:h C3:h
C3:h D3:h | C3:h G2:h | C3:h D3:h | C3:h G2:h
C3:h E3:h | F3:h C3:h | D3:h C3:h | G2:h C3:h`
  },
  {
    id: 'ode', title: 'Ode à Alegria', composer: 'L. van Beethoven (1824)',
    text: `@title Ode à Alegria
@composer L. van Beethoven (1824)
@tempo 100
@time 4/4
@key 0
@part Melodia
E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:q. D4:e D4:h
E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:q. C4:e C4:h
D4 D4 E4 C4 | D4 E4:e F4:e E4 C4 | D4 E4:e F4:e E4 D4 | C4 D4 G3:h
E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:q. C4:e C4:h
@part Acompanhamento
C3+E3+G3:h C3+E3+G3:h | B2+D3+G3:h B2+D3+G3:h | C3+E3+G3:h C3+E3+G3:h | C3+E3+G3:h B2+D3+G3:h
C3+E3+G3:h C3+E3+G3:h | B2+D3+G3:h B2+D3+G3:h | C3+E3+G3:h C3+E3+G3:h | B2+D3+G3:h C3+E3+G3:h
B2+D3+G3:h C3+E3+G3:h | B2+D3+G3:h C3+E3+G3:h | B2+D3+G3:h C3+E3+G3:h | A2+C3+F3:h B2+D3+G3:h
C3+E3+G3:h C3+E3+G3:h | B2+D3+G3:h B2+D3+G3:h | C3+E3+G3:h C3+E3+G3:h | B2+D3+G3:h C3+E3+G3:h`
  },
  {
    id: 'frei', title: 'Frei Martinho (Frère Jacques)', composer: 'Cânone tradicional francês',
    text: `@title Frei Martinho (Frère Jacques)
@composer Cânone tradicional francês
@tempo 104
@time 4/4
@key 0
@part Melodia
C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:h | E4 F4 G4:h
G4:e A4:e G4:e F4:e E4 C4 | G4:e A4:e G4:e F4:e E4 C4 | C4 G3 C4:h | C4 G3 C4:h`
  },
  {
    id: 'minueto', title: 'Minueto em Sol', composer: 'C. Petzold (c. 1725), BWV Anh. 114',
    text: `@title Minueto em Sol
@composer C. Petzold (c. 1725), BWV Anh. 114
@tempo 112
@time 3/4
@key 1
@part Mão direita
D5 G4:e A4:e B4:e C5:e | D5 G4 G4 | E5 C5:e D5:e E5:e F#5:e | G5 G4 G4
C5 D5:e C5:e B4:e A4:e | B4 C5:e B4:e A4:e G4:e | F#4 G4:e A4:e B4:e G4:e | A4:h.
D5 G4:e A4:e B4:e C5:e | D5 G4 G4 | E5 C5:e D5:e E5:e F#5:e | G5 G4 G4
C5 D5:e C5:e B4:e A4:e | B4 C5:e B4:e A4:e G4:e | A4 B4:e A4:e G4:e F#4:e | G4:h.
@part Mão esquerda
G3+B3+D4:h A3 | B3:h. | C4:h. | B3:h.
A3:h. | G3:h. | D4 B3 G3 | D4 D3 C4
B3:h A3 | B3 G3:h | C4:h. | B3 C4 B3
A3:h G3 | B3:h G3 | C4 D4 D3 | G3:h G2`
  }
];
