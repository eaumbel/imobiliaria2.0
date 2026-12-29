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
const pode = async (uid, p) => (await como(uid, () => q(`select public.pode($1) as v`, [p])))[0].v;
const notas = (v = 3, n = 17) => Object.fromEntries(Array.from({length: n}, (_, i) => [i + 1, v]));
const ins = (uid, t, id, d) => como(uid, () => q(`insert into public.${t} (id, data) values ($1, $2)`, [id, d]));
const upd = (uid, t, id, d) => como(uid, () => q(`update public.${t} set data = data || $2::jsonb where id = $1 returning id`, [id, d]));
const ve = async (uid, t) => (await como(uid, () => q(`select id from public.${t} order by id`))).map(r => r.id).join(',');
const dado = async (t, id) => (await q(`select data from public.${t} where id = $1`, [id]))[0]?.data;
const avisos = async uid => (await q(`select titulo from public.notificacoes where usuario = $1 and tipo = 'pessoas' order by criado_em`, [uid])).map(r => r.titulo);
const hoje = (await q(`select to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') d, to_char((now() at time zone 'America/Sao_Paulo') - interval '5 days', 'YYYY-MM-DD') a, to_char((now() at time zone 'America/Sao_Paulo') + interval '3 days', 'YYYY-MM-DD') f`))[0];

// permissões
ok(await pode(A, 'pessoas') && !(await pode(A, 'pessoasGestao')), 'corretor: tem o menu, não gere');
ok(await pode(CO, 'pessoasGestao') && await pode(DI, 'pessoasGestao') && await pode(M, 'pessoasGestao'), 'Coordenador, Diretor e Master gerem');
ok(await pode(A, 'imoveis') && await pode(A, 'clientes') && await pode(CO, 'comunicacao'), 'permissões anteriores preservadas');

// avaliação e autoavaliação
await ins(M, 'pessoas_avaliacoes', 'av1', {corretorId: A, data: hoje.d, auto: notas(4), enviada: true});
let d = await dado('pessoas_avaliacoes', 'av1');
ok(JSON.stringify(d.auto) === '{}' && d.enviada === false, 'gestão abre a avaliação, mas não preenche a autoavaliação');
ok((await avisos(A)).includes('Faça sua autoavaliação dos pilares'), 'corretor é avisado para fazer a autoavaliação');
ok(await ve(A, 'pessoas_avaliacoes') === 'av1' && await ve(B, 'pessoas_avaliacoes') === '', 'cada corretor vê só a própria avaliação');
ok(/42501/.test(await erroDe(() => ins(A, 'pessoas_avaliacoes', 'avx', {corretorId: B, data: hoje.d}))), 'corretor não cria avaliação de colega');
ok(/todos os pilares/.test(await erroDe(() => upd(A, 'pessoas_avaliacoes', 'av1', {auto: notas(3, 10), pilares: [1], enviada: true}))), 'não envia com pilar sem nota');
ok(/Notas inválidas/.test(await erroDe(() => upd(A, 'pessoas_avaliacoes', 'av1', {auto: {1: 5}}))), 'nota fora de 1 a 4 é recusada');
ok(/Notas inválidas/.test(await erroDe(() => upd(A, 'pessoas_avaliacoes', 'av1', {auto: {0: 3}}))), 'número de pilar inválido é recusado');
await upd(A, 'pessoas_avaliacoes', 'av1', {auto: notas(4), enviada: true, corretorId: B, data: '2020-01-01'}).catch(() => {});
await upd(A, 'pessoas_avaliacoes', 'av1', {auto: notas(4), enviada: true, data: '2020-01-01'}).catch(() => {});
d = await dado('pessoas_avaliacoes', 'av1');
ok(d.enviada === true && d.corretorId === A && d.data === hoje.d, 'corretor envia; pessoa e data não mudam');
ok((await avisos(M)).includes('Ana Corretora enviou a autoavaliação'), 'quem abriu é avisado do envio');
ok(/já foi enviada/.test(await erroDe(() => upd(A, 'pessoas_avaliacoes', 'av1', {auto: notas(1)}))), 'depois de enviada, fica travada');
await upd(CO, 'pessoas_avaliacoes', 'av1', {auto: notas(1)});
ok((await dado('pessoas_avaliacoes', 'av1')).auto[1] === 4, 'gestão não altera as notas do corretor');
await upd(CO, 'pessoas_avaliacoes', 'av1', {enviada: false});
ok((await dado('pessoas_avaliacoes', 'av1')).enviada === false, 'gestão reabre');
await upd(A, 'pessoas_avaliacoes', 'av1', {enviada: true});

