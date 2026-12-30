// Compile cart-owned signal kernels and package them with the normal baker.
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
const carts=process.argv.slice(2);
const flags=carts[0]==="--instance-safe"?["-define:SIGNAL_INSTANCE_SAFE=true"]:[];
if(flags.length) carts.shift();
const out=resolve(process.env.COMPUTER_OUT || "hosts/web/apps");
mkdirSync(out,{recursive:true});
for (const cart of carts) {
  const path=resolve(cart,"dsp.wasm");
  execFileSync(process.env.COMPUTER_ODIN || "odin",["build","sdk/odin/signal/module","-collection:effect="+resolve(cart),
    ...flags,"-target:freestanding_wasm32","-no-entry-point","-o:speed","-vet","-strict-style","-out:"+path],{stdio:"inherit"});
  const mod=new WebAssembly.Module(readFileSync(path));
  if(WebAssembly.Module.imports(mod).length) throw Error("DSP imports are not supported in "+cart);
  const dir=mkdtempSync(join(out,".dsp-"));
  try {
    execFileSync(process.platform==="win32"?"target/tools/bake.exe":"target/tools/bake",["--program",cart,dir],{stdio:"inherit"});
    for(const name of readdirSync(join(dir,"target"))) renameSync(join(dir,"target",name),join(out,name));
  } finally {rmSync(dir,{recursive:true,force:true})}
}
