// The cache swallows every failure, but the driver's message can quote the configured value. A URL-shaped value was
// already hidden; a bare credential was not, and a database password reached the Vercel logs in clear text on
// 8 December 2026. Ordinary error text must still be readable, or a broken cache cannot be diagnosed.
// Every value below is invented for this test. Never put a real credential in this file.
const fs=require('fs');
const assert=require('assert');
const src=fs.readFileSync(__dirname+'/../app/lib/equivalent-cache.ts','utf8');
const match=src.match(/const safeError=[\s\S]*?\.slice\(0,120\);/);
assert.ok(match,'safeError not found in app/lib/equivalent-cache.ts');
const safeError=eval('('+match[0].replace('const safeError=','').replace('(error:any)=>','(error)=>').replace(/;$/,'')+')');

let ok=0,bad=0;
const t=(name,fn)=>{try{fn();ok++;}catch(e){bad++;console.log('FAIL',name,e.message);}};

const FAKE_PASSWORD='pscale_pw_exampleNotARealSecret0000';
const FAKE_USERNAME='pscale_api_exampleNotReal00';
const FAKE_TOKEN='ExampleNotARealToken0123456789abcd';

t('a bare password is hidden',()=>{
 const out=safeError({message:'Can\'t reach database server at `'+FAKE_PASSWORD+'`'});
 assert.ok(!out.includes('exampleNotARealSecret'),out);
 assert.ok(out.includes('<credential>'),out);});
t('a username is hidden',()=>{
 const out=safeError({message:'role '+FAKE_USERNAME+' was denied'});
 assert.ok(!out.includes('exampleNotReal'),out);});
t('a connection URL is still hidden',()=>{
 const out=safeError({message:'connect failed postgresql://user:'+FAKE_PASSWORD+'@host:5432/db'});
 assert.ok(!out.includes('exampleNotARealSecret'),out);
 assert.ok(out.includes('<url>'),out);});
t('any long opaque token is hidden',()=>{
 const out=safeError({message:'token '+FAKE_TOKEN+' rejected'});
 assert.ok(!out.includes('ExampleNotARealToken'),out);});
t('ordinary error text stays readable',()=>{
 assert.strictEqual(safeError({message:'the URL must start with the protocol'}),'the URL must start with the protocol');});
t('output is capped',()=>{
 assert.ok(safeError({message:'x'.repeat(500)}).length<=120);});
t('every cache failure log uses safeError',()=>{
 const catches=src.match(/console\.warn\('\[[^']*cache[^']*failed\]'[^)]*\)/gi)||[];
 assert.ok(catches.length>=5,'expected the cache failure logs, found '+catches.length);
 for(const c of catches)assert.ok(/safeError\(error\)/.test(c),c);});
t('no real-looking credential is committed in this test',()=>{
 const self=fs.readFileSync(__filename,'utf8');
 for(const m of self.match(/pscale_(?:pw|api)_[A-Za-z0-9]+/g)||[])assert.ok(/example/i.test(m),m);});

console.log(`cache-error-logging: ${ok} passed, ${bad} failed`);process.exit(bad?1:0);
