// Tocata — política de senhas e credenciais temporárias (sem dependências; usada pelo servidor e pelos testes)
// Regras (inspiradas no NIST SP 800-63B): comprimento mínimo por papel, máximo de 128, sem senhas comuns,
// sem repetir o nome, o e-mail ou o usuário, sem sequências triviais. Nada de exigir símbolos ou trocas periódicas.
'use strict';
const crypto = require('node:crypto');

const MINIMO = { root: 12, admin: 12, professor: 10, aluno: 8 };
const MAXIMO = 128;
// senhas mais usadas (listas públicas de vazamentos) e variações óbvias do nome do serviço
const COMUNS = new Set(`123456 123456789 12345678 1234567890 12345 1234567 password senha senha123 senha1234 qwerty qwerty123 qwertyuiop
abc123 abcd1234 111111 000000 123123 654321 666666 777777 888888 121212 112233 123321 102030 1q2w3e4r 1q2w3e4r5t 1qaz2wsx zaq12wsx
iloveyou admin admin123 administrador root toor master welcome welcome1 login letmein monkey dragon football baseball sunshine princess
superman batman trustno1 passw0rd password1 password123 p@ssw0rd changeme default teste teste123 test1234 mudar123 mudarsenha
brasil brasil123 flamengo corinthians palmeiras santos gremio cruzeiro vasco saopaulo botafogo internacional amor123 deusefiel jesus123
tocata tocata123 tocata2026 musica musica123 piano123 violao123 flauta123 aluno123 professor professor123 escola escola123
estudante 987654321 11111111 00000000 12341234 aaaaaaaa abcdefgh asdfghjk asdfasdf zxcvbnm qazwsx`.split(/\s+/).filter(Boolean));

const normal = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function sequencia(s) {
  // "aaaaaaa", "12345678", "abcdefg", "87654321": todos os passos iguais e de tamanho 0 ou 1
  if (s.length < 4) return false;
  if (/^\d+$/.test(s)) { // dígitos dão a volta: 7890123, 3210987
    const d = (s.charCodeAt(1) - s.charCodeAt(0) + 10) % 10;
    if (![0, 1, 9].includes(d)) return false;
    for (let i = 2; i < s.length; i++) if ((s.charCodeAt(i) - s.charCodeAt(i - 1) + 10) % 10 !== d) return false;
    return true;
  }
  const d = s.charCodeAt(1) - s.charCodeAt(0);
  if (Math.abs(d) > 1) return false;
  for (let i = 2; i < s.length; i++) if (s.charCodeAt(i) - s.charCodeAt(i - 1) !== d) return false;
  return true;
}
function repeticao(s) {
  // "abcabcabc", "1212121212": um bloco curto repetido
  for (let n = 1; n <= 4 && n * 2 <= s.length; n++) if (s.slice(0, n).repeat(Math.ceil(s.length / n)).slice(0, s.length) === s) return true;
  return false;
}

/** Devolve null se a senha serve, ou a mensagem (PT) explicando o problema. */
function validarSenha(senha, { papel = 'aluno', nome = '', email = '', usuario = '' } = {}) {
  const s = String(senha ?? '');
  const min = MINIMO[papel] || MINIMO.aluno;
  if ([...s].length < min) return `A senha precisa de pelo menos ${min} caracteres.`;
  if (s.length > MAXIMO) return `A senha pode ter no máximo ${MAXIMO} caracteres.`;
  if (/^\s|\s$/.test(s)) return 'A senha não pode começar nem terminar com espaço.';
  const n = normal(s), compacta = n.replace(/[^a-z0-9]/g, '');
  if (COMUNS.has(n) || COMUNS.has(compacta) || COMUNS.has(compacta.replace(/\d+$/, ''))) return 'Essa senha é muito comum. Escolha outra (uma frase curta costuma ser fácil de lembrar e difícil de adivinhar).';
  if (sequencia(n) || repeticao(n)) return 'A senha não pode ser uma sequência ou repetição (como 12345678 ou abcabcabc).';
  const pessoais = [usuario, String(email).split('@')[0], ...normal(nome).split(/\s+/)].map(x => normal(x).replace(/[^a-z0-9]/g, '')).filter(x => x.length >= 4);
  if (pessoais.some(p => compacta.includes(p))) return 'A senha não pode conter seu nome, usuário ou e-mail.';
  if (new Set(s).size < 4) return 'Use mais caracteres diferentes na senha.';
  return null;
}

/** Senha aleatória legível (sem 0/O/1/l/I) para uso único, ex.: "kq7m-3xdp-wz9a-hb4t". */
function senhaAleatoria(blocos = 4) {
  const alfa = 'abcdefghjkmnpqrstuvwxyz23456789';
  const out = [];
  for (let b = 0; b < blocos; b++) { let x = ''; for (let i = 0; i < 4; i++) x += alfa[crypto.randomInt(alfa.length)]; out.push(x); }
  return out.join('-');
}

/** Token de link (convite ou redefinição): o valor vai só para quem gera o link; o banco guarda apenas o SHA-256. */
const novoToken = () => crypto.randomBytes(32).toString('base64url');

module.exports = { validarSenha, senhaAleatoria, novoToken, MINIMO, MAXIMO };
