// Teste do Kanban, notificações (sininho) e Configurações
import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA, BRUNO} from './dados-ficticios.mjs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const espera = ms => new Promise(r => setTimeout(r, ms));
let {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
const log = () => page.evaluate(() => window.__log.splice(0));
const toastTxt = () => page.$$eval('#toasts .toast', t => t.map(x => x.textContent).join(' | '));
const servidorSimulado = () => page.evaluate(() => { window.__rpc = async (n, a) => {
  const r = (window.__T.kanban_cards || []).find(x => x.id === a.p_id);
  if (n === 'kanban_mover') { r.data = {...r.data, coluna: a.p_coluna, ordem: a.p_ordem}; return {data: r.data, error: null}; }
  if (n === 'kanban_comentar') { const c = {id: 'c' + Math.random(), autorId: ME.id, autorNome: ME.nome, texto: a.p_texto, ts: Date.now()}; r.data = {...r.data, comentarios: [...(r.data.comentarios || []), c]}; return {data: c, error: null}; }
  return {data: null, error: null}; }; });
await servidorSimulado();
await ir(page, 'kanban');
const colunas = await page.$$eval('.kb-col', cs => cs.map(c => c.dataset.col + ':' + c.querySelectorAll('.kb-card').length));
ok(JSON.stringify(colunas) === '["afazer:2","andamento:1","revisao:1","concluido:1"]', 'quadro com 4 etapas e os cards (arquivado escondido) → ' + colunas);
ok(await page.$eval('#bell-n', e => e.textContent) === '3', 'sininho no alto: 2 avisos não lidos + 1 prazo de hoje');
ok(/Vence hoje/.test(await page.$eval('[data-kid="k1"]', e => e.innerText)) && /Atrasado/.test(await page.$eval('[data-kid="k3"]', e => e.innerText)), 'prazos no card: vence hoje / atrasado');
// sininho
await page.click('#bell'); await espera(200);
let painel = await page.$eval('#nt-panel', e => e.innerText);
ok(/Prazos/i.test(painel) && /O prazo vence hoje/.test(painel) && /Camila Duarte comentou/.test(painel) && /há 12 min/.test(painel), 'painel: prazos e atividade com autor e tempo');
ok(await page.$eval('#bell-n', e => e.textContent) === '2', 'ao abrir, o prazo conta como visto (fica 2)');
await page.screenshot({path: OUT + '/kb-sininho.png'});
await log();
await page.click('[data-act="nt-abrir"][data-id="n1"]'); await espera(300);
let l = await log();
ok(l.some(x => x[0] === 'update' && x[1] === 'notificacoes' && x[2].lida === true), 'clicar no aviso marca como lido');
ok(await page.$('#kb-form') && await page.$eval('#kb-tit', e => e.value) === 'Enviar proposta do apto Gleba Palhano' && await page.$eval('#nt-panel', e => e.hidden), 'e abre o card do aviso');
ok(await page.$eval('#bell-n', e => e.textContent) === '1', 'contador diminui');
// comentar

await page.fill('#kb-com-txt', 'Vou ligar para a cliente hoje.'); await page.click('[data-act="kan-comentar"]'); await espera(300);
l = await log();
ok(l.some(x => x[0] === 'rpc' && x[1] === 'kanban_comentar' && x[2].p_id === 'k1' && x[2].p_texto === 'Vou ligar para a cliente hoje.'), 'comentário enviado pela função do servidor');
ok(/Vou ligar para a cliente hoje/.test(await page.$eval('#kb-coms', e => e.innerText)) && await page.$eval('#kb-com-txt', e => e.value) === '', 'comentário aparece no card e o campo limpa');
await page.keyboard.press('Escape');
// criar card
await page.click('#top-actions [data-act="kan-novo"]'); await espera(200);
await page.fill('#kb-tit', 'Agendar vistoria do apartamento');
await page.selectOption('#kb-resp', ANA);
ok(await page.$eval(`#kb-part input[value="${ANA}"]`, e => e.disabled), 'responsável escolhido sai da lista de participantes');
await page.check(`#kb-part input[value="${BRUNO}"]`);
await page.fill('#kb-prazo', '2026-11-18'); await page.selectOption('#kb-prio-f', 'urgente');
await page.click('.kb-etq-op:has-text("Cliente")');
await page.fill('#kb-chk-novo', 'Confirmar horário'); await page.keyboard.press('Enter');
await page.click('#kb-salvar'); await espera(300);
l = await log(); const ins = l.find(x => x[0] === 'insert' && x[1] === 'kanban_cards');
const d = ins?.[2]?.data || {};
ok(d.titulo === 'Agendar vistoria do apartamento' && d.responsavelId === ANA && JSON.stringify(d.participantes) === JSON.stringify([BRUNO]) && d.prazo === '2026-11-18' && d.prioridade === 'urgente'
  && JSON.stringify(d.etiquetas) === '["Cliente"]' && d.checklist?.[0]?.texto === 'Confirmar horário' && d.coluna === 'afazer', 'novo card gravado com todos os campos → ' + JSON.stringify(d).slice(0, 150));
ok(await page.$$eval('[data-col="afazer"] .kb-card', c => c.length) === 3 && !(await page.$('#kb-form')), 'card aparece na primeira etapa e o formulário fecha');
// arrastar e soltar
await page.dragAndDrop('[data-kid="k2"]', '[data-col="revisao"] .kb-lista'); await espera(400);
l = await log();
ok(l.some(x => x[0] === 'rpc' && x[1] === 'kanban_mover' && x[2].p_id === 'k2' && x[2].p_coluna === 'revisao'), 'arrastar o card para outra etapa chama o servidor');
ok(await page.$$eval('[data-col="revisao"] .kb-card', c => c.length) === 2, 'card aparece na nova etapa');
// configurações: passo a passo e exigências
await ir(page, 'configuracoes'); await page.click('[data-act="cfg-tab"][data-v="kanban"]'); await page.waitForTimeout(200);
ok(await page.$eval('#nav', e => /Configurações/.test(e.innerText)), 'menu Configurações aparece para o Master');
await page.check('input[data-kc="fluxo"][value="sequencial"]'); await espera(300);
await page.fill('#kc-lim-1', '1');
await page.check('input[data-kc="exige"][data-x="responsavel"][data-i="2"]');
ok(!(await page.$eval('#kc-sujo', e => e.hidden)), 'aviso de alterações não salvas');
ok(/A fazer → Em andamento\b/.test(await page.$eval('.kc-previa', e => e.innerText)), 'prévia mostra o caminho passo a passo');
await page.click('[data-act="kc-del-col"][data-i="0"]'); await espera(200);
ok(/tem \d card/.test(await toastTxt()), 'não remove etapa que tem cards');
await page.click('[data-act="kc-add-col"]'); await espera(200); await page.fill('#kc-nome-4', 'Arquivo morto');
await page.click('[data-act="kc-salvar"]'); await espera(300);
l = await log(); const cfg = l.find(x => x[0] === 'upsert' && x[1] === 'config')?.[2]?.data;
ok(cfg && cfg.fluxo === 'sequencial' && cfg.colunas[1].limite === 1 && cfg.colunas[2].exige?.responsavel === true && cfg.colunas[4].nome === 'Arquivo morto' && cfg.colunas.length === 5, 'configurações salvas (passo a passo, limite, exigência, nova etapa)');
await page.screenshot({path: OUT + '/kb-config.png', fullPage: true});
// regras valendo no quadro
await ir(page, 'kanban');
ok(await page.$$eval('.kb-col', c => c.length) === 5 && /Passo a passo ativo/.test(await page.$eval('#view', e => e.innerText)), 'quadro com a nova etapa e o aviso do passo a passo');
await page.dragAndDrop('[data-kid="k1"]', '[data-col="concluido"] .kb-lista'); await espera(300);
l = await log();
ok(!l.some(x => x[1] === 'kanban_mover') && /não pode ir de "A fazer" para "Concluído"/.test(await toastTxt()), 'passo a passo: pular etapa é recusado com o motivo');
await page.dragAndDrop('[data-kid="k1"]', '[data-col="andamento"] .kb-lista'); await espera(300);
ok(/já está no limite de 1 card/.test(await toastTxt()), 'limite da etapa: recusado com o motivo');
await page.click('[data-kid="k4"]'); await espera(200);
const ops = await page.$$eval('#kb-col option', o => o.map(x => x.textContent + (x.disabled ? '#' : '')));
ok(ops[0].endsWith('#') === false && ops[1].endsWith('#') === false && ops[3] === 'Concluído', 'no card: etapas liberadas (sequencial com volta) → ' + ops.join(', '));
await page.keyboard.press('Escape');
// notificação chegando em tempo real
await page.evaluate(() => { window.__T.notificacoes.unshift({id: 'n9', usuario: '00000000-0000-4000-8000-000000000001', tipo: 'atribuicao', titulo: 'Você foi incluído em “Novo card”', texto: '', card_id: 'k2', ator_nome: 'Ana Ribeiro', lida: false, criado_em: new Date().toISOString()}); return loadTable('notificacoes'); });
await espera(200);
ok(/Você foi incluído em “Novo card”/.test(await toastTxt()) && await page.$eval('#bell-n', e => e.textContent) === '2', 'aviso novo em tempo real: mostra na tela e soma no sininho');
ok(await page.$eval('#bell', e => e.classList.contains('tocou')), 'sininho balança');
ok(!erros.length, 'sem erros de JavaScript (Master) ' + JSON.stringify(erros));
await browser.close();
// corretora
({browser, page, erros} = await abrir({usuario: ANA, escala: 1}));
await ir(page, 'kanban');
const vis = await page.$$eval('.kb-card', c => c.map(x => x.dataset.kid).sort());
ok(JSON.stringify(vis) === '["k1","k3"]', 'corretora vê só os cards em que está (k1 responsável, k3 criou) → ' + vis);
ok(!(await page.$eval('#nav', e => /Configurações/.test(e.innerText))), 'corretora não vê o menu Configurações');
await page.evaluate(() => go('configuracoes')); ok(await page.evaluate(() => state.view) !== 'configuracoes', 'nem abre pela URL');

ok(await page.$eval('#bell-n', e => e.textContent) === '3', 'sininho da corretora: 1 aviso + 2 prazos (hoje e atrasado)');
await ir(page, 'kanban'); await page.click('[data-act="kan-arq"][data-v="1"]'); await espera(200);
ok(JSON.stringify(await page.$$eval('.kb-card', c => c.map(x => x.dataset.kid))) === '["k6"]', 'arquivados');
ok(!erros.length, 'sem erros de JavaScript (corretora) ' + JSON.stringify(erros));
await browser.close();
// celular
({browser, page, erros} = await abrir({usuario: GESTOR, escala: 2, largura: 390, altura: 844, movel: true}));
await ir(page, 'kanban'); await page.screenshot({path: OUT + '/kb-celular.png'});
const larg = await page.evaluate(() => document.documentElement.scrollWidth);
ok(larg <= 390, 'celular: página sem rolagem lateral (o quadro rola dentro) → ' + larg);
const bell = await page.$eval('#bell', e => { const r = e.getBoundingClientRect(); return [r.right, r.top]; });
ok(bell[0] > 200 && bell[1] < 80, 'celular: sininho no alto, à direita ' + bell);
await page.click('#bell'); await espera(200); await page.screenshot({path: OUT + '/kb-celular-sino.png'});
const pr = await page.$eval('#nt-panel', e => { const r = e.getBoundingClientRect(); return [r.left, r.right]; });
ok(pr[0] >= 0 && pr[1] <= 390, 'celular: painel cabe na tela ' + pr);
await page.keyboard.press('Escape');
for (const v of ['vendas', 'angariacoes', 'agenda']) { await ir(page, v); const w = await page.evaluate(() => document.documentElement.scrollWidth); ok(w <= 390, `celular: ${v} sem rolagem lateral com o sininho`); }
await page.screenshot({path: OUT + '/kb-celular-vendas.png'});
ok(!erros.length, 'sem erros de JavaScript (celular) ' + JSON.stringify(erros));
await browser.close();
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
