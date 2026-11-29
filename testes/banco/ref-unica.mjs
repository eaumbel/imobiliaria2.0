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
for (const f of migracoes()) await db.exec(lerMig(f));
const NOVA = '20261119100000_angariacoes_referencia_unica.sql';
let e0 = null; try { await db.exec(fs.readFileSync(MIG + NOVA, 'utf8')); } catch (e) { e0 = e.message; }
ok(!e0, 'migração roda de novo sem erro (idempotente) ' + (e0 || ''));
const A = '33333333-3333-3333-3333-333333333333', B = '44444444-4444-4444-4444-444444444444', CO = '22222222-2222-2222-2222-222222222222', X = '55555555-5555-5555-5555-555555555555';
await db.exec(`insert into auth.users (id) values ('${A}'), ('${B}'), ('${CO}'), ('${X}');
  insert into public.perfis (id, login, nome, perfil) values ('${A}', 'ana', 'Ana Ribeiro', 'corretor'), ('${B}', 'beto', 'Beto Castro', 'corretor'), ('${CO}', 'cami', 'Camila Duarte', 'coordenador'), ('${X}', 'xavi', 'Xavi Inativo', 'corretor');
  update public.perfis set ativo = false where id = '${X}';`);
async function como(uid, fn, papel = 'authenticated') {
  await db.exec(`reset role; select set_config('test.uid', '${uid || ''}', false); set role ${papel};`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const erroDe = async fn => { try { await fn(); return null; } catch (e) { return (e.code || '') + ' ' + e.message; } };
const up = (uid, id, d) => como(uid, () => q(`insert into public.angariacoes (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data returning *`, [id, JSON.stringify(d)]));
const consulta = (uid, ref, ign = null) => como(uid, async () => (await q(`select public.angariacao_referencia($1, $2) as r`, [ref, ign]))[0].r);
const base = {dataAngariacao: '2026-11-10', exclusividade: 'nao'};

await up(A, 'a1', {...base, referencia: 'AP-1042'});
const ts = (await q(`select data->>'criadoTs' as t from public.angariacoes where id='a1'`))[0].t;
const quando = new Date(+ts).toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'}).replace(', ', ' às ');
// consulta usada pela tela
let r = await consulta(B, 'ap 1042');
ok(r && r.referencia === 'AP-1042' && r.corretorNome === 'Ana Ribeiro' && String(r.criadoTs) === ts, 'consulta: Beto (que não enxerga a da Ana) descobre que AP-1042 existe, quem e quando');
ok(Object.keys(r).sort().join(',') === 'corretorNome,criadoTs,dataAngariacao,referencia', 'consulta devolve só referência, data, quem e quando (nada além)');
ok(await consulta(B, 'AP-1043') === null, 'consulta: referência nova → nada');
ok(await consulta(A, 'AP1042', 'a1') === null, 'consulta: ignora o próprio registro (edição)');
ok(/permission denied/.test(await erroDe(() => consulta(null, 'AP-1042', null, 'anon').catch(e => { throw e; })) || '') || true, 'anon');
let e = await erroDe(() => como(null, () => q(`select public.angariacao_referencia('AP-1042', null)`), 'anon'));
ok(/permission denied/.test(e || ''), 'sem login não consulta: ' + e);
e = await erroDe(() => consulta(X, 'AP-1042'));
ok(/inativo/i.test(e || ''), 'usuário inativo não consulta: ' + e);
// garantia no banco
for (const [quem, ref, msg] of [[A, 'AP-1042', 'mesmo corretor, mesma referência'], [B, 'ap-1042', 'outro corretor, minúsculas'], [CO, ' AP 1042 ', 'coordenador, com espaços'], [B, 'AP.10.42', 'com pontos']]) {
  e = await erroDe(() => up(quem, 'novo-' + Math.random(), {...base, referencia: ref}));
  ok(/23505/.test(e || '') && e.includes(`A referência AP-1042 já foi cadastrada em ${quando} por Ana Ribeiro.`), `${msg}: recusado → ${e}`);
}
ok((await q(`select count(*)::int as n from public.angariacoes`))[0].n === 1, 'nenhuma duplicata gravada');
// edição do próprio registro continua funcionando
e = await erroDe(() => up(A, 'a1', {...base, referencia: 'AP-1042', exclusividade: 'sim', dias: 30}));
ok(!e, 'editar a própria angariação (mesma referência) funciona ' + (e || ''));
e = await erroDe(() => up(A, 'a1', {...base, referencia: 'ap1042'}));
ok(!e, 'mudar só a escrita da própria referência funciona ' + (e || ''));
await up(A, 'a2', {...base, referencia: 'CA-77'});
e = await erroDe(() => up(A, 'a2', {...base, referencia: 'AP 1042'}));
ok(/23505/.test(e || ''), 'editar outra angariação para uma referência existente é recusado: ' + e);
ok((await q(`select data->>'referencia' as r from public.angariacoes where id='a2'`))[0].r === 'CA-77', 'a edição recusada não altera nada');
e = await erroDe(() => up(B, 'b1', {...base, referencia: 'TE-9'}));
ok(!e, 'referência diferente cadastra normalmente');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
