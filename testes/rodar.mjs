// Roda todas as suítes de teste e gera o relatório (saida/relatorio.md e saida/relatorio.json).
// Uso: node rodar.mjs                → tudo
//      node rodar.mjs banco tela      → só as categorias pedidas (estatico, banco, funcoes, tela)
// Sai com código 1 se algum teste falhar (o GitHub Actions marca a execução como falha).
import {spawn} from 'child_process'; import fs from 'fs'; import path from 'path'; import os from 'os';
const AQUI = path.dirname(decodeURIComponent(new URL(import.meta.url).pathname));
const SAIDA = path.join(AQUI, 'saida'), TELAS = path.join(SAIDA, 'telas');
fs.mkdirSync(TELAS, {recursive: true});
const CATEGORIAS = {estatico: 'Código (compilação e segurança)', banco: 'Banco de dados (regras, permissões e segurança)', funcoes: 'Funções do servidor (IA, e-mail, SMS, usuários)', tela: 'Telas no navegador (com dados fictícios)'};
const pedidas = process.argv.slice(2).filter(a => CATEGORIAS[a]);
const suites = Object.keys(CATEGORIAS).filter(c => !pedidas.length || pedidas.includes(c)).flatMap(c =>
  fs.readdirSync(path.join(AQUI, c)).filter(f => f.endsWith('.mjs') && !['capturar.mjs', 'dados-ficticios.mjs'].includes(f)).sort().map(f => ({cat: c, arq: f})));
const LIMITE = Number(process.env.TESTE_LIMITE_MS) || 300_000;
const PARALELO = Math.max(1, Math.min(Number(process.env.TESTE_PARALELO) || 3, os.cpus().length));

function rodar(s) {
  return new Promise(ok => {
    const t0 = Date.now(), dir = path.join(AQUI, s.cat);
    const p = spawn(process.execPath, [s.arq, TELAS], {cwd: dir, env: {...process.env, FORCE_COLOR: '0'}});
    let out = '', err = '', estourou = false;
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    const timer = setTimeout(() => { estourou = true; p.kill('SIGKILL'); }, LIMITE);
    p.on('close', code => {
      clearTimeout(timer);
      const linhas = out.split('\n');
      const casos = linhas.filter(l => /^(OK   |FALHA) /.test(l)).map(l => ({ok: l.startsWith('OK'), nome: l.slice(6).trim()}));
      const avisos = linhas.filter(l => /^AVISO /.test(l)).map(l => l.slice(6).trim());
      const falhas = casos.filter(c => !c.ok);
      const quebrou = estourou || (code !== 0 && !falhas.length);
      const ultimas = t => t.trim().split('\n').filter(Boolean).slice(-25).join('\n');
      const detalhe = estourou ? `Passou do limite de ${LIMITE / 1000} s e foi interrompida.\n${ultimas(err) || ultimas(out)}` : quebrou ? (ultimas(err) || ultimas(out) || `Saiu com código ${code}.`) : '';
      ok({...s, ms: Date.now() - t0, casos, falhas, avisos, quebrou, detalhe, status: quebrou ? 'erro' : falhas.length ? 'falhou' : 'passou'});
    });
  });
}
const resultados = [];
const fila = [...suites];
const t0 = Date.now();
await Promise.all(Array.from({length: PARALELO}, async () => {
  while (fila.length) {
    const s = fila.shift(), r = await rodar(s); resultados.push(r);
    const sinal = r.status === 'passou' ? 'ok ' : r.status === 'falhou' ? 'X  ' : '!! ';
    console.log(`${sinal} ${r.cat}/${r.arq}  ${r.casos.length - r.falhas.length}/${r.casos.length} (${(r.ms / 1000).toFixed(1)} s)${r.quebrou ? '  ERRO DE EXECUÇÃO' : ''}`);
    // no log da execução (GitHub Actions) já aparece o motivo, sem precisar baixar o relatório
    r.falhas.forEach(f => console.log(`     ❌ ${f.nome}`));
    if (r.quebrou) console.log(r.detalhe.split('\n').map(l => '     | ' + l).join('\n'));
  }
}));
resultados.sort((a, b) => Object.keys(CATEGORIAS).indexOf(a.cat) - Object.keys(CATEGORIAS).indexOf(b.cat) || a.arq.localeCompare(b.arq));

// ---------- Relatório ----------
const total = resultados.reduce((a, r) => a + r.casos.length, 0), totalFalhas = resultados.reduce((a, r) => a + r.falhas.length, 0);
const comErro = resultados.filter(r => r.quebrou), comFalha = resultados.filter(r => r.falhas.length);
const avisos = [...new Set(resultados.flatMap(r => r.avisos))];
const quando = new Date().toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo'});
const esc = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
let md = `# Relatório de testes · Gestão 2.0\n\n`;
md += `${quando} · ${resultados.length} suítes · ${total} verificações · ${((Date.now() - t0) / 1000).toFixed(0)} s\n\n`;
md += totalFalhas || comErro.length
  ? `**Resultado: ${totalFalhas} verificação(ões) falharam e ${comErro.length} suíte(s) não terminaram.**\n\n`
  : `**Resultado: tudo passou.**\n\n`;
md += `| Área | Suítes | Verificações | Falhas | Erros de execução |\n|---|---:|---:|---:|---:|\n`;
for (const [c, nome] of Object.entries(CATEGORIAS)) {
  const rs = resultados.filter(r => r.cat === c); if (!rs.length) continue;
  md += `| ${nome} | ${rs.length} | ${rs.reduce((a, r) => a + r.casos.length, 0)} | ${rs.reduce((a, r) => a + r.falhas.length, 0)} | ${rs.filter(r => r.quebrou).length} |\n`;
}
if (comFalha.length || comErro.length) {
  md += `\n## Erros encontrados\n\n`;
  for (const r of [...comErro, ...comFalha.filter(r => !r.quebrou)]) {
    md += `### ${r.cat}/${r.arq}\n\n`;
    if (r.quebrou) md += `A suíte não terminou:\n\n\`\`\`\n${r.detalhe}\n\`\`\`\n\n`;
    r.falhas.forEach(f => md += `- ❌ ${f.nome}\n`);
    md += '\n';
  }
}
if (avisos.length) md += `\n## Avisos\n\n${avisos.map(a => `- ${a}`).join('\n')}\n`;
md += `\n## Todas as suítes\n\n| Suíte | Situação | Verificações | Tempo |\n|---|---|---:|---:|\n`;
for (const r of resultados) md += `| ${r.cat}/${r.arq} | ${r.status === 'passou' ? '✅ passou' : r.status === 'falhou' ? '❌ falhou' : '⚠️ erro de execução'} | ${r.casos.length - r.falhas.length}/${r.casos.length} | ${(r.ms / 1000).toFixed(1)} s |\n`;
fs.writeFileSync(path.join(SAIDA, 'relatorio.md'), md);
fs.writeFileSync(path.join(SAIDA, 'relatorio.json'), JSON.stringify({quando, total, falhas: totalFalhas, suites: resultados.map(({cat, arq, status, ms, casos, avisos, detalhe}) => ({cat, arq, status, ms, casos, avisos, detalhe}))}, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
console.log(`\n${total - totalFalhas}/${total} verificações passaram · ${comErro.length} suíte(s) com erro de execução · relatório em saida/relatorio.md`);
process.exit(totalFalhas || comErro.length ? 1 : 0);
