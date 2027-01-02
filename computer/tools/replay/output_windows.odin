package main

import "core:os"

write_block :: proc(output:^os.File,data:[]byte) -> int {
    n,err:=os.write(output,data)
    return n if err==nil else -1
}
