// Teste da tela "Carregando..." (aparece após ~1 s, some ao terminar, sem piscar em operações rápidas)
import {abrir, ir} from './capturar.mjs';
import {ANA, GESTOR} from './dados-ficticios.mjs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const espera = ms => new Promise(r => setTimeout(r, ms));
const visivel = page => page.evaluate(() => { const e = document.getElementById('carregando'); return !!e && !e.hidden; });
// amostra a visibilidade ao longo do tempo enquanto uma ação roda
async function linhaDoTempo(page, acao, ms) {
  const t0 = Date.now(), pts = [];
  const p = acao();
  while (Date.now() - t0 < ms) { pts.push([Date.now() - t0, await visivel(page)]); await espera(100); }
  await p;
  const on = pts.filter(x => x[1]);
  return {apareceu: on.length ? on[0][0] : null, sumiu: on.length ? (pts.find(x => x[0] > on[on.length - 1][0] && !x[1]) || [null])[0] : null, pts};
}
const {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
// endpoint de teste com atraso controlado
await page.route('https://api.test/**', async route => { const ms = +(new URL(route.request().url()).searchParams.get('ms') || 0); await espera(ms); route.fulfill({contentType: 'application/json', body: '{}'}); });

// 1) operação rápida: não aparece
let r = await linhaDoTempo(page, () => page.evaluate(() => comCarregando(() => new Promise(x => setTimeout(x, 400)))), 1600);
ok(r.apareceu === null, 'operação de 0,4 s: o "Carregando..." não aparece (sem piscar)');
// 2) operação lenta: aparece depois de ~1 s e some ao terminar
r = await linhaDoTempo(page, () => page.evaluate(() => comCarregando(() => new Promise(x => setTimeout(x, 2500)))), 3400);
ok(r.apareceu !== null && r.apareceu >= 900 && r.apareceu <= 1400 && r.sumiu !== null && r.sumiu >= 2400 && r.sumiu <= 3000, `operação de 2,5 s: aparece em ~${r.apareceu} ms e some em ~${r.sumiu} ms`);
ok(!(await visivel(page)), 'depois de terminar, a tela volta ao normal');
// texto e acessibilidade
await page.evaluate(() => { comCarregando(() => new Promise(x => setTimeout(x, 1800))); });
await espera(1200);
const box = await page.evaluate(() => { const e = document.getElementById('carregando'); return {txt: e.textContent.trim(), role: e.getAttribute('role'), fechar: !e.querySelector('.carregando-fechar').hidden}; });
ok(/^Carregando\.\.\./.test(box.txt) && box.role === 'status' && !box.fechar, 'mostra "Carregando..." (anunciado para leitor de tela), sem o "Fechar" no começo');
await page.screenshot({path: OUT + '/carregando.png'});
await espera(1000);
// 3) duas operações sobrepostas: fica até a última terminar
r = await linhaDoTempo(page, () => page.evaluate(() => Promise.all([comCarregando(() => new Promise(x => setTimeout(x, 1500))), comCarregando(() => new Promise(x => setTimeout(x, 3000)))])), 3700);
ok(r.apareceu !== null && r.sumiu >= 2900, `duas operações juntas: fica visível até a mais longa terminar (some em ~${r.sumiu} ms)`);
// 4) exibição mínima: termina logo depois de aparecer, mas não pisca
r = await linhaDoTempo(page, () => page.evaluate(() => comCarregando(() => new Promise(x => setTimeout(x, 1100)))), 2000);
ok(r.apareceu !== null && r.sumiu - r.apareceu >= 300, `terminou logo após aparecer: fica pelo menos ~0,4 s (${r.sumiu - r.apareceu} ms)`);
// 5) regras do que entra no "Carregando..." (servidor)
const regra = (url, metodo) => linhaDoTempo(page, () => page.evaluate(([u, m]) => fetchComCarga(u, {method: m}), [url, metodo]), 2000);
ok((await regra('https://api.test/rest/v1/vendas?select=id,data&ms=1600', 'GET')).apareceu === null, 'leitura de tabela (atualização em segundo plano): sem aviso');
ok((await regra('https://api.test/rest/v1/vendas?ms=1600', 'POST')).apareceu !== null, 'salvar (POST): com aviso');
ok((await regra('https://api.test/rest/v1/vendas?id=eq.1&ms=1600', 'DELETE')).apareceu !== null, 'excluir (DELETE): com aviso');
ok((await regra('https://api.test/rest/v1/rpc/salvar_meus_dados?ms=1600', 'POST')).apareceu !== null, 'função do banco (rpc): com aviso');
ok((await regra('https://api.test/auth/v1/token?grant_type=refresh_token&ms=1600', 'POST')).apareceu === null, 'renovação automática da sessão: sem aviso');
ok((await regra('https://api.test/auth/v1/token?grant_type=password&ms=1600', 'POST')).apareceu !== null, 'login: com aviso');
ok((await regra('https://api.test/storage/v1/object/contratos/x.pdf?ms=1600', 'GET')).apareceu !== null, 'baixar arquivo de contrato: com aviso');
ok(await page.evaluate(() => /global:\s*\{fetch: fetchComCarga\}/.test(document.documentElement.innerHTML)), 'o cliente do Supabase usa o controle do "Carregando..." em todas as chamadas');
// 6) análise do Diário de bordo demorada
await page.evaluate(() => { ME = list('corretores').find(c => c.nome.startsWith('Ana')); render(); });
await page.route('**/functions/v1/diario-ia', async route => { await espera(3000); route.fulfill({contentType: 'application/json', body: JSON.stringify({analise: {escala: 100, nota: 70, confianca: 'media', nota_motivo: 'ok', diagnostico: {o_que_aconteceu: 'a', produtividade: 'b', principal_avanco: 'c', principal_problema: 'd', atencao_amanha: 'e'}, pontos_fortes: [], pontos_fracos: [], plano_acao: [], desafio: '', pergunta_reflexao: '', fatos: [], interpretacoes: [], lacunas: [], oportunidades_perdidas: [], pilares: [], tecnicas: [], nota_detalhes: [], melhorar_diario: []}, registros: []})}); });
await ir(page, 'diario');
await page.fill('#di-texto', 'Hoje atendi 4 leads da roleta, fiz 10 ligações e uma visita ao apartamento da Gleba com a Fernanda.');
r = await linhaDoTempo(page, async () => { await page.click('button:has-text("Analisar meu dia")'); await page.waitForFunction(() => /Relatório pronto/.test(document.body.textContent), null, {timeout: 15000}); }, 4200);
ok(r.apareceu !== null && r.apareceu <= 1500 && r.sumiu !== null, `análise da IA (3 s): "Carregando..." aparece em ~${r.apareceu} ms e some ao terminar (~${r.sumiu} ms)`);
// 7) abrir Relatórios (pré-carrega o gerador de PDF em segundo plano) não mostra aviso; clicar em Extrair PDF com ele ainda carregando mostra
await page.route('https://cdnjs.cloudflare.com/**', async route => { await espera(2500); route.fallback(); });
await page.evaluate(() => { ME = list('corretores').find(c => c.perfil === 'master'); window.jspdf = undefined; pdfLibP = null; });
r = await linhaDoTempo(page, () => ir(page, 'relatorios'), 1800);
ok(r.apareceu === null, 'abrir Relatórios (gerador de PDF carregando em segundo plano): sem aviso');
r = await linhaDoTempo(page, () => page.click('[data-act="rel-pdf"]'), 1500);
ok(r.apareceu !== null, 'clicar em Extrair PDF enquanto o gerador ainda carrega: mostra "Carregando..."');
await espera(1500);
// 8) operação travada: aparece "Fechar" depois de 20 s e ele libera a tela
await page.evaluate(() => { window.__trava = comCarregando(() => new Promise(() => {})); });
await espera(21500);
ok(await page.evaluate(() => !document.querySelector('#carregando .carregando-fechar').hidden), 'operação travada: depois de 20 s aparece "Fechar"');
await page.click('#carregando .carregando-fechar'); await espera(100);
ok(!(await visivel(page)), '"Fechar" libera a tela');
ok(!erros.length, 'sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
await browser.close();
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
