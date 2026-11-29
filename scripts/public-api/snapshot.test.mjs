import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildPublicApiSurface,loadTypeScript} from './public-api-extractor.mjs';
import {diffSurface} from './public-api-changes.mjs';
const snap={kind:'TypeAliasDeclaration',signature:'export type Upstream=string;',source:'upstream/src/index.ts'};
test('canonical snapshot reexports are expanded; removing or changing an SDK symbol is detected',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sdk-api-snapshot-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.mkdirSync(path.join(root,'src'));
 fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({version:'1.0.0'}));
 const policy=path.join(root,'policy.json'),snapshot=path.join(root,'snapshot.json'),source=path.join(root,'src/index.ts');
 fs.writeFileSync(policy,JSON.stringify({npm:{public:[{name:'@test/sdk',path:'.',publishOrder:1,apiEntryPoints:{'.':'src/index.ts'}}]},crates:{public:[]}}));fs.writeFileSync(snapshot,'{}');
 const read=()=>buildPublicApiSurface(root,{releasePolicyPath:policy,typescriptPackageJsonPath:fileURLToPath(new URL('../../package.json',import.meta.url)),canonicalTypeScriptSnapshots:{'@test/upstream':{file:snapshot,symbols:{Upstream:snap}}}});
 fs.writeFileSync(source,'export * from "@test/upstream"; export type Local = number;');const before=read();
 assert.equal(before.npm['@test/sdk'].entryPoints['.'].symbols.Upstream.signature,snap.signature);
 fs.writeFileSync(source,'export type Local = string;');const changes=diffSurface(before,read());
 assert(changes.some(c=>c.symbol==='Upstream'&&c.change==='removed'));
 assert(changes.some(c=>c.symbol==='Local'&&c.change==='signature'));
});

// Synthetic packages test resolution policy, not the TypeScript implementation.
test('compiler resolution requires an exact owner-local installation, never an external link',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sdk-compiler-policy-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const fake=(dir,version)=>{
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:'typescript',main:'index.cjs',version}));
  fs.writeFileSync(path.join(dir,'index.cjs'),`module.exports={version:${JSON.stringify(version)}}`);
 };
 const project=name=>{
  const dir=path.join(root,name), manifest=path.join(dir,'package.json');
  fs.mkdirSync(path.join(dir,'node_modules'),{recursive:true});
  fs.writeFileSync(manifest,JSON.stringify({devDependencies:{typescript:'5.9.3'}}));
  return {dir,manifest,local:path.join(dir,'node_modules/typescript')};
 };
 const missing=project('missing');
 assert.throws(()=>loadTypeScript(missing.manifest),/SDK TypeScript 5\.9\.3 required/);
 const outside=project('outside'), external=path.join(root,'external');
 fake(external,'5.9.3');fs.symlinkSync(external,outside.local,'junction');
 assert.throws(()=>loadTypeScript(outside.manifest),/inside SDK node_modules/);
 for(const version of ['5.8.3','5.9.3']){
  const owner=project(`owner-${version}`), store=path.join(owner.dir,'node_modules/.pnpm/typescript/node_modules/typescript');
  fake(store,version);fs.symlinkSync(store,owner.local,'junction');
  if(version==='5.9.3') assert.equal(loadTypeScript(owner.manifest).version,version);
  else assert.throws(()=>loadTypeScript(owner.manifest),/Expected TypeScript 5\.9\.3, found 5\.8\.3/);
 }
});
