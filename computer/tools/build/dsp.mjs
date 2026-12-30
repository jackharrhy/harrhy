// Compile cart-owned signal kernels and package them with the normal baker.
import {compileSignal} from "./native.ts";
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readdirSync,renameSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
const carts=process.argv.slice(2);
const instanceSafe=carts[0]==="--instance-safe";
if(instanceSafe) carts.shift();
const out=resolve(process.env.COMPUTER_OUT || "hosts/web/apps");
mkdirSync(out,{recursive:true});
for (const cart of carts) {
  const path=resolve(cart,"dsp.wasm");
  compileSignal(cart,path,instanceSafe);
  const dir=mkdtempSync(join(out,".dsp-"));
  try {
    execFileSync(process.platform==="win32"?"target/tools/bake.exe":"target/tools/bake",["--program",cart,dir],{stdio:"inherit"});
    for(const name of readdirSync(join(dir,"target"))) renameSync(join(dir,"target",name),join(out,name));
  } finally {rmSync(dir,{recursive:true,force:true})}
}
