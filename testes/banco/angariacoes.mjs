import {PGlite} from '@electric-sql/pglite';
import fs from 'fs';
const MIG = decodeURIComponent(new URL('../../supabase/migrations/', import.meta.url).pathname);
const migracoes = () => fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort();
// O banco de teste não tem a extensão pg_net do Supabase (usada no push): o "create extension" é retirado
// e a função net.http_post é simulada (registra as chamadas em net._chamadas)
const lerMig = nome => fs.readFileSync(MIG + nome, 'utf8').replace(/create\s+extension\s+if\s+not\s+exists\s+pg_net[^;]*;/gi, '-- pg_net simulado no teste');
const db = new PGlite();
const q = async (sql, params) => (await db.query(sql, params)).rows;
const ok = (c, msg) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + msg); if (!c) process.exitCode = 1; };

// ---- Simulação mínima do Supabase ----
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth; create schema storage; create schema extensions; create schema net;
  create table net._chamadas (id bigserial primary key, url text, body jsonb, headers jsonb, em timestamptz default now());
  create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net._chamadas (url, body, headers) values (url, body, headers) returning id $$;
  grant usage on schema net, extensions to anon, authenticated;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb, raw_app_meta_data jsonb, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id bigserial primary key, bucket_id text, name text, owner uuid default nullif(current_setting('test.uid', true), '')::uuid, unique(bucket_id, name));
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  create publication supabase_realtime;
  grant usage on schema public, storage, auth to anon, authenticated;
  grant all on all tables in schema storage to anon, authenticated;
  grant usage on all sequences in schema storage to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
