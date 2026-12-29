// Verificações estáticas: o código da tela e das funções do servidor compila, sem avisos
// suspeitos (ex.: chave repetida num objeto, que faz uma ação sobrescrever outra), e as
// migrações do banco têm números de versão únicos.
import {createRequire} from 'module'; import fs from 'fs'; import path from 'path';
const require = createRequire(import.meta.url); const esbuild = require('esbuild');
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const RAIZ = path.resolve(path.dirname(decodeURIComponent(new URL(import.meta.url).pathname)), '../..');
const avisos = r => (r.warnings || []).map(w => `${w.text}${w.location ? ` (linha ${w.location.line})` : ''}`);

// 1) Scripts da tela (gestao/*.html)
for (const arq of fs.readdirSync(path.join(RAIZ, 'gestao')).filter(f => f.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(RAIZ, 'gestao', arq), 'utf8');
  const blocos = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  blocos.forEach((m, i) => {
    const linhaIni = html.slice(0, m.index).split('\n').length;
    try {
      const r = esbuild.transformSync(m[1], {loader: 'js', logLevel: 'silent'});
      const w = avisos(r).map(a => a.replace(/\(linha (\d+)\)/, (_, n) => `(linha ${+n + linhaIni - 1} do arquivo)`));
      ok(!w.length, `gestao/${arq}: script ${i + 1} compila sem avisos${w.length ? ' → ' + w.join(' | ') : ''}`);
    } catch (e) {
      const er = (e.errors || []).map(x => `${x.text} (linha ${(x.location?.line || 0) + linhaIni - 1} do arquivo)`).join(' | ') || e.message;
      ok(false, `gestao/${arq}: script ${i + 1} não compila → ${er}`);
    }
  });
}

// 2) Funções do servidor (supabase/functions/*/index.ts)
const FN = path.join(RAIZ, 'supabase/functions');
for (const nome of fs.readdirSync(FN).filter(d => fs.existsSync(path.join(FN, d, 'index.ts')))) {
  const codigo = fs.readFileSync(path.join(FN, nome, 'index.ts'), 'utf8');
  try {
    const r = esbuild.transformSync(codigo, {loader: 'ts', logLevel: 'silent'});
    const w = avisos(r);
    ok(!w.length, `função ${nome}: compila sem avisos${w.length ? ' → ' + w.join(' | ') : ''}`);
  } catch (e) {
    ok(false, `função ${nome}: não compila → ${(e.errors || []).map(x => `${x.text} (linha ${x.location?.line})`).join(' | ') || e.message}`);
  }
  ok(/Deno\.serve\(/.test(codigo), `função ${nome}: tem o ponto de entrada (Deno.serve)`);
  ok(!/sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|eyJhbGciOi[A-Za-z0-9_-]{20,}/.test(codigo), `função ${nome}: nenhuma chave secreta escrita no código`);
}

// 3) Migrações do banco: números de versão únicos (o Supabase CLI usa o número como chave)
const MIG = path.join(RAIZ, 'supabase/migrations');
const migs = fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort();
const porVersao = {};
migs.forEach(f => { const v = (f.match(/^(\d+)_/) || [])[1] || f; (porVersao[v] ||= []).push(f); });
const repetidas = Object.entries(porVersao).filter(([, fs_]) => fs_.length > 1);
ok(!repetidas.length, `migrações: ${migs.length} arquivos com números de versão únicos${repetidas.length ? ' → repetidos: ' + repetidas.map(([v, a]) => `${v} (${a.join(', ')})`).join('; ') : ''}`);
ok(migs.every(f => /^\d{14}_[a-z0-9_]+\.sql$/.test(f)), 'migrações: nomes no padrão AAAAMMDDHHMMSS_nome.sql');

// 4) Segredos no repositório (fora de node_modules)
const suspeitos = [];
const varrer = d => { for (const n of fs.readdirSync(d, {withFileTypes: true})) {
  if (['node_modules', '.git', 'saida'].includes(n.name)) continue;
  const p = path.join(d, n.name);
  if (n.isDirectory()) varrer(p);
  else if (/\.(html|js|mjs|ts|sql|json|md|yml|yaml)$/.test(n.name) && fs.statSync(p).size < 5e6) {
    const t = fs.readFileSync(p, 'utf8');
    if (/sk-(proj-)?[A-Za-z0-9_-]{32,}|AIza[0-9A-Za-z_-]{35}|sk-ant-[A-Za-z0-9_-]{30,}|AC[0-9a-f]{32}[^a-f0-9]{0,40}[0-9a-f]{32}/.test(t)) suspeitos.push(path.relative(RAIZ, p));
  }
} };
varrer(RAIZ);
ok(!suspeitos.length, `nenhuma chave de API (OpenAI, Gemini, Anthropic, Twilio) no repositório${suspeitos.length ? ' → ' + suspeitos.join(', ') : ''}`);
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
