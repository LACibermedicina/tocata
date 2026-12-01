// Tocata — testes de API (servidor rodando em TOCATA_URL, padrão http://127.0.0.1:3999)
'use strict';
const URL0 = process.env.TOCATA_URL || 'http://127.0.0.1:3999';
const assert = require('node:assert/strict');
let n = 0;
const jar = () => ({ c: '' });
async function req(j, metodo, rota, corpo, extra = {}) {
  const h = { ...(j && j.c ? { cookie: j.c } : {}), ...(metodo !== 'GET' ? { 'X-Tocata': '1' } : {}), ...extra };
  if (corpo && !(corpo instanceof Buffer)) h['content-type'] = 'application/json';
  const r = await fetch(URL0 + rota, { method: metodo, headers: h, body: corpo ? (corpo instanceof Buffer ? corpo : JSON.stringify(corpo)) : undefined, redirect: 'manual' });
  const sc = r.headers.get('set-cookie');
  if (j && sc) j.c = sc.split(';')[0];
  const txt = await r.text();
  let body; try { body = JSON.parse(txt); } catch (e) { body = txt; }
  return { s: r.status, b: body, h: r.headers };
}
const t = async (nome, fn) => { await fn(); n++; console.log('ok', n, nome); };
// IA simulada (o servidor de teste roda com ANTHROPIC_BASE_URL=http://127.0.0.1:3998): PDF com duas músicas;
// "LONGO" no arquivo simula uma resposta cortada por tamanho, que o servidor deve pedir para continuar.
const mock = { chamadas: [] };
const COLETANEA = '@title Valsa da Lua\n@composer Anônimo\n@pages 1\n@tempo 90\n@time 3/4\n@key 0\n@part Melodia\nE4 F4 G4 | C5:h. | B4 A4 G4 | C5:h.\n@title Marcha Soldado\n@pages 2\n@tempo 110\n@time 2/4\n@key 0\n@part Melodia\nC5 C5 | G4:h | E5 E5 | C5:h';
const http = require('node:http');
const mockSrv = http.createServer((rq, rs) => {
  let b = ''; rq.on('data', c => { b += c; }); rq.on('end', () => {
    const j = JSON.parse(b); mock.chamadas.push(j);
    const doc = Buffer.from(j.messages[0].content[0].source.data, 'base64').toString();
    let text = COLETANEA, stop = 'end_turn';
    if (doc.includes('LONGO')) {
      if (j.messages.length === 1) { text = '@title Peça A\n@pages 1\n@part M\nC4 D4 E4 F4 | G4:w\n@title Peça B\n@pages 2\n@part M\nC5 D5 E5 F5 | G5:w\nC5 D5'; stop = 'max_tokens'; }
      else text = 'C5 D5 E5 F5 | C5:w';
    }
    rs.writeHead(200, { 'content-type': 'application/json' });
    rs.end(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: stop }));
  });
});
async function esperarImportacao(j, id) {
  for (let i = 0; i < 60; i++) { const r = await req(j, 'GET', `/api/importacoes/${id}`); if (['concluida', 'erro'].includes(r.b.status)) return r.b; await new Promise(ok => setTimeout(ok, 200)); }
  throw new Error('importação não terminou');
}
(async () => {
  await new Promise(ok => mockSrv.listen(+(process.env.MOCK_PORT || 3998), '127.0.0.1', ok));
  const root = jar(), ana = jar(), beto = jar(), prof = jar(), anon = jar();
  const sufixo = Date.now().toString(36);
  await t('healthz e versão', async () => {
    assert.equal((await req(null, 'GET', '/healthz')).s, 200);
    const v = await req(null, 'GET', '/versao'); assert.equal(v.b.app, 'tocata'); assert.match(v.b.versao, /^\d+\.\d+\.\d+/);
  });
  await t('cabeçalhos de segurança', async () => {
    const r = await req(null, 'GET', '/healthz');
    assert.match(r.h.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(r.h.get('x-content-type-options'), 'nosniff');
  });
  await t('sessão anônima', async () => { const r = await req(anon, 'GET', '/api/sessao'); assert.equal(r.b.usuario, null); });
  await t('CSRF: POST sem X-Tocata é recusado', async () => { const r = await fetch(URL0 + '/api/auth/login', { method: 'POST', body: '{}' }); assert.equal(r.status, 403); });
  await t('cadastro exige consentimento LGPD', async () => {
    const r = await req(ana, 'POST', '/api/auth/cadastro', { nome: 'Ana', email: `ana-${sufixo}@ex.com`, senha: 'segredo-123' });
    assert.equal(r.s, 400); assert.match(r.b.erro, /privacidade/);
  });
  await t('cadastro valida e-mail e senha', async () => {
    assert.equal((await req(ana, 'POST', '/api/auth/cadastro', { nome: 'Ana', email: 'x', senha: 'segredo-123', consentimento: true })).s, 400);
    assert.equal((await req(ana, 'POST', '/api/auth/cadastro', { nome: 'Ana', email: `ana-${sufixo}@ex.com`, senha: '123', consentimento: true })).s, 400);
  });
  await t('cadastro de alunos e professor', async () => {
    const r = await req(ana, 'POST', '/api/auth/cadastro', { nome: 'Ana', email: `ana-${sufixo}@ex.com`, senha: 'segredo-123', consentimento: true });
    assert.equal(r.s, 201); assert.equal(r.b.usuario.papel, 'aluno'); assert.ok(ana.c);
    assert.equal((await req(beto, 'POST', '/api/auth/cadastro', { nome: 'Beto', email: `beto-${sufixo}@ex.com`, senha: 'segredo-456', consentimento: true })).s, 201);
    assert.equal((await req(prof, 'POST', '/api/auth/cadastro', { nome: 'Profa. Clara', email: `clara-${sufixo}@ex.com`, senha: 'segredo-789', consentimento: true })).s, 201);
  });
  await t('e-mail duplicado', async () => { assert.equal((await req(jar(), 'POST', '/api/auth/cadastro', { nome: 'Outra', email: `ana-${sufixo}@ex.com`, senha: 'segredo-123', consentimento: true })).s, 409); });
  await t('login errado e certo', async () => {
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `ana-${sufixo}@ex.com`, senha: 'errada-000' })).s, 401);
    const r = await req(root, 'POST', '/api/auth/login', { login: 'root', senha: process.env.ROOT_PASSWORD || 'testroot-123456' });
    assert.equal(r.s, 200); assert.equal(r.b.usuario.papel, 'root'); assert.equal(r.b.usuario.trocar_senha, true);
  });
  await t('cookie HttpOnly e SameSite', async () => {
    const r = await fetch(URL0 + '/api/auth/login', { method: 'POST', headers: { 'X-Tocata': '1', 'content-type': 'application/json' }, body: JSON.stringify({ login: `beto-${sufixo}@ex.com`, senha: 'segredo-456' }) });
    assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  });
  let pid;
  await t('partitura: criar, ler, editar', async () => {
    const r = await req(ana, 'POST', '/api/partituras', { titulo: 'Escala', texto: '@title Escala\n@part M\nC4 D4 E4 F4 | G4:w' });
    assert.equal(r.s, 201); pid = r.b.id;
    assert.equal((await req(ana, 'GET', `/api/partituras/${pid}`)).b.titulo, 'Escala');
    assert.equal((await req(ana, 'PUT', `/api/partituras/${pid}`, { titulo: 'Escala de Dó' })).s, 200);
    assert.equal((await req(ana, 'GET', '/api/partituras')).b.minhas[0].titulo, 'Escala de Dó');
  });
  await t('partitura de outro aluno é invisível', async () => {
    assert.equal((await req(beto, 'GET', `/api/partituras/${pid}`)).s, 404);
    assert.equal((await req(beto, 'DELETE', `/api/partituras/${pid}`)).s, 404);
    assert.equal((await req(anon, 'GET', '/api/partituras')).s, 401);
  });
  await t('prática registrada e limitada', async () => {
    const r = await req(ana, 'POST', '/api/praticas', { partitura_id: pid, titulo: 'Escala de Dó', instrumento: 'recorder', compassos: '1–2', andamento: 0.75, precisao: 0.91, estrelas: 2, pontos: 1200, xp: 120, detalhes: { perfect: 5 } });
    assert.equal(r.s, 201);
    await req(ana, 'POST', '/api/praticas', { titulo: 'X', precisao: 7, estrelas: 9 });
    const l = await req(ana, 'GET', '/api/praticas');
    assert.equal(l.b.praticas.length, 2); assert.equal(l.b.xp, 120);
    assert.equal(l.b.praticas[0].precisao, 1); assert.equal(l.b.praticas[0].estrelas, 3);
  });
  await t('RBAC: aluno não acessa turmas nem administração', async () => {
    assert.equal((await req(ana, 'GET', '/api/turmas')).s, 403);
    assert.equal((await req(ana, 'GET', '/api/admin/usuarios')).s, 403);
  });
  let profId, anaId, betoId;
  await t('root lista usuários e promove professor', async () => {
    const r = await req(root, 'GET', '/api/admin/usuarios');
    assert.equal(r.s, 200);
    profId = r.b.usuarios.find(u => u.email === `clara-${sufixo}@ex.com`).id;
    anaId = r.b.usuarios.find(u => u.email === `ana-${sufixo}@ex.com`).id;
    betoId = r.b.usuarios.find(u => u.email === `beto-${sufixo}@ex.com`).id;
    assert.equal((await req(root, 'PATCH', `/api/admin/usuarios/${profId}`, { papel: 'professor' })).s, 200);
    assert.equal((await req(root, 'PATCH', `/api/admin/usuarios/${profId}`, { papel: 'root' })).s, 400);
    assert.equal((await req(root, 'PATCH', '/api/admin/usuarios/1', { papel: 'aluno' })).s, 403);
  });
  await t('professor não cria administrador', async () => { assert.equal((await req(prof, 'PATCH', `/api/admin/usuarios/${betoId}`, { papel: 'admin' })).s, 403); });
  let turma, ppid;
  await t('professor: turma, alunos, partitura e progresso', async () => {
    const r = await req(prof, 'POST', '/api/turmas', { nome: 'Flauta 1º ano' }); assert.equal(r.s, 201); turma = r.b.id;
    assert.equal((await req(prof, 'POST', `/api/turmas/${turma}/alunos`, { email: `ana-${sufixo}@ex.com` })).s, 200);
    assert.equal((await req(prof, 'POST', `/api/turmas/${turma}/alunos`, { email: 'ninguem@ex.com' })).s, 404);
    const p = await req(prof, 'POST', '/api/partituras', { titulo: 'Lição 1', texto: '@part M\nC5 D5 E5 C5' }); ppid = p.b.id;
    assert.equal((await req(prof, 'POST', `/api/turmas/${turma}/partituras`, { partitura_id: ppid })).s, 200);
    assert.equal((await req(prof, 'POST', `/api/turmas/${turma}/partituras`, { partitura_id: pid })).s, 404); // não é dele
    const g = await req(prof, 'GET', `/api/turmas/${turma}/progresso`);
    assert.equal(g.s, 200); assert.equal(g.b.alunos.length, 1); assert.equal(g.b.alunos[0].nome, 'Ana');
  });
  await t('aluno da turma vê a partitura atribuída; outro aluno não', async () => {
    const l = await req(ana, 'GET', '/api/partituras');
    assert.equal(l.b.da_turma[0].titulo, 'Lição 1');
    assert.equal((await req(ana, 'GET', `/api/partituras/${ppid}`)).s, 200);
    assert.equal((await req(beto, 'GET', `/api/partituras/${ppid}`)).s, 404);
  });
  await t('outro professor não mexe na turma', async () => {
    await req(root, 'PATCH', `/api/admin/usuarios/${betoId}`, { papel: 'professor' });
    assert.equal((await req(beto, 'POST', `/api/turmas/${turma}/alunos`, { email: `ana-${sufixo}@ex.com` })).s, 404);
    await req(root, 'PATCH', `/api/admin/usuarios/${betoId}`, { papel: 'aluno' });
  });
  let comIA = false;
  await t('OMR: status e recusa sem chave / sem login / tipo errado', async () => {
    const s = await req(ana, 'GET', '/api/omr/status');
    assert.equal(s.s, 200);
    comIA = s.b.engines.includes('claude');
    if (!comIA) {
      assert.equal(s.b.ok, false);
      assert.equal((await req(ana, 'POST', '/api/omr', Buffer.from('%PDF-1.4 x'), { 'content-type': 'application/pdf' })).s, 503);
      assert.equal((await req(ana, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 x'), { 'content-type': 'application/pdf' })).s, 503);
    }
    assert.equal((await req(anon, 'POST', '/api/omr', Buffer.from('%PDF-1.4'), { 'content-type': 'application/pdf' })).s, 401);
    assert.equal((await req(anon, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4'), { 'content-type': 'application/pdf' })).s, 401);
    if (comIA) {
      assert.equal((await req(prof, 'POST', '/api/importacoes', Buffer.from('nada'), { 'content-type': 'text/plain' })).s, 415);
      assert.equal((await req(prof, 'POST', '/api/importacoes', Buffer.from('não é pdf'), { 'content-type': 'application/pdf' })).s, 400);
    }
  });
  let imp1, musicas = [];
  await t('importação: PDF com duas músicas vira dois itens na biblioteca', async () => {
    if (!comIA) return console.log('  (sem IA no servidor de teste: pulado)');
    const r = await req(prof, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 coletanea'), { 'content-type': 'application/pdf', 'x-arquivo': encodeURIComponent('Coletânea infantil.pdf') });
    assert.equal(r.s, 202); imp1 = r.b.id;
    const fim = await esperarImportacao(prof, imp1);
    assert.equal(fim.status, 'concluida', fim.erro); assert.equal(fim.musicas, 2);
    assert.deepEqual(fim.partituras.map(p => p.titulo), ['Valsa da Lua', 'Marcha Soldado']);
    const lista = (await req(prof, 'GET', '/api/partituras')).b.minhas;
    const valsa = lista.find(p => p.titulo === 'Valsa da Lua');
    assert.equal(valsa.origem, 'Coletânea infantil.pdf'); assert.equal(valsa.paginas, '1'); assert.equal(valsa.importacao_id, imp1);
    assert.equal(valsa.resumo.measures, 4); assert.equal(valsa.resumo.time, '3/4'); assert.ok(valsa.resumo.secs > 0); assert.equal(valsa.resumo.contour.length, 48);
    assert.equal(valsa.revisar, 0);
    musicas = fim.partituras.map(p => p.id);
    const txt = (await req(prof, 'GET', `/api/partituras/${musicas[1]}`)).b.texto;
    assert.match(txt, /^@title Marcha Soldado/); assert.doesNotMatch(txt, /Valsa/);
  });
  await t('importação: resposta cortada por tamanho é continuada', async () => {
    if (!comIA) return;
    const antes = mock.chamadas.length;
    const r = await req(prof, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 LONGO'), { 'content-type': 'application/pdf', 'x-arquivo': 'longo.pdf' });
    const fim = await esperarImportacao(prof, r.b.id);
    assert.equal(fim.status, 'concluida', fim.erro); assert.equal(fim.musicas, 2);
    assert.equal(mock.chamadas.length - antes, 2); assert.equal(mock.chamadas.at(-1).messages.length, 3);
    const b = (await req(prof, 'GET', `/api/partituras/${fim.partituras[1].id}`)).b;
    assert.equal(b.resumo.measures, 4); assert.doesNotMatch(b.texto, /\| C5 D5\n/);
  });
  await t('importação: arquivo original só para quem pode ver', async () => {
    if (!comIA) return;
    const r = await fetch(URL0 + `/api/importacoes/${imp1}/arquivo`, { headers: { cookie: prof.c } });
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.equal((await req(ana, 'GET', `/api/importacoes/${imp1}/arquivo`)).s, 404);
    assert.equal((await req(ana, 'GET', `/api/importacoes/${imp1}`)).s, 404);
    assert.ok((await req(prof, 'GET', '/api/importacoes')).b.importacoes.some(i => i.id === imp1));
  });
  let plId;
  await t('playlists: criar, validar itens, reordenar e proteger', async () => {
    const itens = [...musicas.map(String).reverse(), 'demo:ode', '99999999', String(pid), String(ppid), 'demo:ode'];
    const r = await req(prof, 'POST', '/api/playlists', { nome: 'Recital de dezembro', itens });
    assert.equal(r.s, 201); plId = r.b.id;
    assert.deepEqual(r.b.itens, [...musicas.map(String).reverse(), 'demo:ode', String(ppid)]); // sem duplicata, sem id inexistente, sem música de outra pessoa
    const u = await req(prof, 'PUT', `/api/playlists/${plId}`, { itens: ['demo:ode', String(ppid), ...musicas.map(String)] });
    assert.deepEqual(u.b.itens, ['demo:ode', String(ppid), ...musicas.map(String)]);
    assert.equal((await req(prof, 'PUT', `/api/playlists/${plId}`, { nome: '' })).s, 400);
    assert.equal((await req(prof, 'PUT', `/api/playlists/${plId}`, { nome: 'Recital' })).b.nome, 'Recital');
    assert.equal((await req(ana, 'PUT', `/api/playlists/${plId}`, { nome: 'x' })).s, 404);
    assert.equal((await req(ana, 'DELETE', `/api/playlists/${plId}`)).s, 404);
    const l = (await req(prof, 'GET', '/api/playlists')).b.playlists;
    assert.equal(l.length, 1); assert.equal(l[0].itens[0], 'demo:ode');
  });
  await t('playlists: excluir música tira da playlist', async () => {
    if (!comIA) return;
    assert.equal((await req(prof, 'DELETE', `/api/partituras/${musicas[0]}`)).s, 200);
    const l = (await req(prof, 'GET', '/api/playlists')).b.playlists;
    assert.ok(!l[0].itens.includes(String(musicas[0])));
    const e = (await req(prof, 'GET', '/api/eu/exportar')).b;
    assert.equal(e.playlists.length, 1); assert.ok(e.importacoes.length >= 2);
  });
  await t('LGPD: exportar dados', async () => {
    const r = await req(ana, 'GET', '/api/eu/exportar');
    assert.equal(r.s, 200); assert.match(r.h.get('content-disposition'), /attachment/);
    assert.equal(r.b.usuario.email, `ana-${sufixo}@ex.com`);
    assert.equal(r.b.partituras.length, 1); assert.equal(r.b.praticas.length, 2);
    assert.ok(r.b.usuario.consentimento_versao);
    assert.ok(!JSON.stringify(r.b).includes('scrypt$'));
  });
  await t('troca de senha', async () => {
    assert.equal((await req(beto, 'POST', '/api/auth/senha', { atual: 'errada-000', nova: 'nova-senha-1' })).s, 400);
    assert.equal((await req(beto, 'POST', '/api/auth/senha', { atual: 'segredo-456', nova: 'nova-senha-1' })).s, 200);
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `beto-${sufixo}@ex.com`, senha: 'nova-senha-1' })).s, 200);
  });
  await t('desativar usuário encerra a sessão', async () => {
    await req(root, 'PATCH', `/api/admin/usuarios/${betoId}`, { ativo: false });
    assert.equal((await req(beto, 'GET', '/api/sessao')).b.usuario, null);
  });
  await t('LGPD: excluir a própria conta apaga os dados', async () => {
    assert.equal((await req(ana, 'POST', '/api/eu/excluir', { senha: 'errada' })).s, 400);
    assert.equal((await req(ana, 'POST', '/api/eu/excluir', { senha: 'segredo-123' })).s, 200);
    const g = await req(prof, 'GET', `/api/turmas/${turma}/progresso`);
    assert.equal(g.b.alunos.length, 0);
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `ana-${sufixo}@ex.com`, senha: 'segredo-123' })).s, 401);
  });
  await t('root não pode ser excluído', async () => { assert.equal((await req(root, 'POST', '/api/eu/excluir', { senha: 'x' })).s, 400); });
  await t('auditoria registra ações sem senha', async () => {
    const r = await req(root, 'GET', '/api/admin/auditoria');
    const acoes = r.b.registros.map(x => x.acao);
    ['cadastro', 'login', 'login_falhou', 'papel_alterado', 'dados_exportados', 'conta_excluida'].forEach(a => assert.ok(acoes.includes(a), a));
    assert.ok(!JSON.stringify(r.b).includes('segredo-'));
  });
  await t('rotas estáticas e 404', async () => {
    assert.equal((await req(null, 'GET', '/privacidade')).s, 200);
    assert.equal((await req(null, 'GET', '/../server.js')).s, 404);
    assert.equal((await req(null, 'GET', '/api/nada')).s, 404);
    const idx = await req(null, 'GET', '/');
    assert.ok([200, 503].includes(idx.s));
    if (idx.s === 200) assert.match(idx.b, /window\.TOCATA_BASE=/);
  });
  await t('limite de tentativas de login', async () => {
    let ultimo;
    for (let i = 0; i < 12; i++) ultimo = await req(jar(), 'POST', '/api/auth/login', { login: 'alguem@ex.com', senha: 'x' });
    assert.equal(ultimo.s, 429);
  });
  console.log(`\n${n} testes de API ok`);
  mockSrv.close();
})().catch(e => { console.error('FALHOU:', e); process.exit(1); });
