// Teste do quadro "Teste da inteligência" (Diário de bordo → Configurações)
import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA} from './dados-ficticios.mjs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
let resposta;
await page.route('**/functions/v1/diario-ia', route => route.fulfill(resposta()));
await ir(page, 'diario'); await page.click('button:has-text("Configurações")'); await page.waitForTimeout(300);
ok(!!(await page.$('[data-act="dc-testar-ia"]')), 'Configurações: quadro "Teste da inteligência" com o botão "Testar agora"');
// 1) função atual: Gemini principal ok, OpenAI reserva ok
resposta = () => ({contentType: 'application/json', body: JSON.stringify({versao: '2026-11-19.5', provedor: 'gemini', modelo: 'gemini-flash-latest', esforco: 'low', ordem: ['gemini', 'openai'], chaves: {openai: true, gemini: true, claude: false},
  teste: {provedor: 'gemini', modelo: 'gemini-flash-latest', ok: true, ms: 1200, msg: 'O Gemini respondeu.'},
  testes: [{provedor: 'gemini', modelo: 'gemini-flash-latest', ok: true, ms: 1200, msg: 'O Gemini respondeu.'}, {provedor: 'openai', modelo: 'gpt-6-astra', ok: true, ms: 3400, msg: 'A OpenAI respondeu.'}]})});
await page.click('[data-act="dc-testar-ia"]'); await page.waitForTimeout(500);
let t = await page.$eval('#dc-ia-res', e => e.innerText.replace(/\s+/g, ' '));
ok(/Principal: Google Gemini \(gemini-flash-latest\) OK em 1\.2 s/.test(t) && /Reserva: OpenAI \(gpt-6-astra\) OK em 3\.4 s/.test(t) && /Raciocínio da OpenAI low/.test(t) && /OPENAI_API_KEY\) cadastrada/.test(t) && !/não é a mais recente/.test(t), 'uma linha por IA: principal (Gemini) e reserva (OpenAI) → ' + t.slice(0, 200));
await page.screenshot({path: OUT + '/ia-teste-ok.png'});
// 1b) Gemini falhou, OpenAI ok
resposta = () => ({contentType: 'application/json', body: JSON.stringify({versao: '2026-11-19.5', provedor: 'gemini', modelo: 'gemini-flash-latest', esforco: 'low', chaves: {openai: true, gemini: true, claude: false},
  testes: [{provedor: 'gemini', modelo: 'gemini-flash-latest', ok: false, ms: 900, msg: 'Gemini (gemini-flash-latest) recusou: The model is overloaded.'}, {provedor: 'openai', modelo: 'gpt-6-astra', ok: true, ms: 3400, msg: 'A OpenAI respondeu.'}]})});
await page.click('[data-act="dc-testar-ia"]'); await page.waitForTimeout(500);
t = await page.$eval('#dc-ia-res', e => e.innerText.replace(/\s+/g, ' '));
ok(/Principal: Google Gemini .*Falhou Gemini .*overloaded/.test(t) && /Reserva: OpenAI .*OK/.test(t), 'Gemini falhou e OpenAI ok: as duas linhas mostram isso');
await page.screenshot({path: OUT + '/ia-teste-reserva.png'});
// 2) função publicada desatualizada (versão diferente, formato antigo)
resposta = () => ({contentType: 'application/json', body: JSON.stringify({versao: '2026-11-19.1', provedor: 'gemini', modelo: 'gemini-flash-latest', chaves: {openai: false, gemini: true, claude: false}, teste: {ok: false, ms: 30000, msg: 'A IA não respondeu em 30 s.'}})});
await page.click('[data-act="dc-testar-ia"]'); await page.waitForTimeout(500);
t = await page.$eval('#dc-ia-res', e => e.innerText.replace(/\s+/g, ' '));
ok(/não é a mais recente/.test(t) && /Principal: Google Gemini .*Falhou A IA não respondeu em 30 s/.test(t) && /Reserva nenhuma/.test(t) && /OPENAI_API_KEY\) não/.test(t), 'versão antiga, sem reserva e chave da OpenAI ausente aparecem claramente → ' + t.slice(0, 260));
// 3) função antiga (sem o teste): responde pedindo o relato
resposta = () => ({status: 400, contentType: 'application/json', body: JSON.stringify({erro: 'Descreva o seu dia com um pouco mais de detalhe.'})});
await page.click('[data-act="dc-testar-ia"]'); await page.waitForTimeout(500);
t = await page.$eval('#dc-ia-res', e => e.innerText.replace(/\s+/g, ' '));
ok(/publicada no Supabase é uma versão antiga/.test(t) && /Copy raw file/.test(t), 'função antiga publicada: explica que precisa atualizar e como');
await page.screenshot({path: OUT + '/ia-teste-antiga.png'});
ok(!erros.length, 'sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
await browser.close();
// corretor não vê Configurações
{ const {browser, page} = await abrir({usuario: ANA, escala: 1}); await ir(page, 'diario');
  ok(!(await page.$('button:has-text("Configurações")')) && !(await page.$('[data-act="dc-testar-ia"]')), 'corretor não vê o teste'); await browser.close(); }
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
