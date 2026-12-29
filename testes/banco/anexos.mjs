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
const ins = (uid, id, d) => como(uid, () => q(`insert into public.kanban_cards (id, data) values ($1, $2)`, [id, JSON.stringify(d)]));
const card = async id => (await q(`select data from public.kanban_cards where id = $1`, [id]))[0]?.data;
const up = (uid, nome) => como(uid, () => q(`insert into storage.objects (bucket_id, name) values ('kanban', $1) returning name`, [nome]));
const ler = uid => como(uid, () => q(`select name from storage.objects where bucket_id = 'kanban' order by name`));
const rpc = (uid, sql, p) => como(uid, () => q(sql, p));
const D = '55555555-5555-5555-5555-555555555555';
await db.exec(`insert into auth.users (id) values ('${D}'); insert into public.perfis (id, login, nome, perfil) values ('${D}', 'dani', 'Dani', 'corretor');`);
ok((await q(`select public from storage.buckets where id = 'kanban'`))[0]?.public === false, 'armazenamento privado "kanban" criado');
await ins(A, 'k1', {titulo: 'Card da Ana', responsavelId: B, anexos: [{path: 'forjado'}]});
ok((await card('k1')).anexos.length === 0, 'anexos forjados na criação são ignorados');
await up(A, 'k1/x1-contrato.pdf');
let e = await erroDe(() => up(D, 'k1/x2-invasao.pdf')); ok(!!e, 'quem não está no card não envia arquivo para ele');
let a = (await rpc(A, `select public.kanban_anexo_registrar('k1', $1) as a`, [JSON.stringify({path: 'k1/x1-contrato.pdf', nome: 'Contrato.pdf', tipo: 'application/pdf', tamanho: 1234, porId: D})]))[0].a;
let k = await card('k1');
ok(k.anexos.length === 1 && k.anexos[0].nome === 'Contrato.pdf' && k.anexos[0].porId === A && k.anexos[0].porNome === 'Ana Corretora' && k.anexos[0].ts > 0, 'anexo registrado com autor e horário do servidor');
const nb = await q(`select tipo, titulo, texto from public.notificacoes where usuario = $1 and tipo = 'anexo'`, [B]);
ok(nb.length === 1 && /anexou um arquivo/.test(nb[0].titulo) && nb[0].texto === 'Contrato.pdf', 'envolvidos avisados no sininho: ' + nb[0]?.titulo);
e = await erroDe(() => rpc(A, `select public.kanban_anexo_registrar('k1', $1)`, [JSON.stringify({path: 'k1/nao-existe.pdf'})])); ok(/não chegou ao servidor/.test(e), 'arquivo que não foi enviado é recusado');
e = await erroDe(() => rpc(A, `select public.kanban_anexo_registrar('k1', $1)`, [JSON.stringify({path: 'outro/x1-contrato.pdf'})])); ok(/Arquivo inválido/.test(e), 'arquivo de outro card recusado');
e = await erroDe(() => rpc(D, `select public.kanban_anexo_registrar('k1', $1)`, [JSON.stringify({path: 'k1/x1-contrato.pdf'})])); ok(/Card não encontrado/.test(e), 'quem não está no card não registra');
// leitura dos arquivos
ok((await ler(B)).length === 1 && (await ler(CO)).length === 1 && (await ler(D)).length === 0, 'arquivo: envolvido e coordenador abrem; os outros não');
// edição normal não mexe nos anexos
await como(B, () => q(`update public.kanban_cards set data = $2 where id = $1`, ['k1', JSON.stringify({...k, anexos: []})]));
ok((await card('k1')).anexos.length === 1, 'editar o card não apaga anexos');
// remover
await up(B, 'k1/x3-foto.jpg');
const a2 = (await rpc(B, `select public.kanban_anexo_registrar('k1', $1) as a`, [JSON.stringify({path: 'k1/x3-foto.jpg', nome: 'foto.jpg'})]))[0].a;
e = await erroDe(() => rpc(B, `select public.kanban_anexo_remover('k1', $1)`, [a.id])); ok(/Só quem anexou/.test(e), 'responsável não remove o anexo de outra pessoa');
let r = (await rpc(B, `select public.kanban_anexo_remover('k1', $1) as a`, [a2.id]))[0].a; ok(r.path === 'k1/x3-foto.jpg' && (await card('k1')).anexos.length === 1, 'quem anexou remove o próprio');
r = (await rpc(A, `select public.kanban_anexo_remover('k1', $1) as a`, [a.id]))[0].a; ok(r && (await card('k1')).anexos.length === 0, 'quem criou o card remove qualquer anexo');
// apagar arquivo no armazenamento
let del = await como(D, () => q(`delete from storage.objects where name = 'k1/x1-contrato.pdf' returning name`)); ok(del.length === 0, 'estranho não apaga arquivo');
del = await como(B, () => q(`delete from storage.objects where name = 'k1/x3-foto.jpg' returning name`)); ok(del.length === 1, 'quem enviou apaga o próprio arquivo');
del = await como(A, () => q(`delete from storage.objects where name = 'k1/x1-contrato.pdf' returning name`)); ok(del.length === 1, 'quem criou o card apaga os arquivos dele');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
