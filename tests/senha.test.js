// Tocata — testes da política de senhas (lib/senha.js)
'use strict';
const assert = require('node:assert/strict');
const { validarSenha, senhaAleatoria, novoToken, MINIMO } = require('../lib/senha.js');
let n = 0;
const t = (nome, fn) => { fn(); n++; console.log('ok', n, nome); };

t('comprimento mínimo por papel', () => {
  assert.equal(MINIMO.aluno, 8); assert.equal(MINIMO.root, 12);
  assert.equal(validarSenha('lua-azul', { papel: 'aluno' }), null);
  assert.match(validarSenha('lua-azul', { papel: 'professor' }), /10 caracteres/);
  assert.match(validarSenha('lua-azul-cheia', { papel: 'admin' }) ?? 'ok', /ok/);
  assert.match(validarSenha('lua-azul-ch', { papel: 'root' }), /12 caracteres/);
  assert.match(validarSenha('x'.repeat(129) + 'abcdef'), /no máximo/);
});
t('senhas comuns, com ou sem acento, pontuação e número no fim', () => {
  for (const s of ['password123', 'Senha1234', 'SÊNHA-123', 'qwertyuiop', 'tocata2026', 'flamengo2025', '1q2w3e4r5t', 'Brasil@2026'])
    assert.match(validarSenha(s) ?? '', /comum/, s);
});
t('sequências e repetições', () => {
  for (const s of ['12345678', '123456789012', '87654321', '0987654321', 'abcdefghij', 'aaaaaaaaaa', 'abcabcabcabc', '1212121212', 'zzzzzzzz'])
    assert.ok(validarSenha(s), s);
});
t('dados pessoais', () => {
  assert.match(validarSenha('mariana-2026!', { nome: 'Mariana Lopes' }), /nome/);
  assert.match(validarSenha('xx-lopes-xx', { nome: 'Mariana Lopes' }), /nome/);
  assert.match(validarSenha('joao.silva99', { usuario: 'joao.silva' }), /nome/);
  assert.match(validarSenha('Fulano#2026x', { email: 'fulano@ex.com' }), /nome/);
  assert.equal(validarSenha('violino-azul', { nome: 'Ana Lu', email: 'ana@ex.com' }), null); // nomes curtos não bloqueiam
});
t('espaços nas pontas e variedade', () => {
  assert.match(validarSenha(' lua cheia azul'), /espaço/);
  assert.equal(validarSenha('lua cheia azul'), null);
  assert.match(validarSenha('aabbaabbab'), /diferentes|repetição/);
});
t('frases boas passam', () => {
  for (const s of ['cavaquinho-de-ouro', 'o sol nasce às 6', 'Pandeiro_leve_42', 'violino-azul-da-dora'])
    assert.equal(validarSenha(s, { papel: 'admin' }), null, s);
});
t('senha aleatória e token', () => {
  const a = senhaAleatoria();
  assert.match(a, /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/); assert.ok(!/[01oli]/.test(a));
  assert.equal(validarSenha(a, { papel: 'root' }), null);
  assert.notEqual(senhaAleatoria(), a);
  assert.match(novoToken(), /^[A-Za-z0-9_-]{43}$/);
});
console.log(`\n${n} testes de senha ok`);
