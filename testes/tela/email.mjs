// Teste de Configurações → E-mail (servidor SMTP, templates e envios)
import {abrir, ir} from './capturar.mjs';
import {ANA} from './dados-ficticios.mjs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const espera = ms => new Promise(r => setTimeout(r, ms));
let {browser, page, erros} = await abrir({escala: 1});
const chamadas = []; let respFn = () => ({ok: true, ms: 840, servidor: 'smtp.gmail.com:465'});
await page.route('**/functions/v1/enviar-email', async r => { const b = JSON.parse(r.request().postData()); chamadas.push(b); const x = respFn(b); r.fulfill({status: x.__status || 200, contentType: 'application/json', body: JSON.stringify(x)}); });
await page.evaluate(() => { window.__rpc = async (n, a) => {
  if (n === 'email_gateway_salvar') { const p = a.p; const g = {id: 'principal', ...p, remetente_email: p.remetente_email || p.usuario, tem_senha: !!p.senha || !!(window.__T.email_gateway?.[0]?.tem_senha && !p.remover_senha)};
    delete g.senha; delete g.remover_senha; window.__T.email_gateway = [g]; window.__senhaRecebida = p.senha; return {data: g, error: null}; }
  return {data: null, error: null}; }; });
const toastTxt = () => page.$$eval('#toasts .toast', t => t.map(x => x.textContent).join(' | '));
await ir(page, 'configuracoes'); await page.click('[data-act="cfg-tab"][data-v="email"]'); await espera(500);
let txt = await page.$eval('#view', e => e.innerText);
ok(/Servidor de e-mail \(SMTP\)/.test(txt) && /Não configurado/.test(txt) && /Templates de e-mail/.test(txt) && /Últimos envios/.test(txt), 'aba E-mail com servidor, templates e envios');
ok(await page.$eval('#em-host', e => e.value) === 'smtp.gmail.com' && await page.$eval('#em-porta', e => e.value) === '465' && await page.$eval('#em-seg', e => e.value) === 'ssl', 'padrão Gmail: smtp.gmail.com, 465, SSL');
ok(await page.$eval('.em-ajuda', e => e.open) && /apppasswords/.test(txt), 'instruções da senha de app abertas quando ainda não configurado');
ok(await page.$eval('[data-act="em-testar"]', e => e.disabled), 'testar fica bloqueado sem senha');
// salvar sem senha → pede senha
await page.fill('#em-user', 'contato@imob.com.br'); await page.click('[data-act="em-salvar"]'); await espera(200);
ok(/Informe a senha/.test(await toastTxt()) && await page.$eval('#em-senha', e => e.classList.contains('err')), 'senha obrigatória no primeiro cadastro');
await page.fill('#em-senha', 'abcd efgh ijkl mnop'); await page.click('[data-pw="em-senha"]');
ok(await page.$eval('#em-senha', e => e.type) === 'text', 'botão Mostrar exibe a senha digitada');
await page.click('[data-act="em-salvar"]'); await espera(400);
ok(await page.evaluate(() => window.__senhaRecebida) === 'abcdefghijklmnop', 'senha de app do Gmail enviada sem os espaços');
txt = await page.$eval('#view', e => e.innerText);
ok(/Envio ligado/.test(txt) && await page.$eval('#em-senha', e => e.value === '' && /cadastrada/.test(e.placeholder)), 'salvo: senha não volta para a tela (só "cadastrada")');
ok(!(await page.evaluate(() => JSON.stringify(state.email.gw))).includes('abcd'), 'a senha não fica guardada na memória da tela');
// testar conexão
await page.click('[data-act="em-testar"]'); await espera(400);
ok(chamadas.at(-1).acao === 'testar' && /Conexão OK/.test(await page.$eval('#em-res', e => e.innerText)), 'testar conexão: OK');
respFn = () => ({ok: false, ms: 900, msg: 'O servidor recusou o login ou a senha. No Gmail, use uma "senha de app"'});
await page.click('[data-act="em-testar"]'); await espera(400);
ok(/Não conectou.*senha de app/s.test(await page.$eval('#em-res', e => e.innerText)), 'testar conexão: mostra o motivo da falha');
respFn = () => ({__status: 404, erro: undefined});
await page.click('[data-act="em-testar"]'); await espera(400);
ok(/ainda não foi publicada/.test(await page.$eval('#em-res', e => e.innerText)), 'função não publicada: orienta');
respFn = () => ({ok: true, id: 'x', para: ['a']});
await page.fill('#em-teste-para', 'gestor@imob.com.br'); await page.click('[data-act="em-teste"]'); await espera(400);
ok(chamadas.at(-1).acao === 'enviar' && chamadas.at(-1).teste === true && chamadas.at(-1).para === 'gestor@imob.com.br' && /teste/.test(chamadas.at(-1).corpo), 'enviar e-mail de teste');
await page.screenshot({path: OUT + '/email-servidor.png', fullPage: true});
// template a partir de modelo
await page.click('[data-act="em-tpl-novo"]'); await espera(300);
await page.selectOption('#et-modelo', 'boasvindas'); await espera(300);
ok(await page.$eval('#et-chave', e => e.value) === 'boas-vindas' && /{{nome}}/.test(await page.$eval('#et-corpo', e => e.value)), 'começar do modelo "Boas-vindas"');
const prev = await page.frameLocator('#et-prev').locator('body').innerText();
ok(/Maria Silva/.test(prev) && /Falar com a equipe/.test(prev) && /Imobiliária 2.0/.test(prev), 'pré-visualização com dados de exemplo, botão e cabeçalho');
ok(/Olá, Maria Silva! Que bom ter você com a Imobiliária 2.0/.test(await page.$eval('#et-prev-assunto', e => e.textContent)), 'assunto pré-visualizado');
await page.fill('#et-nome', 'Boas-vindas VIP'); ok(await page.$eval('#et-chave', e => e.value) === 'boas-vindas-vip', 'chave sugerida a partir do nome');
await page.$eval('#et-corpo', e => { e.focus(); e.setSelectionRange(0, 0); }); await page.click('[data-act="et-var"][data-v="link"]');
ok((await page.$eval('#et-corpo', e => e.value)).startsWith('{{link}}Olá'), 'inserir variável no cursor');
await page.screenshot({path: OUT + '/email-template.png'});
await page.click('[data-act="et-teste"]'); await espera(400);
ok(chamadas.at(-1).assunto && chamadas.at(-1).dados.nome === 'Maria Silva' && chamadas.at(-1).teste, 'enviar teste do template antes de salvar');
await page.evaluate(() => window.__log.splice(0));
await page.click('#et-salvar'); await espera(400);
const up = await page.evaluate(() => window.__log.find(x => x[0] === 'upsert' && x[1] === 'email_templates'));
ok(up && up[2].data.chave === 'boas-vindas-vip' && up[2].data.formato === 'texto' && up[2].data.ativo === true && up[2].data.moldura === true, 'template salvo');
ok(/Boas-vindas VIP/.test(await page.$eval('#view', e => e.innerText)), 'aparece na lista');
// chave repetida
await page.click('[data-act="em-tpl-novo"]'); await espera(200);
await page.fill('#et-nome', 'Outro'); await page.fill('#et-chave', 'boas-vindas-vip'); await page.fill('#et-assunto', 'x'); await page.fill('#et-corpo', 'y');
await page.click('#et-salvar'); await espera(200);
ok(/Já existe um template com a chave/.test(await toastTxt()), 'chave repetida avisada');
await page.click('.modal [data-act="modal-close"]'); await espera(100);
// HTML
await page.click('[data-act="em-tpl-editar"]'); await espera(200);
await page.click('[data-act="et-fmt"][data-v="html"]'); await page.fill('#et-corpo', '<h2>Oi {{nome}}</h2><script>alert(1)</script>'); await espera(200);
ok(/Oi Maria Silva/.test(await page.frameLocator('#et-prev').locator('body').innerText()) && await page.$eval('#et-prev', e => e.getAttribute('sandbox') === ''), 'formato HTML; pré-visualização isolada (sem scripts)');
await page.click('.modal [data-act="modal-close"]');
ok(!erros.length, 'sem erros de JavaScript ' + JSON.stringify(erros));
await browser.close();
// celular
({browser, page, erros} = await abrir({escala: 2, largura: 390, altura: 844, movel: true}));
await ir(page, 'configuracoes'); await page.click('[data-act="cfg-tab"][data-v="email"]'); await espera(400);
ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, 'celular sem rolagem lateral');
await page.screenshot({path: OUT + '/email-celular.png', fullPage: true});
await browser.close();
({browser, page, erros} = await abrir({usuario: ANA, escala: 1}));
await page.evaluate(() => go('configuracoes')); ok(await page.evaluate(() => state.view) !== 'configuracoes', 'corretor não acessa');
await browser.close();
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