// notas do gestor: escondidas até a liberação
await ins(CO, 'pessoas_notas', 'av1', {corretorId: A, notas: notas(2, 16), liberada: true, parecer: 'Segredo'});
ok((await dado('pessoas_notas', 'av1')).liberada === false, 'não dá para liberar gravando direto na tabela');
ok(await ve(A, 'pessoas_notas') === '' && await ve(B, 'pessoas_notas') === '', 'corretor NÃO lê as notas do gestor antes da liberação');
ok(await ve(M, 'pessoas_notas') === 'av1', 'gestão lê');
ok(/42501/.test(await erroDe(() => ins(A, 'pessoas_notas', 'av9', {corretorId: A, notas: {}}))), 'corretor não grava notas do gestor');
await ins(CO, 'pessoas_pdi', 'p1', {corretorId: A, avaliacaoId: 'av1', inicio: hoje.d, itens: [{pilar: 14, nota: 2, acoes: [{t: 'Feedback em D+1', ok: false}]}], liberado: true});
ok(await ve(A, 'pessoas_pdi') === '', 'PDI com notas também fica escondido até a liberação');
ok(!(await avisos(A)).includes('Seu PDI está disponível'), 'e não gera aviso antes da hora');
ok(/avaliação vieram as notas/.test(await erroDe(() => ins(CO, 'pessoas_pdi', 'p9', {corretorId: B, inicio: hoje.d, itens: [{pilar: 1, nota: 2, acoes: []}]}))), 'PDI com nota exige a avaliação de origem');
const lib = (uid, id = 'av1') => como(uid, () => q(`select public.pessoas_liberar($1) v`, [id]));
ok(/todos os pilares/.test(await erroDe(() => lib(CO))), 'liberar exige os 17 pilares com nota');
await upd(CO, 'pessoas_notas', 'av1', {notas: notas(2)});
ok(/reunião 1:1 antes/.test(await erroDe(() => lib(CO))), 'liberar exige a 1:1 registrada');
await ins(CO, 'pessoas_reunioes', 'r0', {corretorId: A, data: hoje.a, compromissos: []});
ok(/reunião 1:1 antes/.test(await erroDe(() => lib(CO))), '1:1 anterior à avaliação não vale');
await ins(CO, 'pessoas_reunioes', 'rf', {corretorId: A, data: hoje.f, compromissos: []});
ok(/reunião 1:1 antes/.test(await erroDe(() => lib(CO))), '1:1 com data futura não vale');
await ins(CO, 'pessoas_reunioes', 'r1', {corretorId: A, data: hoje.d, foco: 'Visitas', compromissos: [{t: 'Retomar 10 clientes', ok: false}]});
ok(await ve(A, 'pessoas_notas') === '', 'registrar a 1:1 não libera sozinho');
ok(/42501/.test(await erroDe(() => lib(A))), 'corretor não libera as próprias notas');
await lib(CO);
ok(await ve(A, 'pessoas_notas') === 'av1' && await ve(B, 'pessoas_notas') === '', 'depois de liberar, só o próprio corretor passa a ler');
ok(await ve(A, 'pessoas_pdi') === 'p1', 'e o PDI aparece junto');
ok((await dado('pessoas_notas', 'av1')).reuniaoId === 'r1', 'guarda qual 1:1 liberou');
ok((await avisos(A)).includes('Suas notas dos pilares foram liberadas'), 'corretor é avisado da liberação');

// PDI
ok(/PDI em andamento/.test(await erroDe(() => ins(CO, 'pessoas_pdi', 'p2', {corretorId: A, inicio: hoje.d, itens: [{pilar: 1, acoes: []}]}))), 'só um PDI em andamento por corretor');
ok(/1 a 5 pilares/.test(await erroDe(() => ins(CO, 'pessoas_pdi', 'p3', {corretorId: B, inicio: hoje.d, itens: [1, 2, 3, 4, 5, 6].map(p => ({pilar: p, acoes: []}))}))), 'no máximo 5 pilares por PDI');
const marcar = (uid, o, id, i, a, v = true) => como(uid, () => q(`select public.pessoas_marcar($1, $2, $3, $4, $5)`, [o, id, i, a, v]));
await marcar(A, 'pdi', 'p1', 0, 0);
ok((await dado('pessoas_pdi', 'p1')).itens[0].acoes[0].ok === true, 'corretor marca a ação do próprio PDI');
await marcar(A, 'reuniao', 'r1', 0, 0);
ok((await dado('pessoas_reunioes', 'r1')).compromissos[0].ok === true, 'e o compromisso da 1:1');
ok(/42501/.test(await erroDe(() => marcar(B, 'pdi', 'p1', 0, 0, false))), 'colega não marca');
ok(/Item não encontrado/.test(await erroDe(() => marcar(A, 'pdi', 'p1', 5, 0))), 'item inexistente é recusado');
ok(!(await upd(A, 'pessoas_pdi', 'p1', {status: 'concluido'})).length, 'corretor não edita nem conclui o PDI');

