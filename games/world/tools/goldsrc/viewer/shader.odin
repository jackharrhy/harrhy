package main

import "core:fmt"
import "core:os"
import "../../../../../computer/core/shaders/bento"

main :: proc() {
    seed: bento.Seed
    _, source, issue := bento.cart(&seed, "goldsrc.mesh.bento", #load("goldsrc.mesh.bento", string))
    if issue != "" {
        fmt.eprintln(issue)
        os.exit(1)
    }
    fmt.print(source)
}
