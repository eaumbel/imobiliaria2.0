import {createRequire} from 'module'; import fs from 'fs';
const require = createRequire(import.meta.url); const esbuild = require('esbuild');
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const db = {perfis: [{id: 'M', perfil: 'master', ativo: true, login: 'gil', permissoes: {}}, {id: 'A', perfil: 'corretor', ativo: true, login: 'andre.costa', nome: 'André', permissoes: {}}], erroUpdate: null};
const tabela = t => { const o = {_f: {}, _u: null,
  select() { return o; }, eq(c, v) { o._f[c] = v; return o; }, neq() { return o; },
  maybeSingle() { if (t === 'perfis') return Promise.resolve({data: db.perfis.find(p => Object.entries(o._f).every(([k, v]) => p[k] === v)) || null}); return Promise.resolve({data: null}); },
  update(v) { o._u = v; return o; }, insert() { return Promise.resolve({error: null}); },
  then(a, b) { if (o._u) { if (db.erroUpdate) return Promise.resolve({error: db.erroUpdate}).then(a, b); const p = db.perfis.find(x => x.id === o._f.id); Object.assign(p, o._u); return Promise.resolve({error: null}).then(a, b); }
    return Promise.resolve({count: db.perfis.length, data: []}).then(a, b); } }; return o; };
globalThis.__mock = {createClient: () => ({auth: {getUser: tk => Promise.resolve({data: {user: tk === 'M' ? {id: 'M'} : null}}), admin: {updateUserById: async () => ({error: null})}}, from: tabela})};
const js = esbuild.transformSync(fs.readFileSync(decodeURIComponent(new URL('../../supabase/functions/admin-usuarios/index.ts', import.meta.url).pathname), 'utf8'), {loader: 'ts', format: 'esm'}).code
  .replace(/import\s*\{\s*createClient\s*\}\s*from\s*"npm:@supabase\/supabase-js@[^"]+";/, 'const { createClient } = globalThis.__mock;');
globalThis.Deno = {env: {get: k => ({SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'}[k])}, serve: h => { globalThis.__h = h; }};
await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const salvar = async perfil => { const r = await globalThis.__h(new Request('http://x', {method: 'POST', headers: {Authorization: 'Bearer M'}, body: JSON.stringify({acao: 'salvar', id: 'A', dados: {nome: 'André', login: 'andre.costa', perfil, ativo: true}})})); return {s: r.status, j: await r.json()}; };
let r = await salvar('diretor'); ok(r.s === 200 && r.j.perfil === 'diretor' && db.perfis[1].perfil === 'diretor' && !!r.j.versao, 'Corretor → Diretor: gravado e confirmado na resposta');
r = await salvar('chefe'); ok(r.s === 400 && /Tipo de acesso inválido/.test(r.j.erro) && db.perfis[1].perfil === 'diretor', 'tipo desconhecido é recusado (não vira corretor)');
db.erroUpdate = {message: 'new row for relation "perfis" violates check constraint "perfis_perfil_check"'};
r = await salvar('coordenador'); ok(r.s === 500 && /20261123100000_diretor\.sql/.test(r.j.erro), 'banco sem a migração do Diretor: explica o que rodar');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