// feedbacks
await ins(M, 'pessoas_feedbacks', 'f1', {corretorId: A, data: hoje.d, tipo: 'reconhecimento', texto: 'Ótima exclusividade'});
ok(await ve(A, 'pessoas_feedbacks') === 'f1' && await ve(B, 'pessoas_feedbacks') === '', 'feedback: só o próprio lê');
ok(/Escreva o feedback/.test(await erroDe(() => ins(M, 'pessoas_feedbacks', 'f2', {corretorId: A, data: hoje.d, tipo: 'orientacao', texto: ' '}))), 'feedback vazio é recusado');

// ninguém gere a si mesmo
ok(/42501/.test(await erroDe(() => ins(CO, 'pessoas_feedbacks', 'f3', {corretorId: CO, data: hoje.d, tipo: 'reconhecimento', texto: 'eu'}))), 'gestão não dá feedback a si mesma');
await ins(M, 'pessoas_avaliacoes', 'av2', {corretorId: CO, data: hoje.d});
await ins(M, 'pessoas_notas', 'av2', {corretorId: CO, notas: notas(2)});
ok(await ve(CO, 'pessoas_notas') === 'av1', 'Coordenador avaliado não vê as próprias notas antes da liberação');
ok(/42501/.test(await erroDe(() => lib(CO, 'av2'))), 'nem consegue liberá-las');

// pilares editáveis (Configurações)
const cfgPil = (uid, ps) => como(uid, () => q(`insert into public.config (id, data) values ('pessoas_pilares', $1) on conflict (id) do update set data = excluded.data`, [{blocos: ['Geral'], pilares: ps}]));
const ps18 = Array.from({length: 18}, (_, i) => ({n: i + 1, nome: 'P' + (i + 1), bloco: 0, ativo: i !== 1}));
ok(/42501/.test(await erroDe(() => cfgPil(CO, ps18))) && /42501/.test(await erroDe(() => cfgPil(A, ps18))), 'só o Master altera os pilares');
await ins(M, 'pessoas_avaliacoes', 'antiga', {corretorId: B, data: hoje.d});
await cfgPil(M, ps18);
await ins(M, 'pessoas_avaliacoes', 'nova', {corretorId: B, data: hoje.d, pilares: [1]});
d = await dado('pessoas_avaliacoes', 'nova');
ok(d.pilares.length === 17 && d.pilares.includes(18) && !d.pilares.includes(2), 'avaliação nova usa os pilares ativos (o servidor define a lista)');
ok((await dado('pessoas_avaliacoes', 'antiga')).pilares.length === 17 && !(await dado('pessoas_avaliacoes', 'antiga')).pilares.includes(18), 'avaliação já aberta mantém os pilares de quando foi criada');
ok(/todos os pilares/.test(await erroDe(() => upd(B, 'pessoas_avaliacoes', 'nova', {auto: notas(3), enviada: true}))), 'falta o pilar novo: não envia');
const semDois = {...notas(3, 18)}; delete semDois[2];
await upd(B, 'pessoas_avaliacoes', 'nova', {auto: semDois, enviada: true});
await upd(B, 'pessoas_avaliacoes', 'antiga', {auto: notas(3), enviada: true});
ok((await dado('pessoas_avaliacoes', 'nova')).enviada && (await dado('pessoas_avaliacoes', 'antiga')).enviada, 'cada avaliação é conferida pela própria lista');
await ins(M, 'pessoas_notas', 'nova', {corretorId: B, notas: notas(3)}); await ins(M, 'pessoas_reunioes', 'rb', {corretorId: B, data: hoje.d, compromissos: []});
ok(/todos os pilares/.test(await erroDe(() => lib(M, 'nova'))), 'liberar também exige o pilar novo');
await upd(M, 'pessoas_notas', 'nova', {notas: semDois}); await lib(M, 'nova');
ok(await ve(B, 'pessoas_notas') === 'nova', 'com todos, libera');
await q(`update public.config set data = '{"pilares": "quebrado"}' where id = 'pessoas_pilares'`);
ok((await q(`select jsonb_array_length(public.pessoas_pilares_ativos()) n`))[0].n === 17, 'configuração inválida: volta aos 17 originais');
await q(`delete from public.config where id = 'pessoas_pilares'`);

// anônimo, usuário inativo e exclusão
ok(/42501/.test(await erroDe(() => como('', () => q(`select * from public.pessoas_notas`), 'anon'))), 'sem login não lê nada');
await q(`update public.perfis set ativo = false where id = $1`, [A]);
ok(await ve(A, 'pessoas_avaliacoes') === '' && await ve(A, 'pessoas_notas') === '', 'usuário desativado não lê');
await q(`update public.perfis set ativo = true where id = $1`, [A]);
await como(CO, () => q(`delete from public.pessoas_avaliacoes where id = 'av1'`));
ok(!(await dado('pessoas_notas', 'av1')), 'excluir a avaliação apaga as notas do gestor');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
