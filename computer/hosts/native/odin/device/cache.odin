package device

import "base:runtime"
import "core:crypto/sha2"
import "core:encoding/hex"
import "core:fmt"
import "core:os"
import "core:strings"
import w "vendor:wgpu"

// Dawn 5f44e9a4, include/dawn/webgpu.h. Dawn owns key generation and
// compatibility. The host only persists opaque blobs in a user cache.
Blob_Callback :: struct {
    next: ^w.ChainedStruct,
    callback: rawptr,
    user1,user2: rawptr,
}
Blob_Cache :: struct {
    chain: w.ChainedStruct,
    isolation: w.StringView,
    load,store: Blob_Callback,
}

cache_digest :: proc(data: []byte) -> (sum: [32]byte) {
    h: sha2.Context_256
    sha2.init_256(&h)
    sha2.update(&h,data)
    sha2.final(&h,sum[:])
    return
}

cache_location :: proc(key: []byte) -> (string,string) {
    dir:=os.get_env("COMPUTER_GPU_CACHE",context.allocator)
    if dir=="off" { delete(dir); return "","" }
    if dir=="" {
        root,err:=os.user_cache_dir(context.allocator)
        if err!=nil || root=="" { return "","" }
        defer delete(root)
        dir,_=os.join_path({root,"computer","dawn-v1"},context.allocator)
    }
    if dir=="" { return "","" }
    digest:=cache_digest(key)
    name:=hex.encode(digest[:],context.allocator)
    defer delete(name)
    path,_:=os.join_path({dir,string(name)},context.allocator)
    return dir,path
}

load_blob :: proc "c"(n:uint,key:[^]byte,capacity:uint,value:[^]byte,_a,_b:rawptr) -> uint {
    context=runtime.default_context()
    dir,path:=cache_location(key[:n])
    defer delete(dir)
    defer delete(path)
    if path=="" { return 0 }
    f,err:=os.open(path)
    if err!=nil { return 0 }
    defer os.close(f)
    size,issue:=os.file_size(f)
    if issue!=nil || size<=32 { return 0 }
    count:=uint(size-32)
    if value==nil || capacity==0 { return count }
    if capacity<count { return 0 }
    expected:[32]byte
    if got,e:=os.read(f,expected[:]); e!=nil || got!=32 { return 0 }
    if got,e:=os.read(f,value[:count]); e!=nil || got!=int(count) { return 0 }
    if cache_digest(value[:count])!=expected { return 0 }
    if #config(COMPUTER_FRAME_PROFILE,false) { fmt.println("cache hit",count) }
    return count
}

store_blob :: proc "c"(n:uint,key:[^]byte,size:uint,value:[^]byte,_a,_b:rawptr) {
    context=runtime.default_context()
    if size==0 { return }
    dir,path:=cache_location(key[:n])
    defer delete(dir)
    defer delete(path)
    if path=="" { return }
    if issue:=os.make_directory_all(dir,{.Read_User,.Write_User,.Execute_User}); issue!=nil && issue!=.Exist { return }
    f,err:=os.create_temp_file(dir,".writing-*")
    if err!=nil { return }
    tmp:=strings.clone(os.name(f))
    defer delete(tmp)
    digest:=cache_digest(value[:size])
    a,e1:=os.write(f,digest[:])
    b,e2:=os.write(f,value[:size])
    os.close(f)
    if e1!=nil || e2!=nil || a!=32 || b!=int(size) || os.rename(tmp,path)!=nil {
        os.remove(tmp)
        return
    }
    if #config(COMPUTER_FRAME_PROFILE,false) { fmt.println("cache store",size) }
}
