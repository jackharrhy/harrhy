#+build darwin, linux
package main

import "core:os"
import "core:sys/posix"

write_block :: proc(output:^os.File,data:[]byte) -> int {
    if output==nil {return int(posix.write(3,raw_data(data),uint(len(data))))}
    n,err:=os.write(output,data)
    return n if err==nil else -1
}
