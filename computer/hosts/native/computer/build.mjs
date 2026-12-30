// Build one native player. Runtime descriptions are never build inputs.
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,rmSync} from "node:fs"
import {execFileSync} from "node:child_process"
import {manifest} from "../../../tools/build/native.ts"
import {resolve,join} from "node:path"

const out = resolve("target/desktop")
mkdirSync(out,{recursive:true})
const dir = mkdtempSync(join(out,".build-"))
try {
  manifest(join(dir,"registry"),process.argv.slice(2))
  const exe = join(out,process.platform==="win32"?"player.exe":"player")
  execFileSync(process.execPath,["hosts/native/play/build.mjs","--computer",dir,exe],{stdio:"inherit"})
  if(process.platform==="win32") {
    const sdk=process.env.WindowsSdkVerBinPath
    if(!sdk) throw Error("Build from a Visual Studio developer shell with the Windows SDK")
    for(const name of ["dxcompiler.dll","dxil.dll"]) copyFileSync(join(sdk,"x64",name),join(out,name))
    const odin=execFileSync(process.env.COMPUTER_ODIN||"odin",["root"],{encoding:"utf8"}).trim()
    copyFileSync(join(odin,"vendor/sdl3/SDL3.dll"),join(out,"SDL3.dll"))
    copyFileSync("target/migration/wasm/bin/wasmedge.dll",join(out,"wasmedge.dll"))
  }
  const boot=join(out,"boot.kv3")
  if(!existsSync(boot)) copyFileSync("hosts/native/boot.kv3",boot)
  console.log(exe)
} finally { rmSync(dir,{recursive:true,force:true}) }
