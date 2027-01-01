// Offline VM comparison. Historical code is materialized only in the ignored test tree.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const path = "target/arcade/languages";
mkdirSync(path, { recursive: true });
for (const f of ["fbag_shim.c", "janet.c", "janet.h"])
  writeFileSync(
    path + "/" + f,
    execFileSync(
      "git",
      [
        "show",
        "41d34a821045281fb41e6bdb7991a55be0b576ea:computer/core/janet/vendor/" +
          f,
      ],
      { maxBuffer: 10_000_000 },
    ),
  );
writeFileSync(
  path + "/old.c",
  `#include "fbag_shim.c"
int main(int argc,char **argv){
    void *slot=fbag_vm_create(16<<20,NULL,NULL);
    void *saved=fbag_vm_enter(slot);
    FbagVal out;
    char msg[256];
    int status=fbag_vm_eval_bytes(slot,(uint8_t*)argv[1],strlen(argv[1]),"bench",&out,msg,sizeof(msg));
    if(status) fprintf(stderr,"%s",msg);
    else printf("%.0f",fbag_val_as_number(out));
    fbag_vm_leave(slot,saved);
    fbag_vm_destroy(slot);
    return status;
}`,
);
execFileSync("clang", ["-O3", "-w", path + "/old.c", "-o", path + "/old"]);
for (const lanes of [1, 50]) {
  const src = `local sum=0
 for j=1,${lanes} do
   local x=j
   for i=1,100000 do x=(x*73+i)%65521 end
   sum=sum+x
 end
 print(sum)`;
  writeFileSync(path + "/ticks.lua", src);
  const old = `(do (var sum 0) (for j 1 ${lanes + 1} (var x j) (for i 1 100001 (set x (% (+ (* x 73) i) 65521))) (+= sum x)) sum)`;
  const bins = [
    path + "/old",
    process.env.LUA || "target/stitch/lua-5.5.1/src/lua",
    process.env.LUAU || "target/arcade/luau/build/luau",
  ];
  const samples: number[][] = [[], [], []];
  let expected = 0;
  for (let j = 1; j <= lanes; j++) {
    let x = j;
    for (let i = 1; i <= 100000; i++) x = (x * 73 + i) % 65521;
    expected += x;
  }
  for (let r = 0; r < 12; r++)
    for (let k = 0; k < 3; k++) {
      const i = (r + k) % 3;
      const start = performance.now();
      const actual = execFileSync(
        bins[i],
        [i === 0 ? old : path + "/ticks.lua"],
        { timeout: 10000 },
      );
      const elapsed = performance.now() - start;
      assert.equal(Number(actual.toString()), expected);
      if (r > 0) samples[i].push(elapsed);
    }
  console.log({
    lanes,
    expected,
    medianMs: samples.map((s) => s.toSorted((a, b) => a - b)[5]),
  });
}
