// Tocata — servidor (Node 22, sem dependências npm): API, contas com RBAC, LGPD, leitura de partituras por IA
// Uso: node server.js   |   node server.js --reset-root
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { lerPartitura, motoresOMR } = require('./lib/omr.js');

const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const env = k => process.env[k];
const PORT = +(env('PORT') || 3000), HOST = env('HOST') || '127.0.0.1';
const DATA_DIR = env('DATA_DIR') || path.join(__dirname, 'data');
const BASE = (env('BASE_PATH') || '').replace(/\/+$/, '');
const COOKIE = env('COOKIE_NAME') || 'tocata_sid';
const COOKIE_SECURE = env('COOKIE_SECURE') !== 'false';
const TRUST_PROXY = env('TRUST_PROXY') === 'true';
const AI_PER_HOUR = +(env('AI_PER_HOUR') || 30);
const CONSENT_VERSION = '2026-12-01';
const PUBLIC = path.join(__dirname, 'public');
const SESSION_DAYS = 30;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'tocata.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS usuarios(id INTEGER PRIMARY KEY, usuario TEXT UNIQUE, email TEXT UNIQUE, nome TEXT NOT NULL, senha TEXT NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('root','admin','professor','aluno')), ativo INTEGER NOT NULL DEFAULT 1,
  consentimento_em TEXT, consentimento_versao TEXT, trocar_senha INTEGER NOT NULL DEFAULT 0, criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessoes(token_hash TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, expira TEXT NOT NULL, criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS partituras(id INTEGER PRIMARY KEY, dono_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, titulo TEXT NOT NULL, compositor TEXT, texto TEXT NOT NULL, origem TEXT, criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS praticas(id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, partitura_id INTEGER REFERENCES partituras(id) ON DELETE SET NULL,
  titulo TEXT, instrumento TEXT, compassos TEXT, andamento REAL, precisao REAL, estrelas INTEGER, pontos INTEGER, xp INTEGER, detalhes TEXT, criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS turmas(id INTEGER PRIMARY KEY, professor_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, nome TEXT NOT NULL, criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS turma_alunos(turma_id INTEGER NOT NULL REFERENCES turmas(id) ON DELETE CASCADE, aluno_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, PRIMARY KEY(turma_id, aluno_id));
CREATE TABLE IF NOT EXISTS turma_partituras(turma_id INTEGER NOT NULL REFERENCES turmas(id) ON DELETE CASCADE, partitura_id INTEGER NOT NULL REFERENCES partituras(id) ON DELETE CASCADE, PRIMARY KEY(turma_id, partitura_id));
CREATE TABLE IF NOT EXISTS auditoria(id INTEGER PRIMARY KEY, quando TEXT NOT NULL, usuario_id INTEGER, acao TEXT NOT NULL, detalhe TEXT, ip TEXT);
CREATE INDEX IF NOT EXISTS ix_praticas_u ON praticas(usuario_id, criado_em);
CREATE INDEX IF NOT EXISTS ix_part_dono ON partituras(dono_id);
CREATE TABLE IF NOT EXISTS importacoes(id INTEGER PRIMARY KEY, dono_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, arquivo TEXT NOT NULL, tipo TEXT NOT NULL, tamanho INTEGER,
  status TEXT NOT NULL CHECK (status IN ('na_fila','lendo','concluida','erro')), erro TEXT, aviso TEXT, musicas INTEGER NOT NULL DEFAULT 0, criado_em TEXT NOT NULL, concluido_em TEXT);
CREATE INDEX IF NOT EXISTS ix_imp_dono ON importacoes(dono_id, id);
CREATE TABLE IF NOT EXISTS playlists(id INTEGER PRIMARY KEY, dono_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, nome TEXT NOT NULL, criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS playlist_itens(playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE, item TEXT NOT NULL, posicao INTEGER NOT NULL, PRIMARY KEY(playlist_id, item));`);
// migração v0.2: cada música guarda de qual importação veio, as páginas do PDF, o resumo (duração, contorno) e se precisa de revisão
{
  const cols = new Set(db.prepare('PRAGMA table_info(partituras)').all().map(c => c.name));
  for (const [c, def] of [['importacao_id', 'INTEGER'], ['paginas', 'TEXT'], ['resumo', 'TEXT'], ['revisar', 'INTEGER NOT NULL DEFAULT 0']]) if (!cols.has(c)) db.exec(`ALTER TABLE partituras ADD COLUMN ${c} ${def}`);
}
// núcleo musical compartilhado com o navegador (ES module)
const musica = import('./lib/music.mjs');
let M = null;
musica.then(m => { M = m; });
function analisar(texto) {
  if (!M || /^\s*</.test(texto)) return { resumo: null, revisar: 0, titulo: '', compositor: '', paginas: null, temNotas: true };
  const { score, errors } = M.parseTocata(texto);
  const temNotas = score.parts.some(p => p.notes.length);
  return { resumo: temNotas ? M.summarize(score, errors) : null, revisar: errors.length, titulo: score.title === 'Sem título' ? '' : score.title, compositor: score.composer, paginas: score.pages || null, temNotas };
}
const comResumo = r => r && ({ ...r, resumo: r.resumo ? JSON.parse(r.resumo) : null });

const agora = () => new Date().toISOString();
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
function hashSenha(senha) {
  const sal = crypto.randomBytes(16);
  const h = crypto.scryptSync(senha, sal, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${sal.toString('hex')}$${h.toString('hex')}`;
}
function conferirSenha(senha, guardada) {
  const [alg, salHex, hHex] = String(guardada).split('$');
  if (alg !== 'scrypt') return false;
  const h = crypto.scryptSync(senha, Buffer.from(salHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(h, Buffer.from(hHex, 'hex'));
}
function auditar(uid, acao, detalhe, ip) { db.prepare('INSERT INTO auditoria(quando,usuario_id,acao,detalhe,ip) VALUES(?,?,?,?,?)').run(agora(), uid ?? null, acao, detalhe ?? null, ip ?? null); }

// root inicial
(function garantirRoot() {
  const root = db.prepare("SELECT id FROM usuarios WHERE usuario='root'").get();
  const pw = env('ROOT_PASSWORD');
  if (process.argv.includes('--reset-root')) {
    if (!pw || pw.length < 12) { console.error('Defina ROOT_PASSWORD (12+ caracteres).'); process.exit(1); }
    db.prepare("UPDATE usuarios SET senha=?, trocar_senha=1, ativo=1 WHERE usuario='root'").run(hashSenha(pw));
    console.log('Senha do root redefinida.'); process.exit(0);
  }
  if (!root) {
    if (!pw || pw.length < 12) { console.warn('[tocata] ROOT_PASSWORD ausente ou curta: usuário root não criado.'); return; }
    db.prepare("INSERT INTO usuarios(usuario,email,nome,senha,papel,trocar_senha,criado_em,consentimento_em,consentimento_versao) VALUES('root',NULL,'Administrador',?,'root',1,?,?,?)").run(hashSenha(pw), agora(), agora(), CONSENT_VERSION);
    console.log('[tocata] usuário root criado.');
  }
})();

// ---------- utilidades HTTP ----------
const limites = new Map();
function limitar(chave, max, janelaMs) {
  const t = Date.now();
  const arr = (limites.get(chave) || []).filter(x => t - x < janelaMs);
  if (arr.length >= max) { limites.set(chave, arr); return false; }
  arr.push(t); limites.set(chave, arr); return true;
}
setInterval(() => { const t = Date.now(); for (const [k, v] of limites) if (!v.some(x => t - x < 3600e3)) limites.delete(k); }, 600e3).unref();
const ipDe = req => (TRUST_PROXY && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress) || '';
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
function enviar(res, status, corpo, tipo = 'application/json; charset=utf-8', extra = {}) {
  const buf = Buffer.isBuffer(corpo) ? corpo : Buffer.from(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
  res.writeHead(status, { 'Content-Type': tipo, 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'microphone=(self), midi=(self), camera=()', 'Content-Security-Policy': CSP, ...extra });
  res.end(buf);
}
const json = (res, status, obj, extra) => enviar(res, status, obj, undefined, extra);
const erro = (res, status, msg) => json(res, status, { erro: msg });
function lerCorpo(req, max) {
  return new Promise((ok, falha) => {
    const partes = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > max) { falha(Object.assign(new Error('Arquivo grande demais'), { status: 413 })); req.destroy(); } else partes.push(c); });
    req.on('end', () => ok(Buffer.concat(partes)));
    req.on('error', falha);
  });
}
async function lerJSON(req, max = 1e6) {
  const b = await lerCorpo(req, max);
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch (e) { throw Object.assign(new Error('JSON inválido'), { status: 400 }); }
}
function cookies(req) { const o = {}; String(req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }); return o; }
function cookieSessao(token, maxAge) { return `${COOKIE}=${token}; Path=${BASE || '/'}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`; }
function usuarioDe(req) {
  const tok = cookies(req)[COOKIE];
  if (!tok) return null;
  const s = db.prepare('SELECT s.usuario_id, s.expira, u.* FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token_hash=?').get(sha(tok));
  if (!s || s.expira < agora() || !s.ativo) return null;
  return s;
}
const publico = u => u && ({ id: u.id, usuario: u.usuario, email: u.email, nome: u.nome, papel: u.papel, trocar_senha: !!u.trocar_senha });
const PODE = { root: 4, admin: 3, professor: 2, aluno: 1 };
const exige = (u, papel) => u && PODE[u.papel] >= PODE[papel];
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const limpa = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
function iniciarSessao(res, u, ip) {
  const tok = crypto.randomBytes(32).toString('base64url');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessoes(token_hash,usuario_id,expira,criado_em) VALUES(?,?,?,?)').run(sha(tok), u.id, exp, agora());
  db.prepare('DELETE FROM sessoes WHERE expira < ?').run(agora());
  auditar(u.id, 'login', null, ip);
  return cookieSessao(tok, SESSION_DAYS * 86400);
}
function podeVerPartitura(u, p) {
  if (!p) return false;
  if (p.dono_id === u.id || exige(u, 'admin')) return true;
  return !!db.prepare('SELECT 1 FROM turma_partituras tp JOIN turma_alunos ta ON ta.turma_id=tp.turma_id WHERE tp.partitura_id=? AND ta.aluno_id=?').get(p.id, u.id);
}
function dadosDoUsuario(uid) {
  const u = db.prepare('SELECT id,usuario,email,nome,papel,ativo,consentimento_em,consentimento_versao,criado_em FROM usuarios WHERE id=?').get(uid);
  return {
    gerado_em: agora(), usuario: u,
    partituras: db.prepare('SELECT id,titulo,compositor,texto,origem,importacao_id,paginas,criado_em,atualizado_em FROM partituras WHERE dono_id=?').all(uid),
    praticas: db.prepare('SELECT id,partitura_id,titulo,instrumento,compassos,andamento,precisao,estrelas,pontos,xp,detalhes,criado_em FROM praticas WHERE usuario_id=?').all(uid),
    playlists: db.prepare('SELECT id,nome,criado_em,atualizado_em FROM playlists WHERE dono_id=?').all(uid).map(pl => ({ ...pl, itens: itensDe(pl.id) })),
    importacoes: db.prepare('SELECT id,arquivo,tipo,tamanho,status,erro,aviso,musicas,criado_em,concluido_em FROM importacoes WHERE dono_id=?').all(uid),
    turmas_como_professor: db.prepare('SELECT id,nome,criado_em FROM turmas WHERE professor_id=?').all(uid),
    turmas_como_aluno: db.prepare('SELECT t.id,t.nome FROM turma_alunos ta JOIN turmas t ON t.id=ta.turma_id WHERE ta.aluno_id=?').all(uid),
    registros_de_acesso: db.prepare('SELECT quando,acao FROM auditoria WHERE usuario_id=? ORDER BY id DESC LIMIT 200').all(uid)
  };
}

// ---------- arquivos estáticos ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };
let indexCache = null;
function indexHTML() {
  if (indexCache && process.env.NODE_ENV === 'production') return indexCache;
  const f = path.join(PUBLIC, 'index.html');
  if (!fs.existsSync(f)) return null;
  const html = fs.readFileSync(f, 'utf8').replace('<head>', `<head>\n<script>window.TOCATA_BASE=${JSON.stringify((BASE || '') + '/')};window.TOCATA_VERSAO=${JSON.stringify(PKG.version)};</script>`);
  indexCache = Buffer.from(html);
  return indexCache;
}
function estatico(req, res, rota) {
  if (rota === '/' || rota === '/index.html') {
    const h = indexHTML();
    if (!h) return enviar(res, 503, 'Interface ainda não compilada: rode "make front".', 'text/plain; charset=utf-8');
    return enviar(res, 200, h, MIME['.html'], { 'Cache-Control': 'no-cache' });
  }
  const f = path.normalize(path.join(PUBLIC, rota));
  if (!f.startsWith(PUBLIC + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return enviar(res, 404, 'Não encontrado', 'text/plain; charset=utf-8');
  return enviar(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'application/octet-stream', { 'Cache-Control': 'public, max-age=300' });
}

// ---------- rotas ----------
const rotas = [];
const rota = (metodo, padrao, fn) => rotas.push({ metodo, re: new RegExp('^' + padrao.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

rota('GET', '/healthz', (req, res) => { db.prepare('SELECT 1').get(); json(res, 200, { ok: true }); });
rota('GET', '/versao', (req, res) => json(res, 200, { app: 'tocata', versao: PKG.version, ambiente: env('AMBIENTE') || 'local' }));
rota('GET', '/api/sessao', (req, res, { u }) => json(res, 200, { usuario: publico(u), consentimento_versao: CONSENT_VERSION }));

rota('POST', '/api/auth/cadastro', async (req, res, { ip }) => {
  if (!limitar('cad:' + ip, 20, 3600e3)) return erro(res, 429, 'Muitos cadastros deste endereço. Tente mais tarde.');
  const b = await lerJSON(req);
  const nome = limpa(b.nome, 80), email = limpa(b.email, 254).toLowerCase(), senha = String(b.senha || '');
  if (b.consentimento !== true) return erro(res, 400, 'É preciso aceitar a política de privacidade (LGPD).');
  if (nome.length < 2) return erro(res, 400, 'Informe seu nome.');
  if (!EMAIL_RE.test(email)) return erro(res, 400, 'E-mail inválido.');
  if (senha.length < 8) return erro(res, 400, 'A senha precisa de pelo menos 8 caracteres.');
  if (db.prepare('SELECT 1 FROM usuarios WHERE email=?').get(email)) return erro(res, 409, 'Já existe uma conta com este e-mail.');
  const r = db.prepare("INSERT INTO usuarios(email,nome,senha,papel,criado_em,consentimento_em,consentimento_versao) VALUES(?,?,?,'aluno',?,?,?)").run(email, nome, hashSenha(senha), agora(), agora(), CONSENT_VERSION);
  const u = db.prepare('SELECT * FROM usuarios WHERE id=?').get(r.lastInsertRowid);
  auditar(u.id, 'cadastro', 'consentimento ' + CONSENT_VERSION, ip);
  json(res, 201, { usuario: publico(u) }, { 'Set-Cookie': iniciarSessao(res, u, ip) });
});
rota('POST', '/api/auth/login', async (req, res, { ip }) => {
  const b = await lerJSON(req);
  const login = limpa(b.login || b.email, 254).toLowerCase();
  if (!limitar('login:' + ip, 30, 900e3) || !limitar('login:' + login, 10, 900e3)) return erro(res, 429, 'Muitas tentativas. Aguarde 15 minutos.');
  const u = db.prepare('SELECT * FROM usuarios WHERE (lower(usuario)=? OR email=?) AND ativo=1').get(login, login);
  if (!u || !conferirSenha(String(b.senha || ''), u.senha)) { auditar(u ? u.id : null, 'login_falhou', null, ip); return erro(res, 401, 'Usuário ou senha incorretos.'); }
  json(res, 200, { usuario: publico(u) }, { 'Set-Cookie': iniciarSessao(res, u, ip) });
});
rota('POST', '/api/auth/sair', (req, res, { u }) => {
  const tok = cookies(req)[COOKIE];
  if (tok) db.prepare('DELETE FROM sessoes WHERE token_hash=?').run(sha(tok));
  if (u) auditar(u.id, 'logout');
  json(res, 200, { ok: true }, { 'Set-Cookie': cookieSessao('', 0) });
});
rota('POST', '/api/auth/senha', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const b = await lerJSON(req);
  if (!conferirSenha(String(b.atual || ''), u.senha)) return erro(res, 400, 'Senha atual incorreta.');
  if (String(b.nova || '').length < (u.papel === 'root' ? 12 : 8)) return erro(res, 400, 'Nova senha curta demais.');
  db.prepare('UPDATE usuarios SET senha=?, trocar_senha=0 WHERE id=?').run(hashSenha(String(b.nova)), u.id);
  auditar(u.id, 'senha_trocada', null, ip);
  json(res, 200, { ok: true });
});

// leitura de partitura (OMR)
rota('GET', '/api/omr/status', (req, res, { u }) => { const m = motoresOMR(); json(res, 200, { ok: !!u && m.length > 0, engines: m, entrar: !u }); });
rota('POST', '/api/omr', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre para usar a leitura por IA.');
  if (!motoresOMR().length) return erro(res, 503, 'Leitura por IA não configurada no servidor (ANTHROPIC_API_KEY).');
  if (!limitar('ia:' + u.id, AI_PER_HOUR, 3600e3)) return erro(res, 429, `Limite de ${AI_PER_HOUR} leituras por hora atingido.`);
  const tipo = String(req.headers['content-type'] || '').split(';')[0].trim();
  if (!/^(application\/pdf|image\/(png|jpeg|webp))$/.test(tipo)) return erro(res, 415, 'Envie PDF, PNG, JPG ou WEBP.');
  const dados = await lerCorpo(req, 20 * 1024 * 1024);
  if (tipo === 'application/pdf' && dados.subarray(0, 5).toString() !== '%PDF-') return erro(res, 400, 'O arquivo não parece um PDF.');
  const nome = limpa(decodeURIComponent(String(req.headers['x-arquivo'] || 'partitura')), 120);
  try {
    const r = await lerPartitura(dados, tipo);
    auditar(u.id, 'omr', `${tipo} ${dados.length}B ${r.motor}`, ip);
    await musica;
    const pecas = r.formato === 'musicxml' ? [] : M.splitPieces(r.texto, { fallbackTitle: nome.replace(/\.[a-z0-9]+$/i, '') });
    json(res, 200, { texto: r.texto, formato: r.formato, motor: r.motor, arquivo: nome, pecas, truncado: !!r.truncado });
  } catch (e) { console.error('[omr]', e.message); erro(res, 502, 'A leitura falhou: ' + e.message); }
});

// partituras
rota('GET', '/api/partituras', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const CAMPOS = 'p.id,p.titulo,p.compositor,p.origem,p.importacao_id,p.paginas,p.resumo,p.revisar,p.criado_em,p.atualizado_em';
  const minhas = db.prepare(`SELECT ${CAMPOS} FROM partituras p WHERE p.dono_id=? ORDER BY p.id DESC`).all(u.id).map(comResumo);
  const daTurma = db.prepare(`SELECT ${CAMPOS}, MIN(t.nome) AS turma FROM turma_partituras tp JOIN turma_alunos ta ON ta.turma_id=tp.turma_id JOIN partituras p ON p.id=tp.partitura_id JOIN turmas t ON t.id=tp.turma_id WHERE ta.aluno_id=? AND p.dono_id<>? GROUP BY p.id ORDER BY p.id DESC`).all(u.id, u.id).map(comResumo);
  json(res, 200, { minhas, da_turma: daTurma });
});
rota('POST', '/api/partituras', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const b = await lerJSON(req, 600e3);
  await musica;
  const texto = String(b.texto || '').slice(0, 500e3);
  const a = analisar(texto);
  if (!a.temNotas || (!texto.includes('@part') && !/[A-G][#b]?\d/.test(texto))) return erro(res, 400, 'Texto de partitura vazio.');
  if (db.prepare('SELECT COUNT(*) n FROM partituras WHERE dono_id=?').get(u.id).n >= 500) return erro(res, 400, 'Limite de 500 músicas.');
  const titulo = limpa(b.titulo, 160) || limpa(a.titulo, 160) || 'Sem título';
  const r = db.prepare('INSERT INTO partituras(dono_id,titulo,compositor,texto,origem,criado_em,atualizado_em,paginas,resumo,revisar) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(u.id, titulo, limpa(b.compositor ?? a.compositor, 160), texto, limpa(b.origem, 120), agora(), agora(), limpa(b.paginas ?? a.paginas, 40) || null, a.resumo ? JSON.stringify(a.resumo) : null, a.revisar);
  auditar(u.id, 'partitura_criada', String(r.lastInsertRowid), ip);
  json(res, 201, { id: Number(r.lastInsertRowid), titulo, resumo: a.resumo, revisar: a.revisar });
});
rota('GET', '/api/partituras/:id', (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const pt = db.prepare('SELECT * FROM partituras WHERE id=?').get(+p.id);
  if (!podeVerPartitura(u, pt)) return erro(res, 404, 'Partitura não encontrada.');
  json(res, 200, comResumo(pt));
});
rota('PUT', '/api/partituras/:id', async (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const pt = db.prepare('SELECT * FROM partituras WHERE id=?').get(+p.id);
  if (!pt || (pt.dono_id !== u.id && !exige(u, 'admin'))) return erro(res, 404, 'Partitura não encontrada.');
  const b = await lerJSON(req, 600e3);
  await musica;
  const texto = String(b.texto ?? pt.texto).slice(0, 500e3);
  const a = b.texto != null ? analisar(texto) : { resumo: pt.resumo ? JSON.parse(pt.resumo) : null, revisar: pt.revisar, paginas: pt.paginas, temNotas: true };
  if (!a.temNotas) return erro(res, 400, 'Texto de partitura vazio.');
  const titulo = limpa(b.titulo, 160) || (b.texto != null ? limpa(a.titulo, 160) : '') || pt.titulo;
  db.prepare('UPDATE partituras SET titulo=?, compositor=?, texto=?, paginas=?, resumo=?, revisar=?, atualizado_em=? WHERE id=?')
    .run(titulo, limpa(b.compositor ?? (b.texto != null ? a.compositor : pt.compositor), 160), texto, limpa(a.paginas ?? pt.paginas, 40) || null, a.resumo ? JSON.stringify(a.resumo) : null, a.revisar, agora(), pt.id);
  json(res, 200, { ok: true, titulo, resumo: a.resumo, revisar: a.revisar });
});
rota('DELETE', '/api/partituras/:id', (req, res, { u, p, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const pt = db.prepare('SELECT * FROM partituras WHERE id=?').get(+p.id);
  if (!pt || (pt.dono_id !== u.id && !exige(u, 'admin'))) return erro(res, 404, 'Partitura não encontrada.');
  db.prepare('DELETE FROM partituras WHERE id=?').run(pt.id);
  db.prepare('DELETE FROM playlist_itens WHERE item=?').run(String(pt.id));
  auditar(u.id, 'partitura_excluida', String(pt.id), ip);
  json(res, 200, { ok: true });
});

// importações: o arquivo é guardado e transcrito em segundo plano; cada música encontrada vira um item da biblioteca
const EXT = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const arquivoDe = imp => path.join(DATA_DIR, 'uploads', `imp-${imp.id}${EXT[imp.tipo] || ''}`);
const fila = [];
let ativos = 0;
const CONCORRENCIA = Math.max(1, +(env('OMR_CONCORRENCIA') || 2));
function enfileirar(id) { if (!fila.includes(id)) fila.push(id); proximo(); }
function proximo() {
  while (ativos < CONCORRENCIA && fila.length) {
    const id = fila.shift();
    ativos++;
    processar(id).catch(e => console.error('[importacao]', id, e)).finally(() => { ativos--; proximo(); });
  }
}
async function processar(id) {
  const imp = db.prepare('SELECT * FROM importacoes WHERE id=?').get(id);
  if (!imp || imp.status === 'concluida' || imp.status === 'erro') return;
  db.prepare("UPDATE importacoes SET status='lendo' WHERE id=?").run(id);
  try {
    const buf = fs.readFileSync(arquivoDe(imp));
    const r = await lerPartitura(buf, imp.tipo);
    await musica;
    if (!db.prepare('SELECT 1 FROM importacoes WHERE id=?').get(id)) return; // conta excluída durante a leitura
    const base = imp.arquivo.replace(/\.[a-z0-9]+$/i, '') || 'Partitura';
    const pecas = r.formato === 'musicxml' ? [{ title: base, text: r.texto, pages: '' }] : M.splitPieces(r.texto, { fallbackTitle: base });
    if (!pecas.length) throw new Error('nenhuma nota encontrada no arquivo');
    const cabe = Math.max(0, 500 - db.prepare('SELECT COUNT(*) n FROM partituras WHERE dono_id=?').get(imp.dono_id).n);
    const ins = db.prepare('INSERT INTO partituras(dono_id,titulo,compositor,texto,origem,criado_em,atualizado_em,importacao_id,paginas,resumo,revisar) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    let n = 0;
    db.exec('BEGIN');
    try {
      pecas.slice(0, cabe).forEach((pc, i) => {
        const a = analisar(pc.text);
        if (!a.temNotas) return;
        const revisar = a.revisar + (r.truncado && i === pecas.length - 1 ? 1 : 0);
        ins.run(imp.dono_id, limpa(pc.title, 160) || base, limpa(a.compositor, 160), pc.text.slice(0, 500e3), limpa(imp.arquivo, 120), agora(), agora(), id, limpa(pc.pages || a.paginas, 40) || null, a.resumo ? JSON.stringify(a.resumo) : null, revisar);
        n++;
      });
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    if (!n) throw new Error('nenhuma nota encontrada no arquivo');
    const aviso = [r.truncado ? 'A leitura foi cortada por tamanho: confira a última música.' : '', pecas.length > cabe ? `Limite de 500 músicas: ${pecas.length - cabe} ficaram de fora.` : ''].filter(Boolean).join(' ') || null;
    db.prepare("UPDATE importacoes SET status='concluida', musicas=?, aviso=?, concluido_em=? WHERE id=?").run(n, aviso, agora(), id);
    auditar(imp.dono_id, 'importacao_concluida', `${id}: ${n} música(s), ${r.motor}`, null);
  } catch (e) {
    console.error('[importacao]', id, e.message);
    db.prepare("UPDATE importacoes SET status='erro', erro=?, concluido_em=? WHERE id=?").run(limpa(e.message, 300), agora(), id);
  }
}
const IMP_CAMPOS = 'id,arquivo,tipo,tamanho,status,erro,aviso,musicas,criado_em,concluido_em';
rota('POST', '/api/importacoes', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre para usar a leitura por IA.');
  if (!motoresOMR().length) return erro(res, 503, 'Leitura por IA não configurada no servidor (ANTHROPIC_API_KEY).');
  const tipo = String(req.headers['content-type'] || '').split(';')[0].trim();
  if (!EXT[tipo]) return erro(res, 415, 'Envie PDF, PNG, JPG ou WEBP.');
  if (!limitar('ia:' + u.id, AI_PER_HOUR, 3600e3)) return erro(res, 429, `Limite de ${AI_PER_HOUR} leituras por hora atingido.`);
  if (db.prepare("SELECT COUNT(*) n FROM importacoes WHERE dono_id=? AND status IN ('na_fila','lendo')").get(u.id).n >= 5) return erro(res, 429, 'Espere terminar as leituras em andamento.');
  const dados = await lerCorpo(req, 20 * 1024 * 1024);
  if (!dados.length) return erro(res, 400, 'Arquivo vazio.');
  if (tipo === 'application/pdf' && dados.subarray(0, 5).toString() !== '%PDF-') return erro(res, 400, 'O arquivo não parece um PDF.');
  const nome = limpa(decodeURIComponent(String(req.headers['x-arquivo'] || 'partitura')), 120) || 'partitura';
  const r = db.prepare("INSERT INTO importacoes(dono_id,arquivo,tipo,tamanho,status,criado_em) VALUES(?,?,?,?,'na_fila',?)").run(u.id, nome, tipo, dados.length, agora());
  const id = Number(r.lastInsertRowid);
  fs.writeFileSync(arquivoDe({ id, tipo }), dados, { mode: 0o600 });
  auditar(u.id, 'importacao', `${id}: ${tipo} ${dados.length}B`, ip);
  enfileirar(id);
  json(res, 202, { id, status: 'na_fila', arquivo: nome });
});
rota('GET', '/api/importacoes', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  json(res, 200, { importacoes: db.prepare(`SELECT ${IMP_CAMPOS} FROM importacoes WHERE dono_id=? ORDER BY id DESC LIMIT 30`).all(u.id) });
});
function importacaoVisivel(u, id) {
  const imp = db.prepare('SELECT * FROM importacoes WHERE id=?').get(+id);
  if (!imp) return null;
  if (imp.dono_id === u.id || exige(u, 'admin')) return imp;
  const pt = db.prepare('SELECT * FROM partituras WHERE importacao_id=? LIMIT 1').get(imp.id);
  return pt && podeVerPartitura(u, pt) ? imp : null;
}
rota('GET', '/api/importacoes/:id', (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const imp = importacaoVisivel(u, p.id);
  if (!imp || (imp.dono_id !== u.id && !exige(u, 'admin'))) return erro(res, 404, 'Importação não encontrada.');
  const musicas = db.prepare('SELECT id,titulo,paginas,revisar FROM partituras WHERE importacao_id=? ORDER BY id').all(imp.id);
  const out = {}; for (const k of IMP_CAMPOS.split(',')) out[k] = imp[k];
  json(res, 200, { ...out, posicao_na_fila: imp.status === 'na_fila' ? fila.indexOf(imp.id) + 1 : 0, partituras: musicas });
});
rota('GET', '/api/importacoes/:id/arquivo', (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const imp = importacaoVisivel(u, p.id);
  if (!imp || !fs.existsSync(arquivoDe(imp))) return erro(res, 404, 'Arquivo original não encontrado.');
  enviar(res, 200, fs.readFileSync(arquivoDe(imp)), imp.tipo, { 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(imp.arquivo)}` });
});
rota('DELETE', '/api/importacoes/:id', (req, res, { u, p, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const imp = db.prepare('SELECT * FROM importacoes WHERE id=?').get(+p.id);
  if (!imp || (imp.dono_id !== u.id && !exige(u, 'admin'))) return erro(res, 404, 'Importação não encontrada.');
  if (imp.status === 'lendo') return erro(res, 409, 'A leitura ainda está em andamento.');
  const i = fila.indexOf(imp.id); if (i >= 0) fila.splice(i, 1);
  fs.rmSync(arquivoDe(imp), { force: true });
  db.prepare('UPDATE partituras SET importacao_id=NULL WHERE importacao_id=?').run(imp.id);
  db.prepare('DELETE FROM importacoes WHERE id=?').run(imp.id);
  auditar(u.id, 'importacao_excluida', String(imp.id), ip);
  json(res, 200, { ok: true });
});

// playlists: itens são ids de músicas da biblioteca (ou "demo:<id>" para os exemplos), em ordem
function validarItens(u, itens) {
  if (!Array.isArray(itens)) return [];
  const vistos = new Set(), out = [];
  for (const raw of itens.slice(0, 1000)) {
    const it = String(raw);
    if (vistos.has(it)) continue;
    if (/^demo:[a-z0-9-]{1,40}$/.test(it) || (/^\d{1,12}$/.test(it) && podeVerPartitura(u, db.prepare('SELECT * FROM partituras WHERE id=?').get(+it)))) { vistos.add(it); out.push(it); }
  }
  return out;
}
function gravarItens(pid, itens) {
  db.prepare('DELETE FROM playlist_itens WHERE playlist_id=?').run(pid);
  const ins = db.prepare('INSERT INTO playlist_itens(playlist_id,item,posicao) VALUES(?,?,?)');
  itens.forEach((it, i) => ins.run(pid, it, i));
}
const itensDe = pid => db.prepare('SELECT item FROM playlist_itens WHERE playlist_id=? ORDER BY posicao').all(pid).map(r => r.item);
rota('GET', '/api/playlists', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const pls = db.prepare('SELECT id,nome,criado_em,atualizado_em FROM playlists WHERE dono_id=? ORDER BY id').all(u.id);
  json(res, 200, { playlists: pls.map(pl => ({ ...pl, itens: itensDe(pl.id) })) });
});
rota('POST', '/api/playlists', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const b = await lerJSON(req, 100e3);
  const nome = limpa(b.nome, 80);
  if (!nome) return erro(res, 400, 'Dê um nome à playlist.');
  if (db.prepare('SELECT COUNT(*) n FROM playlists WHERE dono_id=?').get(u.id).n >= 100) return erro(res, 400, 'Limite de 100 playlists.');
  const r = db.prepare('INSERT INTO playlists(dono_id,nome,criado_em,atualizado_em) VALUES(?,?,?,?)').run(u.id, nome, agora(), agora());
  const pid = Number(r.lastInsertRowid);
  const itens = validarItens(u, b.itens);
  gravarItens(pid, itens);
  auditar(u.id, 'playlist_criada', String(pid), ip);
  json(res, 201, { id: pid, nome, itens });
});
rota('PUT', '/api/playlists/:id', async (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const pl = db.prepare('SELECT * FROM playlists WHERE id=?').get(+p.id);
  if (!pl || pl.dono_id !== u.id) return erro(res, 404, 'Playlist não encontrada.');
  const b = await lerJSON(req, 100e3);
  const nome = b.nome != null ? limpa(b.nome, 80) : pl.nome;
  if (!nome) return erro(res, 400, 'Dê um nome à playlist.');
  db.prepare('UPDATE playlists SET nome=?, atualizado_em=? WHERE id=?').run(nome, agora(), pl.id);
  let itens = itensDe(pl.id);
  if (b.itens != null) { itens = validarItens(u, b.itens); gravarItens(pl.id, itens); }
  json(res, 200, { id: pl.id, nome, itens });
});
rota('DELETE', '/api/playlists/:id', (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const pl = db.prepare('SELECT * FROM playlists WHERE id=?').get(+p.id);
  if (!pl || pl.dono_id !== u.id) return erro(res, 404, 'Playlist não encontrada.');
  db.prepare('DELETE FROM playlists WHERE id=?').run(pl.id);
  json(res, 200, { ok: true });
});

// práticas
rota('POST', '/api/praticas', async (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  if (!limitar('pr:' + u.id, 240, 3600e3)) return erro(res, 429, 'Muitas sessões registradas nesta hora.');
  const b = await lerJSON(req, 100e3);
  const num = (v, a, z) => Math.max(a, Math.min(z, Number(v) || 0));
  let pid = b.partitura_id ? +b.partitura_id : null;
  if (pid && !podeVerPartitura(u, db.prepare('SELECT * FROM partituras WHERE id=?').get(pid))) pid = null;
  const r = db.prepare('INSERT INTO praticas(usuario_id,partitura_id,titulo,instrumento,compassos,andamento,precisao,estrelas,pontos,xp,detalhes,criado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(u.id, pid, limpa(b.titulo, 160), limpa(b.instrumento, 40), limpa(b.compassos, 20), num(b.andamento, 0.1, 3), num(b.precisao, 0, 1), num(b.estrelas, 0, 3), num(b.pontos, 0, 1e7), num(b.xp, 0, 1e6), JSON.stringify(b.detalhes || {}).slice(0, 20e3), agora());
  json(res, 201, { id: Number(r.lastInsertRowid) });
});
rota('GET', '/api/praticas', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const lista = db.prepare('SELECT id,partitura_id,titulo,instrumento,compassos,andamento,precisao,estrelas,pontos,xp,criado_em FROM praticas WHERE usuario_id=? ORDER BY id DESC LIMIT 200').all(u.id);
  const xp = db.prepare('SELECT COALESCE(SUM(xp),0) xp FROM praticas WHERE usuario_id=?').get(u.id).xp;
  json(res, 200, { praticas: lista, xp });
});

// turmas (professor, admin, root)
rota('GET', '/api/turmas', (req, res, { u }) => {
  if (!exige(u, 'professor')) return erro(res, 403, 'Só professores.');
  const ts = exige(u, 'admin') ? db.prepare('SELECT t.*, u.nome AS professor FROM turmas t JOIN usuarios u ON u.id=t.professor_id ORDER BY t.id DESC').all() : db.prepare('SELECT t.*, ? AS professor FROM turmas t WHERE professor_id=? ORDER BY id DESC').all(u.nome, u.id);
  ts.forEach(t => {
    t.alunos = db.prepare('SELECT u.id,u.nome,u.email FROM turma_alunos ta JOIN usuarios u ON u.id=ta.aluno_id WHERE ta.turma_id=? ORDER BY u.nome').all(t.id);
    t.partituras = db.prepare('SELECT p.id,p.titulo FROM turma_partituras tp JOIN partituras p ON p.id=tp.partitura_id WHERE tp.turma_id=?').all(t.id);
  });
  json(res, 200, { turmas: ts });
});
rota('POST', '/api/turmas', async (req, res, { u, ip }) => {
  if (!exige(u, 'professor')) return erro(res, 403, 'Só professores.');
  const b = await lerJSON(req);
  const nome = limpa(b.nome, 80);
  if (nome.length < 2) return erro(res, 400, 'Dê um nome à turma.');
  const r = db.prepare('INSERT INTO turmas(professor_id,nome,criado_em) VALUES(?,?,?)').run(u.id, nome, agora());
  auditar(u.id, 'turma_criada', String(r.lastInsertRowid), ip);
  json(res, 201, { id: Number(r.lastInsertRowid) });
});
function turmaDoProfessor(u, id) { const t = db.prepare('SELECT * FROM turmas WHERE id=?').get(+id); return t && (t.professor_id === u.id || exige(u, 'admin')) ? t : null; }
rota('POST', '/api/turmas/:id/alunos', async (req, res, { u, p }) => {
  if (!exige(u, 'professor')) return erro(res, 403, 'Só professores.');
  const t = turmaDoProfessor(u, p.id); if (!t) return erro(res, 404, 'Turma não encontrada.');
  const b = await lerJSON(req);
  const al = db.prepare('SELECT id FROM usuarios WHERE email=? AND ativo=1').get(limpa(b.email, 254).toLowerCase());
  if (!al) return erro(res, 404, 'Nenhum aluno com este e-mail. Peça que ele crie a conta primeiro.');
  db.prepare('INSERT OR IGNORE INTO turma_alunos(turma_id,aluno_id) VALUES(?,?)').run(t.id, al.id);
  json(res, 200, { ok: true });
});
rota('DELETE', '/api/turmas/:id/alunos/:aluno', (req, res, { u, p }) => {
  if (!exige(u, 'professor')) return erro(res, 403, 'Só professores.');
  const t = turmaDoProfessor(u, p.id); if (!t) return erro(res, 404, 'Turma não encontrada.');
  db.prepare('DELETE FROM turma_alunos WHERE turma_id=? AND aluno_id=?').run(t.id, +p.aluno);
  json(res, 200, { ok: true });
});
rota('POST', '/api/turmas/:id/partituras', async (req, res, { u, p }) => {
  if (!exige(u, 'professor')) return erro(res, 403, 'Só professores.');
  const t = turmaDoProfessor(u, p.id); if (!t) return erro(res, 404, 'Turma não encontrada.');
  const b = await lerJSON(req);
  const pt = db.prepare('SELECT * FROM partituras WHERE id=?').get(+b.partitura_id);
  if (!pt || (pt.dono_id !== u.id && !exige(u, 'admin'))) return erro(res, 404, 'Partitura não encontrada.');
  db.prepare('INSERT OR IGNORE INTO turma_partituras(turma_id,partitura_id) VALUES(?,?)').run(t.id, pt.id);
  json(res, 200, { ok: true });
});
rota('GET', '/api/turmas/:id/progresso', (req, res, { u, p }) => {
  if (!exige(u, 'professor')) return erro(res, 403, 'Só professores.');
  const t = turmaDoProfessor(u, p.id); if (!t) return erro(res, 404, 'Turma não encontrada.');
  const linhas = db.prepare(`SELECT u.id, u.nome, COUNT(pr.id) AS sessoes, ROUND(AVG(pr.precisao)*100) AS precisao_media, MAX(pr.estrelas) AS melhor_estrelas, COALESCE(SUM(pr.xp),0) AS xp, MAX(pr.criado_em) AS ultima
    FROM turma_alunos ta JOIN usuarios u ON u.id=ta.aluno_id LEFT JOIN praticas pr ON pr.usuario_id=u.id
    AND (pr.partitura_id IS NULL OR pr.partitura_id IN (SELECT partitura_id FROM turma_partituras WHERE turma_id=?))
    WHERE ta.turma_id=? GROUP BY u.id ORDER BY u.nome`).all(t.id, t.id);
  json(res, 200, { turma: { id: t.id, nome: t.nome }, alunos: linhas });
});

// administração (admin e root)
rota('GET', '/api/admin/usuarios', (req, res, { u }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  json(res, 200, { usuarios: db.prepare('SELECT id,usuario,email,nome,papel,ativo,criado_em FROM usuarios ORDER BY id').all() });
});
rota('PATCH', '/api/admin/usuarios/:id', async (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const alvo = db.prepare('SELECT * FROM usuarios WHERE id=?').get(+p.id);
  if (!alvo) return erro(res, 404, 'Usuário não encontrado.');
  if (alvo.papel === 'root' || (alvo.papel === 'admin' && u.papel !== 'root')) return erro(res, 403, 'Sem permissão para alterar este usuário.');
  const b = await lerJSON(req);
  if (b.papel != null) {
    if (!['aluno', 'professor', 'admin'].includes(b.papel)) return erro(res, 400, 'Papel inválido.');
    if (b.papel === 'admin' && u.papel !== 'root') return erro(res, 403, 'Só o root cria administradores.');
    db.prepare('UPDATE usuarios SET papel=? WHERE id=?').run(b.papel, alvo.id);
    auditar(u.id, 'papel_alterado', `${alvo.id}: ${alvo.papel} -> ${b.papel}`, ip);
  }
  if (b.ativo != null) { db.prepare('UPDATE usuarios SET ativo=? WHERE id=?').run(b.ativo ? 1 : 0, alvo.id); if (!b.ativo) db.prepare('DELETE FROM sessoes WHERE usuario_id=?').run(alvo.id); auditar(u.id, b.ativo ? 'usuario_ativado' : 'usuario_desativado', String(alvo.id), ip); }
  json(res, 200, { ok: true });
});
rota('GET', '/api/admin/auditoria', (req, res, { u }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  json(res, 200, { registros: db.prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT 300').all() });
});

// LGPD: portabilidade e eliminação (arts. 18, II, V e VI)
rota('GET', '/api/eu/exportar', (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  auditar(u.id, 'dados_exportados', null, ip);
  enviar(res, 200, JSON.stringify(dadosDoUsuario(u.id), null, 2), 'application/json; charset=utf-8', { 'Content-Disposition': 'attachment; filename="tocata-meus-dados.json"' });
});
rota('POST', '/api/eu/excluir', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  if (u.papel === 'root') return erro(res, 400, 'A conta root não pode ser excluída.');
  const b = await lerJSON(req);
  if (!conferirSenha(String(b.senha || ''), u.senha)) return erro(res, 400, 'Senha incorreta.');
  for (const imp of db.prepare('SELECT id,tipo FROM importacoes WHERE dono_id=?').all(u.id)) { const i = fila.indexOf(imp.id); if (i >= 0) fila.splice(i, 1); fs.rmSync(arquivoDe(imp), { force: true }); }
  const meus = db.prepare('SELECT id FROM partituras WHERE dono_id=?').all(u.id);
  for (const pt of meus) db.prepare('DELETE FROM playlist_itens WHERE item=?').run(String(pt.id));
  db.prepare('DELETE FROM usuarios WHERE id=?').run(u.id); // cascata: sessões, partituras, práticas, playlists, importações, turmas, vínculos
  db.prepare('UPDATE auditoria SET ip=NULL WHERE usuario_id=?').run(u.id);
  auditar(null, 'conta_excluida', `id ${u.id}`, null);
  json(res, 200, { ok: true }, { 'Set-Cookie': cookieSessao('', 0) });
});

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  const ip = ipDe(req);
  let url;
  try { url = new URL(req.url, 'http://x'); } catch (e) { return erro(res, 400, 'URL inválida'); }
  let p = decodeURIComponent(url.pathname);
  if (BASE) { if (p === BASE) { res.writeHead(301, { Location: BASE + '/' }); return res.end(); } if (p.startsWith(BASE + '/')) p = p.slice(BASE.length); }
  if (p === '/privacidade') p = '/privacidade.html';
  const metodo = req.method;
  // proteção CSRF: toda alteração via API exige o cabeçalho X-Tocata (não enviado por formulários de outros sites)
  if (p.startsWith('/api/') && !['GET', 'HEAD'].includes(metodo) && req.headers['x-tocata'] !== '1') return erro(res, 403, 'Cabeçalho X-Tocata ausente.');
  const u = usuarioDe(req);
  for (const r of rotas) {
    if (r.metodo !== metodo) continue;
    const m = r.re.exec(p);
    if (!m) continue;
    try { return await r.fn(req, res, { u, ip, p: m.groups || {}, url }); } catch (e) { if (!res.headersSent) return erro(res, e.status || 500, e.status ? e.message : 'Erro interno'); console.error(e); return; }
  }
  if (p.startsWith('/api/')) return erro(res, 404, 'Rota não encontrada.');
  if (metodo !== 'GET' && metodo !== 'HEAD') return erro(res, 405, 'Método não permitido.');
  estatico(req, res, p);
});
// retoma leituras interrompidas por reinício (o arquivo original fica guardado)
musica.then(() => { for (const r of db.prepare("SELECT id FROM importacoes WHERE status IN ('na_fila','lendo') ORDER BY id").all()) { db.prepare("UPDATE importacoes SET status='na_fila' WHERE id=?").run(r.id); enfileirar(r.id); } });
server.listen(PORT, HOST, () => console.log(`[tocata] v${PKG.version} em http://${HOST}:${PORT}${BASE || ''}/ (${env('AMBIENTE') || 'local'})`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
