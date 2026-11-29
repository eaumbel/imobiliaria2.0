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
const upd = (uid, id, d) => como(uid, () => q(`update public.kanban_cards set data = $2 where id = $1 returning id`, [id, JSON.stringify(d)]));
const card = async id => (await q(`select data from public.kanban_cards where id = $1`, [id]))[0]?.data;
const ve = async uid => (await como(uid, () => q(`select id from public.kanban_cards order by id`))).map(r => r.id);
const notifs = async uid => await q(`select tipo, titulo, texto, card_id, lida, ator_nome from public.notificacoes where usuario = $1 order by criado_em, id`, [uid]);
const limpaN = () => q(`delete from public.notificacoes`);
const rpc = (uid, sql, p) => como(uid, () => q(sql, p));

// 1) criar: servidor carimba e valida
await ins(A, 'k1', {titulo: '  Ligar para o cliente  ', coluna: 'afazer', responsavelId: B, participantes: [CO, B, 'xx'], criadoPor: M, comentarios: [{texto: 'forjado'}], historico: [{acao: 'forjado'}], checklist: [{texto: 'a'}, {texto: ' '}], prioridade: 'zzz'});
let k = await card('k1');
ok(k.titulo === 'Ligar para o cliente' && k.criadoPor === A && k.criadoNome === 'Ana Corretora' && k.criadoTs > 0, 'criação: título aparado, criador carimbado pelo servidor');
ok(k.comentarios.length === 0 && k.historico.length === 1 && k.historico[0].acao === 'criou', 'comentários e histórico forjados são ignorados');
ok(JSON.stringify(k.participantes) === JSON.stringify([CO]) && k.responsavelNome === 'Beto Corretor', 'participantes sem repetir, sem o responsável e sem ids inválidos; nome do responsável do cadastro');
ok(k.checklist.length === 1 && k.checklist[0].id && k.prioridade === 'media', 'checklist limpo e prioridade padrão');
let e = await erroDe(() => ins(A, 'kx', {titulo: ' '})); ok(/Informe o título/.test(e), 'título obrigatório');
e = await erroDe(() => ins(A, 'kx', {titulo: 'x', coluna: 'naoexiste'})); ok(/não existe mais/.test(e), 'coluna inexistente recusada');
e = await erroDe(() => ins(A, 'kx', {titulo: 'x', prazo: '2026-02-31'})); ok(/Prazo inválido/.test(e), 'prazo inválido recusado');
// notificações da criação
let nb = await notifs(B), nc = await notifs(CO), na = await notifs(A);
ok(nb.length === 1 && nb[0].tipo === 'atribuicao' && /responsável por “Ligar para o cliente”/.test(nb[0].titulo) && nb[0].ator_nome === 'Ana Corretora', 'responsável recebe aviso: ' + nb[0]?.titulo);
ok(nc.length === 1 && /incluído/.test(nc[0].titulo), 'participante recebe aviso');
ok(na.length === 0, 'quem fez a ação não recebe aviso');
await limpaN();

// 2) quem vê o quê
await ins(M, 'k2', {titulo: 'Card só do master'});
ok(JSON.stringify(await ve(A)) === '["k1"]', 'Ana (criou) vê k1, não vê o card do master');
ok(JSON.stringify(await ve(B)) === '["k1"]', 'Beto (responsável) vê k1');
ok(JSON.stringify(await ve(CO)) === '["k1","k2"]', 'coordenador vê todos (kanbanTodos)');
const D = '55555555-5555-5555-5555-555555555555';
await db.exec(`insert into auth.users (id) values ('${D}'); insert into public.perfis (id, login, nome, perfil) values ('${D}', 'dani', 'Dani Corretora', 'corretor');`);
ok(JSON.stringify(await ve(D)) === '[]', 'corretor não envolvido não vê nada');
let r2 = await upd(D, 'k1', {...k, titulo: 'invasão'}); ok(r2.length === 0 && (await card('k1')).titulo !== 'invasão', 'corretor não envolvido não edita');
e = await erroDe(() => rpc(D, `select public.kanban_comentar('k1', 'oi')`)); ok(/Card não encontrado/.test(e), 'nem comenta');
let del = await como(B, () => q(`delete from public.kanban_cards where id = 'k1' returning id`)); ok(del.length === 0, 'responsável que não criou não exclui');