`);
for (const f of migracoes()) {
  try { await db.exec(lerMig(f)); console.log('migração ok:', f); }
  catch (e) { console.log('MIGRAÇÃO FALHOU:', f, e.message); process.exit(1); }
}
// rodar de novo (idempotência)
for (const f of migracoes()) {
  try { await db.exec(lerMig(f)); } catch (e) { console.log('2ª EXECUÇÃO FALHOU:', f, e.message); process.exit(1); }
}
console.log('migrações rodadas 2x sem erro');
const M = '11111111-1111-1111-1111-111111111111', CO = '22222222-2222-2222-2222-222222222222', A = '33333333-3333-3333-3333-333333333333', B = '44444444-4444-4444-4444-444444444444';
await db.exec(`insert into auth.users (id) values ('${M}'), ('${CO}'), ('${A}'), ('${B}');
  insert into public.perfis (id, login, nome, perfil) values ('${M}', 'gil', 'Gil Master', 'master'), ('${CO}', 'cami', 'Camila Coord', 'coordenador'),
   ('${A}', 'ana', 'Ana Corretora', 'corretor'), ('${B}', 'beto', 'Beto Corretor', 'corretor');`);
async function como(uid, fn, papel = 'authenticated') {
  await db.exec(`reset role; select set_config('test.uid', '${uid || ''}', false); set role ${papel};`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const erroDe = async fn => { try { await fn(); return null; } catch (e) { return (e.code || '') + ' ' + e.message; } };
// grava como o site faz: upsert
const up = (uid, id, d) => como(uid, () => q(`insert into public.angariacoes (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data returning *`, [id, JSON.stringify(d)]));
const linha = async id => (await q(`select * from public.angariacoes where id = $1`, [id]))[0];
const ve = async uid => (await como(uid, () => q(`select id from public.angariacoes order by id`))).map(r => r.id);

// 1) corretor cadastra; servidor carimba quem cadastrou e ignora tentativa de forjar
let r = await up(A, 'a1', {referencia: ' AP-1042 ', dataAngariacao: '2026-11-10', exclusividade: 'sim', dias: '90', corretorId: B, corretorNome: 'Falso', criadoTs: 1});
let l = await linha('a1');
ok(l.data.corretorId === A && l.data.corretorNome === 'Ana Corretora', 'corretorId/nome vêm do servidor (tentativa de forjar ignorada)');
ok(l.data.referencia === 'AP-1042' && l.data.dias === 90 && l.data.criadoTs > 1, 'referência aparada, dias numérico, horário do servidor');
await up(A, 'a2', {referencia: 'CA-77', dataAngariacao: '2026-11-12', exclusividade: 'nao', dias: '45'});
ok((await linha('a2')).data.dias === undefined, 'exclusividade Não descarta o campo dias');
await up(B, 'b1', {referencia: 'TE-9', dataAngariacao: '2026-11-01', exclusividade: 'nao'});
await up(CO, 'c1', {referencia: 'LJ-3', dataAngariacao: '2026-10-20', exclusividade: 'sim', dias: 99999});

// 2) quem vê o quê
ok(JSON.stringify(await ve(A)) === '["a1","a2"]', 'corretor Ana vê só as próprias: ' + await ve(A));
ok(JSON.stringify(await ve(B)) === '["b1"]', 'corretor Beto vê só as próprias');
ok((await ve(M)).length === 4, 'master vê todas');
ok((await ve(CO)).length === 4, 'coordenador vê todas');
ok((await como(null, () => q(`select id from public.angariacoes`), 'anon').catch(e => [])).length === 0, 'sem login não vê nada');

// 3) edição e exclusão
let e = await erroDe(() => up(B, 'a1', {referencia: 'HACK', dataAngariacao: '2026-11-10', exclusividade: 'nao'}));
ok((await linha('a1')).data.referencia === 'AP-1042', 'outro corretor não edita a angariação da Ana: ' + e);
await up(A, 'a1', {referencia: 'AP-1042B', dataAngariacao: '2026-11-11', exclusividade: 'sim', dias: 120, corretorId: B});
l = await linha('a1');
ok(l.data.referencia === 'AP-1042B' && l.data.dias === 120 && l.data.corretorId === A, 'dona edita; quem cadastrou não muda');
await up(CO, 'a2', {referencia: 'CA-77', dataAngariacao: '2026-11-12', exclusividade: 'sim', dias: 30});
l = await linha('a2');
ok(l.data.dias === 30 && l.data.corretorId === A, 'coordenador edita angariação de corretor; cadastrante preservado');
await como(B, () => q(`delete from public.angariacoes where id = 'a1'`));
ok(!!(await linha('a1')), 'outro corretor não exclui');
await como(A, () => q(`delete from public.angariacoes where id = 'a1'`));
ok(!(await linha('a1')), 'dona exclui a própria');

// 4) validações
const val = async (d, re, msg) => { const er = await erroDe(() => up(A, 'v' + Math.random(), d)); ok(re.test(er || ''), msg + ': ' + er); };
await val({referencia: '  ', dataAngariacao: '2026-11-10', exclusividade: 'nao'}, /referência/, 'referência vazia recusada');
await val({referencia: 'X', dataAngariacao: '', exclusividade: 'nao'}, /data/, 'sem data recusado');
await val({referencia: 'X', dataAngariacao: '2026-02-31', exclusividade: 'nao'}, /inválida/, 'data impossível recusada');
await val({referencia: 'X', dataAngariacao: '2026-11-10'}, /exclusividade/, 'sem Sim/Não recusado');
await val({referencia: 'X', dataAngariacao: '2026-11-10', exclusividade: 'sim'}, /dias/, 'Sim sem dias recusado');
await val({referencia: 'X', dataAngariacao: '2026-11-10', exclusividade: 'sim', dias: '100000'}, /dias/, '6 dígitos recusado');
await val({referencia: 'X', dataAngariacao: '2026-11-10', exclusividade: 'sim', dias: '0'}, /dias/, 'zero dias recusado');
await val({referencia: 'X', dataAngariacao: '2026-11-10', exclusividade: 'sim', dias: '12a'}, /dias/, 'dias com letra recusado');

// 5) permissão do menu desligada pelo Master bloqueia gravação
await db.exec(`insert into public.config (id, data) values ('permissoes', '{"corretor":{"angariacoes":false}}') on conflict (id) do update set data = excluded.data`);
e = await erroDe(() => up(B, 'b2', {referencia: 'Z', dataAngariacao: '2026-11-10', exclusividade: 'nao'}));
ok(!!e && !(await linha('b2')), 'menu desligado para corretor bloqueia novos cadastros: ' + e);
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
