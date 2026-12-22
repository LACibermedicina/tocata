// Tocata — testes dos provedores de leitura por IA (lib/omr.js) contra um servidor simulado
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const PORTA = +(process.env.MOCK_OMR_PORT || 3995), B = `http://127.0.0.1:${PORTA}`;
const reqs = [], lotes = [], grupos = [];
const cota = { minuto: 0, dia: true };
const NOTAS = '@title Escala\n@meter 4/4\nC4 D4 E4 F4 | G4 A4 B4 C5';
const srv = http.createServer((rq, rs) => {
  let b = ''; rq.on('data', c => (b += c)); rq.on('end', () => {
    const j = b ? JSON.parse(b) : {}; reqs.push({ url: rq.url, h: rq.headers, j });
    const env = (s, o) => { rs.writeHead(s, { 'content-type': 'application/json' }); rs.end(JSON.stringify(o)); };
    // Gemini: modelo "sobrecarregado" dá 503; "ruim" dá 401; "longo" corta na 1ª rodada
    let m = rq.url.match(/^\/gemini\/models\/([^:]+):generateContent$/);
    // hinário em lotes: responde conforme o trecho de páginas pedido na instrução
    // hinário com marcadores de página: capa, cabeçalho repetido, continuação entre lotes e uma página esquecida
    // hinário real: página do canto e página do piano com o mesmo número, ambas desde o compasso 1; depois o 002
    // estrutura já dada pelo texto do PDF: devolve canto e piano conforme o papel informado de cada página
    // várias chaves: a "esgotada" está sem cota do dia; a "recusada" é inválida; as outras respondem
    if (m && m[1] === 'chaves') {
      const k = rq.headers['x-goog-api-key'];
      if (k === 'AQ.esgotada') return env(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } });
      if (k === 'AQ.recusada') return env(400 + 3, { error: { code: 403, message: 'API key not valid' } });
      return env(200, { candidates: [{ content: { parts: [{ text: `@title Lida com ${k}\n@part M\nC4 D4 E4 F4` }] }, finishReason: 'STOP' }] });
    }
    if (m && m[1] === 'grupos') {
      const txt = j.contents[0].parts.at(-1).text;
      const titulo = (txt.match(/"@title ([^"]+)"/) || [])[1];
      const pags = [...txt.matchAll(/Página (\d+) do arquivo: (?:partitura de (CANTO|PIANO)|parte de UM INSTRUMENTO[^\n]*?"@part ([^"]+)"(?:[^\n]*?"@clef (\w))?)/g)].map(x => [+x[1], x[2] || 'INSTR:' + x[3], x[4]]);
      grupos.push({ titulo, pags: pags.map(p => p.slice(0, 2).join(':')), juntas: /soam JUNTAS/.test(txt) });
      const out = pags.filter(([n]) => !(titulo === '002' && n === 6 && pags.length > 1)).map(([n, tp, cl]) => tp.startsWith('INSTR:') ? `@pagina ${n}\n@compasso 1\n@part ${tp.slice(6)}\n@clef ${cl || 'G'}\nE4 E4 E4 E4 | E4:w` : tp === 'CANTO'
        ? `@pagina ${n}\n@compasso 1\n@title qualquer coisa\n@time 4/4\n@key 0\n@tempo 99\n@part Canto\n@clef G\nC4 D4 E4 F4 | G4:w`
        : `@pagina ${n}\n@compasso 1\n@title ${titulo}\n@part Mão direita\n@clef G\nC4+E4 D4+F4 E4+G4 F4+A4 | G4+B4:w\n@part Mão esquerda\n@clef F\nC3:h G2:h | C3:w`);
      return env(200, { candidates: [{ content: { parts: [{ text: out.join('\n') }] }, finishReason: 'STOP' }] });
    }
    if (m && m[1] === 'hinario') {
      const txt = j.contents[0].parts.at(-1).text;
      const ini = +(txt.match(/a 1ª página do trecho é a página (\d+)/) || [])[1];
      const fim = +((txt.match(/as páginas \d+ a (\d+)/) || [])[1] || ini);
      const P = {
        1: '@compasso 1\n@title 001\n@tempo 120\n@time 4/4\n@key 0\n@part Canto\n@clef G\nC4 D4 E4 F4 | G4:w',
        2: '@compasso 1\n@title 001\n@part Mão direita\n@clef G\nC4+E4 D4+F4 E4+G4 F4+A4 | G4+B4:w\n@part Mão esquerda\n@clef F\nC3:h G2:h | C3:w',
        3: '@compasso 1\n@title 002\n@tempo 130\n@time 4/4\n@key 3\n@part Canto\n@clef G\nA4 A4 A4 A4 | E5:w',
        4: '@compasso 1\n@title 002\n@part Mão direita\n@clef G\nA4+C#5 A4+C#5 A4+C#5 A4+C#5 | E4+A4+E5:w\n@part Mão esquerda\n@clef F\nA2:w | A2:w'
      };
      const pags = []; for (let n = ini; n <= fim; n++) pags.push(`@pagina ${n}\n${P[n]}`);
      return env(200, { candidates: [{ content: { parts: [{ text: pags.join('\n') }] }, finishReason: 'STOP' }] });
    }
    if (m && m[1] === 'paginas') {
      const txt = j.contents[0].parts.at(-1).text;
      const ini = +(txt.match(/a 1ª página do trecho é a página (\d+)/) || [])[1];
      const fim = +((txt.match(/as páginas \d+ a (\d+)/) || [])[1] || ini);
      lotes.push({ ini, fim, anterior: (txt.match(/terminou na música "([^"]+)"/) || [])[1] || null });
      const P = {
        1: '@vazio',
        2: '@title 1 – Hino A\n@part Canto\nC4 D4 E4 F4',
        3: '@title 1\n@part Canto\nG4 G4 G4 G4',
        4: '@title 2 – Hino B\n@pages 4\n@part Canto\nA4 A4 A4 A4',
        5: '@part Canto\nB4 B4 B4 B4',
        6: '@title 3 – Hino C\n@part Canto\nC5 C5 C5 C5',
        7: '@title 3 – Hino C\n@part Canto\nD5 D5 D5 D5',
        8: '@title 4 – Hino D\n@part Canto\nE5 E5 E5 E5', 9: '@vazio', 10: '@vazio'
      };
      const pags = []; for (let n = ini; n <= fim; n++) if (!(n === 6 && fim > ini)) pags.push(`@pagina ${n}\n${P[n]}`); // no lote, a IA "esquece" a página 6
      return env(200, { candidates: [{ content: { parts: [{ text: pags.join('\n') }] }, finishReason: 'STOP' }] });
    }
    if (m && m[1].startsWith('lotes')) {
      const txt = j.contents[0].parts.at(-1).text, pdf = Buffer.from(j.contents[0].parts[0].inline_data.data, 'base64');
      const ini = +(txt.match(/a 1ª página do trecho é a página (\d+)/) || [])[1];
      lotes.push({ ini, pdf: pdf.subarray(0, 5).toString(), anterior: (txt.match(/terminou na música "([^"]+)"/) || [])[1] || null });
      if (m[1] === 'lotes-sem-credito' && ini >= 5) return env(402, { error: { message: 'Your credit balance is too low' } });
      if (m[1] === 'lotes-falha' && ini === 5) return env(500, { error: { message: 'erro passageiro' } });
      // limite de uso: por minuto no lote 5 (uma vez, com retryDelay) e cota do dia no lote 9 enquanto cota.dia
      const RE = (q, d) => env(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details.', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: q }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: d }] } });
      if (m[1] === 'lotes-cota' && ini === 5 && cota.minuto++ === 0) return RE('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '0.05s');
      if (m[1] === 'lotes-cota' && ini === 9 && cota.dia) return RE('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '30s');
      const R = {
        1: '@title 1 – Hino A\n@pages 2-3\n@part Canto\nC4 D4 E4 F4\n@title 2 – Hino B\n@pages 4\n@part Canto\nG4 G4 G4 G4',
        5: '@part Canto\nA4 A4 A4 A4\n@title 3 – Hino C\n@pages 6-8\n@part Canto\nB4 B4 B4 B4',
        9: '@vazio'
      };
      return env(200, { candidates: [{ content: { parts: [{ text: R[ini] }] }, finishReason: 'STOP' }] });
    }
    if (m) {
      if (rq.headers['x-goog-api-key'] !== 'AQ.chave-gemini') return env(401, { error: { message: 'API key not valid' } });
      if (m[1] === 'sobrecarregado') return env(503, { error: { message: 'The model is overloaded' } });
      const continua = j.contents.length > 1;
      if (m[1] === 'longo' && !continua) return env(200, { candidates: [{ content: { parts: [{ text: 'pensando', thought: true }, { text: '@title Escala\n@meter 4/4\nC4 D4 E4 F4 |\nlinha pela met' }] }, finishReason: 'MAX_TOKENS' }] });
      if (m[1] === 'longo') return env(200, { candidates: [{ content: { parts: [{ text: 'G4 A4 B4 C5' }] }, finishReason: 'STOP' }] });
      return env(200, { candidates: [{ content: { parts: [{ text: '```\n' + NOTAS + '\n```' }] }, finishReason: 'STOP' }] });
    }
    // compatíveis com OpenAI: /openai (exige chave), /polli (com ou sem chave), /quebrado (sempre 500)
    m = rq.url.match(/^\/(openai|polli|quebrado|prosa)\/chat\/completions$/);
    if (m) {
      if (m[1] === 'quebrado') return env(500, { error: { message: 'falha interna' } });
      if (m[1] === 'prosa') return env(200, { choices: [{ message: { content: 'Este hinário contém 120 hinos para canto e piano. Não consigo transcrever.' }, finish_reason: 'stop' }] });
      if (m[1] === 'openai' && rq.headers.authorization !== 'Bearer sk-openai') return env(401, { error: { message: 'Incorrect API key' } });
      return env(200, { choices: [{ message: { content: NOTAS }, finish_reason: 'stop' }] });
    }
    env(404, {});
  });
});
let n = 0;
const t = async (nome, fn) => { await fn(); n++; console.log('ok', n, nome); };
const LIMPAR = ['OMR_URL', 'AI_ORDER', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GEMINI_API_KEYS', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_MODEL', 'GEMINI_FALLBACK_MODELS', 'GEMINI_BASE_URL', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL',
  'OPENAI_ALT_API_KEY', 'OPENAI_ALT_BASE_URL', 'POLLINATIONS_API_KEY', 'POLLINATIONS_BASE_URL', 'POLLINATIONS_MODEL', 'AI_POLLINATIONS_ANON'];
const config = o => { for (const k of LIMPAR) delete process.env[k]; Object.assign(process.env, o); };
const PDF = Buffer.from('%PDF-1.4 partitura'), PNG = Buffer.from('png-falso');

(async () => {
  await new Promise(ok => srv.listen(PORTA, '127.0.0.1', ok));
  const { lerPartitura, motoresOMR } = require('../lib/omr.js');
  try {
    await t('ordem de AI_ORDER, apelidos e só provedores configurados', async () => {
      config({ AI_ORDER: 'gemini, openai, anthropic, openai_alt, pollinations, pollinations_free', GEMINI_API_KEY: 'x', OPENAI_API_KEY: 'x', POLLINATIONS_API_KEY: 'x', AI_POLLINATIONS_ANON: 'true' });
      assert.deepEqual(motoresOMR(), ['gemini', 'openai', 'pollinations', 'pollinations_free']);
      config({ ANTHROPIC_API_KEY: 'x', GEMINI_API_KEY: 'x', OMR_URL: 'http://x' });
      assert.deepEqual(motoresOMR(), ['audiveris', 'claude', 'gemini']); // ordem padrão; Audiveris sempre primeiro
      config({ AI_POLLINATIONS_ANON: 'false' });
      assert.deepEqual(motoresOMR(), []);
      await assert.rejects(lerPartitura(PDF, 'application/pdf'), /nenhum motor/);
    });
    await t('Gemini: PDF inline, chave no cabeçalho, modelo reserva quando o principal falha', async () => {
      config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'sobrecarregado', GEMINI_FALLBACK_MODELS: 'gemini-2.5-flash' });
      reqs.length = 0;
      const r = await lerPartitura(PDF, 'application/pdf');
      assert.equal(r.texto, NOTAS); assert.equal(r.motor, 'gemini:gemini-2.5-flash'); assert.equal(r.formato, 'tocata');
      assert.deepEqual(reqs.map(x => x.url), ['/gemini/models/sobrecarregado:generateContent', '/gemini/models/gemini-2.5-flash:generateContent']);
      const parte = reqs[1].j.contents[0].parts[0].inline_data;
      assert.equal(parte.mime_type, 'application/pdf'); assert.equal(Buffer.from(parte.data, 'base64').toString(), '%PDF-1.4 partitura');
      assert.ok(!reqs[1].url.includes('key='), 'a chave não vai na URL');
    });
    await t('Gemini: resposta cortada pede continuação e ignora "pensamentos"', async () => {
      config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'longo' });
      reqs.length = 0;
      const r = await lerPartitura(PNG, 'image/png');
      assert.equal(r.texto, '@title Escala\n@meter 4/4\nC4 D4 E4 F4 |\nG4 A4 B4 C5'); assert.equal(r.truncado, false);
      assert.equal(reqs.length, 2); assert.equal(reqs[1].j.contents[1].role, 'model'); assert.ok(!reqs[1].j.contents[1].parts[0].text.includes('pensando'));
    });
    await t('Gemini: chave recusada não tenta os modelos reserva; cai para o próximo provedor (OpenAI com PDF como arquivo)', async () => {
      config({ AI_ORDER: 'gemini,openai', GEMINI_API_KEY: 'AQ.errada', GEMINI_BASE_URL: B + '/gemini', GEMINI_FALLBACK_MODELS: 'a,b', OPENAI_API_KEY: 'sk-openai', OPENAI_BASE_URL: B + '/openai' });
      reqs.length = 0;
      const r = await lerPartitura(PDF, 'application/pdf');
      assert.equal(r.motor, 'openai'); assert.equal(r.texto, NOTAS);
      assert.equal(reqs.filter(x => x.url.startsWith('/gemini')).length, 1);
      const o = reqs.at(-1).j;
      assert.equal(o.model, 'gpt-4o-mini'); assert.equal(o.messages[0].content[0].type, 'file');
      assert.match(o.messages[0].content[0].file.file_data, /^data:application\/pdf;base64,/);
    });
    await t('Pollinations com chave (Bearer) e camada gratuita sem chave; imagem como image_url', async () => {
      config({ AI_ORDER: 'openai_alt,pollinations,pollinations_free', OPENAI_ALT_API_KEY: 'k', OPENAI_ALT_BASE_URL: B + '/quebrado', POLLINATIONS_API_KEY: 'sk_polli', POLLINATIONS_BASE_URL: B + '/polli', AI_POLLINATIONS_ANON: 'true' });
      reqs.length = 0;
      const r = await lerPartitura(PNG, 'image/png');
      assert.equal(r.motor, 'pollinations');
      const p = reqs.at(-1);
      assert.equal(p.h.authorization, 'Bearer sk_polli'); assert.equal(p.j.model, 'openai');
      assert.match(p.j.messages[0].content[0].image_url.url, /^data:image\/png;base64,/);
      config({ AI_ORDER: 'pollinations_free', POLLINATIONS_BASE_URL: B + '/polli', AI_POLLINATIONS_ANON: 'true' });
      reqs.length = 0;
      assert.equal((await lerPartitura(PNG, 'image/png')).motor, 'pollinations_free');
      assert.equal(reqs[0].h.authorization, undefined);
    });
    await t('todos falham: mensagem lista cada motor, sem vazar chaves', async () => {
      config({ AI_ORDER: 'gemini,openai_alt', GEMINI_API_KEY: 'AQ.segredo-xyz', GEMINI_BASE_URL: B + '/gemini', OPENAI_ALT_API_KEY: 'sk-segredo-abc', OPENAI_ALT_BASE_URL: B + '/quebrado' });
      const e = await lerPartitura(PDF, 'application/pdf').catch(x => x);
      assert.match(e.message, /nenhum motor conseguiu transcrever \(gemini: API key not valid \| openai_alt: falha interna\)/);
      assert.ok(!e.message.includes('segredo'));
    });
    await t('resposta sem notas não para a fila: validar() passa para o próximo provedor', async () => {
      config({ AI_ORDER: 'openai_alt,pollinations', OPENAI_ALT_API_KEY: 'k', OPENAI_ALT_BASE_URL: B + '/prosa', POLLINATIONS_API_KEY: 'sk_polli', POLLINATIONS_BASE_URL: B + '/polli' });
      const validar = r => /[A-G][#b]?\d/.test(r.texto);
      const r = await lerPartitura(PDF, 'application/pdf', { validar });
      assert.equal(r.motor, 'pollinations');
      config({ AI_ORDER: 'openai_alt', OPENAI_ALT_API_KEY: 'k', OPENAI_ALT_BASE_URL: B + '/prosa' });
      const e = await lerPartitura(PDF, 'application/pdf', { validar }).catch(x => x);
      assert.match(e.message, /nenhuma nota encontrada \(openai_alt: respondeu, mas sem notas/);
      assert.equal((await lerPartitura(PDF, 'application/pdf')).motor, 'openai_alt'); // sem validar, aceita
    });
    // PDF real de N páginas para a leitura em lotes (precisa do qpdf)
    const temQpdf = (() => { try { require('node:child_process').execFileSync('qpdf', ['--version']); return true; } catch (e) { return false; } })();
    const pdfDe = n => {
      const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: n }, (_, i) => `${3 + i} 0 R`).join(' ')}] /Count ${n} >>`,
        ...Array.from({ length: n }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>')];
      let out = '%PDF-1.4\n'; const offs = [];
      objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
      const x = out.length;
      out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
      return Buffer.from(out);
    };
    const { lerEmLotes } = require('../lib/omr.js');
    const { splitPieces, parseTocata, tracksDe } = await import('../lib/music.mjs');
    const validar = r => /[A-G][#b]?\d/.test(r.texto);
    if (!temQpdf) console.log('(qpdf ausente: testes de lotes pulados)');
    else {
      await t('PDF longo em lotes: hino que continua no lote seguinte, página sem partitura, progresso', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'lotes' });
        lotes.length = 0; const prog = [];
        const r = await lerEmLotes(pdfDe(10), 'application/pdf', { validar, porLote: 4, aoProgresso: p => prog.push(`${p.feitas}/${p.total}`) });
        assert.deepEqual(lotes.map(l => l.ini), [1, 5, 9]); assert.ok(lotes.every(l => l.pdf === '%PDF-'));
        assert.deepEqual(lotes.map(l => l.anterior), [null, '2 – Hino B', '3 – Hino C']);
        assert.deepEqual(prog, ['0/10', '4/10', '8/10', '10/10']);
        assert.equal(r.paginas, 10); assert.deepEqual(r.falhas, []);
        const pc = splitPieces(r.texto);
        assert.deepEqual(pc.map(p => `${p.title} | ${p.pages}`), ['1 – Hino A | 2-3', '2 – Hino B | 4-5', '3 – Hino C | 6-8']);
        assert.match(pc[1].text, /G4 G4 G4 G4\nA4 A4 A4 A4/);
      });
      await t('hinário com marcadores de página: página esquecida é relida; cabeçalho repetido e continuação ficam na mesma música', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'paginas' });
        lotes.length = 0;
        const r = await lerEmLotes(pdfDe(10), 'application/pdf', { validar, porLote: 4 });
        assert.deepEqual(lotes.map(l => [l.ini, l.fim]), [[1, 4], [5, 8], [6, 6], [9, 10]]); // a 6 foi relida sozinha
        assert.equal(lotes[2].anterior, '2 – Hino B');
        assert.deepEqual(r.falhas, []);
        const pc = splitPieces(r.texto);
        assert.deepEqual(pc.map(p => `${p.title} | ${p.pages}`), ['1 – Hino A | 2-3', '2 – Hino B | 4-5', '3 – Hino C | 6-7', '4 – Hino D | 8']);
        assert.match(pc[0].text, /C4 D4 E4 F4\nG4 G4 G4 G4/); assert.match(pc[1].text, /A4 A4 A4 A4\nB4 B4 B4 B4/);
        assert.ok(!/@pagina|@vazio/.test(r.texto));
      });
      // PDF com camada de texto (como o hinário real): capa, prefácio e hinos com título, andamento e letra
      const pdfTexto = paginas => {
        const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>', '<< /Type /Font /Subtype /Type1 /BaseFont /OpusStd >>'];
        const kids = [];
        for (const linhas of paginas) {
          // linha: texto (Helvetica 12) ou { t, s } em negrito de tamanho s (título); y: { t, y } posição própria
          const corpo = linhas.map((l, k) => { const o = typeof l === 'string' ? { t: l } : l; return `BT /F${o.m ? 3 : o.s ? 2 : 1} ${o.m || o.s || 12} Tf ${o.x ?? 60} ${o.y ?? 780 - k * 22} Td (${o.t.replace(/[()\\]/g, '')}) Tj ET`; }).join('\n');
          objs.push(`<< /Length ${corpo.length} >>\nstream\n${corpo}\nendstream`);
          objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${objs.length} 0 R >>`);
          kids.push(`${objs.length} 0 R`);
        }
        objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
        let out = '%PDF-1.4\n'; const offs = [];
        objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
        const x = out.length;
        out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
        return Buffer.from(out, 'latin1');
      };
      const temPdftotext = (() => { try { require('node:child_process').execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();
      if (temPdftotext) await t('PDF com texto: estrutura pelo próprio arquivo — capa pulada, título e andamento do PDF, canto e piano juntos, página esquecida relida', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'grupos' });
        const canto = (n, and) => [n, and, 'Glo ria a ti Pai do U ni ver so', 'No ter re no es cu ro a bis mo', 'Pe re gri no a ma du re ce'];
        const piano = (n, and) => [n, and, '{', '{'];
        const pdf = pdfTexto([['Lectorium Rosicrucianum', 'Hinario', '2020'], ['Aos Pianistas', 'As ligaduras entre notas de mesma altura indicam', 'que o numero de silabas varia entre uma estrofe e outra'],
          canto('001', 'q = 120 | 4X'), piano('001', 'q = 120 | 4X'), canto('002', 'h = 120 | 3X'), piano('002', 'h = 120 | 3X'), canto('005', 'q. = 110 | 3X'), piano('005', 'q. = 110 | 3X')]);
        grupos.length = 0; const prog = [];
        const r = await lerEmLotes(pdf, 'application/pdf', { validar, porLote: 4, aoProgresso: p => prog.push(p.feitas) });
        assert.deepEqual(grupos.map(g => [g.titulo, g.pags.join(' ')]), [['001', '3:CANTO 4:PIANO'], ['002', '5:CANTO 6:PIANO'], ['002', '6:PIANO'], ['005', '7:CANTO 8:PIANO']]);
        assert.ok(grupos.every(g => g.pags.length < 2 || g.juntas));
        assert.equal(r.musicas, 3); assert.deepEqual(r.falhas, []); assert.deepEqual(prog, [0, 4, 6, 8]);
        const pc = splitPieces(r.texto);
        assert.deepEqual(pc.map(p => `${p.title} | ${p.pages}`), ['001 | 3-4', '002 | 5-6', '005 | 7-8']);
        const sc = pc.map(p => parseTocata(p.text).score);
        assert.deepEqual(sc.map(x => x.tempo), [120, 240, 165]); // q = 120; h = 120 → 240 semínimas; q. = 110 → 165
        for (const x of sc) { assert.deepEqual(x.parts.map(p => p.name), ['Canto', 'Mão direita', 'Mão esquerda']); assert.equal(x.measures, 2); }
        assert.ok(!/qualquer coisa|@pagina/.test(r.texto)); assert.ok(!/@compasso|@pagina/.test(pc.map(p => p.text).join('\n')));
      });
      if (temPdftotext) await t('PDF com texto: título em negrito no alto agrupa as páginas; letra por sistema e piano como uma track de duas pautas', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'grupos' });
        const titulo = (t2) => ({ t: t2, s: 20, x: 220, y: 800 });
        const canto = (tt, sis) => [titulo(tt), 'q = 90', ...sis.flatMap((l, k) => [{ t: l, y: 700 - k * 160 }, { t: 'segunda estrofe que nao vale aqui', y: 680 - k * 160 }])];
        const piano = tt => [titulo(tt), 'q = 90', '{', '{'];
        const semTitulo = () => ['q = 90', '{', '{'];
        const pdf = pdfTexto([['Indice', 'Ave Maria 1', 'Castelo Forte 3'],
          canto('Ave Maria', ['A - ve Ma - ri - a cheia de graca', 'ben - di - ta sois vos entre as mulheres']), piano('Ave Maria'), semTitulo(),
          canto('Castelo Forte', ['Cas - te - lo for - te e nos - so Deus']), piano('Castelo Forte')]);
        grupos.length = 0; reqs.length = 0; const evs = [], aos = [];
        const r = await lerEmLotes(pdf, 'application/pdf', { validar, porLote: 4, aoEvento: e => evs.push(e), aoMusicas: (tx, o) => aos.push([splitPieces(tx).map(p => p.title), o.completa]) });
        // cada música lida vai para a biblioteca na hora (o texto acumulado, completo)
        assert.deepEqual(aos, [[['Ave Maria'], true], [['Ave Maria', 'Castelo Forte'], true]]);
        // passo a passo: arquivo, estrutura (com detalhe por música), cada música lida com o texto para o resumo
        assert.deepEqual(evs.map(e => e.etapa).filter((x, i, a) => a.indexOf(x) === i), ['arquivo', 'estrutura', 'musica']);
        assert.match(evs.find(e => e.etapa === 'estrutura' && e.nivel === 'ok').texto, /2 músicas encontradas.*1 página sem partitura/);
        assert.match(evs.find(e => e.nivel === 'ok' && e.etapa === 'estrutura').detalhe, /Ave Maria: p\. 2 canto, letra em 2 sistemas \+ p\. 3 piano \+ p\. 4 piano/);
        assert.deepEqual(evs.filter(e => e.etapa === 'musica').map(e => e.nivel + ':' + e.texto.split(' (')[0]), ['info:Música 1 de 2: Ave Maria', 'ok:Ave Maria lida.', 'info:Música 2 de 2: Castelo Forte', 'ok:Castelo Forte lida.']);
        assert.ok(evs.filter(e => e.nivel === 'ok' && e.etapa === 'musica').every(e => /@part/.test(e.texto_musica)));
        assert.deepEqual(grupos.map(g => [g.titulo, g.pags.join(' ')]), [['Ave Maria', '2:CANTO 3:PIANO 4:PIANO'], ['Castelo Forte', '5:CANTO 6:PIANO']]);
        const prompt = reqs.map(q => q.j?.contents?.[0]?.parts?.at(-1)?.text || '').find(x => /"@title Ave Maria"/.test(x));
        assert.match(prompt, /sistema 1: A-ve Ma-ri-a cheia de graca/); assert.match(prompt, /sistema 2: ben-di-ta sois vos entre as mulheres/);
        assert.match(prompt, /2 estrofes, use só a 1ª/); assert.doesNotMatch(prompt, /sistema 3/);
        assert.match(prompt, /@track Piano/);
        const pc = splitPieces(r.texto);
        assert.deepEqual(pc.map(p => p.title), ['Ave Maria', 'Castelo Forte']);
        const sc = parseTocata(pc[1].text).score;
        assert.deepEqual(tracksDe(sc).map(tk => [tk.nome, tk.partes.length]), [['Canto', 1], ['Piano', 2]]);
      });
      if (temPdftotext) await t('PDF com texto: cada pauta pelo que ela é — canto (clave + letra) e instrumentos de uma clave, cada um a sua track', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'grupos' });
        const tit = { t: 'Ave Maria', s: 20, x: 220, y: 800 };
        const clave = (g, y) => ({ t: g, m: 30, x: 70, y });
        const notas = y => ({ t: 'œ œ œ œ œ œ œ œ œ œ', m: 20, x: 200, y });
        const pdf = pdfTexto([
          [tit, 'q = 72', clave('&', 700), notas(705), { t: 'A - ve Ma - ri - a chei - a de gra - ca', y: 660 }, clave('&', 520), notas(525), { t: 'o Se - nhor e con - ti - go ben - di - ta', y: 480 }],
          [tit, 'q = 72', { t: 'Violino', x: 10, y: 705 }, clave('&', 700), notas(705), clave('&', 520), notas(525)],
          [tit, 'q = 72', { t: 'Violoncelo', x: 6, y: 705 }, clave('?', 700), notas(705), clave('?', 520), notas(525)]]);
        grupos.length = 0; if (process.env.SALVAR_PDF) require('fs').writeFileSync(process.env.SALVAR_PDF, pdf);
        const r = await lerEmLotes(pdf, 'application/pdf', { validar, porLote: 4 });
        assert.deepEqual(grupos.map(g => [g.titulo, g.pags.join(' ')]), [['Ave Maria', '1:CANTO 2:INSTR:Violino 3:INSTR:Violoncelo']]);
        assert.ok(grupos[0].juntas);
        const sc = parseTocata(splitPieces(r.texto)[0].text).score;
        assert.deepEqual(tracksDe(sc).map(tk => tk.nome), ['Canto', 'Violino', 'Violoncelo']);
        assert.equal(sc.measures, 2); assert.equal(sc.parts[2].clef, 'F'); assert.equal(sc.tempo, 72);
      });
      await t('Gemini com chaves reserva: chave sem cota ou recusada passa para a próxima; todas sem cota = limite de uso', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.esgotada', GEMINI_API_KEY_2: 'AQ.recusada', GEMINI_API_KEYS: 'AQ.boa, AQ.esgotada', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'chaves', GEMINI_FALLBACK_MODELS: '' });
        reqs.length = 0;
        let r = await lerPartitura(PNG, 'image/png', { validar });
        assert.match(r.texto, /Lida com AQ\.boa/);
        assert.deepEqual(reqs.map(q => q.h['x-goog-api-key']), ['AQ.esgotada', 'AQ.boa']); // ordem: GEMINI_API_KEY, GEMINI_API_KEYS, _2 … (sem repetir)
        reqs.length = 0;
        r = await lerPartitura(PNG, 'image/png', { validar });
        assert.deepEqual(reqs.map(q => q.h['x-goog-api-key']), ['AQ.boa']); // a esgotada descansa até liberar
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.esgotada', GEMINI_API_KEY_3: 'AQ.recusada', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'chaves', GEMINI_FALLBACK_MODELS: '' });
        const e = await lerPartitura(PNG, 'image/png', { validar, limites: new Map() }).then(() => null, x => x);
        assert.ok(e?.pausa > 0, String(e?.message)); // nenhuma chave com cota: a leitura pausa (não dá erro)
      });
      await t('hinário canto + piano: o mesmo número em duas páginas vira uma música com as partes juntas, mesmo atravessando lotes', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'hinario' });
        for (const porLote of [4, 3]) { // em lotes de 3, o 002 fica dividido entre o 1º e o 2º lote
          const r = await lerEmLotes(pdfDe(4), 'application/pdf', { validar, porLote: porLote === 4 ? 2 : porLote });
          const pc = splitPieces(r.texto);
          assert.deepEqual(pc.map(p => `${p.title} | ${p.pages}`), ['001 | 1-2', '002 | 3-4'], `lote ${porLote}`);
          const sc = parseTocata(pc[0].text).score;
          assert.deepEqual(sc.parts.map(p => p.name), ['Canto', 'Mão direita', 'Mão esquerda']); assert.equal(sc.measures, 2);
          assert.equal(parseTocata(pc[1].text).score.tempo, 130);
        }
      });
      await t('retomada: depois de um reinício a leitura continua do último lote salvo', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'lotes' });
        const salvos = [];
        const cheio = await lerEmLotes(pdfDe(10), 'application/pdf', { validar, porLote: 4, aoSalvar: e => salvos.push(JSON.parse(JSON.stringify(e))) });
        assert.deepEqual(salvos.map(e => e.feitas), [4, 8, 10]);
        lotes.length = 0;
        const r = await lerEmLotes(pdfDe(10), 'application/pdf', { validar, porLote: 4, estado: salvos[0] });
        assert.deepEqual(lotes.map(l => [l.ini, l.anterior]), [[5, '2 – Hino B'], [9, '3 – Hino C']]); // não relê 1-4 e sabe o hino em andamento
        assert.equal(r.texto, cheio.texto);
        lotes.length = 0;
        await lerEmLotes(pdfDe(12), 'application/pdf', { validar, porLote: 4, estado: salvos[0] }); // outro arquivo: recomeça
        assert.equal(lotes[0].ini, 1);
      });
      await t('lote com falha não derruba a importação; sem crédito, o motor sai da fila', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'lotes-falha' });
        let r = await lerEmLotes(pdfDe(10), 'application/pdf', { validar, porLote: 4 });
        assert.deepEqual(r.falhas, ['5–8']); assert.deepEqual(splitPieces(r.texto).map(p => p.title), ['1 – Hino A', '2 – Hino B']);
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'lotes-sem-credito' });
        lotes.length = 0;
        // sem crédito em nenhum provedor: a leitura pausa (tenta de novo mais tarde) com o que já leu, em vez de abandonar o resto
        const e = await lerEmLotes(pdfDe(12), 'application/pdf', { validar, porLote: 4 }).then(() => null, x => x);
        assert.ok(e?.pausa > 0 && e.semCredito); assert.equal(e.feitas, 4); assert.deepEqual(lotes.map(l => l.ini), [1, 5]); // não insiste depois do 402
        assert.deepEqual(splitPieces(e.parcial.texto).map(p => p.title), ['1 – Hino A', '2 – Hino B']);
      });
      await t('limite de uso da IA: por minuto espera e segue; cota do dia pausa com o que já leu e retoma do ponto', async () => {
        config({ AI_ORDER: 'gemini', GEMINI_API_KEY: 'AQ.chave-gemini', GEMINI_BASE_URL: B + '/gemini', GEMINI_MODEL: 'lotes-cota', GEMINI_FALLBACK_MODELS: '', OMR_ESPERA_MIN_MS: '10', OMR_ESPERA_MAX_MS: '5000', OMR_ESPERA_DIA_MS: '3600000' });
        cota.minuto = 0; cota.dia = true; lotes.length = 0;
        const salvos = [];
        const e = await lerEmLotes(pdfDe(12), 'application/pdf', { validar, porLote: 4, aoSalvar: st => salvos.push(JSON.parse(JSON.stringify(st))) }).then(() => null, x => x);
        assert.ok(e, 'deveria pausar'); assert.ok(e.pausa > 3000e3 && !e.semCredito, String(e.pausa)); assert.equal(e.feitas, 8);
        assert.deepEqual(lotes.map(l => l.ini), [1, 5, 5, 9]); // o lote 5 esperou o limite do minuto e foi lido
        assert.deepEqual(splitPieces(e.parcial.texto).map(p => p.title), ['1 – Hino A', '2 – Hino B', '3 – Hino C']);
        cota.dia = false; lotes.length = 0;
        const r = await lerEmLotes(pdfDe(12), 'application/pdf', { validar, porLote: 4, estado: salvos.at(-1) });
        assert.deepEqual(lotes.map(l => l.ini), [9]); assert.deepEqual(r.falhas, []);
        assert.deepEqual(splitPieces(r.texto).map(p => p.title), ['1 – Hino A', '2 – Hino B', '3 – Hino C']);
        config({ OMR_ESPERA_MIN_MS: '', OMR_ESPERA_MAX_MS: '', OMR_ESPERA_DIA_MS: '' });
      });
    }
    await t('PDF curto, inválido ou imagem: leitura única', async () => {
      config({ AI_ORDER: 'pollinations', POLLINATIONS_API_KEY: 'sk_polli', POLLINATIONS_BASE_URL: B + '/polli' });
      reqs.length = 0;
      assert.equal((await lerEmLotes(PDF, 'application/pdf', { validar, porLote: 4 })).motor, 'pollinations');
      if (temQpdf) assert.equal((await lerEmLotes(pdfDe(3), 'application/pdf', { validar, porLote: 4 })).falhas, undefined);
      assert.equal(reqs.length, temQpdf ? 2 : 1);
    });
  } finally { srv.close(); }
  console.log(`\n${n} testes de leitura por IA ok`);
})().catch(e => { console.error(e); process.exit(1); });
