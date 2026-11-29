// Teste do Diário de bordo: análise com IA (função simulada) e lançamentos automáticos gravados em paralelo
import {abrir, ir} from './capturar.mjs';
import {ANA} from './dados-ficticios.mjs';
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const {browser, page, erros} = await abrir({usuario: ANA, escala: 1});
await page.route('**/functions/v1/diario-ia', route => route.fulfill({contentType: 'application/json', body: JSON.stringify({
  analise: {escala: 100, nota: 82, confianca: 'alta', nota_motivo: 'Dia produtivo.', diagnostico: {o_que_aconteceu: 'Venda e visita.', produtividade: 'Alta.', principal_avanco: 'Venda.', principal_problema: 'Leads sem retorno.', atencao_amanha: 'Proposta.'},
    pontos_fortes: [], pontos_fracos: [], plano_acao: [{prioridade: 'alta', acao: 'Enviar proposta', conclusao: 'Enviada'}], desafio: 'x', pergunta_reflexao: 'y', fatos: ['1 venda'], interpretacoes: [], lacunas: [], oportunidades_perdidas: [], pilares: [], tecnicas: [], nota_detalhes: [], melhorar_diario: []},
  registros: [{tipo: 'venda', valor: 300000, cliente: 'Luciana', imovel: 'Casa Jardim'}, {tipo: 'visita', cliente: 'Fernanda', imovel: 'Apto Gleba', tipoVisita: 'Venda'}, {tipo: 'agenda', cliente: 'Marcos', data: '2026-11-15', hora: '10:00'}]})}));