// 3) comentários pela função (atômicos) e aviso aos envolvidos
let com = await rpc(B, `select public.kanban_comentar('k1', '  Cliente pediu retorno amanhã ') as c`);
k = await card('k1');
ok(k.comentarios.length === 1 && k.comentarios[0].autorId === B && k.comentarios[0].texto === 'Cliente pediu retorno amanhã', 'comentário gravado com autor do servidor');
nb = await notifs(B); na = await notifs(A); nc = await notifs(CO);
ok(nb.length === 0 && na.length === 1 && na[0].tipo === 'comentario' && /Beto Corretor comentou/.test(na[0].titulo) && /retorno amanhã/.test(na[0].texto) && nc.length === 1, 'comentário avisa os outros envolvidos');
await upd(A, 'k1', {...k, comentarios: []});
ok((await card('k1')).comentarios.length === 1, 'edição normal não apaga comentários');
e = await erroDe(() => rpc(A, `select public.kanban_comentario_excluir('k1', $1)`, [k.comentarios[0].id])); ok(/Só quem escreveu/.test(e), 'não exclui comentário de outro');
await rpc(B, `select public.kanban_comentario_excluir('k1', $1)`, [k.comentarios[0].id]);
ok((await card('k1')).comentarios.length === 0, 'autor exclui o próprio comentário');
await limpaN();

// 4) mover: histórico e avisos
await rpc(B, `select public.kanban_mover('k1', 'andamento', 2)`);
k = await card('k1');
ok(k.coluna === 'andamento' && k.ordem === 2 && k.historico.at(-1).acao === 'moveu' && k.historico.at(-1).deNome === 'A fazer' && k.historico.at(-1).paraNome === 'Em andamento', 'mover grava coluna, ordem e histórico');
na = await notifs(A); ok(na.length === 1 && na[0].tipo === 'movimento' && /de “A fazer” para “Em andamento”/.test(na[0].texto), 'movimento avisa: ' + na[0]?.texto);
await limpaN();
await rpc(B, `select public.kanban_mover('k1', 'concluido', 1)`);
ok((await card('k1')).concluidoTs > 0, 'coluna final marca a conclusão');
await rpc(B, `select public.kanban_mover('k1', 'andamento', 1)`);
ok(!(await card('k1')).concluidoTs, 'sair da coluna final tira a conclusão');

