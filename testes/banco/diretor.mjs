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
const DI = '66666666-6666-6666-6666-666666666666';
await db.exec(`insert into auth.users (id) values ('${DI}'); insert into public.perfis (id, login, nome, perfil) values ('${DI}', 'dora', 'Dora Diretora', 'diretor');`);
ok(true, 'cadastro aceita o tipo diretor');
let e = await erroDe(() => q(`insert into auth.users (id) values ('77777777-7777-7777-7777-777777777777'); insert into public.perfis (id, login, nome, perfil) values ('77777777-7777-7777-7777-777777777777', 'x', 'X', 'chefe')`));
ok(!!e, 'tipo inexistente continua recusado');
const pode = async (uid, p) => (await como(uid, () => q(`select public.pode($1) as v`, [p])))[0].v;
const KEYS = ['diario','relatorios','agenda','conhecimento','treinamentos','ponto','vendas','contratos','angariacoes','kanban','metas','equipe','conteudo','operacaoTodos','kanbanTodos','metasEdit','usuarios'];
let dif = []; for (const k of KEYS) if ((await pode(DI, k)) !== (await pode(CO, k))) dif.push(k);
ok(!dif.length, 'padrão: Diretor = Coordenador em todas as permissões ' + dif);
await q(`insert into public.config (id, data) values ('permissoes', '{"coordenador": {"metasEdit": true, "vendas": false}}') on conflict (id) do update set data = excluded.data`);
ok(await pode(DI, 'metasEdit') === true && await pode(DI, 'vendas') === false, 'segue a coluna do Coordenador quando ela muda');
await q(`update public.config set data = '{"coordenador": {"metasEdit": true}, "diretor": {"metasEdit": false, "usuarios": true}}' where id = 'permissoes'`);
ok(await pode(DI, 'metasEdit') === false && await pode(DI, 'usuarios') === true && await pode(CO, 'usuarios') === false, 'coluna própria do Diretor vale quando alterada');
ok(await pode(A, 'equipe') === false, 'corretor inalterado');
// vê angariações/kanban de todos como coordenador
await q(`delete from public.config where id = 'permissoes'`);
const n = async uid => (await como(uid, () => q(`select count(*)::int n from public.angariacoes`)))[0].n;
await como(A, () => q(`insert into public.angariacoes (id, data) values ('a1', '{"referencia":"R1","dataAngariacao":"2026-11-10","exclusividade":"nao"}')`));
ok(await n(DI) === await n(CO) && await n(DI) === 1, 'Diretor vê os registros da equipe como o Coordenador');
const nome = (await q(`select nome from public.perfis where id = $1`, [DI]))[0].nome;
ok(nome === 'Dora Diretora', 'perfil gravado');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
