import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd(), required=['package.json','next.config.js','app','lib','plugins','supabase','scripts'];
const checks=[], failures=[]; const pass=(n,d='')=>checks.push({name:n,status:'PASS',detail:d}); const fail=(n,d)=>{checks.push({name:n,status:'FAIL',detail:d});failures.push({name:n,detail:d});};
for(const p of required) fs.existsSync(path.join(root,p))?pass(`required:${p}`):fail(`required:${p}`,'Missing required project path');
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')); for(const s of ['dev','build','lint','typecheck']) pkg.scripts?.[s]?pass(`script:${s}`):fail(`script:${s}`,'Missing npm script');
const result={project:pkg.name,phase:'P0',timestamp:new Date().toISOString(),summary:{failures:failures.length,checks:checks.length},checks,productionBuild:{status:'NOT_RUN',reason:'Dependencies were not installed/certified in this source-only pass.'},offline:{status:'PRESERVE',reason:'Existing local/offline architecture is preserved; functional offline E2E requires device/local runtime.'}};
fs.writeFileSync(path.join(root,'docs','P0_PRODUCTION_FOUNDATION_STATUS.json'),JSON.stringify(result,null,2)); console.log(JSON.stringify(result,null,2)); process.exitCode=failures.length?1:0;
