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
let cotaUsada = false, falhaUmaVez = false;
const mockSrv = http.createServer((rq, rs) => {
  let b = ''; rq.on('data', c => { b += c; }); rq.on('end', () => {
    const j = JSON.parse(b); mock.chamadas.push(j);
    const doc = Buffer.from(j.messages[0].content[0].source.data, 'base64').toString();
    let text = COLETANEA, stop = 'end_turn';
    // limite de uso: a 1ª leitura de "COTA" responde 429 (Retry-After 2 s); a importação pausa e continua sozinha
    if (doc.includes('COTA') && !cotaUsada) { cotaUsada = true; rs.writeHead(429, { 'content-type': 'application/json', 'retry-after': '2' }); return rs.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'Number of requests has exceeded your rate limit' } })); }
    if (doc.includes('FALHA1') && !falhaUmaVez) { falhaUmaVez = true; rs.writeHead(500, { 'content-type': 'application/json' }); return rs.end(JSON.stringify({ error: { message: 'falha simulada uma vez' } })); }
    if (doc.includes('FALHA') && !doc.includes('FALHA1')) { rs.writeHead(500, { 'content-type': 'application/json' }); return rs.end(JSON.stringify({ error: { message: 'falha simulada do provedor anthropic' } })); }
    if (doc.includes('SEPARADOS')) text = '@title 001\n@time 4/4\n@part Canto\nC4:q_Gló D4 E4 F4 | G4:w\n@title 001 (2)\n@time 4/4\n@part Mão direita\nC4+E4:w | G4:w\n@part Mão esquerda\n@clef F\nC3:w | C3:w\n@title 002\n@part Canto\nE4 E4 E4 E4';
    if (doc.includes('MELODIA')) text = '@title Ave Maria\n@tempo 80\n@time 4/4\n@key 0\n@part Melodia\nC4 D4 E4 F4 | G4:w';
    if (doc.includes('HARMONIA')) text = '@title Ave Maria (harmonia)\n@time 4/4\n@part Piano\n@clef F\nC3:w | G2:w';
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
  const ROOT_PW = process.env.ROOT_PASSWORD || 'testroot-123456', ROOT_NOVA = 'ritmo-compasso-forte-77';
  await t('troca de senha obrigatória: root com senha inicial só acessa a conta', async () => {
    const outra = jar();
    assert.equal((await req(outra, 'POST', '/api/auth/login', { login: 'root', senha: ROOT_PW })).s, 200);
    const r = await req(root, 'GET', '/api/admin/usuarios');
    assert.equal(r.s, 403); assert.equal(r.b.trocar_senha, true);
    assert.equal((await req(root, 'GET', '/api/sessao')).s, 200);
    assert.equal((await req(root, 'GET', '/api/eu/sessoes')).s, 200);
    // política: curta, comum, sequência, igual à atual
    for (const nova of ['curta-1', 'password123456', '123456789012', ROOT_PW]) assert.equal((await req(root, 'POST', '/api/auth/senha', { atual: ROOT_PW, nova })).s, 400, nova);
    const ok = await req(root, 'POST', '/api/auth/senha', { atual: ROOT_PW, nova: ROOT_NOVA });
    assert.equal(ok.s, 200); assert.equal(ok.b.sessoes_encerradas, 1);
    assert.equal((await req(outra, 'GET', '/api/sessao')).b.usuario, null); // a outra sessão caiu
    assert.equal((await req(root, 'GET', '/api/sessao')).b.usuario.trocar_senha, false);
    assert.equal((await req(root, 'GET', '/api/admin/usuarios')).s, 200);
  });
  await t('política de senha no cadastro', async () => {
    for (const senha of ['password123', '12345678', 'aaaaaaaaaa', 'abcabcabcabc', `fulano${sufixo}x`]) {
      const r = await req(jar(), 'POST', '/api/auth/cadastro', { nome: 'Fulano', email: `fulano${sufixo}@ex.com`, senha, consentimento: true });
      assert.equal(r.s, 400, senha);
    }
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
    comIA = s.b.ok; assert.equal(s.b.engines, undefined); // provedores de IA: só o administrador vê
    if (comIA) assert.ok((await req(root, 'GET', '/api/omr/status')).b.engines.includes('claude'));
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
  await t('importação: ler de novo substitui as músicas; excluir as músicas do arquivo', async () => {
    if (!comIA) return;
    const r = await req(prof, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 coletanea'), { 'content-type': 'application/pdf', 'x-arquivo': 'reler.pdf' });
    const a = await esperarImportacao(prof, r.b.id);
    assert.equal(a.musicas, 2);
    assert.equal((await req(ana, 'POST', `/api/importacoes/${r.b.id}/reler`)).s, 404);
    assert.equal((await req(ana, 'DELETE', `/api/importacoes/${r.b.id}/partituras`)).s, 404);
    const chamadas = mock.chamadas.length;
    const rr = await req(prof, 'POST', `/api/importacoes/${r.b.id}/reler`);
    assert.equal(rr.s, 202);
    const b = await esperarImportacao(prof, r.b.id);
    assert.equal(b.status, 'concluida', b.erro); assert.equal(b.musicas, 2);
    assert.equal(mock.chamadas.length, chamadas + 1); // leu de novo
    assert.equal((await req(prof, 'GET', '/api/partituras')).b.minhas.filter(p => p.importacao_id === r.b.id).length, 2); // substituiu, não duplicou
    const d = await req(prof, 'DELETE', `/api/importacoes/${r.b.id}/partituras`);
    assert.equal(d.b.excluidas, 2);
    assert.equal((await req(prof, 'GET', '/api/partituras')).b.minhas.filter(p => p.importacao_id === r.b.id).length, 0);
    assert.equal((await req(prof, 'GET', `/api/importacoes/${r.b.id}`)).b.musicas, 0);
    assert.equal((await req(prof, 'POST', `/api/importacoes/${r.b.id}/reler`)).s, 202); // o arquivo continua guardado
    assert.equal((await esperarImportacao(prof, r.b.id)).musicas, 2);
  });
  await t('projeto: melodia e harmonia em arquivos separados viram uma música, com as partes juntas', async () => {
    if (!comIA) return;
    const env = (nome, txt, ordem) => req(prof, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 ' + txt), { 'content-type': 'application/pdf', 'x-arquivo': nome, 'x-projeto': 'proj-ave-' + sufixo, 'x-projeto-total': '2', 'x-projeto-ordem': String(ordem) });
    const a = await env('ave-melodia.pdf', 'MELODIA', 0), b = await env('ave-harmonia.pdf', 'HARMONIA', 1);
    assert.equal(a.s, 202); assert.equal(b.s, 202);
    const fa = await esperarImportacao(prof, a.b.id), fb = await esperarImportacao(prof, b.b.id);
    assert.equal(fa.status, 'concluida', fa.erro); assert.equal(fb.status, 'concluida');
    assert.equal(fa.musicas, 1); assert.deepEqual(fa.partituras.map(p => p.titulo), ['Ave Maria']); assert.deepEqual(fb.partituras.map(p => p.id), fa.partituras.map(p => p.id));
    const pt = (await req(prof, 'GET', `/api/partituras/${fa.partituras[0].id}`)).b;
    assert.match(pt.texto, /@part Melodia[\s\S]*@part Piano/); assert.equal(pt.resumo.measures, 2); assert.equal(pt.origem, 'ave-melodia.pdf + ave-harmonia.pdf');
    // ler de novo o projeto relê as duas partes e mantém uma música só
    assert.equal((await req(prof, 'POST', `/api/importacoes/${b.b.id}/reler`)).s, 202);
    const fr = await esperarImportacao(prof, a.b.id);
    assert.equal(fr.status, 'concluida', fr.erro); assert.equal(fr.musicas, 1);
    assert.equal((await req(prof, 'GET', '/api/partituras')).b.minhas.filter(p => p.titulo === 'Ave Maria').length, 1);
  });
  await t('erros: o usuário vê só o código; o administrador vê o detalhe e ambos são notificados', async () => {
    if (!comIA) return;
    const r = await req(ana, 'POST', '/api/omr', Buffer.from('%PDF-1.4 FALHA'), { 'content-type': 'application/pdf' });
    assert.equal(r.s, 502); const cod = (/Código do erro: (E\d{5})/.exec(r.b.erro) || [])[1];
    assert.ok(cod, r.b.erro); assert.doesNotMatch(r.b.erro, /anthropic|claude|gemini|api|chave|key/i);
    const imp = await req(ana, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 FALHA'), { 'content-type': 'application/pdf', 'x-arquivo': 'falha.pdf' });
    const fim = await esperarImportacao(ana, imp.b.id);
    assert.equal(fim.status, 'erro'); assert.match(fim.erro, /^Código do erro: E\d{5}$/);
    // passo a passo: o usuário vê as etapas e o erro com o código, sem o detalhe técnico; o administrador vê o técnico
    const evA = (await req(ana, 'GET', `/api/importacoes/${imp.b.id}/eventos`)).b.eventos;
    assert.deepEqual([evA[0].etapa, evA.at(-1).etapa, evA.at(-1).nivel], ['fila', 'fim', 'erro']); assert.match(evA.at(-1).texto, /Código do erro: E\d{5}/);
    assert.ok(evA.some(e => e.etapa === 'inicio')); assert.ok(evA.every(e => !e.tecnico && !/anthropic|claude/i.test(e.texto + (e.detalhe || ''))));
    const evR = (await req(root, 'GET', `/api/importacoes/${imp.b.id}/eventos`)).b.eventos;
    assert.ok(evR.some(e => /anthropic/i.test(e.tecnico || '')));
    assert.equal((await req(beto, 'GET', `/api/importacoes/${imp.b.id}/eventos`)).s, 404);
    const desde = evA[1].id;
    assert.equal((await req(ana, 'GET', `/api/importacoes/${imp.b.id}/eventos?desde=${desde}`)).b.eventos[0].id > desde, true);
    const nts = (await req(ana, 'GET', '/api/eu/notificacoes')).b;
    assert.ok(nts.nao_lidas >= 2); assert.ok(nts.notificacoes.some(n => n.codigo === cod && !/anthropic/i.test(n.texto)));
    assert.equal((await req(ana, 'GET', '/api/admin/erros')).s, 403);
    const adm = (await req(root, 'GET', `/api/admin/erros?codigo=${cod}`)).b;
    assert.equal(adm.erros.length, 1); assert.equal(adm.erros[0].codigo, cod); assert.match(adm.erros[0].detalhe, /anthropic|claude/i); assert.equal(adm.erros[0].usuario_nome, 'Ana');
    assert.ok((await req(root, 'GET', '/api/eu/notificacoes')).b.notificacoes.some(n => n.codigo === cod && n.texto === `Erro ${cod} registrado.`));
    assert.equal((await req(root, 'POST', `/api/admin/erros/${cod}/resolver`)).s, 200);
    assert.ok((await req(root, 'GET', `/api/admin/erros?codigo=${cod}`)).b.erros[0].resolvido_em);
    assert.equal((await req(ana, 'POST', '/api/eu/notificacoes/lidas')).s, 200);
    assert.equal((await req(ana, 'GET', '/api/eu/notificacoes')).b.nao_lidas, 0);
  });
  await t('créditos tm3d: saldo inicial, débito e média; sem saldo a leitura para; recarga pelo admin', async () => {
    const eu = (await req(ana, 'GET', '/api/sessao')).b.usuario;
    assert.ok(eu.creditos.saldo < 100 && eu.creditos.saldo > 50, String(eu.creditos.saldo)); assert.equal(eu.creditos.promocional, false);
    const c0 = (await req(ana, 'GET', '/api/eu/creditos')).b;
    await req(ana, 'POST', '/api/partituras', { titulo: 'Crédito', texto: '@part M\nC4 D4 E4 F4' });
    const c1 = (await req(ana, 'GET', '/api/eu/creditos')).b;
    assert.equal(+(c0.saldo - c1.saldo).toFixed(3), 0.02); assert.ok(c1.por_recurso.some(r => r.recurso === 'partitura' && r.nome)); assert.ok(c1.media_por_uso > 0 && c1.media_diaria > 0);
    assert.ok(c1.custos.some(c => c.recurso === 'ia_pagina'));
    await req(root, 'PATCH', `/api/admin/usuarios/${eu.id}`, { creditos_ajuste: -(c1.saldo + 1) });
    assert.ok((await req(ana, 'GET', '/api/eu/creditos')).b.saldo < 0);
    assert.equal((await req(ana, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 coletanea'), { 'content-type': 'application/pdf' })).s, comIA ? 402 : 503);
    if (comIA) assert.equal((await req(ana, 'POST', '/api/omr', Buffer.from('%PDF-1.4 coletanea'), { 'content-type': 'application/pdf' })).s, 402);
    await req(root, 'PATCH', `/api/admin/usuarios/${eu.id}`, { creditos_ajuste: 50 });
    assert.ok((await req(ana, 'GET', '/api/eu/creditos')).b.saldo > 48);
    assert.ok((await req(ana, 'GET', '/api/eu/notificacoes')).b.notificacoes.some(n => n.tipo === 'creditos' && /Recarga de 50/.test(n.texto)));
    const adm = (await req(root, 'GET', '/api/admin/usuarios')).b.usuarios.find(x => x.id === eu.id);
    assert.ok(adm.creditos > 48 && adm.creditos_usados > 0);
    assert.ok((await req(root, 'GET', '/api/admin/creditos')).b.por_recurso.length);
  });
  await t('créditos: código de teste no cadastro renova 100 quando acaba e conta estrelas', async () => {
    assert.equal((await req(jar(), 'POST', '/api/auth/cadastro', { nome: 'Teo', email: `teo-${sufixo}@ex.com`, senha: 'segredo-teo-9', consentimento: true, codigo: 'NAO-EXISTE' })).s, 400);
    const novo = (await req(root, 'POST', '/api/admin/codigos', { codigo: 'promo-' + sufixo, max_usos: 1 })).b;
    assert.equal(novo.codigo, ('PROMO-' + sufixo).toUpperCase());
    const teo = jar();
    const r = await req(teo, 'POST', '/api/auth/cadastro', { nome: 'Teo', email: `teo-${sufixo}@ex.com`, senha: 'segredo-teo-9', consentimento: true, codigo: novo.codigo.toLowerCase() });
    assert.equal(r.s, 201); assert.equal(r.b.usuario.creditos.promocional, true);
    assert.equal((await req(jar(), 'POST', '/api/auth/cadastro', { nome: 'Lia', email: `lia-${sufixo}@ex.com`, senha: 'segredo-lia-9', consentimento: true, codigo: novo.codigo })).s, 400); // esgotado
    const amb = await req(jar(), 'POST', '/api/auth/cadastro', { nome: 'Rui', email: `rui-${sufixo}@ex.com`, senha: 'segredo-rui-9', consentimento: true, codigo: 'teste-m3d' });
    assert.equal(amb.s, 201); assert.equal(amb.b.usuario.creditos.promocional, true); // código do ambiente (TM3D_CODIGOS)
    await req(root, 'PATCH', `/api/admin/usuarios/${r.b.usuario.id}`, { creditos_ajuste: -99.99 });
    await req(teo, 'POST', '/api/partituras', { titulo: 'Renova', texto: '@part M\nC4 D4 E4 F4' });
    const c = (await req(teo, 'GET', '/api/eu/creditos')).b;
    assert.equal(c.renovacoes, 1); assert.ok(c.saldo > 99.9 && c.saldo < 100);
    assert.ok((await req(teo, 'GET', '/api/eu/notificacoes')).b.notificacoes.some(n => /renovados/.test(n.texto)));
    assert.equal((await req(teo, 'GET', '/api/admin/codigos')).s, 403);
    assert.equal((await req(root, 'DELETE', `/api/admin/codigos/${novo.codigo}`)).s, 200);
  });
  await t('limite de uso da IA: a importação pausa (sem erro), avisa e continua sozinha', async () => {
    if (!comIA) return;
    const imp = await req(prof, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 COTA coletanea'), { 'content-type': 'application/pdf', 'x-arquivo': 'cota.pdf' });
    let st, viuPausa = false;
    for (let i = 0; i < 100; i++) {
      st = (await req(prof, 'GET', `/api/importacoes/${imp.b.id}`)).b; if (process.env.DEPURAR) console.log(st.status, st.aviso);
      if (st.status === 'pausada') { viuPausa = true; assert.match(st.aviso, /continua sozinha/); assert.match(st.aviso, /Código: E\d{5}/); assert.ok(st.retomar_em); assert.doesNotMatch(st.aviso, /anthropic|claude|rate/i); }
      if (st.status === 'concluida' || st.status === 'erro') break;
      await new Promise(ok => setTimeout(ok, 100));
    }
    assert.ok(viuPausa); assert.equal(st.status, 'concluida', st.erro); assert.ok(st.musicas >= 1);
    const ev = (await req(prof, 'GET', `/api/importacoes/${imp.b.id}/eventos`)).b.eventos;
    assert.ok(ev.some(e => e.etapa === 'pausa' && e.nivel === 'aviso' && /continua sozinha/.test(e.texto)));
    assert.ok(ev.some(e => e.etapa === 'inicio' && /retomada/.test(e.texto)));
    const fimEv = ev.at(-1); assert.equal(fimEv.etapa, 'fim'); assert.equal(fimEv.nivel, 'ok'); assert.match(fimEv.texto, /Leitura concluída/); assert.ok(fimEv.detalhe);
    assert.ok((await req(prof, 'GET', '/api/eu/notificacoes')).b.notificacoes.some(n => n.tipo === 'importacao' && /concluída/.test(n.texto)));
  });
  await t('arquivo grande: envio em pedaços (reenvio de pedaço sem duplicar) vira uma importação', async () => {
    if (!comIA) return;
    const corpo = Buffer.from('%PDF-1.4 coletanea grande');
    assert.equal((await req(prof, 'POST', '/api/envios', { nome: 'g.pdf', tipo: 'application/pdf', tamanho: 400 * 1024 * 1024 })).s, 413);
    const c = await req(prof, 'POST', '/api/envios', { nome: 'grande.pdf', tipo: 'application/pdf', tamanho: corpo.length });
    assert.equal(c.s, 201); assert.ok(c.b.token && c.b.pedaco > 0);
    const put = (n, buf, quem = prof) => req(quem, 'PUT', `/api/envios/${c.b.token}/${n}`, buf, { 'content-type': 'application/octet-stream' });
    assert.equal((await put(1, corpo.subarray(10))).s, 409); // fora de ordem
    assert.equal((await put(0, corpo.subarray(0, 10), ana)).s, 404); // de outra pessoa
    assert.equal((await req(prof, 'POST', `/api/envios/${c.b.token}/fim`)).s, 409); // incompleto
    assert.equal((await put(0, corpo.subarray(0, 10))).b.recebido, 10);
    assert.equal((await put(0, corpo.subarray(0, 10))).b.recebido, 10); // reenvio do mesmo pedaço: não duplica
    assert.equal((await put(1, corpo.subarray(10))).b.recebido, corpo.length);
    const f = await req(prof, 'POST', `/api/envios/${c.b.token}/fim`);
    assert.equal(f.s, 202); assert.equal(f.b.arquivo, 'grande.pdf');
    const fim = await esperarImportacao(prof, f.b.id);
    assert.equal(fim.status, 'concluida', fim.erro); assert.equal(fim.tamanho, corpo.length);
    assert.equal((await req(prof, 'POST', `/api/envios/${c.b.token}/fim`)).s, 404); // já usado
  });
  await t('leitura que parou com erro: "Continuar" retoma, e só leituras paradas podem continuar', async () => {
    if (!comIA) return;
    const imp = await req(prof, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 FALHA1 coletanea'), { 'content-type': 'application/pdf', 'x-arquivo': 'meio.pdf' });
    const e1 = await esperarImportacao(prof, imp.b.id);
    assert.equal(e1.status, 'erro');
    assert.equal((await req(ana, 'POST', `/api/importacoes/${imp.b.id}/continuar`)).s, 404);
    assert.equal((await req(prof, 'POST', `/api/importacoes/${imp.b.id}/continuar`)).s, 202);
    const e2 = await esperarImportacao(prof, imp.b.id);
    assert.equal(e2.status, 'concluida', e2.erro); assert.ok(e2.musicas >= 1);
    assert.equal((await req(prof, 'POST', `/api/importacoes/${imp.b.id}/continuar`)).s, 409); // já terminou
    const ev = (await req(prof, 'GET', `/api/importacoes/${imp.b.id}/eventos`)).b.eventos;
    assert.ok(ev.some(x => /^Continuar/.test(x.texto)));
  });
  await t('canto e piano do mesmo número lidos como músicas separadas entram como uma música com as duas tracks', async () => {
    if (!comIA) return;
    const imp = await req(prof, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 SEPARADOS'), { 'content-type': 'application/pdf', 'x-arquivo': 'separados.pdf' });
    const fim = await esperarImportacao(prof, imp.b.id);
    assert.equal(fim.status, 'concluida', fim.erro); assert.deepEqual(fim.partituras.map(p => p.titulo), ['001', '002']);
    const pt = (await req(prof, 'GET', `/api/partituras/${fim.partituras[0].id}`)).b;
    assert.match(pt.texto, /@part Canto[\s\S]*@part Mão direita[\s\S]*@part Mão esquerda/); assert.equal(pt.resumo.measures, 2);
  });
  await t('lote: pastas (etiquetas) e exclusão de várias músicas, só das próprias', async () => {
    const cria = async (titulo, j = prof) => (await req(j, 'POST', '/api/partituras', { titulo, texto: '@part M\nC4 D4 E4 F4' })).b.id;
    const a = await cria('Lote A'), b = await cria('Lote B'), c = await cria('Lote C'), alheia = await cria('Da Ana', ana);
    assert.equal((await req(prof, 'POST', '/api/partituras/lote', { acao: 'etiquetar', ids: [a, b, alheia], etiquetas: ['Hinos', ' Natal ', 'Hinos'] })).b.afetadas, 2);
    let minhas = (await req(prof, 'GET', '/api/partituras')).b.minhas;
    assert.deepEqual(minhas.find(p => p.id === a).etiquetas, ['Hinos', 'Natal']); assert.deepEqual(minhas.find(p => p.id === c).etiquetas, []);
    assert.deepEqual((await req(ana, 'GET', '/api/partituras')).b.minhas.find(p => p.id === alheia).etiquetas, []);
    assert.equal((await req(prof, 'POST', '/api/partituras/lote', { acao: 'desetiquetar', ids: [a], etiquetas: ['natal'] })).s, 200);
    assert.deepEqual((await req(prof, 'GET', '/api/partituras')).b.minhas.find(p => p.id === a).etiquetas, ['Hinos']);
    assert.deepEqual((await req(prof, 'PUT', `/api/partituras/${c}`, { etiquetas: ['Ensaio'] })).b.etiquetas, ['Ensaio']);
    assert.equal((await req(prof, 'POST', '/api/partituras/lote', { acao: 'etiquetar', ids: [a], etiquetas: [] })).s, 400);
    assert.equal((await req(prof, 'POST', '/api/partituras/lote', { acao: 'xyz', ids: [a] })).s, 400);
    assert.equal((await req(prof, 'POST', '/api/partituras/lote', { acao: 'excluir', ids: [] })).s, 400);
    const pl = (await req(prof, 'POST', '/api/playlists', { nome: 'Lote', itens: [String(a), String(b)] })).b;
    const r = await req(prof, 'POST', '/api/partituras/lote', { acao: 'excluir', ids: [a, b, alheia] });
    assert.equal(r.b.afetadas, 2); assert.equal(r.b.ignoradas, 1);
    minhas = (await req(prof, 'GET', '/api/partituras')).b.minhas;
    assert.ok(!minhas.some(p => [a, b].includes(p.id))); assert.ok(minhas.some(p => p.id === c));
    assert.equal((await req(ana, 'GET', `/api/partituras/${alheia}`)).s, 200);
    assert.deepEqual((await req(prof, 'GET', '/api/playlists')).b.playlists.find(p => p.id === pl.id).itens, []);
    await req(prof, 'DELETE', `/api/playlists/${pl.id}`); await req(prof, 'DELETE', `/api/partituras/${c}`); await req(ana, 'DELETE', `/api/partituras/${alheia}`);
  });
  await t('verificação: lidas por IA nascem não verificadas; aprovar marca, audita e sobrevive à edição', async () => {
    if (!comIA) return;
    const r = await req(prof, 'POST', '/api/importacoes', Buffer.from('%PDF-1.4 coletanea'), { 'content-type': 'application/pdf', 'x-arquivo': 'verif.pdf' });
    const imp = await esperarImportacao(prof, r.b.id);
    const lista = (await req(prof, 'GET', '/api/partituras')).b.minhas.filter(p => p.importacao_id === r.b.id);
    assert.equal(lista.length, 2); assert.ok(lista.every(p => p.verificada === 0 && p.verificada_em === null));
    assert.equal(typeof lista[0].resumo.pontos, 'number');
    const id = lista[0].id;
    const v = await req(prof, 'PUT', `/api/partituras/${id}`, { verificada: true });
    assert.equal(v.b.verificada, 1); assert.ok(v.b.verificada_em);
    assert.equal((await req(prof, 'PUT', `/api/partituras/${id}`, { titulo: 'Novo nome' })).b.verificada, 1); // editar não desfaz
    assert.equal((await req(ana, 'PUT', `/api/partituras/${id}`, { verificada: true })).s, 404);
    assert.equal((await req(prof, 'PUT', `/api/partituras/${id}`, { verificada: false })).b.verificada, 0);
    // adaptação/fusão de uma não verificada continua não verificada; criada à mão não se aplica
    const nova = await req(prof, 'POST', '/api/partituras', { titulo: 'Adaptada', texto: '@part M\nC4 D4 E4 F4', verificada: false });
    const manual = await req(prof, 'POST', '/api/partituras', { titulo: 'Manual', texto: '@part M\nC4 D4 E4 F4' });
    const todas = (await req(prof, 'GET', '/api/partituras')).b.minhas;
    assert.equal(todas.find(p => p.id === nova.b.id).verificada, 0); assert.equal(todas.find(p => p.id === manual.b.id).verificada, null);
    const aud = (await req(root, 'GET', '/api/admin/auditoria?acao=transcricao_verificada')).b.registros;
    assert.ok(aud.some(x => x.detalhe === String(id)));
    await req(prof, 'POST', '/api/partituras/lote', { acao: 'excluir', ids: [...lista.map(p => p.id), nova.b.id, manual.b.id] });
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
    assert.equal(r.b.partituras.length, 2); assert.equal(r.b.praticas.length, 2); assert.ok(r.b.consumo.length && r.b.creditos && r.b.notificacoes.length);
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
  // ---------- controle de credenciais e usuários (v0.3) ----------
  const DORA_PW = 'violino-azul-do-mar';
  let joaoId, linkJoao, doraId, admJar = jar(), admId;
  await t('admin cria conta sem e-mail (usuário) e recebe link de convite', async () => {
    assert.equal((await req(prof, 'POST', '/api/admin/usuarios', { nome: 'X', usuario: 'xx-teste' })).s, 403);
    assert.equal((await req(root, 'POST', '/api/admin/usuarios', { nome: 'Sem login' })).s, 400);
    assert.equal((await req(root, 'POST', '/api/admin/usuarios', { nome: 'Inválido', usuario: 'Com Espaço' })).s, 400);
    assert.equal((await req(root, 'POST', '/api/admin/usuarios', { nome: 'Dup', email: `clara-${sufixo}@ex.com` })).s, 409);
    const r = await req(root, 'POST', '/api/admin/usuarios', { nome: 'João Pedro', usuario: `joao.${sufixo}`, papel: 'aluno' });
    assert.equal(r.s, 201); joaoId = r.b.usuario.id; linkJoao = r.b.link.token;
    assert.equal(r.b.usuario.pendente, true); assert.equal(r.b.link.tipo, 'convite');
    assert.ok(r.b.link.caminho.endsWith('#definir-senha=' + linkJoao));
    assert.equal((await req(root, 'POST', '/api/admin/usuarios', { nome: 'Outro', usuario: `JOAO.${sufixo}` })).s, 409);
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `joao.${sufixo}`, senha: '!pendente' })).s, 401);
    const l = await req(root, 'GET', '/api/admin/usuarios?situacao=pendente');
    assert.ok(l.b.usuarios.some(u => u.id === joaoId));
    assert.ok(l.b.usuarios.every(u => !('senha' in u)));
  });
  await t('convite: consultar, exigir consentimento e política, usar uma vez', async () => {
    const joao = jar();
    assert.equal((await req(joao, 'POST', '/api/auth/link/consultar', { token: 'x'.repeat(43) })).s, 404);
    const c = await req(joao, 'POST', '/api/auth/link/consultar', { token: linkJoao });
    assert.equal(c.s, 200); assert.equal(c.b.tipo, 'convite'); assert.equal(c.b.nome, 'João Pedro'); assert.equal(c.b.precisa_consentimento, true);
    assert.equal((await req(joao, 'POST', '/api/auth/link/usar', { token: linkJoao, senha: 'tambor-grave-9' })).s, 400); // sem consentimento
    assert.equal((await req(joao, 'POST', '/api/auth/link/usar', { token: linkJoao, senha: `joao.${sufixo}1`, consentimento: true })).s, 400); // contém o usuário
    const u = await req(joao, 'POST', '/api/auth/link/usar', { token: linkJoao, senha: 'tambor-grave-9', consentimento: true });
    assert.equal(u.s, 200); assert.equal(u.b.usuario.nome, 'João Pedro');
    assert.equal((await req(joao, 'GET', '/api/sessao')).b.usuario.id, joaoId);
    assert.equal((await req(jar(), 'POST', '/api/auth/link/usar', { token: linkJoao, senha: 'outra-senha-boa', consentimento: true })).s, 404); // uso único
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `JOAO.${sufixo}`, senha: 'tambor-grave-9' })).s, 200);
    const e = (await req(joao, 'GET', '/api/eu/exportar')).b;
    assert.ok(e.usuario.consentimento_versao); assert.ok(e.sessoes_ativas.length >= 1);
    assert.ok(!JSON.stringify(e).includes(linkJoao)); assert.ok(!JSON.stringify(e).includes('token_hash'));
  });
  await t('professor adiciona aluno à turma pelo nome de usuário', async () => {
    assert.equal((await req(prof, 'POST', `/api/turmas/${turma}/alunos`, { login: `joao.${sufixo}` })).s, 200);
    assert.equal((await req(prof, 'GET', `/api/turmas/${turma}/progresso`)).b.alunos.some(a => a.nome === 'João Pedro'), true);
  });
  await t('hierarquia: só root cria/gere admin; ninguém altera a si mesmo pela administração', async () => {
    const r = await req(root, 'POST', '/api/admin/usuarios', { nome: 'Dora Admin', email: `dora-${sufixo}@ex.com`, papel: 'admin' });
    assert.equal(r.s, 201); admId = r.b.usuario.id;
    assert.equal((await req(admJar, 'POST', '/api/auth/link/usar', { token: r.b.link.token, senha: 'lua-cheia-x', consentimento: true })).s, 400); // admin: 12+ (esta tem 11)
    assert.equal((await req(admJar, 'POST', '/api/auth/link/usar', { token: r.b.link.token, senha: DORA_PW, consentimento: true })).s, 200);
    assert.equal((await req(admJar, 'POST', '/api/admin/usuarios', { nome: 'Outro Admin', usuario: `adm2-${sufixo}`, papel: 'admin' })).s, 403);
    assert.equal((await req(admJar, 'PATCH', `/api/admin/usuarios/${admId}`, { papel: 'aluno' })).s, 403);
    assert.equal((await req(admJar, 'PATCH', '/api/admin/usuarios/1', { ativo: false })).s, 403);
    assert.equal((await req(root, 'PATCH', '/api/admin/usuarios/1', { nome: 'Eu mesmo' })).s, 403);
    assert.equal((await req(admJar, 'PATCH', `/api/admin/usuarios/${joaoId}`, { nome: 'João P. Souza', email: `joao-${sufixo}@ex.com` })).b.usuario.email, `joao-${sufixo}@ex.com`);
    assert.equal((await req(admJar, 'PATCH', `/api/admin/usuarios/${joaoId}`, { email: `clara-${sufixo}@ex.com` })).s, 409);
    const busca = await req(admJar, 'GET', '/api/admin/usuarios?q=souza');
    assert.deepEqual(busca.b.usuarios.map(u => u.id), [joaoId]);
    assert.equal((await req(admJar, 'GET', '/api/admin/usuarios?q=%25')).b.usuarios.length, 0); // curinga escapado
  });
  await t('bloqueio após 5 senhas erradas e desbloqueio pelo admin', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `joao-${sufixo}@ex.com`, senha: 'errada-' + i })).s, 401);
    const b = await req(jar(), 'POST', '/api/auth/login', { login: `joao-${sufixo}@ex.com`, senha: 'tambor-grave-9' });
    assert.equal(b.s, 429); assert.match(b.b.erro, /bloqueada/);
    assert.ok((await req(admJar, 'GET', '/api/admin/usuarios?situacao=bloqueado')).b.usuarios.some(u => u.id === joaoId));
    assert.equal((await req(admJar, 'POST', `/api/admin/usuarios/${joaoId}/desbloquear`)).s, 200);
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `joao-${sufixo}@ex.com`, senha: 'tambor-grave-9' })).s, 200);
  });
  await t('sessões: listar, encerrar uma, encerrar as outras', async () => {
    const a = jar(), b = jar(), c = jar();
    for (const j of [a, b, c]) assert.equal((await req(j, 'POST', '/api/auth/login', { login: `dora-${sufixo}@ex.com`, senha: DORA_PW }, { 'user-agent': 'Teste/1.0' })).s, 200);
    const l = (await req(a, 'GET', '/api/eu/sessoes')).b.sessoes;
    assert.ok(l.length >= 4); assert.equal(l.filter(s => s.atual).length, 1); assert.equal(l[0].agente, 'Teste/1.0');
    assert.ok(l.every(s => /^[0-9a-f]{16}$/.test(s.id)));
    const idB = (await req(b, 'GET', '/api/eu/sessoes')).b.sessoes.find(s => s.atual).id;
    assert.equal((await req(a, 'DELETE', `/api/eu/sessoes/${idB}`)).s, 200);
    assert.equal((await req(b, 'GET', '/api/sessao')).b.usuario, null);
    assert.equal((await req(jar(), 'DELETE', `/api/eu/sessoes/${idB}`)).s, 401);
    assert.equal((await req(a, 'POST', '/api/eu/sessoes/encerrar-outras')).b.encerradas >= 2, true);
    assert.equal((await req(c, 'GET', '/api/sessao')).b.usuario, null);
    assert.equal((await req(admJar, 'GET', '/api/sessao')).b.usuario, null);
    assert.equal((await req(a, 'GET', '/api/sessao')).b.usuario.id, admId);
    admJar = a;
  });
  await t('admin: detalhe, link de redefinição encerra sessões e troca a senha', async () => {
    const joao = jar();
    await req(joao, 'POST', '/api/auth/login', { login: `joao-${sufixo}@ex.com`, senha: 'tambor-grave-9' });
    const d = await req(admJar, 'GET', `/api/admin/usuarios/${joaoId}`);
    assert.equal(d.s, 200); assert.ok(d.b.sessoes.length >= 1); assert.ok(d.b.eventos.some(e => e.acao === 'conta_bloqueada'));
    assert.ok(!JSON.stringify(d.b).includes('token_hash') && !JSON.stringify(d.b).includes('scrypt$'));
    const r = await req(admJar, 'POST', `/api/admin/usuarios/${joaoId}/link`, {});
    assert.equal(r.s, 201); assert.equal(r.b.link.tipo, 'redefinicao'); assert.ok(r.b.sessoes_encerradas >= 1);
    assert.equal((await req(joao, 'GET', '/api/sessao')).b.usuario, null);
    assert.equal((await req(admJar, 'GET', `/api/admin/usuarios/${joaoId}`)).b.links.length, 1);
    const c = await req(jar(), 'POST', '/api/auth/link/consultar', { token: r.b.link.token });
    assert.equal(c.b.tipo, 'redefinicao'); assert.equal(c.b.precisa_consentimento, false);
    assert.equal((await req(joao, 'POST', '/api/auth/link/usar', { token: r.b.link.token, senha: 'pandeiro-leve-42' })).s, 200);
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `joao-${sufixo}@ex.com`, senha: 'tambor-grave-9' })).s, 401);
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `joao-${sufixo}@ex.com`, senha: 'pandeiro-leve-42' })).s, 200);
    // link revogado não funciona
    const r2 = await req(admJar, 'POST', `/api/admin/usuarios/${joaoId}/link`, { encerrar_sessoes: false });
    assert.equal(r2.b.sessoes_encerradas, 0);
    assert.equal((await req(admJar, 'DELETE', `/api/admin/usuarios/${joaoId}/link`)).b.revogados, 1);
    assert.equal((await req(jar(), 'POST', '/api/auth/link/consultar', { token: r2.b.link.token })).s, 404);
  });
  await t('admin exige troca de senha e encerra sessões', async () => {
    const joao = jar();
    await req(joao, 'POST', '/api/auth/login', { login: `joao.${sufixo}`, senha: 'pandeiro-leve-42' });
    assert.equal((await req(admJar, 'PATCH', `/api/admin/usuarios/${joaoId}`, { trocar_senha: true })).s, 200);
    const r = await req(joao, 'GET', '/api/partituras');
    assert.equal(r.s, 403); assert.equal(r.b.trocar_senha, true);
    assert.equal((await req(joao, 'POST', '/api/auth/senha', { atual: 'pandeiro-leve-42', nova: 'cavaquinho-de-ouro' })).s, 200);
    assert.equal((await req(joao, 'GET', '/api/partituras')).s, 200);
    const s = await req(admJar, 'DELETE', `/api/admin/usuarios/${joaoId}/sessoes`);
    assert.equal(s.b.encerradas, 1);
    assert.equal((await req(joao, 'GET', '/api/sessao')).b.usuario, null);
  });
  await t('perfil: corrigir nome; trocar e-mail exige a senha', async () => {
    const joao = jar();
    await req(joao, 'POST', '/api/auth/login', { login: `joao.${sufixo}`, senha: 'cavaquinho-de-ouro' });
    assert.equal((await req(joao, 'PATCH', '/api/eu/perfil', { nome: 'João Pedro Souza' })).b.usuario.nome, 'João Pedro Souza');
    assert.equal((await req(joao, 'PATCH', '/api/eu/perfil', { email: `jp-${sufixo}@ex.com` })).s, 400);
    assert.equal((await req(joao, 'PATCH', '/api/eu/perfil', { email: `jp-${sufixo}@ex.com`, senha: 'cavaquinho-de-ouro' })).b.usuario.email, `jp-${sufixo}@ex.com`);
    assert.equal((await req(joao, 'PATCH', '/api/eu/perfil', { email: `clara-${sufixo}@ex.com`, senha: 'cavaquinho-de-ouro' })).s, 409);
  });
  await t('admin exclui conta (exige a própria senha) e a auditoria registra tudo sem segredos', async () => {
    assert.equal((await req(admJar, 'POST', `/api/admin/usuarios/${joaoId}/excluir`, { senha: 'errada' })).s, 400);
    assert.equal((await req(admJar, 'POST', `/api/admin/usuarios/${joaoId}/excluir`, { senha: DORA_PW })).s, 200);
    assert.equal((await req(admJar, 'GET', `/api/admin/usuarios/${joaoId}`)).s, 404);
    assert.equal((await req(jar(), 'POST', '/api/auth/login', { login: `joao.${sufixo}`, senha: 'cavaquinho-de-ouro' })).s, 401);
    const a = (await req(root, 'GET', '/api/admin/auditoria?limite=1000')).b.registros;
    ['usuario_criado', 'convite_aceito', 'conta_bloqueada', 'conta_desbloqueada', 'link_senha_gerado', 'senha_redefinida', 'link_senha_revogado', 'sessoes_encerradas', 'troca_de_senha_exigida', 'perfil_editado', 'usuario_excluido'].forEach(x => assert.ok(a.some(r => r.acao === x), x));
    const f = (await req(root, 'GET', `/api/admin/auditoria?usuario_id=${admId}`)).b.registros;
    assert.ok(f.length && f.every(r => r.usuario_id === admId)); assert.equal(f[0].usuario_nome, 'Dora Admin');
    const tudo = JSON.stringify(a);
    ['tambor-grave', 'pandeiro-leve', 'cavaquinho', DORA_PW, linkJoao].forEach(s => assert.ok(!tudo.includes(s), s));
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