// 5) passo a passo (sequencial) e exigências
const cfg = c => q(`insert into public.config (id, data) values ('kanban', $1) on conflict (id) do update set data = excluded.data`, [JSON.stringify(c)]);
const COLS = [{id: 'a', nome: 'Entrada'}, {id: 'b', nome: 'Visita', limite: 1, exige: {responsavel: true, prazo: true}}, {id: 'c', nome: 'Proposta', exige: {checklist: true, descricao: true}}, {id: 'd', nome: 'Fechado', final: true}];
await cfg({colunas: COLS, fluxo: 'sequencial', voltar: true});
await ins(A, 's1', {titulo: 'Seq', coluna: 'a'});
e = await erroDe(() => rpc(A, `select public.kanban_mover('s1', 'c', 1)`)); ok(/não pode ir de "Entrada" para "Proposta"/.test(e), 'sequencial: não pula etapa → ' + e);
e = await erroDe(() => rpc(A, `select public.kanban_mover('s1', 'b', 1)`)); ok(/precisa ter um responsável/.test(e), 'exigência: responsável');
k = await card('s1'); await upd(A, 's1', {...k, responsavelId: A});
e = await erroDe(() => rpc(A, `select public.kanban_mover('s1', 'b', 1)`)); ok(/precisa ter um prazo/.test(e), 'exigência: prazo');
k = await card('s1'); await upd(A, 's1', {...k, prazo: '2026-12-01'});
await rpc(A, `select public.kanban_mover('s1', 'b', 1)`); ok((await card('s1')).coluna === 'b', 'com responsável e prazo, avança uma etapa');
await ins(A, 's2', {titulo: 'Seq2', coluna: 'a', responsavelId: A, prazo: '2026-12-02'});
e = await erroDe(() => rpc(A, `select public.kanban_mover('s2', 'b', 1)`)); ok(/já está no limite de 1 card/.test(e), 'limite da coluna (WIP) respeitado');
k = await card('s1'); e = await erroDe(() => rpc(A, `select public.kanban_mover('s1', 'c', 1)`)); ok(/precisa ter uma descrição/.test(e), 'exigência: descrição');
await upd(A, 's1', {...k, descricao: 'ok', checklist: [{texto: 'doc', feito: false}]});
e = await erroDe(() => rpc(A, `select public.kanban_mover('s1', 'c', 1)`)); ok(/itens do checklist/.test(e), 'exigência: checklist completo');
k = await card('s1'); await upd(A, 's1', {...k, checklist: [{texto: 'doc', feito: true}], descricao: 'ok'});
await rpc(A, `select public.kanban_mover('s1', 'c', 1)`); ok((await card('s1')).coluna === 'c', 'checklist completo e descrição: avança');
await rpc(A, `select public.kanban_mover('s1', 'a', 1)`); ok((await card('s1')).coluna === 'a', 'sequencial com "voltar": pode voltar');
await cfg({colunas: COLS, fluxo: 'sequencial', voltar: false});
await rpc(A, `select public.kanban_mover('s1', 'b', 1)`);
e = await erroDe(() => rpc(A, `select public.kanban_mover('s1', 'a', 1)`)); ok(/não pode ir/.test(e), 'sequencial sem "voltar": não volta');
// personalizado + gestor livre
await cfg({colunas: COLS, fluxo: 'personalizado', transicoes: {a: ['b'], b: ['d', 'a']}, gestorLivre: true});
await ins(A, 'p1', {titulo: 'P', coluna: 'a'});
e = await erroDe(() => rpc(A, `select public.kanban_mover('p1', 'd', 1)`)); ok(/não pode ir de "Entrada" para "Fechado"/.test(e), 'personalizado: transição não liberada é recusada');
await rpc(CO, `select public.kanban_mover('p1', 'd', 1)`); ok((await card('p1')).coluna === 'd', 'gestor livre: coordenador pula o passo a passo');
// arquivados não contam no limite
k = await card('s1'); await upd(A, 's1', {...k, arquivado: true});
await rpc(A, `select public.kanban_mover('s2', 'b', 1)`); ok((await card('s2')).coluna === 'b', 'card arquivado libera a vaga da coluna');
e = await erroDe(async () => { const x = await card('s1'); await upd(A, 's1', {...x, arquivado: false}); }); ok(/no limite/.test(e), 'desarquivar numa coluna cheia é recusado');
// notificações desligadas
await limpaN();
await cfg({colunas: COLS, notificar: {movimento: false}});
await rpc(A, `select public.kanban_mover('k1', 'b', 1)`).catch(() => {});
await ins(A, 'n1', {titulo: 'N', coluna: 'a'});
k = await card('n1'); await upd(A, 'n1', {...k, responsavelId: B});
nb = await notifs(B); ok(nb.length === 1 && nb[0].tipo === 'atribuicao', 'movimento desligado na configuração não avisa; atribuição continua');
await limpaN();
k = await card('n1'); await upd(A, 'n1', {...k, responsavelId: '', participantes: []});
nb = await notifs(B); ok(nb.length === 1 && /Você saiu/.test(nb[0].titulo), 'quem é tirado do card é avisado');

// 6) notificações: cada um só as próprias; não cria nem forja
await limpaN(); await ins(A, 'n2', {titulo: 'X', responsavelId: B});
ok((await como(A, () => q(`select * from public.notificacoes`))).length === 0, 'Ana não vê o aviso do Beto');
ok((await como(B, () => q(`select * from public.notificacoes`))).length === 1, 'Beto vê o seu');
e = await erroDe(() => como(A, () => q(`insert into public.notificacoes (usuario, tipo, titulo) values ($1, 'x', 'forjada')`, [B]))); ok(!!e, 'ninguém cria notificação pela tela');
e = await erroDe(() => como(B, () => q(`update public.notificacoes set titulo = 'mudado'`))); ok(!!e, 'não altera o texto da notificação');
await como(B, () => q(`update public.notificacoes set lida = true`)); ok((await notifs(B))[0].lida === true, 'marca como lida');
let apagou = await como(A, () => q(`delete from public.notificacoes returning id`)); ok(apagou.length === 0, 'não apaga as dos outros');
await como(B, () => q(`delete from public.notificacoes`)); ok((await notifs(B)).length === 0, 'apaga as próprias');
// exclusão do card avisa
await como(A, () => q(`delete from public.kanban_cards where id = 'n2'`));
nb = await notifs(B); ok(nb.length === 1 && nb[0].tipo === 'exclusao' && nb[0].card_id === null, 'excluir o card avisa os envolvidos');
// anon
e = await erroDe(() => como(null, () => q(`select * from public.kanban_cards`), 'anon')); ok(!!e, 'visitante sem login não acessa cards');
// permissões padrão
const pode = async (uid, p) => (await como(uid, () => q(`select public.pode($1) as v`, [p])))[0].v;
ok(await pode(A, 'kanban') && !(await pode(A, 'kanbanTodos')) && await pode(CO, 'kanbanTodos'), 'permissões padrão: kanban para todos, ver todos só gestores');
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
