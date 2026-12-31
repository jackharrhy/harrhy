// Only the archived test circuit and test ROM are used by this probe.
package main

import "core:fmt"
import "core:os"
import fw "../../core/wasm/firmware"
import edge "../../core/wasm/edge"

read :: proc(path:string) -> []byte {
    bytes,err:=os.read_entire_file(path,context.allocator)
    if err!=nil {panic(path)}
    return bytes
}

main :: proc() {
    assert(len(os.args)==4)
    raw:=read(os.args[1])
    defer delete(raw)
    image:=read(os.args[2])
    defer delete(image)
    rom:=read(os.args[3])
    defer delete(rom)
    edge.LogOff()
    board:fw.Machine
    defer fw.shutdown(&board)
    runtime:=edge.Runtime{mode=.AOT,builtins=[]edge.Artifact{{raw,image}}}
    images:=[]fw.Image{{"blendo_core",raw}}
    media:=[]fw.Image{{"blendo_test_fb2",rom}}
    if why:=fw.boot(&board,"blendo_deck",images,runtime,65536,200000000,media);why!="" {panic(why)}
    for _ in 0..<120 {assert(fw.advance(&board,{}))}
    fmt.println("Blendo test ROM",len(rom),"bytes, reads",board.reads,"CRT",board.draws,"DAC",board.audio)
    assert(board.reads>0 && board.draws>0 && board.audio>0)
}