const tempos = await page.evaluate(() => {
  window.__gravacoes = [];
  const f = window.__fake.from;
  window.__fake.from = t => { const q = f(t); return {...q, upsert: async (...a) => { const ini = performance.now(); await new Promise(r => setTimeout(r, 150)); window.__gravacoes.push({t, ini, fim: performance.now()}); return {error: null}; }}; };
  return true;
});
await ir(page, 'diario');
await page.fill('#di-texto', 'Hoje fechei a venda da casa no Jardim para a Luciana por 300 mil, visitei o apartamento com a Fernanda e agendei visita com o Marcos amanhã às 10h.');
const t0 = Date.now();
await page.click('[data-act="di-analisar"], button:has-text("Analisar meu dia")');
await page.waitForFunction(() => /Relatório pronto/.test([...document.querySelectorAll('.toast')].map(t => t.textContent).join(' ')), null, {timeout: 20000});
const g = await page.evaluate(() => window.__gravacoes);
const lanc = g.filter(x => ['vendas', 'visitas', 'agenda'].includes(x.t));
const sobrepoe = lanc.length === 3 && Math.max(...lanc.map(x => x.ini)) < Math.min(...lanc.map(x => x.fim));
ok(lanc.length === 3 && sobrepoe, `3 lançamentos gravados ao mesmo tempo (${lanc.map(x => x.t).join(', ')}; ${Math.round(Math.max(...lanc.map(x => x.fim)) - Math.min(...lanc.map(x => x.ini)))} ms no total, antes seriam ~450 ms)`);
const d = await page.evaluate(() => { const r = [...S.diario.values()].find(x => x.corretorId === ME.id && x.data === state.diario.data); return {nota: r?.analise?.nota, acoes: (r?.acoes || []).map(a => a.tipo + ':' + a.ok)}; });
ok(d.nota === 82 && d.acoes.join(',') === 'venda:true,visita:true,agenda:true', 'diário salvo com a análise e os lançamentos na ordem do relatório: ' + d.acoes.join(', '));
ok(/3 registro\(s\) lançado/.test(await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' '))), 'aviso: "Relatório pronto e 3 registro(s) lançado(s)"');
ok(!erros.length, 'sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
ok(/Relatório pronto \(\d+ s\)/.test(await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' '))), 'aviso de sucesso mostra o tempo da análise');
await browser.close();
// ---- falhas: ficam gravadas no diário e aparecem no lugar de "Ainda sem análise"
for (const [nome, resposta, esperado] of [
  ['erro da IA', {status: 502, contentType: 'application/json', body: JSON.stringify({erro: 'A análise saiu cortada (limite de tamanho atingido no modelo gemini-flash-latest, raciocínio desligado). Tente de novo.'})}, /saiu cortada/],
  ['Supabase encerra por tempo (sem JSON)', {status: 504, contentType: 'text/plain', body: 'upstream request timeout'}, /encerrou a operação por demorar demais/],
  ['limite de recursos (546)', {status: 546, contentType: 'text/plain', body: 'WORKER_LIMIT'}, /limite de recursos/],
]) {
  const {browser, page, erros} = await abrir({usuario: ANA, escala: 1});
  await page.route('**/functions/v1/diario-ia', async route => { await new Promise(r => setTimeout(r, 1200)); route.fulfill(resposta); });
  await ir(page, 'diario');
  await page.fill('#di-texto', 'Ontem realizei fotos de uma nova captação de um sobrado em fase final de construção e uma reunião de alinhamento.');
  await page.click('button:has-text("Analisar meu dia")');
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => /Analisar meu dia/.test(b.textContent) && !b.disabled), null, {timeout: 15000});
  await page.waitForTimeout(400);
  const caixa = await page.evaluate(() => { const b = [...document.querySelectorAll('#view .ang-dup')].find(x => /não foi concluída/.test(x.textContent)); return b ? b.textContent.replace(/\s+/g, ' ').trim() : ''; });
  ok(esperado.test(caixa) && /depois de \d+ s/.test(caixa) && /análise anterior/.test(caixa) && /Diagnóstico sincero/.test(await page.$eval('#view', v => v.textContent)),
    `${nome} (dia que já tinha análise): aviso da falha com motivo e tempo, e a análise anterior continua → ${caixa.slice(0, 120)}…`);
  // dia sem análise anterior: o aviso substitui "Ainda sem análise"
  await page.evaluate(() => { const r = [...S.diario.values()].find(x => x.corretorId === ME.id && x.data === state.diario.data); delete r.analise; render(); });
  const t2 = await page.$eval('#view', v => v.textContent);
  ok(/A análise não foi concluída/.test(t2) && !/Ainda sem análise/.test(t2), `${nome} (dia sem análise): aviso no lugar de "Ainda sem análise"`);
  const gravado = await page.evaluate(() => [...S.diario.values()].find(x => x.corretorId === ME.id && x.data === state.diario.data)?.analiseErro);
  ok(gravado && esperado.test(gravado.msg) && gravado.seg >= 1, `${nome}: falha gravada no registro do diário (${gravado?.seg} s)`);
  if (nome === 'erro da IA') await page.screenshot({path: (process.argv[2] || '.') + '/diario-falha.png'});
  ok(!erros.length, `${nome}: sem erros de JavaScript`);
  await browser.close();
}
// ---- Fusão com o Diário Águia: Configurações e técnicas com exemplo de frase ----
{
  const {GESTOR} = await import('./dados-ficticios.mjs');
  const {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
  // simula quem estava com o prompt padrão antigo salvo
  await page.evaluate(() => { S.config.set('diario', {...(S.config.get('diario') || {}), prompt: PROMPT_ANTERIOR}); });
  await ir(page, 'diario');
  await page.click('button:has-text("Configurações")'); await page.waitForTimeout(300);
  const pil = await page.$eval('#dc-pil', e => e.value.split('\n'));
  ok(pil.length === 12 && pil[0].startsWith('Disciplina comercial:') && pil[11].startsWith('Ética e reputação:'), 'Configurações: card "Pilares inegociáveis" com os 12 pilares do Diário Águia');
  ok(/Seja específico\. Substitua frases vagas/.test(await page.$eval('#dc-prompt', e => e.value)), 'Configurações: quem tinha o prompt antigo vê o novo prompt do mentor');
  await page.screenshot({path: (process.argv[2] || '.') + '/diario-config.png', fullPage: true});
  await page.fill('#dc-pil', 'Pontualidade: chegar no horário\nFollow-up: retornar em 24 h');
  const salvos = [];
  await page.evaluate(() => { const f = window.__fake.from; window.__fake.from = t => { const q = f(t); return {...q, upsert: async (r) => { window.__ultimo = r; return {error: null}; }}; }; });
  await page.click('#dc-save'); await page.waitForTimeout(400);
  const ult = await page.evaluate(() => window.__ultimo);
  ok(ult?.id === 'diario' && JSON.stringify(ult.data.pilares) === JSON.stringify(['Pontualidade: chegar no horário', 'Follow-up: retornar em 24 h']) && /Seja específico/.test(ult.data.prompt), 'salvar grava os pilares editados (e o prompt novo)');
  await page.fill('#dc-pil', ''); await page.click('#dc-save'); await page.waitForTimeout(200);
  ok(await page.$eval('#dc-pil', e => e.classList.contains('err')), 'pilares vazios não são aceitos');
  // técnicas com situação e exemplo de frase no relatório
  await page.evaluate(() => { const r = [...S.diario.values()].find(x => x.analise?.diagnostico); r.analise.tecnicas = [{tecnica: 'Rotulagem (Chris Voss)', situacao: 'Cliente hesitou no preço', como_aplicar: 'Nomeie a emoção antes de argumentar.', exemplo_frase: 'Parece que o valor ainda te preocupa.'}]; state.diario.tab = 'relatorio'; render(); });
  await page.click('button:has-text("Relatório")').catch(() => {}); await page.waitForTimeout(300);
  const tt = await page.evaluate(() => { const d = [...document.querySelectorAll('#view details')].find(x => /Técnicas comerciais/.test(x.textContent)); if (d) d.open = true; return d ? d.textContent.replace(/\s+/g, ' ') : ''; });
  ok(/Rotulagem \(Chris Voss\)/.test(tt) && /Situação: Cliente hesitou no preço/.test(tt) && /“Parece que o valor ainda te preocupa\.”/.test(tt), 'relatório mostra a técnica com situação e exemplo de frase');
  ok(!erros.length, 'Configurações e relatório: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---- Opção B: depois da análise, o campo "Como foi o seu dia?" fica vazio ----
{
  const {browser, page, erros} = await abrir({usuario: ANA, escala: 1});
  let chamadas = [];
  await page.route('**/functions/v1/diario-ia', async route => { chamadas.push(JSON.parse(route.request().postData()).texto); route.fulfill({contentType: 'application/json', body: JSON.stringify({analise: {escala: 100, nota: 75, confianca: 'media', nota_motivo: 'ok', diagnostico: {o_que_aconteceu: 'a', produtividade: 'b', principal_avanco: 'c', principal_problema: 'd', atencao_amanha: 'e'}, pontos_fortes: [], pontos_fracos: [], plano_acao: [], desafio: '', pergunta_reflexao: '', fatos: [], interpretacoes: [], lacunas: [], oportunidades_perdidas: [], pilares: [], tecnicas: [], nota_detalhes: [], melhorar_diario: []}, registros: []})}); });
  await ir(page, 'diario');
  // dia novo (sem registro): escolhe 13/11
  await page.evaluate(() => { state.diario.data = '2026-11-13'; render(); });
  ok(await page.$eval('#di-texto', e => e.value) === '' && !(await page.$('.di-analisado')), 'dia sem registro: campo vazio, sem aviso');
  const T1 = 'Hoje fiz 12 ligações, duas visitas de captação e mandei uma proposta para a família Souza.';
  await page.fill('#di-texto', T1);
  await page.click('button:has-text("Analisar meu dia")');
  await page.waitForFunction(() => /Relatório pronto/.test(document.body.textContent), null, {timeout: 15000}); await page.waitForTimeout(300);
  ok(await page.$eval('#di-texto', e => e.value) === '' && !!(await page.$('.di-analisado')), 'depois da análise concluída: campo "Como foi o seu dia?" volta vazio, com aviso');
  const card = await page.$eval('#view', v => v.textContent);
  ok(card.includes(T1), 'o relato continua no quadro do relatório, embaixo');
  // recarregar a tela (render novo) mantém o campo vazio
  await page.evaluate(() => render());
  ok(await page.$eval('#di-texto', e => e.value) === '', 'ao voltar para a tela, o campo continua vazio');
  // complemento: soma ao relato salvo
  const T2 = 'À tarde visitei o apartamento da Rua Sergipe com o cliente Paulo.';
  await page.fill('#di-texto', T2); await page.click('button:has-text("Analisar meu dia")');
  await page.waitForFunction(n => document.querySelectorAll('.toast').length >= n, 2, {timeout: 15000}); await page.waitForTimeout(400);
  const rec = await page.evaluate(() => S.diario.get(diarioId('2026-11-13', ME.id)).texto);
  ok(rec === T1 + '\n\n' + T2 && chamadas.at(-1) === T1 + '\n\n' + T2 && await page.$eval('#di-texto', e => e.value) === '', 'complemento é somado ao relato salvo, analisado de novo, e o campo volta vazio');
  // campo vazio + relato salvo: analisa de novo sem duplicar
  const n0 = chamadas.length;
  await page.click('button:has-text("Analisar meu dia")'); await page.waitForTimeout(800);
  ok(chamadas.length === n0 + 1 && chamadas.at(-1) === T1 + '\n\n' + T2 && (await page.evaluate(() => S.diario.get(diarioId('2026-11-13', ME.id)).texto)) === T1 + '\n\n' + T2, 'campo vazio: analisa de novo o relato salvo, sem duplicar o texto');
  // análise que falha num dia novo: o texto continua no campo para tentar de novo
  await page.unroute('**/functions/v1/diario-ia');
  await page.route('**/functions/v1/diario-ia', route => route.fulfill({status: 502, contentType: 'application/json', body: JSON.stringify({erro: 'falhou'})}));
  await page.evaluate(() => { state.diario.data = '2026-11-12'; render(); });
  const T3 = 'Atendi três leads da roleta e agendei visita para sábado com a Márcia.';
  await page.fill('#di-texto', T3); await page.click('button:has-text("Analisar meu dia")'); await page.waitForTimeout(1200);
  ok(await page.$eval('#di-texto', e => e.value) === T3, 'análise que falhou: o texto continua no campo para tentar de novo');
  await page.evaluate(() => { state.diario.data = '2026-11-13'; render(); });
  await page.screenshot({path: (process.argv[2] || '.') + '/diario-opcaoB.png'});
  ok(!erros.length, 'opção B: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
