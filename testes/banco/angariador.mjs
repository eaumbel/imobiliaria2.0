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
const todas = migracoes(), NOVA = '20261118100000_angariacoes_angariador.sql';
for (const f of todas.filter(f => f < NOVA)) await db.exec(lerMig(f));
const M = '11111111-1111-1111-1111-111111111111', CO = '22222222-2222-2222-2222-222222222222', A = '33333333-3333-3333-3333-333333333333', B = '44444444-4444-4444-4444-444444444444', X = '55555555-5555-5555-5555-555555555555', Z = '66666666-6666-6666-6666-666666666666';
await db.exec(`insert into auth.users (id) values ('${M}'), ('${CO}'), ('${A}'), ('${B}'), ('${X}'), ('${Z}');
  insert into public.perfis (id, login, nome, perfil) values ('${M}', 'gil', 'Gil Master', 'master'), ('${CO}', 'cami', 'Camila Coord', 'coordenador'),
   ('${A}', 'ana', 'Ana Corretora', 'corretor'), ('${B}', 'beto', 'Beto Corretor', 'corretor'), ('${X}', 'xavi', 'Xavi Inativo', 'corretor'), ('${Z}', 'zeca', 'Zeca Saiu', 'corretor');
  update public.perfis set ativo = false where id = '${X}';`);
async function como(uid, fn, papel = 'authenticated') {
  await db.exec(`reset role; select set_config('test.uid', '${uid || ''}', false); set role ${papel};`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const erroDe = async fn => { try { await fn(); return null; } catch (e) { return (e.code || '') + ' ' + e.message; } };
const up = (uid, id, d) => como(uid, () => q(`insert into public.angariacoes (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data returning *`, [id, JSON.stringify(d)]));
const linha = async id => (await q(`select * from public.angariacoes where id = $1`, [id]))[0];
const ve = async uid => (await como(uid, () => q(`select id from public.angariacoes order by id`))).map(r => r.id);
const base = {dataAngariacao: '2026-11-10', exclusividade: 'nao'};

// ---- antes da migração nova: angariações antigas (sem angariador)
await up(A, 'antiga1', {...base, referencia: 'OLD-1'});
await up(Z, 'antiga2', {...base, referencia: 'OLD-2'});
await db.exec(`delete from public.perfis where id = '${Z}'`);   // quem cadastrou a antiga2 saiu do sistema
// ---- aplica a migração nova (2x: idempotente)
for (let i = 0; i < 2; i++) { const e = await erroDe(() => db.exec(fs.readFileSync(MIG + NOVA, 'utf8'))); ok(!e, `migração do angariador roda (${i + 1}ª vez) ${e || ''}`); }
let l = await linha('antiga1');
ok(l.data.angariadorId === A && l.data.angariadorNome === 'Ana Corretora' && l.data.corretorId === A, 'angariação antiga: angariador = quem cadastrou');
l = await linha('antiga2');
ok(!l.data.angariadorId, 'angariação antiga de usuário removido: migração não quebra e deixa sem angariador');

// ---- novas regras
await up(A, 'c1', {...base, referencia: 'AP-C', angariadorId: B});
l = await linha('c1');
ok(l.data.corretorId === A && l.data.angariadorId === A, 'CORRETOR não escolhe angariador: tentou Beto, servidor grava a própria Ana');
await up(CO, 'n1', {...base, referencia: 'AP-1', angariadorId: B});
l = await linha('n1');
ok(l.data.corretorId === CO && l.data.angariadorId === B && l.data.angariadorNome === 'Beto Corretor', 'coordenador cadastra com Beto como angariador (nome vem do servidor)');
await up(A, 'n2', {...base, referencia: 'AP-2', angariadorNome: 'Falso'});
l = await linha('n2');
ok(l.data.angariadorId === A && l.data.angariadorNome === 'Ana Corretora', 'sem escolher, angariador = quem cadastra; nome não é forjável');
await up(CO, 'n3', {...base, referencia: 'AP-3', angariadorId: M});
ok((await linha('n3')).data.angariadorId === M, 'coordenador escolhe o Master como angariador');
ok(JSON.stringify(await ve(B)) === '["n1"]', 'Beto (angariador) vê a angariação que a coordenadora cadastrou para ele: ' + await ve(B));
ok(JSON.stringify(await ve(A)) === '["antiga1","c1","n2"]', 'Ana vê só as dela (não vê a do Beto): ' + await ve(A));
let e = await erroDe(() => up(B, 'n1', {...base, referencia: 'MUDEI', angariadorId: B}));
ok((await linha('n1')).data.referencia === 'AP-1', 'angariador que não cadastrou não edita (só vê): ' + e);
await up(M, 'n1', {...base, referencia: 'AP-1', angariadorId: A});
l = await linha('n1');
ok(l.data.angariadorId === A && l.data.angariadorNome === 'Ana Corretora' && l.data.corretorId === CO, 'master troca o angariador; cadastrante intacto');
ok(JSON.stringify(await ve(B)) === '[]', 'Beto deixa de ver quando deixa de ser o angariador');
await up(CO, 'n1', {...base, referencia: 'AP-1 editada'});
ok((await linha('n1')).data.angariadorId === A, 'editar sem mandar angariador mantém o atual');
await up(A, 'c1', {...base, referencia: 'AP-C editada', angariadorId: B});
l = await linha('c1');
ok(l.data.referencia === 'AP-C editada' && l.data.angariadorId === A, 'corretor edita a própria, mas não consegue trocar o angariador');
// validações
e = await erroDe(() => up(CO, 'v1', {...base, referencia: 'V', angariadorId: X}));
ok(/inativo/.test(e || ''), 'angariador inativo não pode ser escolhido: ' + e);
e = await erroDe(() => up(CO, 'v2', {...base, referencia: 'V', angariadorId: '99999999-9999-9999-9999-999999999999'}));
ok(/não encontrado/.test(e || ''), 'angariador inexistente recusado: ' + e);
e = await erroDe(() => up(CO, 'v3', {...base, referencia: 'V', angariadorId: 'qualquer-coisa'}));
ok(/Escolha o angariador/.test(e || ''), 'id inválido recusado: ' + e);
// angariador que ficou inativo depois: registro continua editável
await up(CO, 'n4', {...base, referencia: 'AP-4', angariadorId: B});
await db.exec(`update public.perfis set ativo = false where id = '${B}'`);
e = await erroDe(() => up(CO, 'n4', {...base, referencia: 'AP-4 editada', angariadorId: B}));
ok(!e && (await linha('n4')).data.referencia === 'AP-4 editada', 'angariador desativado depois não trava a edição (mantém): ' + (e || 'ok'));
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
