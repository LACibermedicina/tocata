// Tocata — servidor (Node 22, sem dependências npm): API, contas com RBAC, LGPD, leitura de partituras por IA
// Uso: node server.js   |   node server.js --reset-root
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { lerPartitura, lerEmLotes, motoresOMR } = require('./lib/omr.js');
const { validarSenha, novoToken, MINIMO } = require('./lib/senha.js');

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
const FALHAS_MAX = 5, BLOQUEIO_MIN = 15;           // 5 senhas erradas seguidas bloqueiam a conta por 15 min
const LINK_HORAS = { convite: 72, redefinicao: 24 }; // validade dos links de definir senha
const USUARIO_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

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
  status TEXT NOT NULL CHECK (status IN ('na_fila','lendo','concluida','erro','pausada')), erro TEXT, aviso TEXT, musicas INTEGER NOT NULL DEFAULT 0, criado_em TEXT NOT NULL, concluido_em TEXT);
CREATE INDEX IF NOT EXISTS ix_imp_dono ON importacoes(dono_id, id);
CREATE TABLE IF NOT EXISTS playlists(id INTEGER PRIMARY KEY, dono_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, nome TEXT NOT NULL, criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS playlist_itens(playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE, item TEXT NOT NULL, posicao INTEGER NOT NULL, PRIMARY KEY(playlist_id, item));`);
// migração v0.2: cada música guarda de qual importação veio, as páginas do PDF, o resumo (duração, contorno) e se precisa de revisão
{
  const cols = new Set(db.prepare('PRAGMA table_info(partituras)').all().map(c => c.name));
  for (const [c, def] of [['importacao_id', 'INTEGER'], ['paginas', 'TEXT'], ['resumo', 'TEXT'], ['revisar', 'INTEGER NOT NULL DEFAULT 0']]) if (!cols.has(c)) db.exec(`ALTER TABLE partituras ADD COLUMN ${c} ${def}`);
}
// migração v0.3: controle de credenciais (último acesso, bloqueio por tentativas, sessões com aparelho, links de convite/redefinição)
{
  const add = (tabela, lista) => { const cols = new Set(db.prepare(`PRAGMA table_info(${tabela})`).all().map(c => c.name)); for (const [c, def] of lista) if (!cols.has(c)) db.exec(`ALTER TABLE ${tabela} ADD COLUMN ${c} ${def}`); };
  add('usuarios', [['ultimo_login', 'TEXT'], ['senha_trocada_em', 'TEXT'], ['falhas_login', 'INTEGER NOT NULL DEFAULT 0'], ['bloqueado_ate', 'TEXT'], ['criado_por', 'INTEGER']]);
  add('sessoes', [['ip', 'TEXT'], ['agente', 'TEXT'], ['ultimo_uso', 'TEXT']]);
  add('importacoes', [['progresso', 'TEXT'], ['parcial', 'TEXT']]); // parcial: ponto de retomada da leitura em lotes
  add('partituras', [['etiquetas', 'TEXT'], ['verificada', 'INTEGER'], ['verificada_em', 'TEXT']]); // v0.7: pastas; v0.8: verificação (NULL = não se aplica, 0 = não verificada, 1 = verificada)
  db.exec('UPDATE partituras SET verificada=0 WHERE verificada IS NULL AND importacao_id IS NOT NULL'); // lidas por IA antes da v0.8 // v0.4.2: "páginas lidas/total" na leitura em lotes
  db.exec(`CREATE TABLE IF NOT EXISTS credenciais_temp(id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
    tipo TEXT NOT NULL CHECK (tipo IN ('convite','redefinicao')), criado_por INTEGER, expira TEXT NOT NULL, usado_em TEXT, criado_em TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_sessoes_u ON sessoes(usuario_id);
  CREATE INDEX IF NOT EXISTS ix_cred_u ON credenciais_temp(usuario_id);
  CREATE INDEX IF NOT EXISTS ix_aud_u ON auditoria(usuario_id, id);`);
  // v0.10: créditos tm3d por usuário, projetos de importação (vários arquivos, uma música), log de erros e notificações
  add('usuarios', [['creditos', 'REAL NOT NULL DEFAULT 100'], ['creditos_usados', 'REAL NOT NULL DEFAULT 0'], ['promocional', 'INTEGER NOT NULL DEFAULT 0'], ['renovacoes', 'INTEGER NOT NULL DEFAULT 0'], ['codigo_teste', 'TEXT']]);
  add('importacoes', [['projeto', 'TEXT'], ['projeto_total', 'INTEGER'], ['projeto_ordem', 'INTEGER'], ['resultado', 'TEXT'], ['cobrado', 'INTEGER NOT NULL DEFAULT 0']]);
  // v0.12: leitura pausada pelo limite de uso da IA (continua sozinha) e músicas gravadas aos poucos
  add('importacoes', [['gravadas', 'TEXT'], ['pausas', 'INTEGER NOT NULL DEFAULT 0'], ['retomar_em', 'TEXT']]);
  // v0.13: passo a passo de cada importação (o que está sendo feito, avisos e erros), com detalhes expansíveis
  db.exec(`CREATE TABLE IF NOT EXISTS importacao_eventos(id INTEGER PRIMARY KEY, importacao_id INTEGER NOT NULL, quando TEXT NOT NULL, nivel TEXT NOT NULL, etapa TEXT NOT NULL, texto TEXT NOT NULL, detalhe TEXT, tecnico TEXT);
  CREATE INDEX IF NOT EXISTS ix_impev ON importacao_eventos(importacao_id, id);`);
  // o estado "pausada" exige refazer a tabela (o SQLite não altera um CHECK): copia tudo para uma tabela nova
  const sqlImp = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='importacoes'").get()?.sql || '';
  if (sqlImp.includes("'concluida','erro')") && !sqlImp.includes("'pausada'")) {
    const indices = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='importacoes' AND sql IS NOT NULL").all().map(x => x.sql);
    const cols = db.prepare('PRAGMA table_info(importacoes)').all().map(c => `"${c.name}"`).join(',');
    db.exec('PRAGMA foreign_keys=OFF'); db.exec('BEGIN');
    try {
      db.exec(sqlImp.replace(/CREATE TABLE\s+(IF NOT EXISTS\s+)?"?importacoes"?/i, 'CREATE TABLE importacoes_v12').replace("'concluida','erro')", "'concluida','erro','pausada')"));
      db.exec(`INSERT INTO importacoes_v12(${cols}) SELECT ${cols} FROM importacoes; DROP TABLE importacoes; ALTER TABLE importacoes_v12 RENAME TO importacoes;`);
      for (const ix of indices) db.exec(ix);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys=ON'); }
  }
  db.exec(`CREATE TABLE IF NOT EXISTS erros(id INTEGER PRIMARY KEY, quando TEXT NOT NULL, usuario_id INTEGER, rota TEXT, status INTEGER, mensagem TEXT NOT NULL, detalhe TEXT, resolvido_em TEXT, resolvido_por INTEGER);
  CREATE TABLE IF NOT EXISTS notificacoes(id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, quando TEXT NOT NULL, tipo TEXT NOT NULL, texto TEXT NOT NULL, codigo TEXT, lida_em TEXT);
  CREATE INDEX IF NOT EXISTS ix_not_u ON notificacoes(usuario_id, id);
  CREATE TABLE IF NOT EXISTS consumo(id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, quando TEXT NOT NULL, recurso TEXT NOT NULL, quantidade REAL NOT NULL, custo REAL NOT NULL, detalhe TEXT);
  CREATE INDEX IF NOT EXISTS ix_consumo_u ON consumo(usuario_id, id);
  CREATE INDEX IF NOT EXISTS ix_imp_proj ON importacoes(projeto);
  CREATE TABLE IF NOT EXISTS codigos_teste(codigo TEXT PRIMARY KEY, criado_por INTEGER, criado_em TEXT NOT NULL, usos INTEGER NOT NULL DEFAULT 0, max_usos INTEGER, ativo INTEGER NOT NULL DEFAULT 1);`);
}
// núcleo musical compartilhado com o navegador (ES module)
const musica = import('./lib/music.mjs');
let M = null;
musica.then(m => { M = m; });
function analisar(texto) {
  if (!M || /^\s*</.test(texto)) return { resumo: null, revisar: 0, titulo: '', compositor: '', paginas: null, temNotas: true };
  const { score, errors } = M.parseTocata(texto);
  const temNotas = score.parts.some(p => p.notes.length);
  const resumo = temNotas ? { ...M.summarize(score, errors), pontos: M.diagnosticar(texto).length } : null;
  return { resumo, revisar: errors.length, titulo: score.title === 'Sem título' ? '' : score.title, compositor: score.composer, paginas: score.pages || null, temNotas };
}
const lerEtiquetas = v => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch (e) { return []; } };
const comResumo = r => r && ({ ...r, resumo: r.resumo ? JSON.parse(r.resumo) : null, etiquetas: lerEtiquetas(r.etiquetas) });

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

// ---------- notificações e log de erros ----------
// O usuário nunca vê detalhes do sistema (provedor de IA, chaves, pilha de chamadas): só o código do erro (E00042).
// O detalhe fica no log de erros, que o administrador consulta pelo código; usuário e administradores são notificados.
function notificar(uid, tipo, texto, codigo = null) {
  if (!uid) return;
  db.prepare('INSERT INTO notificacoes(usuario_id,quando,tipo,texto,codigo) VALUES(?,?,?,?,?)').run(uid, agora(), tipo, String(texto).slice(0, 300), codigo);
  db.prepare('DELETE FROM notificacoes WHERE usuario_id=? AND id NOT IN (SELECT id FROM notificacoes WHERE usuario_id=? ORDER BY id DESC LIMIT 200)').run(uid, uid);
}
const codigoErro = id => 'E' + String(id).padStart(5, '0');
const idDoCodigo = c => (/^E?0*(\d{1,9})$/i.exec(String(c || '').trim()) || [])[1];
function registrarErro({ uid = null, rota = null, status = 500, mensagem, detalhe = null, avisar = true }) {
  const r = db.prepare('INSERT INTO erros(quando,usuario_id,rota,status,mensagem,detalhe) VALUES(?,?,?,?,?,?)')
    .run(agora(), uid ?? null, rota ? String(rota).slice(0, 200) : null, status, String(mensagem || 'erro').slice(0, 500), detalhe ? String(detalhe).slice(0, 8000) : null);
  const codigo = codigoErro(Number(r.lastInsertRowid));
  console.error(`[erro ${codigo}]`, rota || '', mensagem, detalhe ? '— ' + String(detalhe).split('\n')[0].slice(0, 300) : '');
  if (avisar) {
    if (uid) notificar(uid, 'erro', `Não foi possível concluir uma operação. Código do erro: ${codigo}.`, codigo);
    for (const a of db.prepare("SELECT id FROM usuarios WHERE papel IN ('admin','root') AND ativo=1").all()) if (a.id !== uid) notificar(a.id, 'erro_admin', `Erro ${codigo} registrado.`, codigo);
  }
  return codigo;
}
const msgErro = codigo => `Não foi possível concluir agora. Código do erro: ${codigo}.`;

// ---------- passo a passo das importações ----------
// Cada etapa da leitura vira um evento: o usuário acompanha (e expande os detalhes); "tecnico" (mensagem do provedor de
// IA etc.) só o administrador vê.
function evento(impId, { nivel = 'info', etapa = 'geral', texto, detalhe = null, tecnico = null, texto_musica = null }) {
  if (!impId || !texto) return;
  // música lida: resume as partes (tracks) e os compassos reconhecidos, e se há letra
  if (texto_musica && !detalhe) {
    try {
      const pcs = M.splitPieces(texto_musica, { fallbackTitle: 'Partitura' });
      detalhe = pcs.map(pc => {
        const { score } = M.parseTocata(pc.text);
        const tks = M.tracksDe(score).map(tk => tk.partes.length > 1 ? `${tk.nome} (${tk.partes.length} pautas)` : tk.nome);
        const letra = score.parts.some(p => p.notes.some(n => n.lyric));
        const notas = score.parts.reduce((x, p) => x + p.notes.length, 0);
        return `${pc.title}: ${tks.join(', ') || 'sem partes'} · ${score.measures} compasso${score.measures === 1 ? '' : 's'} · ${notas} nota${notas === 1 ? '' : 's'}${letra ? ' · com letra' : ''}${pc.pages ? ` · p. ${pc.pages}` : ''}`;
      }).join('\n') || 'Nenhuma nota reconhecida.';
    } catch (e) { detalhe = null; }
  }
  db.prepare('INSERT INTO importacao_eventos(importacao_id,quando,nivel,etapa,texto,detalhe,tecnico) VALUES(?,?,?,?,?,?,?)')
    .run(impId, agora(), nivel, etapa, String(texto).slice(0, 500), detalhe ? String(detalhe).slice(0, 20000) : null, tecnico ? String(tecnico).slice(0, 4000) : null);
}

// ---------- créditos de uso (tm3d) ----------
// Cada usuário começa com 100 tm3d. O custo de cada recurso é uma média do que ele consome (chave de API de IA,
// processamento e disco do servidor); TM3D_CUSTOS (JSON) ajusta os valores. Usuário promocional (código de teste no
// cadastro) ganha mais 100 cada vez que o saldo acaba; cada 100 tm3d usados vale uma estrela.
const CREDITO_INICIAL = 100;
const CUSTOS = (() => { const base = { ia_pagina: 0.2, armazenamento_mb: 0.05, pratica: 0.01, partitura: 0.02 }; try { return { ...base, ...JSON.parse(env('TM3D_CUSTOS') || '{}') }; } catch (e) { return base; } })();
const RECURSOS = { ia_pagina: 'Páginas lidas por IA', armazenamento_mb: 'Arquivos guardados (MB)', pratica: 'Sessões de prática', partitura: 'Partituras criadas ou editadas' };
const r3 = x => Math.round(x * 1000) / 1000;
function debitar(uid, recurso, qtd = 1, detalhe = null) {
  const custo = r3((CUSTOS[recurso] ?? 0) * qtd);
  if (!uid || !(custo > 0)) return 0;
  const antes = db.prepare('SELECT creditos FROM usuarios WHERE id=?').get(uid);
  if (!antes) return 0;
  db.prepare('INSERT INTO consumo(usuario_id,quando,recurso,quantidade,custo,detalhe) VALUES(?,?,?,?,?,?)').run(uid, agora(), recurso, r3(qtd), custo, detalhe ? String(detalhe).slice(0, 120) : null);
  db.prepare('UPDATE usuarios SET creditos=creditos-?, creditos_usados=creditos_usados+? WHERE id=?').run(custo, custo, uid);
  const u = db.prepare('SELECT creditos, creditos_usados, promocional FROM usuarios WHERE id=?').get(uid);
  if (Math.floor(u.creditos_usados / 100) > Math.floor((u.creditos_usados - custo) / 100)) notificar(uid, 'estrela', `Mais uma estrela: ${Math.floor(u.creditos_usados / 100) * 100} tm3d usados.`);
  if (u.promocional && u.creditos <= 0) {
    const n = Math.max(1, Math.ceil(-u.creditos / CREDITO_INICIAL + 1e-9));
    db.prepare('UPDATE usuarios SET creditos=creditos+?, renovacoes=renovacoes+? WHERE id=?').run(n * CREDITO_INICIAL, n, uid);
    notificar(uid, 'creditos', `Créditos renovados: mais ${n * CREDITO_INICIAL} tm3d.`);
  } else if (!u.promocional && antes.creditos > 0 && u.creditos <= 0) notificar(uid, 'creditos', 'Seus créditos tm3d acabaram. Peça uma recarga ao administrador.');
  else if (!u.promocional && antes.creditos > 10 && u.creditos <= 10) notificar(uid, 'creditos', `Restam ${u.creditos.toFixed(1)} tm3d de crédito.`);
  return custo;
}
// administradores não ficam bloqueados; os demais precisam de saldo (o promocional sempre tem)
const temCredito = u => exige(u, 'admin') || !!u.promocional || u.creditos > 0;
const SEM_CREDITO = 'Seus créditos tm3d acabaram. Peça uma recarga ao administrador.';
const paginasDoPDF = buf => Math.max(1, (buf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length);
function codigoTesteValido(c) {
  const cod = limpa(c, 40).toUpperCase();
  if (!cod) return null;
  if (String(env('TM3D_CODIGOS') || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean).includes(cod)) return cod;
  const r = db.prepare('SELECT * FROM codigos_teste WHERE codigo=? AND ativo=1').get(cod);
  return r && (r.max_usos == null || r.usos < r.max_usos) ? cod : null;
}

// root inicial
(function garantirRoot() {
  const root = db.prepare("SELECT id FROM usuarios WHERE usuario='root'").get();
  const pw = env('ROOT_PASSWORD');
  if (process.argv.includes('--reset-root')) {
    if (!pw || pw.length < 12) { console.error('Defina ROOT_PASSWORD (12+ caracteres).'); process.exit(1); }
    db.prepare("UPDATE usuarios SET senha=?, trocar_senha=1, ativo=1, falhas_login=0, bloqueado_ate=NULL WHERE usuario='root'").run(hashSenha(pw));
    db.prepare("DELETE FROM sessoes WHERE usuario_id=(SELECT id FROM usuarios WHERE usuario='root')").run();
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
  const s = db.prepare('SELECT s.usuario_id, s.expira, s.token_hash AS sessao_hash, s.ultimo_uso AS sessao_uso, u.* FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token_hash=?').get(sha(tok));
  if (!s || s.expira < agora() || !s.ativo) return null;
  // "último uso" da sessão, gravado no máximo a cada 5 min (lista de sessões ativas)
  if (!s.sessao_uso || Date.now() - Date.parse(s.sessao_uso) > 300e3) db.prepare('UPDATE sessoes SET ultimo_uso=? WHERE token_hash=?').run(agora(), s.sessao_hash);
  return s;
}
const publico = u => u && ({ id: u.id, usuario: u.usuario, email: u.email, nome: u.nome, papel: u.papel, trocar_senha: !!u.trocar_senha, senha_minima: MINIMO[u.papel] || 8,
  creditos: { saldo: r3(u.creditos ?? CREDITO_INICIAL), usados: r3(u.creditos_usados || 0), promocional: !!u.promocional, estrelas: Math.floor((u.creditos_usados || 0) / 100), ilimitado: PODE[u.papel] >= 3 } });
const sessaoId = hash => String(hash).slice(0, 16); // identificador público da sessão (prefixo do hash, não o token)
const pendente = u => !String(u.senha).startsWith('scrypt$'); // convite ainda não aceito: sem senha definida
const bloqueado = u => !!u.bloqueado_ate && u.bloqueado_ate > agora();
const ctxSenha = u => ({ papel: u.papel, nome: u.nome, email: u.email || '', usuario: u.usuario || '' });
const PODE = { root: 4, admin: 3, professor: 2, aluno: 1 };
const exige = (u, papel) => u && PODE[u.papel] >= PODE[papel];
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const limpa = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
function iniciarSessao(req, u, ip, acao = 'login') {
  const tok = crypto.randomBytes(32).toString('base64url');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessoes(token_hash,usuario_id,expira,criado_em,ip,agente,ultimo_uso) VALUES(?,?,?,?,?,?,?)').run(sha(tok), u.id, exp, agora(), ip || null, limpa(req.headers['user-agent'], 200) || null, agora());
  db.prepare('DELETE FROM sessoes WHERE expira < ?').run(agora());
  db.prepare('UPDATE usuarios SET ultimo_login=?, falhas_login=0, bloqueado_ate=NULL WHERE id=?').run(agora(), u.id);
  auditar(u.id, acao, null, ip);
  return cookieSessao(tok, SESSION_DAYS * 86400);
}
// encerra as sessões do usuário; "manter" preserva a sessão atual (hash do token)
function encerrarSessoes(uid, manter) {
  return Number((manter ? db.prepare('DELETE FROM sessoes WHERE usuario_id=? AND token_hash<>?').run(uid, manter) : db.prepare('DELETE FROM sessoes WHERE usuario_id=?').run(uid)).changes);
}
function sessoesDe(uid, atual) {
  return db.prepare('SELECT token_hash,criado_em,ultimo_uso,expira,ip,agente FROM sessoes WHERE usuario_id=? AND expira>? ORDER BY COALESCE(ultimo_uso,criado_em) DESC').all(uid, agora())
    .map(s => ({ id: sessaoId(s.token_hash), criado_em: s.criado_em, ultimo_uso: s.ultimo_uso || s.criado_em, expira: s.expira, ip: s.ip, agente: s.agente, atual: s.token_hash === atual }));
}
// links de uso único para definir a senha (convite de conta nova ou redefinição); só o hash fica no banco
function emitirLink(uid, tipo, porId) {
  db.prepare('DELETE FROM credenciais_temp WHERE usuario_id=? AND usado_em IS NULL').run(uid);
  const token = novoToken();
  const expira = new Date(Date.now() + LINK_HORAS[tipo] * 3600e3).toISOString();
  db.prepare('INSERT INTO credenciais_temp(usuario_id,token_hash,tipo,criado_por,expira,criado_em) VALUES(?,?,?,?,?,?)').run(uid, sha(token), tipo, porId ?? null, expira, agora());
  return { token, tipo, expira, caminho: `${BASE}/#definir-senha=${token}` };
}
function linkValido(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{30,60}$/.test(token)) return null;
  const c = db.prepare('SELECT c.id AS cred_id, c.tipo, c.expira, c.usado_em, u.* FROM credenciais_temp c JOIN usuarios u ON u.id=c.usuario_id WHERE c.token_hash=?').get(sha(token));
  if (!c || c.usado_em || c.expira < agora() || !c.ativo) return null;
  return c;
}
const precisaConsentimento = u => !u.consentimento_em || u.consentimento_versao !== CONSENT_VERSION;
// exclusão completa da conta (LGPD art. 18, VI): arquivos, músicas, playlists, práticas, vínculos, sessões; o IP some da auditoria
function excluirConta(uid) {
  for (const imp of db.prepare('SELECT id,tipo FROM importacoes WHERE dono_id=?').all(uid)) { const i = fila.indexOf(imp.id); if (i >= 0) fila.splice(i, 1); fs.rmSync(arquivoDe(imp), { force: true }); }
  for (const pt of db.prepare('SELECT id FROM partituras WHERE dono_id=?').all(uid)) db.prepare('DELETE FROM playlist_itens WHERE item=?').run(String(pt.id));
  db.prepare('DELETE FROM usuarios WHERE id=?').run(uid); // cascata: sessões, links, partituras, práticas, playlists, importações, turmas, vínculos
  db.prepare('UPDATE auditoria SET ip=NULL WHERE usuario_id=?').run(uid);
  db.prepare('UPDATE erros SET usuario_id=NULL WHERE usuario_id=?').run(uid);
}
function podeVerPartitura(u, p) {
  if (!p) return false;
  if (p.dono_id === u.id || exige(u, 'admin')) return true;
  return !!db.prepare('SELECT 1 FROM turma_partituras tp JOIN turma_alunos ta ON ta.turma_id=tp.turma_id WHERE tp.partitura_id=? AND ta.aluno_id=?').get(p.id, u.id);
}
function dadosDoUsuario(uid) {
  const u = db.prepare('SELECT id,usuario,email,nome,papel,ativo,consentimento_em,consentimento_versao,criado_em,ultimo_login,senha_trocada_em FROM usuarios WHERE id=?').get(uid);
  return {
    gerado_em: agora(), usuario: u,
    sessoes_ativas: sessoesDe(uid, null).map(({ atual, id, ...s }) => s),
    partituras: db.prepare('SELECT id,titulo,compositor,texto,origem,importacao_id,paginas,criado_em,atualizado_em FROM partituras WHERE dono_id=?').all(uid),
    praticas: db.prepare('SELECT id,partitura_id,titulo,instrumento,compassos,andamento,precisao,estrelas,pontos,xp,detalhes,criado_em FROM praticas WHERE usuario_id=?').all(uid),
    playlists: db.prepare('SELECT id,nome,criado_em,atualizado_em FROM playlists WHERE dono_id=?').all(uid).map(pl => ({ ...pl, itens: itensDe(pl.id) })),
    importacoes: db.prepare('SELECT id,arquivo,tipo,tamanho,status,erro,aviso,musicas,criado_em,concluido_em FROM importacoes WHERE dono_id=?').all(uid),
    turmas_como_professor: db.prepare('SELECT id,nome,criado_em FROM turmas WHERE professor_id=?').all(uid),
    turmas_como_aluno: db.prepare('SELECT t.id,t.nome FROM turma_alunos ta JOIN turmas t ON t.id=ta.turma_id WHERE ta.aluno_id=?').all(uid),
    registros_de_acesso: db.prepare('SELECT quando,acao FROM auditoria WHERE usuario_id=? ORDER BY id DESC LIMIT 200').all(uid),
    creditos: db.prepare('SELECT creditos,creditos_usados,promocional,renovacoes FROM usuarios WHERE id=?').get(uid),
    consumo: db.prepare('SELECT quando,recurso,quantidade,custo,detalhe FROM consumo WHERE usuario_id=? ORDER BY id DESC LIMIT 1000').all(uid),
    notificacoes: db.prepare('SELECT quando,tipo,texto,codigo,lida_em FROM notificacoes WHERE usuario_id=? ORDER BY id DESC').all(uid)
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
rota('GET', '/api/sessao', (req, res, { u }) => json(res, 200, { usuario: publico(u), consentimento_versao: CONSENT_VERSION, contato: EMAIL_RE.test(env('ADMIN_EMAIL') || '') ? env('ADMIN_EMAIL') : null }));

rota('POST', '/api/auth/cadastro', async (req, res, { ip }) => {
  if (!limitar('cad:' + ip, 20, 3600e3)) return erro(res, 429, 'Muitos cadastros deste endereço. Tente mais tarde.');
  const b = await lerJSON(req);
  const nome = limpa(b.nome, 80), email = limpa(b.email, 254).toLowerCase(), senha = String(b.senha || '');
  if (b.consentimento !== true) return erro(res, 400, 'É preciso aceitar a política de privacidade (LGPD).');
  if (nome.length < 2) return erro(res, 400, 'Informe seu nome.');
  if (!EMAIL_RE.test(email)) return erro(res, 400, 'E-mail inválido.');
  const fraca = validarSenha(senha, { papel: 'aluno', nome, email });
  if (fraca) return erro(res, 400, fraca);
  if (db.prepare('SELECT 1 FROM usuarios WHERE email=?').get(email)) return erro(res, 409, 'Já existe uma conta com este e-mail.');
  const codigo = limpa(b.codigo, 40) ? codigoTesteValido(b.codigo) : null;
  if (limpa(b.codigo, 40) && !codigo) return erro(res, 400, 'Código de teste inválido ou esgotado.');
  const r = db.prepare("INSERT INTO usuarios(email,nome,senha,papel,criado_em,consentimento_em,consentimento_versao,senha_trocada_em,promocional,codigo_teste) VALUES(?,?,?,'aluno',?,?,?,?,?,?)").run(email, nome, hashSenha(senha), agora(), agora(), CONSENT_VERSION, agora(), codigo ? 1 : 0, codigo);
  if (codigo) db.prepare('UPDATE codigos_teste SET usos=usos+1 WHERE codigo=?').run(codigo);
  const u = db.prepare('SELECT * FROM usuarios WHERE id=?').get(r.lastInsertRowid);
  auditar(u.id, 'cadastro', 'consentimento ' + CONSENT_VERSION + (codigo ? ', código de teste ' + codigo : ''), ip);
  json(res, 201, { usuario: publico(u) }, { 'Set-Cookie': iniciarSessao(req, u, ip) });
});
rota('POST', '/api/auth/login', async (req, res, { ip }) => {
  const b = await lerJSON(req);
  const login = limpa(b.login || b.email, 254).toLowerCase();
  if (!limitar('login:' + ip, 30, 900e3) || !limitar('login:' + login, 10, 900e3)) return erro(res, 429, 'Muitas tentativas. Aguarde 15 minutos.');
  const u = db.prepare('SELECT * FROM usuarios WHERE (lower(usuario)=? OR email=?) AND ativo=1').get(login, login);
  if (u && bloqueado(u)) {
    auditar(u.id, 'login_bloqueado', null, ip);
    const min = Math.max(1, Math.ceil((Date.parse(u.bloqueado_ate) - Date.now()) / 60e3));
    return erro(res, 429, `Conta bloqueada por excesso de tentativas. Tente de novo em ${min} min ou peça um link de redefinição ao administrador.`);
  }
  if (!u || !conferirSenha(String(b.senha || ''), u.senha)) {
    if (u) {
      const falhas = (u.falhas_login || 0) + 1;
      if (falhas >= FALHAS_MAX) {
        db.prepare('UPDATE usuarios SET falhas_login=0, bloqueado_ate=? WHERE id=?').run(new Date(Date.now() + BLOQUEIO_MIN * 60e3).toISOString(), u.id);
        auditar(u.id, 'conta_bloqueada', `${falhas} tentativas`, ip);
      } else db.prepare('UPDATE usuarios SET falhas_login=? WHERE id=?').run(falhas, u.id);
    }
    auditar(u ? u.id : null, 'login_falhou', null, ip);
    return erro(res, 401, 'Usuário ou senha incorretos.');
  }
  json(res, 200, { usuario: publico(u) }, { 'Set-Cookie': iniciarSessao(req, u, ip) });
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
  if (!limitar('senha:' + u.id, 10, 900e3)) return erro(res, 429, 'Muitas tentativas. Aguarde 15 minutos.');
  if (!conferirSenha(String(b.atual || ''), u.senha)) { auditar(u.id, 'senha_troca_falhou', null, ip); return erro(res, 400, 'Senha atual incorreta.'); }
  const nova = String(b.nova || '');
  const fraca = validarSenha(nova, ctxSenha(u));
  if (fraca) return erro(res, 400, fraca);
  if (conferirSenha(nova, u.senha)) return erro(res, 400, 'A nova senha precisa ser diferente da atual.');
  db.prepare('UPDATE usuarios SET senha=?, trocar_senha=0, senha_trocada_em=? WHERE id=?').run(hashSenha(nova), agora(), u.id);
  // quem tinha a senha antiga não continua conectado em outro aparelho
  const encerradas = encerrarSessoes(u.id, u.sessao_hash);
  db.prepare('DELETE FROM credenciais_temp WHERE usuario_id=? AND usado_em IS NULL').run(u.id);
  auditar(u.id, 'senha_trocada', encerradas ? `outras sessões encerradas: ${encerradas}` : null, ip);
  json(res, 200, { ok: true, sessoes_encerradas: encerradas });
});
// links de convite/redefinição: o token vai no corpo (nunca na URL do servidor, para não cair em logs de acesso)
rota('POST', '/api/auth/link/consultar', async (req, res, { ip }) => {
  if (!limitar('link:' + ip, 30, 900e3)) return erro(res, 429, 'Muitas tentativas. Aguarde 15 minutos.');
  const c = linkValido((await lerJSON(req, 10e3)).token);
  if (!c) return erro(res, 404, 'Link inválido, expirado ou já usado. Peça um novo ao administrador ou professor.');
  json(res, 200, { tipo: c.tipo, nome: c.nome, login: c.email || c.usuario, papel: c.papel, expira: c.expira, precisa_consentimento: precisaConsentimento(c), senha_minima: MINIMO[c.papel] || 8, consentimento_versao: CONSENT_VERSION });
});
rota('POST', '/api/auth/link/usar', async (req, res, { ip }) => {
  if (!limitar('link:' + ip, 30, 900e3)) return erro(res, 429, 'Muitas tentativas. Aguarde 15 minutos.');
  const b = await lerJSON(req, 10e3);
  const c = linkValido(b.token);
  if (!c) return erro(res, 404, 'Link inválido, expirado ou já usado. Peça um novo ao administrador ou professor.');
  const senha = String(b.senha || '');
  const fraca = validarSenha(senha, ctxSenha(c));
  if (fraca) return erro(res, 400, fraca);
  const consentir = precisaConsentimento(c);
  if (consentir && b.consentimento !== true) return erro(res, 400, 'É preciso aceitar a política de privacidade (LGPD).');
  if (db.prepare('UPDATE credenciais_temp SET usado_em=? WHERE id=? AND usado_em IS NULL').run(agora(), c.cred_id).changes !== 1) return erro(res, 404, 'Link já usado.');
  db.prepare('UPDATE usuarios SET senha=?, trocar_senha=0, senha_trocada_em=?, falhas_login=0, bloqueado_ate=NULL WHERE id=?').run(hashSenha(senha), agora(), c.id);
  if (consentir) { db.prepare('UPDATE usuarios SET consentimento_em=?, consentimento_versao=? WHERE id=?').run(agora(), CONSENT_VERSION, c.id); auditar(c.id, 'consentimento', CONSENT_VERSION, ip); }
  encerrarSessoes(c.id);
  auditar(c.id, c.tipo === 'convite' ? 'convite_aceito' : 'senha_redefinida', null, ip);
  const u = db.prepare('SELECT * FROM usuarios WHERE id=?').get(c.id);
  json(res, 200, { usuario: publico(u) }, { 'Set-Cookie': iniciarSessao(req, u, ip) });
});

// leitura de partitura (OMR)
// quais provedores de IA estão configurados é informação do sistema: só o administrador vê
rota('GET', '/api/omr/status', (req, res, { u }) => { const m = motoresOMR(); json(res, 200, { ok: !!u && m.length > 0, entrar: !u, ...(exige(u, 'admin') ? { engines: m } : {}) }); });
const semLeitura = (res, u, rota) => erro(res, 503, msgErro(registrarErro({ uid: u.id, rota, status: 503, mensagem: 'leitura por IA indisponível: nenhum provedor configurado (GEMINI_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, POLLINATIONS_API_KEY…)' })));
rota('POST', '/api/omr', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre para usar a leitura por IA.');
  if (!motoresOMR().length) return semLeitura(res, u, 'POST /api/omr');
  if (!temCredito(u)) return erro(res, 402, SEM_CREDITO);
  if (!limitar('ia:' + u.id, AI_PER_HOUR, 3600e3)) return erro(res, 429, `Limite de ${AI_PER_HOUR} leituras por hora atingido.`);
  const tipo = String(req.headers['content-type'] || '').split(';')[0].trim();
  if (!/^(application\/pdf|image\/(png|jpeg|webp))$/.test(tipo)) return erro(res, 415, 'Envie PDF, PNG, JPG ou WEBP.');
  const dados = await lerCorpo(req, 20 * 1024 * 1024);
  if (tipo === 'application/pdf' && dados.subarray(0, 5).toString() !== '%PDF-') return erro(res, 400, 'O arquivo não parece um PDF.');
  const nome = limpa(decodeURIComponent(String(req.headers['x-arquivo'] || 'partitura')), 120);
  try {
    const r = await lerPartitura(dados, tipo, { validar: temPartitura });
    auditar(u.id, 'omr', `${tipo} ${dados.length}B ${r.motor}`, ip);
    debitar(u.id, 'ia_pagina', tipo === 'application/pdf' ? paginasDoPDF(dados) : 1, nome);
    await musica;
    const pecas = r.formato === 'musicxml' ? [] : M.splitPieces(r.texto, { fallbackTitle: nome.replace(/\.[a-z0-9]+$/i, '') });
    json(res, 200, { texto: r.texto, formato: r.formato, motor: r.motor, arquivo: nome, pecas, truncado: !!r.truncado });
  } catch (e) { erro(res, 502, msgErro(registrarErro({ uid: u.id, rota: 'POST /api/omr', status: 502, mensagem: 'leitura por IA falhou: ' + nome, detalhe: e.message }))); }
});

// partituras
rota('GET', '/api/partituras', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const CAMPOS = 'p.id,p.titulo,p.compositor,p.origem,p.importacao_id,p.paginas,p.resumo,p.revisar,p.criado_em,p.atualizado_em,p.etiquetas,p.verificada,p.verificada_em';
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
  if (db.prepare('SELECT COUNT(*) n FROM partituras WHERE dono_id=?').get(u.id).n >= MAX_MUSICAS) return erro(res, 400, `Limite de ${MAX_MUSICAS} músicas na biblioteca.`);
  const titulo = limpa(b.titulo, 160) || limpa(a.titulo, 160) || 'Sem título';
  // derivada de uma transcrição não verificada (adaptação, fusão) continua não verificada
  const r = db.prepare('INSERT INTO partituras(dono_id,titulo,compositor,texto,origem,criado_em,atualizado_em,paginas,resumo,revisar,verificada) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(u.id, titulo, limpa(b.compositor ?? a.compositor, 160), texto, limpa(b.origem, 120), agora(), agora(), limpa(b.paginas ?? a.paginas, 40) || null, a.resumo ? JSON.stringify(a.resumo) : null, a.revisar, b.verificada === false ? 0 : null);
  auditar(u.id, 'partitura_criada', String(r.lastInsertRowid), ip);
  debitar(u.id, 'partitura', 1, titulo);
  json(res, 201, { id: Number(r.lastInsertRowid), titulo, resumo: a.resumo, revisar: a.revisar });
});
rota('GET', '/api/partituras/:id', (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const pt = db.prepare('SELECT * FROM partituras WHERE id=?').get(+p.id);
  if (!podeVerPartitura(u, pt)) return erro(res, 404, 'Partitura não encontrada.');
  json(res, 200, comResumo(pt));
});
// ações em várias músicas de uma vez: excluir, pôr em pastas, tirar de pastas (só as próprias; admin: qualquer uma)
const limpaEtiquetas = a => [...new Set((Array.isArray(a) ? a : [a]).map(x => limpa(x, 40)).filter(Boolean))].slice(0, 12);
rota('POST', '/api/partituras/lote', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const b = await lerJSON(req, 100e3);
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 1000);
  if (!ids.length) return erro(res, 400, 'Escolha ao menos uma música.');
  const minhas = ids.map(id => db.prepare('SELECT id,dono_id,etiquetas FROM partituras WHERE id=?').get(id)).filter(pt => pt && (pt.dono_id === u.id || exige(u, 'admin')));
  if (b.acao === 'excluir') {
    db.exec('BEGIN');
    try {
      for (const pt of minhas) { db.prepare('DELETE FROM playlist_itens WHERE item=?').run(String(pt.id)); db.prepare('DELETE FROM partituras WHERE id=?').run(pt.id); }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    auditar(u.id, 'partituras_excluidas', `${minhas.length}: ${minhas.slice(0, 50).map(x => x.id).join(',')}`, ip);
    return json(res, 200, { ok: true, afetadas: minhas.length, ignoradas: ids.length - minhas.length });
  }
  if (b.acao === 'etiquetar' || b.acao === 'desetiquetar') {
    const et = limpaEtiquetas(b.etiquetas);
    if (!et.length) return erro(res, 400, 'Informe o nome da pasta.');
    const up = db.prepare('UPDATE partituras SET etiquetas=? WHERE id=?');
    for (const pt of minhas) {
      const atual = lerEtiquetas(pt.etiquetas);
      const nova = b.acao === 'etiquetar' ? limpaEtiquetas([...atual, ...et]) : atual.filter(x => !et.some(e => e.toLowerCase() === x.toLowerCase()));
      up.run(nova.length ? JSON.stringify(nova) : null, pt.id);
    }
    return json(res, 200, { ok: true, afetadas: minhas.length, ignoradas: ids.length - minhas.length });
  }
  erro(res, 400, 'Ação inválida.');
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
  const etq = b.etiquetas != null ? limpaEtiquetas(b.etiquetas) : lerEtiquetas(pt.etiquetas);
  // marcar (ou desmarcar) a transcrição como verificada por quem a conferiu com o original
  if (b.verificada != null) { db.prepare('UPDATE partituras SET verificada=?, verificada_em=? WHERE id=?').run(b.verificada ? 1 : 0, b.verificada ? agora() : null, pt.id); auditar(u.id, b.verificada ? 'transcricao_verificada' : 'transcricao_desverificada', String(pt.id), null); }
  db.prepare('UPDATE partituras SET titulo=?, compositor=?, texto=?, paginas=?, resumo=?, revisar=?, atualizado_em=?, etiquetas=? WHERE id=?')
    .run(titulo, limpa(b.compositor ?? (b.texto != null ? a.compositor : pt.compositor), 160), texto, limpa(a.paginas ?? pt.paginas, 40) || null, a.resumo ? JSON.stringify(a.resumo) : null, a.revisar, agora(), etq.length ? JSON.stringify(etq) : null, pt.id);
  if (b.texto != null && texto !== pt.texto) debitar(u.id, 'partitura', 1, titulo);
  const v = db.prepare('SELECT verificada, verificada_em FROM partituras WHERE id=?').get(pt.id);
  json(res, 200, { ok: true, titulo, resumo: a.resumo, revisar: a.revisar, etiquetas: etq, verificada: v.verificada, verificada_em: v.verificada_em });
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
// a resposta da IA só vale se ao menos uma música tiver notas; senão o próximo provedor é tentado
async function temPartitura(r) {
  if (r.formato === 'musicxml') return true;
  await musica;
  return M.splitPieces(r.texto, { fallbackTitle: 'x' }).some(pc => analisar(pc.text).temNotas);
}
async function processar(id) {
  const imp = db.prepare('SELECT * FROM importacoes WHERE id=?').get(id);
  if (!imp || imp.status === 'concluida' || imp.status === 'erro') return;
  db.prepare("UPDATE importacoes SET status='lendo', erro=NULL WHERE id=?").run(id);
  let estado = null; try { estado = imp.parcial ? JSON.parse(imp.parcial) : null; } catch (e) { /* recomeça */ }
  evento(id, { etapa: 'inicio', texto: estado || imp.pausas ? `Leitura retomada: ${imp.arquivo}.` : `Leitura iniciada: ${imp.arquivo} (${(imp.tamanho / 1048576).toFixed(1).replace('.', ',')} MB).` });
  // créditos: cada página lida pela IA é debitada uma vez (a retomada depois de um reinício não cobra de novo)
  let cobrado = imp.cobrado || 0;
  const cobrar = feitas => { if (feitas > cobrado) { debitar(imp.dono_id, 'ia_pagina', feitas - cobrado, imp.arquivo); cobrado = feitas; db.prepare('UPDATE importacoes SET cobrado=? WHERE id=?').run(cobrado, id); } };
  try {
    let r;
    if (imp.projeto && imp.resultado) r = JSON.parse(imp.resultado); // parte de projeto já lida, esperando as outras
    else {
      const buf = fs.readFileSync(arquivoDe(imp));
      r = await lerEmLotes(buf, imp.tipo, {
        validar: temPartitura, estado,
        aoSalvar: st => db.prepare('UPDATE importacoes SET parcial=? WHERE id=?').run(JSON.stringify(st), id),
        aoProgresso: ({ feitas, total }) => { db.prepare('UPDATE importacoes SET progresso=? WHERE id=?').run(`${feitas}/${total}`, id); cobrar(feitas); },
        aoEvento: ev => evento(id, ev),
        // cada música lida já entra na biblioteca: num arquivo grande, um erro no meio não leva o que já foi lido
        aoMusicas: (texto, { completa }) => {
          if (imp.projeto) return;
          let pecas = M.splitPieces(texto, { fallbackTitle: imp.arquivo.replace(/\.[a-z0-9]+$/i, '') || 'Partitura' });
          if (!completa) pecas = pecas.slice(0, -1); // a última pode continuar no próximo lote
          if (pecas.length) gravarMusicas(imp, [id], pecas, { truncado: false, falhas: [] }, { final: false, silencioso: true });
        }
      });
      if (!db.prepare('SELECT 1 FROM importacoes WHERE id=?').get(id)) return; // conta excluída durante a leitura
      cobrar(r.paginas || 1);
    }
    await musica;
    evento(id, { etapa: 'gravacao', texto: 'Separando as músicas e gravando na biblioteca…' });
    if (imp.projeto) {
      // projeto: vários arquivos (melodia, harmonia…) formam as mesmas músicas; junta quando todos terminarem
      db.prepare("UPDATE importacoes SET resultado=?, parcial=NULL, progresso='aguardando' WHERE id=?").run(JSON.stringify({ texto: r.texto, formato: r.formato, motor: r.motor, truncado: !!r.truncado, falhas: r.falhas || [] }), id);
      return fecharProjeto(imp.projeto);
    }
    const base = imp.arquivo.replace(/\.[a-z0-9]+$/i, '') || 'Partitura';
    const pecas = r.formato === 'musicxml' ? [{ title: base, text: r.texto, pages: '' }] : M.splitPieces(r.texto, { fallbackTitle: base });
    gravarMusicas(imp, [id], pecas, r);
  } catch (e) {
    if (e.pausa && db.prepare('SELECT 1 FROM importacoes WHERE id=?').get(id)) return pausar(imp, e, cobrar);
    const codigo = registrarErro({ uid: imp.dono_id, rota: `importação ${id}`, status: 500, mensagem: `importação falhou: ${imp.arquivo}`, detalhe: e.stack || e.message });
    // o ponto de parada e as músicas já gravadas ficam: "Continuar" retoma dali
    const ja = db.prepare('SELECT COUNT(*) n FROM partituras WHERE importacao_id=?').get(id).n;
    db.prepare("UPDATE importacoes SET status='erro', erro=?, concluido_em=?, musicas=? WHERE id=?").run(`Código do erro: ${codigo}`, agora(), ja, id);
    const semNotas = /nenhuma (nota|partitura)/i.test(e.message);
    if (ja && !e.cheia) evento(id, { nivel: 'aviso', etapa: 'gravacao', texto: `${ja} música${ja === 1 ? '' : 's'} já lida${ja === 1 ? '' : 's'} ${ja === 1 ? 'ficou' : 'ficaram'} na biblioteca. "Continuar" retoma a leitura de onde parou.` });
    if (e.cheia) evento(id, { nivel: 'erro', etapa: 'fim', texto: `Nenhuma música nova coube: a biblioteca está no limite de ${MAX_MUSICAS} músicas. Código do erro: ${codigo}.`, detalhe: 'Exclua músicas que não usa e use "Ler de novo o arquivo".' });
    else evento(id, { nivel: 'erro', etapa: 'fim', texto: semNotas ? `Nenhuma música com notas foi reconhecida no arquivo. Código do erro: ${codigo}.` : `A leitura não pôde ser concluída. Código do erro: ${codigo}.`,
      detalhe: semNotas ? 'Confira se o arquivo é uma partitura legível (não muito escura, inclinada ou cortada). Se for, use "Ler de novo o arquivo" mais tarde.' : 'Informe o código ao administrador. Se o problema for passageiro, "Ler de novo o arquivo" resolve.', tecnico: e.message });
    if (imp.projeto) fecharProjeto(imp.projeto);
  }
}
// Limite de uso da IA (cota do dia/minuto) ou provedor sem crédito: a leitura pausa sem perder nada. As músicas já lidas
// entram na biblioteca agora; o ponto de parada fica salvo e a leitura continua sozinha na hora marcada.
const PAUSAS_MAX = +(env('OMR_PAUSAS_MAX') || 48);
const MAX_MUSICAS = +(env('MAX_MUSICAS') || 2000); // músicas por usuário
const horaBR = ms => new Date(ms).toLocaleString('pt-BR', { timeZone: env('TZ') || 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
function agendarRetomada(id, ms) {
  const t = setTimeout(() => {
    const x = db.prepare('SELECT status FROM importacoes WHERE id=?').get(id);
    if (x?.status === 'pausada') { db.prepare("UPDATE importacoes SET status='na_fila', retomar_em=NULL WHERE id=?").run(id); enfileirar(id); }
  }, Math.max(0, Math.min(ms, 2 ** 31 - 1)));
  t.unref?.();
}
function pausar(imp, e, cobrar) {
  const id = imp.id, pausas = (imp.pausas || 0) + 1;
  if (e.feitas) cobrar(e.feitas);
  let lidas = 0;
  if (e.parcial && !imp.projeto) {
    try { lidas = gravarMusicas(imp, [id], M.splitPieces(e.parcial.texto, { fallbackTitle: imp.arquivo.replace(/\.[a-z0-9]+$/i, '') || 'Partitura' }), e.parcial, { final: false }); }
    catch (x) { console.error('[importacao]', id, 'gravação parcial:', x.message); }
  }
  const quanto = e.musicas ? `${e.lidas ?? lidas} de ${e.musicas} músicas lidas` : `${e.feitas || 0} de ${e.total || '?'} páginas lidas`;
  if (pausas > PAUSAS_MAX) {
    // desiste depois de muitas tentativas: fica o que foi lido, e "Ler de novo" recomeça quando houver cota
    const codigo = registrarErro({ uid: imp.dono_id, rota: `importação ${id}`, status: 429, mensagem: `importação interrompida após ${PAUSAS_MAX} pausas: ${imp.arquivo}`, detalhe: e.message });
    db.prepare("UPDATE importacoes SET status=?, erro=?, aviso=?, concluido_em=?, parcial=NULL, gravadas=NULL, retomar_em=NULL WHERE id=?")
      .run(lidas ? 'concluida' : 'erro', lidas ? null : `Código do erro: ${codigo}`, lidas ? `${quanto}. A leitura parou; use "Ler de novo o arquivo" mais tarde. Código: ${codigo}.` : null, agora(), id);
    evento(id, { nivel: 'erro', etapa: 'fim', texto: `A leitura parou depois de ${PAUSAS_MAX} pausas: ${quanto}. Código: ${codigo}.`, tecnico: e.message });
    return;
  }
  const ate = Date.now() + e.pausa;
  const codigo = registrarErro({ uid: imp.dono_id, rota: `importação ${id}`, status: 429, mensagem: `importação pausada (${pausas}ª vez): ${e.semCredito ? 'nenhum provedor de IA com crédito' : 'limite de uso da IA'} — ${imp.arquivo}`, detalhe: e.message, avisar: pausas === 1 });
  db.prepare("UPDATE importacoes SET status='pausada', aviso=?, retomar_em=?, pausas=? WHERE id=?")
    .run(`${quanto}. A leitura atingiu o limite de uso e continua sozinha em ${horaBR(ate)}; as músicas já lidas estão na sua lista. Código: ${codigo}.`, new Date(ate).toISOString(), pausas, id);
  if (pausas === 1) notificar(imp.dono_id, 'importacao', `Leitura de ${imp.arquivo} pausada: ${quanto}. Continua sozinha em ${horaBR(ate)}.`);
  evento(id, { nivel: 'aviso', etapa: 'pausa', texto: `Leitura pausada: ${quanto}. ${e.semCredito ? 'A leitura está sem crédito no momento' : 'O limite de uso da leitura foi atingido'}; ela continua sozinha em ${horaBR(ate)}. Código: ${codigo}.`,
    detalhe: lidas ? `${lidas} música${lidas === 1 ? '' : 's'} já ${lidas === 1 ? 'está' : 'estão'} na sua biblioteca. As próximas entram quando a leitura continuar.` : 'Nenhuma música lida ainda; elas entram quando a leitura continuar.', tecnico: e.message });
  agendarRetomada(id, e.pausa);
}
// grava as músicas lidas. Cada leitura guarda em importacoes.gravadas as que já gravou: numa pausa, as lidas entram na
// lista e as seguintes vêm depois, sem duplicar; cada música nova substitui a de mesmo título da leitura anterior, e no
// fim saem as que sobraram da leitura anterior.
const normTit = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function gravarMusicas(imp, ids, pecas, r, { final = true, silencioso = false } = {}) {
  if (final && !pecas.length) throw new Error('nenhuma nota encontrada no arquivo');
  // canto e piano do mesmo número lidos como músicas separadas ("001" e "001 (2)"): uma música, com as duas tracks
  pecas = M.juntarMesmoNumero(pecas);
  const resumoTxt = t => crypto.createHash('sha1').update(t).digest('base64').slice(0, 12);
  const ins = db.prepare('INSERT INTO partituras(dono_id,titulo,compositor,texto,origem,criado_em,atualizado_em,importacao_id,paginas,resumo,revisar,verificada) VALUES(?,?,?,?,?,?,?,?,?,?,?,0)');
  const base = imp.arquivo.replace(/\.[a-z0-9]+$/i, '') || 'Partitura';
  let gravadas = []; try { gravadas = JSON.parse(db.prepare('SELECT gravadas FROM importacoes WHERE id=?').get(ids[0])?.gravadas || '[]'); } catch (e) { gravadas = []; }
  gravadas = gravadas.filter(g => db.prepare('SELECT 1 FROM partituras WHERE id=?').get(g.id)); // o usuário pode ter excluído
  const feitas = new Set(gravadas.map(g => g.k)), nossas = new Set(gravadas.map(g => g.id));
  const apagar = ptId => { db.prepare('DELETE FROM playlist_itens WHERE item=?').run(String(ptId)); db.prepare('DELETE FROM partituras WHERE id=?').run(ptId); };
  const antigas = () => ids.flatMap(x => db.prepare('SELECT id,titulo FROM partituras WHERE importacao_id=?').all(x)).filter(pt => !nossas.has(pt.id));
  const vezes = new Map();
  let cabe = 0, fora = 0;
  db.exec('BEGIN');
  try {
    cabe = Math.max(0, MAX_MUSICAS - db.prepare('SELECT COUNT(*) n FROM partituras WHERE dono_id=?').get(imp.dono_id).n);
    pecas.forEach((pc, i) => {
      const t = normTit(pc.title); const k = `${t}#${vezes.get(t) || 0}`; vezes.set(t, (vezes.get(t) || 0) + 1);
      const h = resumoTxt(pc.text);
      // já gravada nesta leitura (com este título ou com o de uma das partes juntadas agora): atualiza se ganhou partes
      // novas (o piano que veio no lote seguinte), a não ser que a pessoa já tenha mexido nela
      const ja = gravadas.find(g => g.k === k) || gravadas.find(g => (pc.membros || []).some(m => g.k === `${normTit(m)}#0`));
      if (ja) {
        if (ja.h !== h) {
          const pt = db.prepare('SELECT verificada, criado_em, atualizado_em FROM partituras WHERE id=?').get(ja.id);
          const a = analisar(pc.text);
          if (pt && pt.verificada !== 1 && pt.atualizado_em === pt.criado_em && a.temNotas) {
            db.prepare('UPDATE partituras SET titulo=?, texto=?, paginas=?, resumo=?, revisar=? WHERE id=?').run(limpa(pc.title, 160) || base, pc.text.slice(0, 500e3), limpa(pc.pages || a.paginas, 40) || null, a.resumo ? JSON.stringify(a.resumo) : null, a.revisar, ja.id);
            ja.h = h; ja.k = k;
          }
        }
        feitas.add(k);
        return;
      }
      const a = analisar(pc.text);
      if (!a.temNotas) return;
      const velha = antigas().find(pt => normTit(pt.titulo) === t);
      if (velha) apagar(velha.id); else if (cabe <= 0) { fora++; return; } else cabe--;
      const revisar = a.revisar + (r.truncado && i === pecas.length - 1 ? 1 : 0);
      const res = ins.run(imp.dono_id, limpa(pc.title, 160) || base, limpa(a.compositor, 160), pc.text.slice(0, 500e3), limpa(imp.origem || imp.arquivo, 120), agora(), agora(), ids[0], limpa(pc.pages || a.paginas, 40) || null, a.resumo ? JSON.stringify(a.resumo) : null, revisar);
      const novo = Number(res.lastInsertRowid);
      gravadas.push({ id: novo, k, h }); feitas.add(k); nossas.add(novo);
    });
    if (final) for (const pt of antigas()) apagar(pt.id);
    db.prepare('UPDATE importacoes SET gravadas=?, musicas=? WHERE id=?').run(final ? null : JSON.stringify(gravadas), gravadas.length, ids[0]);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  const n = gravadas.length;
  const semNotas = final ? pecas.filter(pc => !analisar(pc.text).temNotas).map(pc => pc.title) : [];
  if (semNotas.length) evento(ids[0], { nivel: 'aviso', etapa: 'gravacao', texto: `${semNotas.length} trecho${semNotas.length > 1 ? 's' : ''} sem notas reconhecidas ficou de fora.`, detalhe: semNotas.join('\n') });
  if (silencioso) { if (fora && !imp._foraAvisado) { imp._foraAvisado = true; evento(ids[0], { nivel: 'aviso', etapa: 'gravacao', texto: `Sua biblioteca chegou ao limite de ${MAX_MUSICAS} músicas: as próximas não cabem.`, detalhe: 'Exclua músicas que não usa (Selecionar → Excluir) e use "Continuar".' }); } return n; }
  // biblioteca cheia: diz claramente, em vez de "nenhuma nota"
  if (fora) evento(ids[0], { nivel: 'aviso', etapa: 'gravacao', texto: `Sua biblioteca chegou ao limite de ${MAX_MUSICAS} músicas: ${fora} música${fora > 1 ? 's' : ''} lida${fora > 1 ? 's' : ''} não coube${fora > 1 ? 'ram' : ''}.`, detalhe: 'Exclua músicas que não usa (Selecionar → Excluir) e use "Ler de novo o arquivo".' });
  if (!final) { if (n) evento(ids[0], { nivel: 'ok', etapa: 'gravacao', texto: `${n} música${n === 1 ? '' : 's'} já na biblioteca.` }); return n; }
  if (!n && fora) throw Object.assign(new Error(`biblioteca cheia: limite de ${MAX_MUSICAS} músicas`), { cheia: true });
  if (!n) throw new Error('nenhuma nota encontrada no arquivo');
  // o que deu errado na leitura vai para o log de erros; o usuário vê só o código
  const det = [r.truncado ? 'resposta da IA cortada por tamanho' : '', r.falhas?.length ? `páginas não lidas: ${r.falhas.join(', ')}` : ''].filter(Boolean).join('; ');
  const codigo = det ? registrarErro({ uid: imp.dono_id, rota: `importação ${ids.join(',')}`, status: 206, mensagem: `leitura incompleta: ${imp.arquivo}`, detalhe: `${det} (motor: ${r.motor || '?'})` }) : null;
  const aviso = [r.falhas?.length ? `Algumas páginas não foram lidas (${r.falhas.join(', ')}): use "Ler de novo o arquivo" mais tarde.` : '', r.truncado ? 'Algumas músicas podem estar incompletas: confira as marcadas para revisar.' : '',
    fora ? `Limite de ${MAX_MUSICAS} músicas na biblioteca: ${fora} ficaram de fora.` : '', codigo ? `Código: ${codigo}.` : ''].filter(Boolean).join(' ') || null;
  ids.forEach((x, k) => db.prepare("UPDATE importacoes SET status='concluida', musicas=?, aviso=?, concluido_em=?, parcial=NULL, progresso=NULL, retomar_em=NULL WHERE id=? AND status<>'erro'").run(k ? 0 : n, aviso, agora(), x));
  if (imp.pausas) notificar(imp.dono_id, 'importacao', `Leitura de ${imp.arquivo} concluída: ${n} música(s).`);
  const titulos = db.prepare(`SELECT titulo FROM partituras WHERE id IN (${gravadas.map(() => '?').join(',')}) ORDER BY id`).all(...gravadas.map(g => g.id)).map(x => x.titulo);
  evento(ids[0], { nivel: 'ok', etapa: 'fim', texto: `Leitura concluída: ${n} música${n === 1 ? '' : 's'} na biblioteca.` + (r.falhas?.length ? ` ${r.falhas.length} trecho${r.falhas.length > 1 ? 's' : ''} não ${r.falhas.length > 1 ? 'foram lidos' : 'foi lido'}.` : ''),
    detalhe: titulos.join('\n') + (r.falhas?.length ? `\n\nNão lidos: ${r.falhas.join(', ')}` : '') + (aviso ? `\n\n${aviso}` : '') });
  auditar(imp.dono_id, 'importacao_concluida', `${ids.join(',')}: ${n} música(s), ${r.motor}`, null);
  return n;
}
// projeto: quando todas as partes terminaram (lidas ou com erro), junta tudo nas mesmas músicas
function fecharProjeto(projeto) {
  const imps = db.prepare('SELECT * FROM importacoes WHERE projeto=? ORDER BY projeto_ordem, id').all(projeto);
  if (!imps.length || imps.some(x => !x.resultado && x.status !== 'erro') || imps.length < (imps[0].projeto_total || 1)) return;
  const lidas = imps.filter(x => x.resultado && x.status !== 'erro');
  if (!lidas.length) return;
  const rs = lidas.map(x => JSON.parse(x.resultado));
  const base = imps[0].arquivo.replace(/\.[a-z0-9]+$/i, '') || 'Partitura';
  try {
    const pecas = M.juntarPartes(rs.map((r, k) => r.formato === 'musicxml' ? '' : r.texto).filter(Boolean), { fallbackTitle: base });
    const r = { truncado: rs.some(x => x.truncado), falhas: rs.flatMap(x => x.falhas || []), motor: [...new Set(rs.map(x => x.motor))].join(', ') };
    gravarMusicas({ ...lidas[0], origem: imps.map(x => x.arquivo).join(' + ') }, lidas.map(x => x.id), pecas, r);
  } catch (e) {
    const codigo = registrarErro({ uid: imps[0].dono_id, rota: `projeto ${projeto}`, mensagem: 'não foi possível juntar as partes do projeto', detalhe: e.stack || e.message });
    for (const x of lidas) db.prepare("UPDATE importacoes SET status='erro', erro=?, concluido_em=? WHERE id=?").run(`Código do erro: ${codigo}`, agora(), x.id);
  }
}
const IMP_CAMPOS = 'id,arquivo,tipo,tamanho,status,erro,aviso,musicas,criado_em,concluido_em,progresso,retomar_em';
rota('POST', '/api/importacoes', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre para usar a leitura por IA.');
  if (!motoresOMR().length) return semLeitura(res, u, 'POST /api/importacoes');
  const tipo = String(req.headers['content-type'] || '').split(';')[0].trim();
  const pre = preImportacao(u, req, tipo);
  if (pre.erro) return erro(res, pre.erro[0], pre.erro[1]);
  const dados = await lerCorpo(req, 20 * 1024 * 1024);
  if (!dados.length) return erro(res, 400, 'Arquivo vazio.');
  if (tipo === 'application/pdf' && dados.subarray(0, 5).toString() !== '%PDF-') return erro(res, 400, 'O arquivo não parece um PDF.');
  const nome = limpa(decodeURIComponent(String(req.headers['x-arquivo'] || 'partitura')), 120) || 'partitura';
  json(res, 202, criarImportacao(u, ip, { nome, tipo, ...pre, gravar: arq => fs.writeFileSync(arq, dados, { mode: 0o600 }), tamanho: dados.length }));
});
// condições para importar (tipo, crédito, limite por hora, fila) e o projeto (vários arquivos, uma música)
function preImportacao(u, req, tipo) {
  if (!EXT[tipo]) return { erro: [415, 'Envie PDF, PNG, JPG ou WEBP.'] };
  if (!temCredito(u)) return { erro: [402, SEM_CREDITO] };
  if (!limitar('ia:' + u.id, AI_PER_HOUR, 3600e3)) return { erro: [429, `Limite de ${AI_PER_HOUR} leituras por hora atingido.`] };
  const ptok = String(req.headers['x-projeto'] || '');
  const projeto = /^[A-Za-z0-9_-]{8,40}$/.test(ptok) ? `${u.id}:${ptok}` : null;
  const ptotal = projeto ? Math.max(1, Math.min(20, +req.headers['x-projeto-total'] || 1)) : null, pordem = projeto ? Math.max(0, Math.min(19, +req.headers['x-projeto-ordem'] || 0)) : null;
  if (db.prepare("SELECT COUNT(*) n FROM importacoes WHERE dono_id=? AND status IN ('na_fila','lendo')").get(u.id).n >= (projeto ? 20 : 5)) return { erro: [429, 'Espere terminar as leituras em andamento.'] };
  return { projeto, ptok, ptotal, pordem };
}
function criarImportacao(u, ip, { nome, tipo, tamanho, gravar, projeto, ptok, ptotal, pordem }) {
  const r = db.prepare("INSERT INTO importacoes(dono_id,arquivo,tipo,tamanho,status,criado_em,projeto,projeto_total,projeto_ordem) VALUES(?,?,?,?,'na_fila',?,?,?,?)").run(u.id, nome, tipo, tamanho, agora(), projeto, ptotal, pordem);
  const id = Number(r.lastInsertRowid);
  gravar(arquivoDe({ id, tipo }));
  auditar(u.id, 'importacao', `${id}: ${tipo} ${tamanho}B${projeto ? ` (projeto, parte ${pordem + 1}/${ptotal})` : ''}`, ip);
  debitar(u.id, 'armazenamento_mb', tamanho / 1048576, nome);
  evento(id, { etapa: 'fila', texto: `Arquivo recebido${projeto ? ` (parte ${pordem + 1} de ${ptotal} da mesma música)` : ''}; aguardando a vez na fila de leitura.` });
  enfileirar(id);
  return { id, status: 'na_fila', arquivo: nome, projeto: projeto ? ptok : null };
}

// ---------- envio em partes (arquivos grandes) ----------
// O navegador manda o arquivo em pedaços de até 8 MB; um pedaço que falha é reenviado sozinho, sem perder o resto.
// No fim, o arquivo montado vira uma importação como qualquer outra.
const PEDACO_MAX = 9 * 1024 * 1024, UPLOAD_MAX = (+env('UPLOAD_MAX_MB') || 300) * 1024 * 1024;
const dirEnvio = tok => path.join(DATA_DIR, 'uploads', `envio-${tok}`);
const metaEnvio = tok => { try { return JSON.parse(fs.readFileSync(path.join(dirEnvio(tok), 'meta.json'), 'utf8')); } catch (e) { return null; } };
rota('POST', '/api/envios', async (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const b = await lerJSON(req);
  const tamanho = +b.tamanho, tipo = String(b.tipo || '');
  if (!EXT[tipo]) return erro(res, 415, 'Envie PDF, PNG, JPG ou WEBP.');
  if (!(tamanho > 0)) return erro(res, 400, 'Arquivo vazio.');
  if (tamanho > UPLOAD_MAX) return erro(res, 413, `Arquivo grande demais (máximo ${Math.round(UPLOAD_MAX / 1048576)} MB).`);
  const tok = crypto.randomBytes(12).toString('hex');
  fs.mkdirSync(dirEnvio(tok), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dirEnvio(tok), 'meta.json'), JSON.stringify({ uid: u.id, nome: limpa(b.nome, 120) || 'partitura', tipo, tamanho, recebido: 0, pedacos: 0, criado: Date.now() }));
  json(res, 201, { token: tok, pedaco: 8 * 1024 * 1024 });
});
rota('PUT', '/api/envios/:tok/:n', async (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const tok = String(p.tok), n = +p.n;
  const m = /^[a-f0-9]{24}$/.test(tok) ? metaEnvio(tok) : null;
  if (!m || m.uid !== u.id) return erro(res, 404, 'Envio não encontrado.');
  const dados = await lerCorpo(req, PEDACO_MAX);
  if (n < m.pedacos) return json(res, 200, { recebido: m.recebido, pedacos: m.pedacos }); // pedaço repetido (reenvio): já está
  if (n !== m.pedacos) return erro(res, 409, `Esperava o pedaço ${m.pedacos}.`);
  if (m.recebido + dados.length > m.tamanho) return erro(res, 400, 'O arquivo ficou maior que o informado.');
  fs.appendFileSync(path.join(dirEnvio(tok), 'dados'), dados, { mode: 0o600 });
  m.recebido += dados.length; m.pedacos++;
  fs.writeFileSync(path.join(dirEnvio(tok), 'meta.json'), JSON.stringify(m));
  json(res, 200, { recebido: m.recebido, pedacos: m.pedacos });
});
rota('POST', '/api/envios/:tok/fim', (req, res, { u, p, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const tok = String(p.tok);
  const m = /^[a-f0-9]{24}$/.test(tok) ? metaEnvio(tok) : null;
  if (!m || m.uid !== u.id) return erro(res, 404, 'Envio não encontrado.');
  if (m.recebido !== m.tamanho) return erro(res, 409, `Faltam ${m.tamanho - m.recebido} bytes do arquivo.`);
  const arq = path.join(dirEnvio(tok), 'dados');
  const fd = fs.openSync(arq, 'r'), ini = Buffer.alloc(5); fs.readSync(fd, ini, 0, 5, 0); fs.closeSync(fd);
  if (m.tipo === 'application/pdf' && ini.toString() !== '%PDF-') { fs.rmSync(dirEnvio(tok), { recursive: true, force: true }); return erro(res, 400, 'O arquivo não parece um PDF.'); }
  if (!motoresOMR().length) return semLeitura(res, u, 'POST /api/envios/fim');
  const pre = preImportacao(u, req, m.tipo);
  if (pre.erro) return erro(res, pre.erro[0], pre.erro[1]);
  const r = criarImportacao(u, ip, { nome: m.nome, tipo: m.tipo, tamanho: m.tamanho, ...pre, gravar: dest => { fs.renameSync(arq, dest); fs.chmodSync(dest, 0o600); } });
  fs.rmSync(dirEnvio(tok), { recursive: true, force: true });
  json(res, 202, r);
});
// envios abandonados há mais de um dia são apagados
setInterval(() => {
  try { for (const d of fs.readdirSync(path.join(DATA_DIR, 'uploads'))) if (d.startsWith('envio-')) { const m = metaEnvio(d.slice(6)); if (!m || Date.now() - m.criado > 864e5) fs.rmSync(path.join(DATA_DIR, 'uploads', d), { recursive: true, force: true }); } } catch (e) { /* tenta de novo depois */ }
}, 3600e3).unref();
// passo a passo da importação: eventos depois de "desde" (id); detalhe técnico só para o administrador
rota('GET', '/api/importacoes/:id/eventos', (req, res, { u, p, url }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const imp = importacaoVisivel(u, p.id);
  if (!imp) return erro(res, 404, 'Importação não encontrada.');
  const adm = exige(u, 'admin'), desde = Math.max(0, +url.searchParams.get('desde') || 0);
  const ids = imp.projeto ? db.prepare('SELECT id FROM importacoes WHERE projeto=?').all(imp.projeto).map(x => x.id) : [imp.id];
  const evs = db.prepare(`SELECT e.id, e.importacao_id, e.quando, e.nivel, e.etapa, e.texto, e.detalhe, e.tecnico, i.arquivo FROM importacao_eventos e JOIN importacoes i ON i.id=e.importacao_id WHERE e.importacao_id IN (${ids.map(() => '?').join(',')}) AND e.id>? ORDER BY e.id LIMIT 1000`).all(...ids, desde);
  json(res, 200, { eventos: evs.map(e => ({ id: e.id, quando: e.quando, nivel: e.nivel, etapa: e.etapa, texto: ids.length > 1 ? `${e.arquivo}: ${e.texto}` : e.texto, detalhe: e.detalhe, ...(adm && e.tecnico ? { tecnico: e.tecnico } : {}) })), status: imp.status });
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
  const out = {}; for (const k of IMP_CAMPOS.split(',')) out[k] = imp[k];
  if (imp.projeto) {
    // projeto: o estado é o do conjunto (lendo até todas as partes terminarem; as músicas ficam na primeira parte lida)
    const sib = db.prepare('SELECT id,arquivo,status,erro,aviso,progresso,resultado FROM importacoes WHERE projeto=? ORDER BY projeto_ordem, id').all(imp.projeto);
    const ids = sib.map(x => x.id);
    const musicas = db.prepare(`SELECT id,titulo,paginas,revisar FROM partituras WHERE importacao_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids);
    const fim = sib.every(x => ['concluida', 'erro'].includes(x.status));
    const lidas = sib.filter(x => x.resultado || x.status === 'concluida').length;
    Object.assign(out, {
      status: !fim ? (sib.some(x => x.status === 'lendo') ? 'lendo' : 'na_fila') : musicas.length ? 'concluida' : 'erro',
      erro: fim && !musicas.length ? sib.find(x => x.erro)?.erro || null : null,
      aviso: [...new Set(sib.map(x => x.aviso).concat(sib.filter(x => x.status === 'erro' && musicas.length).map(x => `${x.arquivo}: ${x.erro}`)).filter(Boolean))].join(' ') || null,
      progresso: fim ? null : `${lidas}/${sib.length}`, musicas: musicas.length, projeto: { partes: sib.map(x => ({ id: x.id, arquivo: x.arquivo, status: x.status })) }
    });
    return json(res, 200, { ...out, posicao_na_fila: 0, partituras: musicas });
  }
  const musicas = db.prepare('SELECT id,titulo,paginas,revisar FROM partituras WHERE importacao_id=? ORDER BY id').all(imp.id);
  json(res, 200, { ...out, posicao_na_fila: imp.status === 'na_fila' ? fila.indexOf(imp.id) + 1 : 0, partituras: musicas });
});
rota('GET', '/api/importacoes/:id/arquivo', (req, res, { u, p }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const imp = importacaoVisivel(u, p.id);
  if (!imp || !fs.existsSync(arquivoDe(imp))) return erro(res, 404, 'Arquivo original não encontrado.');
  enviar(res, 200, fs.readFileSync(arquivoDe(imp)), imp.tipo, { 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(imp.arquivo)}` });
});
// ler de novo o arquivo guardado (sem reenviar); as músicas atuais só são trocadas quando a nova leitura termina bem
rota('POST', '/api/importacoes/:id/reler', (req, res, { u, p, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const imp = db.prepare('SELECT * FROM importacoes WHERE id=?').get(+p.id);
  if (!imp || (imp.dono_id !== u.id && !exige(u, 'admin'))) return erro(res, 404, 'Importação não encontrada.');
  if (['na_fila', 'lendo'].includes(imp.status)) return erro(res, 409, 'A leitura ainda está em andamento.');
  if (!fs.existsSync(arquivoDe(imp))) return erro(res, 410, 'O arquivo original não está mais no servidor: anexe o PDF de novo.');
  if (!motoresOMR().length) return semLeitura(res, u, 'POST /api/importacoes/reler');
  if (!temCredito(u)) return erro(res, 402, SEM_CREDITO);
  if (!limitar('ia:' + u.id, AI_PER_HOUR, 3600e3)) return erro(res, 429, `Limite de ${AI_PER_HOUR} leituras por hora atingido.`);
  // projeto: relê todas as partes (as músicas juntam melodia e harmonia)
  const todas = imp.projeto ? db.prepare('SELECT id,status FROM importacoes WHERE projeto=?').all(imp.projeto) : [imp];
  if (todas.some(x => ['na_fila', 'lendo'].includes(x.status))) return erro(res, 409, 'A leitura ainda está em andamento.');
  for (const x of todas) {
    db.prepare('DELETE FROM importacao_eventos WHERE importacao_id=?').run(x.id);
    evento(x.id, { etapa: 'fila', texto: 'Ler de novo: o arquivo inteiro será lido outra vez; as músicas atuais são substituídas quando a nova leitura terminar.' });
    db.prepare("UPDATE importacoes SET status='na_fila', erro=NULL, aviso=NULL, progresso=NULL, parcial=NULL, resultado=NULL, cobrado=0, concluido_em=NULL, gravadas=NULL, pausas=0, retomar_em=NULL WHERE id=?").run(x.id);
    enfileirar(x.id);
  }
  auditar(u.id, 'importacao_relida', todas.map(x => x.id).join(','), ip);
  json(res, 202, { id: imp.id, status: 'na_fila' });
});
// continuar uma leitura que parou (erro no meio ou pausa): retoma do ponto salvo, sem reler o que já entrou
rota('POST', '/api/importacoes/:id/continuar', (req, res, { u, p, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const imp = db.prepare('SELECT * FROM importacoes WHERE id=?').get(+p.id);
  if (!imp || (imp.dono_id !== u.id && !exige(u, 'admin'))) return erro(res, 404, 'Importação não encontrada.');
  if (!['erro', 'pausada'].includes(imp.status)) return erro(res, 409, imp.status === 'concluida' ? 'Esta leitura já terminou.' : 'A leitura ainda está em andamento.');
  if (!fs.existsSync(arquivoDe(imp))) return erro(res, 410, 'O arquivo original não está mais no servidor: anexe o PDF de novo.');
  if (!motoresOMR().length) return semLeitura(res, u, 'POST /api/importacoes/continuar');
  if (!temCredito(u)) return erro(res, 402, SEM_CREDITO);
  db.prepare("UPDATE importacoes SET status='na_fila', erro=NULL, retomar_em=NULL, concluido_em=NULL WHERE id=?").run(imp.id);
  evento(imp.id, { etapa: 'fila', texto: imp.parcial ? 'Continuar: a leitura retoma de onde parou; o que já foi lido não é lido de novo.' : 'Continuar: a leitura recomeça (não havia ponto salvo).' });
  auditar(u.id, 'importacao_continuada', String(imp.id), ip);
  enfileirar(imp.id);
  json(res, 202, { id: imp.id, status: 'na_fila' });
});
rota('DELETE', '/api/importacoes/:id/partituras', (req, res, { u, p, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const imp = db.prepare('SELECT * FROM importacoes WHERE id=?').get(+p.id);
  if (!imp || (imp.dono_id !== u.id && !exige(u, 'admin'))) return erro(res, 404, 'Importação não encontrada.');
  if (imp.status === 'lendo') return erro(res, 409, 'A leitura ainda está em andamento.');
  const daqui = imp.projeto ? db.prepare('SELECT id FROM importacoes WHERE projeto=?').all(imp.projeto).map(x => x.id) : [imp.id];
  const ids = daqui.flatMap(x => db.prepare('SELECT id FROM partituras WHERE importacao_id=?').all(x));
  for (const pt of ids) db.prepare('DELETE FROM playlist_itens WHERE item=?').run(String(pt.id));
  for (const x of daqui) { db.prepare('DELETE FROM partituras WHERE importacao_id=?').run(x); db.prepare('UPDATE importacoes SET musicas=0 WHERE id=?').run(x); }
  auditar(u.id, 'importacao_musicas_excluidas', `${imp.id}: ${ids.length}`, ip);
  json(res, 200, { ok: true, excluidas: ids.length });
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
  debitar(u.id, 'pratica', 1, limpa(b.titulo, 60));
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
  const login = limpa(b.login ?? b.email, 254).toLowerCase();
  const al = login && db.prepare('SELECT id FROM usuarios WHERE (email=? OR lower(usuario)=?) AND ativo=1').get(login, login);
  if (!al) return erro(res, 404, 'Nenhum aluno com este e-mail ou usuário. Peça que ele crie a conta (ou que um administrador a crie).');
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
// Hierarquia: ninguém gere a si mesmo nem o root pela API (root: npm run reset-root); admin gere aluno e professor; root gere também admin.
function alvoGerivel(u, id, res) {
  const alvo = db.prepare('SELECT * FROM usuarios WHERE id=?').get(+id);
  if (!alvo) { erro(res, 404, 'Usuário não encontrado.'); return null; }
  if (alvo.id === u.id) { erro(res, 403, 'Use a seção Conta para alterar a sua própria conta.'); return null; }
  if (alvo.papel === 'root' || (alvo.papel === 'admin' && u.papel !== 'root')) { erro(res, 403, 'Sem permissão para alterar este usuário.'); return null; }
  return alvo;
}
// valida nome, e-mail e usuário (login sem e-mail, útil para crianças) contra duplicidade
function dadosDeConta(b, atual) {
  const out = {};
  if (b.nome != null) { out.nome = limpa(b.nome, 80); if (out.nome.length < 2) return { erro: 'Informe o nome.' }; }
  if (b.email != null) {
    out.email = limpa(b.email, 254).toLowerCase() || null;
    if (out.email && !EMAIL_RE.test(out.email)) return { erro: 'E-mail inválido.' };
    if (out.email && db.prepare('SELECT 1 FROM usuarios WHERE email=? AND id<>?').get(out.email, atual?.id ?? 0)) return { erro: 'Já existe uma conta com este e-mail.', status: 409 };
  }
  if (b.usuario != null) {
    out.usuario = limpa(b.usuario, 32).toLowerCase() || null;
    if (out.usuario && (!USUARIO_RE.test(out.usuario) || out.usuario === 'root')) return { erro: 'Usuário deve ter 3 a 32 letras minúsculas, números, ponto, hífen ou sublinhado.' };
    if (out.usuario && db.prepare('SELECT 1 FROM usuarios WHERE lower(usuario)=? AND id<>?').get(out.usuario, atual?.id ?? 0)) return { erro: 'Este nome de usuário já está em uso.', status: 409 };
  }
  const email = 'email' in out ? out.email : atual?.email, usuario = 'usuario' in out ? out.usuario : atual?.usuario;
  if (!email && !usuario) return { erro: 'Informe um e-mail ou um nome de usuário para o login.' };
  return { out };
}
const ADM_CAMPOS = 'id,usuario,email,nome,papel,ativo,trocar_senha,criado_em,ultimo_login,senha_trocada_em,bloqueado_ate,criado_por,creditos,creditos_usados,promocional,renovacoes,codigo_teste';
const resumoAdm = x => {
  const { senha, bloqueado_ate, ...r } = x;
  return { ...r, ativo: !!x.ativo, trocar_senha: !!x.trocar_senha, pendente: pendente(x), bloqueado: bloqueado(x), bloqueado_ate: bloqueado(x) ? bloqueado_ate : null };
};
rota('GET', '/api/admin/usuarios', (req, res, { u, url }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const q = limpa(url.searchParams.get('q'), 80).toLowerCase(), papel = url.searchParams.get('papel'), sit = url.searchParams.get('situacao');
  const where = [], args = [];
  if (q) { where.push("(lower(nome) LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR lower(COALESCE(usuario,'')) LIKE ? ESCAPE '\\')"); const l = '%' + q.replace(/[\\%_]/g, '\\$&') + '%'; args.push(l, l, l); }
  if (PODE[papel]) { where.push('papel=?'); args.push(papel); }
  if (sit === 'ativo') where.push('ativo=1'); else if (sit === 'inativo') where.push('ativo=0');
  else if (sit === 'bloqueado') { where.push('bloqueado_ate>?'); args.push(agora()); } else if (sit === 'pendente') where.push("senha NOT LIKE 'scrypt$%'");
  const lista = db.prepare(`SELECT ${ADM_CAMPOS}, senha, (SELECT COUNT(*) FROM sessoes s WHERE s.usuario_id=usuarios.id AND s.expira>?) AS sessoes FROM usuarios ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id LIMIT 2000`).all(agora(), ...args);
  json(res, 200, { usuarios: lista.map(resumoAdm) });
});
rota('POST', '/api/admin/usuarios', async (req, res, { u, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  if (!limitar('criar:' + u.id, 200, 3600e3)) return erro(res, 429, 'Muitas contas criadas nesta hora.');
  const b = await lerJSON(req);
  const papel = b.papel || 'aluno';
  if (!['aluno', 'professor', 'admin'].includes(papel)) return erro(res, 400, 'Papel inválido.');
  if (papel === 'admin' && u.papel !== 'root') return erro(res, 403, 'Só o root cria administradores.');
  const d = dadosDeConta({ nome: b.nome ?? '', email: b.email ?? '', usuario: b.usuario ?? '' }, null);
  if (d.erro) return erro(res, d.status || 400, d.erro);
  // sem senha utilizável até a pessoa abrir o convite, definir a própria senha e aceitar a política de privacidade
  const r = db.prepare("INSERT INTO usuarios(usuario,email,nome,senha,papel,criado_em,criado_por) VALUES(?,?,?,'!pendente',?,?,?)").run(d.out.usuario, d.out.email, d.out.nome, papel, agora(), u.id);
  const id = Number(r.lastInsertRowid);
  const link = emitirLink(id, 'convite', u.id);
  auditar(u.id, 'usuario_criado', `${id} (${papel})`, ip);
  json(res, 201, { usuario: resumoAdm({ ...db.prepare(`SELECT ${ADM_CAMPOS}, senha FROM usuarios WHERE id=?`).get(id), sessoes: 0 }), link });
});
rota('GET', '/api/admin/usuarios/:id', (req, res, { u, p }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const x = db.prepare(`SELECT ${ADM_CAMPOS}, senha, consentimento_em, consentimento_versao FROM usuarios WHERE id=?`).get(+p.id);
  if (!x) return erro(res, 404, 'Usuário não encontrado.');
  json(res, 200, {
    usuario: resumoAdm({ ...x, sessoes: sessoesDe(x.id, null).length }),
    sessoes: sessoesDe(x.id, u.sessao_hash).map(({ atual, ...s }) => s),
    links: db.prepare('SELECT tipo,expira,criado_em FROM credenciais_temp WHERE usuario_id=? AND usado_em IS NULL AND expira>? ORDER BY id DESC').all(x.id, agora()),
    turmas: db.prepare('SELECT t.id,t.nome FROM turma_alunos ta JOIN turmas t ON t.id=ta.turma_id WHERE ta.aluno_id=? UNION SELECT id,nome FROM turmas WHERE professor_id=?').all(x.id, x.id),
    eventos: db.prepare('SELECT quando,acao,detalhe,ip FROM auditoria WHERE usuario_id=? ORDER BY id DESC LIMIT 30').all(x.id)
  });
});
rota('PATCH', '/api/admin/usuarios/:id', async (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const alvo = alvoGerivel(u, p.id, res); if (!alvo) return;
  const b = await lerJSON(req);
  if (b.papel != null && !['aluno', 'professor', 'admin'].includes(b.papel)) return erro(res, 400, 'Papel inválido.');
  if (b.papel === 'admin' && u.papel !== 'root') return erro(res, 403, 'Só o root cria administradores.');
  const d = dadosDeConta({ nome: b.nome, email: b.email, usuario: b.usuario }, alvo);
  if (d.erro) return erro(res, d.status || 400, d.erro);
  const mudou = Object.entries(d.out).filter(([k, v]) => v !== alvo[k]);
  if (mudou.length) {
    db.prepare(`UPDATE usuarios SET ${mudou.map(([k]) => k + '=?').join(', ')} WHERE id=?`).run(...mudou.map(([, v]) => v), alvo.id);
    auditar(u.id, 'usuario_editado', `${alvo.id}: ${mudou.map(([k]) => k).join(', ')}`, ip);
  }
  if (b.papel != null && b.papel !== alvo.papel) {
    db.prepare('UPDATE usuarios SET papel=? WHERE id=?').run(b.papel, alvo.id);
    auditar(u.id, 'papel_alterado', `${alvo.id}: ${alvo.papel} -> ${b.papel}`, ip);
  }
  if (b.ativo != null && !!b.ativo !== !!alvo.ativo) { db.prepare('UPDATE usuarios SET ativo=? WHERE id=?').run(b.ativo ? 1 : 0, alvo.id); if (!b.ativo) encerrarSessoes(alvo.id); auditar(u.id, b.ativo ? 'usuario_ativado' : 'usuario_desativado', String(alvo.id), ip); }
  // créditos tm3d: recarga/ajuste (positivo ou negativo) e conta promocional (renova 100 quando acaba)
  const ajuste = Number(b.creditos_ajuste);
  if (b.creditos_ajuste != null && Number.isFinite(ajuste) && ajuste !== 0 && Math.abs(ajuste) <= 100000) {
    db.prepare('UPDATE usuarios SET creditos=creditos+? WHERE id=?').run(r3(ajuste), alvo.id);
    auditar(u.id, 'creditos_ajustados', `${alvo.id}: ${ajuste > 0 ? '+' : ''}${r3(ajuste)} tm3d`, ip);
    notificar(alvo.id, 'creditos', ajuste > 0 ? `Recarga de ${r3(ajuste)} tm3d.` : `Ajuste de ${r3(ajuste)} tm3d no seu saldo.`);
  }
  if (b.promocional != null && !!b.promocional !== !!alvo.promocional) { db.prepare('UPDATE usuarios SET promocional=? WHERE id=?').run(b.promocional ? 1 : 0, alvo.id); auditar(u.id, 'promocional_alterado', `${alvo.id}: ${b.promocional ? 'sim' : 'não'}`, ip); }
  if (b.trocar_senha != null && !!b.trocar_senha !== !!alvo.trocar_senha) { db.prepare('UPDATE usuarios SET trocar_senha=? WHERE id=?').run(b.trocar_senha ? 1 : 0, alvo.id); auditar(u.id, 'troca_de_senha_exigida', `${alvo.id}: ${b.trocar_senha ? 'sim' : 'não'}`, ip); }
  json(res, 200, { ok: true, usuario: resumoAdm({ ...db.prepare(`SELECT ${ADM_CAMPOS}, senha FROM usuarios WHERE id=?`).get(alvo.id), sessoes: sessoesDe(alvo.id, null).length }) });
});
// gera um link de uso único para a pessoa definir uma senha nova (o administrador nunca vê nem escolhe a senha)
rota('POST', '/api/admin/usuarios/:id/link', async (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const alvo = alvoGerivel(u, p.id, res); if (!alvo) return;
  if (!alvo.ativo) return erro(res, 400, 'Ative a conta antes de gerar o link.');
  const b = await lerJSON(req);
  const tipo = pendente(alvo) ? 'convite' : 'redefinicao';
  const link = emitirLink(alvo.id, tipo, u.id);
  const encerradas = tipo === 'redefinicao' && b.encerrar_sessoes !== false ? encerrarSessoes(alvo.id) : 0;
  auditar(u.id, 'link_senha_gerado', `${alvo.id}: ${tipo === 'convite' ? 'convite' : 'redefinição'}${encerradas ? `, sessões encerradas: ${encerradas}` : ''}`, ip);
  json(res, 201, { link, sessoes_encerradas: encerradas });
});
rota('DELETE', '/api/admin/usuarios/:id/link', (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const alvo = alvoGerivel(u, p.id, res); if (!alvo) return;
  const n = Number(db.prepare('DELETE FROM credenciais_temp WHERE usuario_id=? AND usado_em IS NULL').run(alvo.id).changes);
  if (n) auditar(u.id, 'link_senha_revogado', String(alvo.id), ip);
  json(res, 200, { ok: true, revogados: n });
});
rota('DELETE', '/api/admin/usuarios/:id/sessoes', (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const alvo = alvoGerivel(u, p.id, res); if (!alvo) return;
  const n = encerrarSessoes(alvo.id);
  auditar(u.id, 'sessoes_encerradas', `${alvo.id}: ${n}`, ip);
  json(res, 200, { ok: true, encerradas: n });
});
rota('POST', '/api/admin/usuarios/:id/desbloquear', (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const alvo = alvoGerivel(u, p.id, res); if (!alvo) return;
  db.prepare('UPDATE usuarios SET falhas_login=0, bloqueado_ate=NULL WHERE id=?').run(alvo.id);
  auditar(u.id, 'conta_desbloqueada', String(alvo.id), ip);
  json(res, 200, { ok: true });
});
// exclusão definitiva pelo administrador (pedido do titular por outro canal, LGPD art. 18, VI); exige a senha de quem exclui
rota('POST', '/api/admin/usuarios/:id/excluir', async (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const alvo = alvoGerivel(u, p.id, res); if (!alvo) return;
  const b = await lerJSON(req);
  if (!conferirSenha(String(b.senha || ''), u.senha)) return erro(res, 400, 'Sua senha está incorreta.');
  excluirConta(alvo.id);
  auditar(u.id, 'usuario_excluido', `id ${alvo.id} (${alvo.papel})`, ip);
  json(res, 200, { ok: true });
});
rota('GET', '/api/admin/auditoria', (req, res, { u, url }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const where = [], args = [];
  const uid = url.searchParams.get('usuario_id'), acao = url.searchParams.get('acao');
  if (uid && /^\d+$/.test(uid)) { where.push('a.usuario_id=?'); args.push(+uid); }
  if (acao && /^[a-z_]{2,40}$/.test(acao)) { where.push('a.acao=?'); args.push(acao); }
  const lim = Math.min(1000, Math.max(1, +(url.searchParams.get('limite') || 300)));
  json(res, 200, { registros: db.prepare(`SELECT a.*, u.nome AS usuario_nome FROM auditoria a LEFT JOIN usuarios u ON u.id=a.usuario_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${lim}`).all(...args) });
});

// log de erros (administração): o código que o usuário recebe (E00042) leva ao detalhe
rota('GET', '/api/admin/erros', (req, res, { u, url }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const id = idDoCodigo(url.searchParams.get('codigo'));
  const pend = url.searchParams.get('pendentes') === '1';
  const where = [], args = [];
  if (id) { where.push('e.id=?'); args.push(+id); }
  if (pend) where.push('e.resolvido_em IS NULL');
  const lista = db.prepare(`SELECT e.*, u.nome AS usuario_nome FROM erros e LEFT JOIN usuarios u ON u.id=e.usuario_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.id DESC LIMIT 300`).all(...args);
  json(res, 200, { erros: lista.map(e => ({ ...e, codigo: codigoErro(e.id) })), pendentes: db.prepare('SELECT COUNT(*) n FROM erros WHERE resolvido_em IS NULL').get().n });
});
rota('POST', '/api/admin/erros/:id/resolver', (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const id = idDoCodigo(p.id);
  if (!id || !db.prepare('UPDATE erros SET resolvido_em=?, resolvido_por=? WHERE id=?').run(agora(), u.id, +id).changes) return erro(res, 404, 'Erro não encontrado.');
  auditar(u.id, 'erro_resolvido', codigoErro(+id), ip);
  json(res, 200, { ok: true });
});
// créditos: consumo de todos (administração) e códigos de teste (cadastro promocional)
rota('GET', '/api/admin/creditos', (req, res, { u }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  json(res, 200, {
    custos: Object.entries(CUSTOS).map(([k, v]) => ({ recurso: k, nome: RECURSOS[k] || k, custo: v })),
    por_recurso: db.prepare('SELECT recurso, COUNT(*) vezes, ROUND(SUM(quantidade),3) quantidade, ROUND(SUM(custo),3) custo FROM consumo GROUP BY recurso ORDER BY custo DESC').all().map(r => ({ ...r, nome: RECURSOS[r.recurso] || r.recurso })),
    usuarios: db.prepare('SELECT id,nome,papel,creditos,creditos_usados,promocional,renovacoes FROM usuarios ORDER BY creditos_usados DESC LIMIT 200').all()
  });
});
rota('GET', '/api/admin/codigos', (req, res, { u }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  json(res, 200, { codigos: db.prepare('SELECT * FROM codigos_teste ORDER BY criado_em DESC').all(), do_ambiente: String(env('TM3D_CODIGOS') || '').split(',').filter(x => x.trim()).length });
});
rota('POST', '/api/admin/codigos', async (req, res, { u, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  const b = await lerJSON(req);
  const cod = (limpa(b.codigo, 40) || 'TESTE-' + crypto.randomBytes(4).toString('hex')).toUpperCase();
  if (!/^[A-Z0-9_-]{4,40}$/.test(cod)) return erro(res, 400, 'Código: 4 a 40 letras, números, hífen ou sublinhado.');
  if (db.prepare('SELECT 1 FROM codigos_teste WHERE codigo=?').get(cod)) return erro(res, 409, 'Este código já existe.');
  const max = b.max_usos ? Math.max(1, Math.min(100000, +b.max_usos | 0)) : null;
  db.prepare('INSERT INTO codigos_teste(codigo,criado_por,criado_em,max_usos) VALUES(?,?,?,?)').run(cod, u.id, agora(), max);
  auditar(u.id, 'codigo_teste_criado', cod, ip);
  json(res, 201, { codigo: cod, max_usos: max });
});
rota('DELETE', '/api/admin/codigos/:cod', (req, res, { u, p, ip }) => {
  if (!exige(u, 'admin')) return erro(res, 403, 'Só administradores.');
  if (!db.prepare('UPDATE codigos_teste SET ativo=0 WHERE codigo=?').run(String(p.cod).toUpperCase()).changes) return erro(res, 404, 'Código não encontrado.');
  auditar(u.id, 'codigo_teste_desativado', String(p.cod).toUpperCase(), ip);
  json(res, 200, { ok: true });
});

// minhas notificações (erros só com o código, créditos, estrelas)
rota('GET', '/api/eu/notificacoes', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  json(res, 200, { notificacoes: db.prepare('SELECT id,quando,tipo,texto,codigo,lida_em FROM notificacoes WHERE usuario_id=? ORDER BY id DESC LIMIT 50').all(u.id), nao_lidas: db.prepare('SELECT COUNT(*) n FROM notificacoes WHERE usuario_id=? AND lida_em IS NULL').get(u.id).n });
});
rota('POST', '/api/eu/notificacoes/lidas', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  db.prepare('UPDATE notificacoes SET lida_em=? WHERE usuario_id=? AND lida_em IS NULL').run(agora(), u.id);
  json(res, 200, { ok: true });
});
// meus créditos: saldo, uso, média e o que cada recurso custa
rota('GET', '/api/eu/creditos', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const x = db.prepare('SELECT creditos, creditos_usados, promocional, renovacoes, criado_em FROM usuarios WHERE id=?').get(u.id);
  const usos = db.prepare('SELECT COUNT(*) n FROM consumo WHERE usuario_id=?').get(u.id).n;
  const dias = Math.max(1, (Date.now() - Date.parse(x.criado_em)) / 864e5);
  json(res, 200, {
    saldo: r3(x.creditos), usados: r3(x.creditos_usados), inicial: CREDITO_INICIAL, promocional: !!x.promocional, renovacoes: x.renovacoes, estrelas: Math.floor(x.creditos_usados / 100), ilimitado: exige(u, 'admin'),
    media_diaria: r3(x.creditos_usados / dias), media_por_uso: usos ? r3(x.creditos_usados / usos) : 0, usos,
    por_recurso: db.prepare('SELECT recurso, COUNT(*) vezes, ROUND(SUM(quantidade),3) quantidade, ROUND(SUM(custo),3) custo FROM consumo WHERE usuario_id=? GROUP BY recurso ORDER BY custo DESC').all(u.id).map(r => ({ ...r, nome: RECURSOS[r.recurso] || r.recurso })),
    custos: Object.entries(CUSTOS).map(([k, v]) => ({ recurso: k, nome: RECURSOS[k] || k, custo: v })),
    ultimos: db.prepare('SELECT quando, recurso, quantidade, custo, detalhe FROM consumo WHERE usuario_id=? ORDER BY id DESC LIMIT 20').all(u.id).map(r => ({ ...r, nome: RECURSOS[r.recurso] || r.recurso }))
  });
});

// minha conta: perfil (correção de dados, LGPD art. 18, III) e sessões ativas
rota('PATCH', '/api/eu/perfil', async (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const b = await lerJSON(req);
  const email = b.email != null ? limpa(b.email, 254).toLowerCase() : undefined;
  if (email !== undefined && email !== (u.email || '') && !conferirSenha(String(b.senha || ''), u.senha)) return erro(res, 400, 'Confirme a sua senha para trocar o e-mail.');
  const d = dadosDeConta({ nome: b.nome, email }, u);
  if (d.erro) return erro(res, d.status || 400, d.erro);
  const mudou = Object.entries(d.out).filter(([k, v]) => v !== u[k]);
  if (mudou.length) {
    db.prepare(`UPDATE usuarios SET ${mudou.map(([k]) => k + '=?').join(', ')} WHERE id=?`).run(...mudou.map(([, v]) => v), u.id);
    auditar(u.id, 'perfil_editado', mudou.map(([k]) => k).join(', '), ip);
  }
  json(res, 200, { usuario: publico(db.prepare('SELECT * FROM usuarios WHERE id=?').get(u.id)) });
});
rota('GET', '/api/eu/sessoes', (req, res, { u }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  json(res, 200, { sessoes: sessoesDe(u.id, u.sessao_hash) });
});
rota('DELETE', '/api/eu/sessoes/:id', (req, res, { u, p, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  if (!/^[0-9a-f]{16}$/.test(p.id)) return erro(res, 404, 'Sessão não encontrada.');
  const s = db.prepare("SELECT token_hash FROM sessoes WHERE usuario_id=? AND substr(token_hash,1,16)=?").get(u.id, p.id);
  if (!s) return erro(res, 404, 'Sessão não encontrada.');
  db.prepare('DELETE FROM sessoes WHERE token_hash=?').run(s.token_hash);
  auditar(u.id, 'sessao_encerrada', null, ip);
  const atual = s.token_hash === u.sessao_hash;
  json(res, 200, { ok: true, atual }, atual ? { 'Set-Cookie': cookieSessao('', 0) } : undefined);
});
rota('POST', '/api/eu/sessoes/encerrar-outras', (req, res, { u, ip }) => {
  if (!u) return erro(res, 401, 'Entre primeiro.');
  const n = encerrarSessoes(u.id, u.sessao_hash);
  auditar(u.id, 'sessoes_encerradas', `outras: ${n}`, ip);
  json(res, 200, { ok: true, encerradas: n });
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
  excluirConta(u.id);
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
  // troca de senha obrigatória (senha inicial do root, ou exigida pelo administrador): só conta, sessão e LGPD até trocar
  if (u && u.trocar_senha && p.startsWith('/api/') && !/^\/api\/(sessao|auth\/|eu\/|omr\/status$)/.test(p)) return json(res, 403, { erro: 'Troque a sua senha antes de continuar (seção Conta).', trocar_senha: true });
  for (const r of rotas) {
    if (r.metodo !== metodo) continue;
    const m = r.re.exec(p);
    if (!m) continue;
    try { return await r.fn(req, res, { u, ip, p: m.groups || {}, url }); } catch (e) {
      if (e.status) { if (!res.headersSent) erro(res, e.status, e.message); return; }
      const codigo = registrarErro({ uid: u?.id, rota: `${metodo} ${p}`, mensagem: e.message || 'erro interno', detalhe: e.stack });
      if (!res.headersSent) erro(res, 500, msgErro(codigo));
      return;
    }
  }
  if (p.startsWith('/api/')) return erro(res, 404, 'Rota não encontrada.');
  if (metodo !== 'GET' && metodo !== 'HEAD') return erro(res, 405, 'Método não permitido.');
  estatico(req, res, p);
});
// retoma leituras interrompidas por reinício (o arquivo original fica guardado)
musica.then(() => {
  for (const r of db.prepare("SELECT id FROM importacoes WHERE status IN ('na_fila','lendo') ORDER BY id").all()) { db.prepare("UPDATE importacoes SET status='na_fila' WHERE id=?").run(r.id); enfileirar(r.id); }
  for (const r of db.prepare("SELECT id, retomar_em FROM importacoes WHERE status='pausada'").all()) agendarRetomada(r.id, (Date.parse(r.retomar_em) || 0) - Date.now());
});
// limpeza: sessões vencidas e links vencidos ou usados há mais de 30 dias
const limpar = () => { db.prepare('DELETE FROM sessoes WHERE expira < ?').run(agora()); db.prepare('DELETE FROM credenciais_temp WHERE expira < ? OR usado_em < ?').run(new Date(Date.now() - 30 * 864e5).toISOString(), new Date(Date.now() - 30 * 864e5).toISOString()); };
limpar(); setInterval(limpar, 3600e3).unref();
server.listen(PORT, HOST, () => console.log(`[tocata] v${PKG.version} em http://${HOST}:${PORT}${BASE || ''}/ (${env('AMBIENTE') || 'local'})`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
