package wasm

import "core:encoding/hex"
import "core:fmt"
import "core:os"
import "core:strings"
import a "../assets"
import e "edge"

// Called only after portable Wasm admission. A cache entry is executable
// host data. No cart path, pack entry or mounted file can select its location.
@(private)
compile_local :: proc(code: []byte) -> (image: []byte, hit: bool, why: string) {
	dir, err := os.user_cache_dir(context.temp_allocator)
	if err != nil || dir == "" { return nil,false,"cannot locate native code cache" }
	return cache_code(code,dir)
}

@(private)
cache_code :: proc(code: []byte, base: string) -> (image: []byte, hit: bool, why: string) {
	if len(code) == 0 || len(code) > int(max(u32)) { return nil,false,"invalid portable code length" }
	tmp := context.temp_allocator
	// Generic ISA so the cache remains usable after a CPU change.
	profile := fmt.tprintf("edge-%s-%v-%v-generic-o1-gas-interrupt",e.VersionGet(),ODIN_OS,ODIN_ARCH)
	dir, err := os.join_path({base,"Computer","code",profile},tmp)
	if err != nil || os.make_directory_all(dir,{.Read_User,.Write_User,.Execute_User}) != nil {
		return nil,false,"cannot create native code cache"
	}
	key := a.digest(code)
	path,_ := os.join_path({dir,fmt.tprintf("%s.aot",hex.encode(key[:],tmp))},tmp)
	// Image and checksum are published in one rename. Check both the digest
	// and original program before asking WasmEdge to load executable bytes.
	if bytes, issue := os.read_entire_file(path,context.allocator); issue == nil {
		defer delete(bytes)
		n := len(bytes)-size_of(a.Digest)
		if n > len(code) && string(bytes[:len(code)]) == string(code) {
			digest := a.digest(bytes[:n])
			if string(bytes[n:]) == string(digest[:]) {
				image = make([]byte,n)
				copy(image,bytes[:n])
				return image,true,""
			}
		}
	}
	staging, issue := os.make_directory_temp(dir,"compile-",tmp)
	if issue != nil { return nil,false,"cannot stage local compilation" }
	defer os.remove_all(staging)
	output,_ := os.join_path({staging,"image.wasm"},tmp)
	config := e.ConfigureCreate()
	if config == nil { return nil,false,"cannot configure local compiler" }
	defer e.ConfigureDelete(config)
	e.ConfigureAddProposal(config,e.EXCEPTIONS)
	e.ConfigureCompilerSetOutputFormat(config,1) // Wasm with native section
	e.ConfigureCompilerSetGenericBinary(config,true)
	e.ConfigureCompilerSetOptimizationLevel(config,1)
	e.ConfigureCompilerSetInterruptible(config,true)
	e.ConfigureStatisticsSetCostMeasuring(config,true)
	compiler := e.CompilerCreate(config)
	if compiler == nil { return nil,false,"WasmEdge AOT compiler unavailable" }
	defer e.CompilerDelete(compiler)
	r := e.CompilerCompileFromBytes(compiler,{u32(len(code)),raw_data(code)},strings.clone_to_cstring(output,tmp))
	if r.code != 0 { return nil,false,string(e.ResultGetMessage(r)) }
	bytes, fault := os.read_entire_file(output,context.allocator)
	if fault != nil || len(bytes) <= len(code) || string(bytes[:len(code)]) != string(code) {
		delete(bytes)
		return nil,false,"invalid local AOT output"
	}
	digest := a.digest(bytes)
	record,_ := os.join_path({staging,"cache"},tmp)
	if f, open_err := os.open(record,{.Write,.Create,.Excl},{.Read_User,.Write_User}); open_err == nil {
		n,_ := os.write(f,bytes)
		m,_ := os.write(f,digest[:])
		os.close(f)
		if n == len(bytes) && m == len(digest) { _ = os.rename(record,path) }
	}
	return bytes,false,""
}
