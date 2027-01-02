//go:build host

package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
)

// Local conformance fixtures only. This runner has wall time limits, not fuel.
type machine struct {
	measureChild                                                       bool
	validateTime                                                       time.Duration
	pane                                                               bool
	provider                                                           *disProvider
	width, height                                                      uint32
	documents                                                          *namespace
	pending                                                            fragment
	syscalls                                                           uint32
	ctx                                                                context.Context
	rt                                                                 wazero.Runtime
	guest, validator                                                   api.Module
	files                                                              map[string][]byte
	rx, tx, rxCap, txCap, stage, capacity, ram, dt, authority, maxFile uint32
	calls, bytes, perTick, budget                                      uint32
	bootstrap, active                                                  bool
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}
func require(cond bool, msg string) {
	if !cond {
		panic(msg)
	}
}
func file(path string) []byte { b, err := os.ReadFile(path); must(err); return b }
func span(b []byte, start, size uint64) []byte {
	require(start <= uint64(len(b)) && size <= uint64(len(b))-start, "archive range")
	return b[start : start+size]
}

func library(data []byte) map[string][]byte {
	// The system library is a four-section FGS1 file.
	require(len(data) >= 328 && string(data[:4]) == "FGS1" && le.Uint32(data[4:]) == 1 && le.Uint32(data[8:]) == 4, "system library")
	u := func(b []byte) uint64 { return uint64(le.Uint32(b)) }
	table := span(data, u(data[276:]), 16*u(data[272:]))
	names := span(data, u(data[292:]), u(data[288:]))
	blobs := span(data, u(data[308:]), u(data[304:]))
	files := map[string][]byte{}
	for len(table) > 0 {
		name := string(span(names, u(table), u(table[4:])))
		body := span(blobs, u(table[8:]), u(table[12:]))
		key, valid := pathName(name)
		require(valid && key == name && files[key] == nil, "library name")
		files[name] = body
		if len(name) > 9 && name[:9] == "lib/font/" {
			files["mnt/"+name[4:]] = body
		}
		if name == "lib/theme/graphite.fgs1" {
			files["mnt/theme/active.fgs1"] = body
		}
		table = table[16:]
	}
	return files
}
func (m *machine) call(mod api.Module, name string, args ...uint32) uint32 {
	f := mod.ExportedFunction(name)
	require(f != nil, name)
	var buf [16]uint64
	for i, x := range args {
		buf[i] = uint64(x)
	}
	must(f.CallWithStack(m.ctx, buf[:]))
	return uint32(buf[0])
}
func (m *machine) v(name string, args ...uint32) uint32 { return m.call(m.validator, name, args...) }
func (m *machine) g(name string, args ...uint32) uint32 { return m.call(m.guest, name, args...) }
func view(mod api.Module, pos, n uint32) []byte {
	b, ok := mod.Memory().Read(pos, n)
	require(ok, "memory bounds")
	return b
}
func overlap(a, n, b, k uint32) bool {
	return uint64(a) < uint64(b)+uint64(k) && uint64(b) < uint64(a)+uint64(n)
}
func (m *machine) sys(_ context.Context, mod api.Module, token, op, a, n, b, k uint32) int32 {
	if !m.active || token != 0 || n == 0 || n > 1024 || k == 0 || k > 4194304 || overlap(a, n, b, k) {
		return -1
	}
	if mod.Memory().Size() > m.ram {
		return -2
	}
	req, r := mod.Memory().Read(a, n)
	dst, d := mod.Memory().Read(b, k)
	if !r || !d || overlap(a, n, m.rx, m.rxCap) || overlap(a, n, m.tx, m.txCap) || overlap(b, k, m.rx, m.rxCap) || overlap(b, k, m.tx, m.txCap) {
		return -1
	}
	free := m.bootstrap && op == 5 && n == 4 && k <= 144
	m.bootstrap = false
	if !free {
		if m.calls == 0 || n+k > m.bytes {
			return -5
		}
		m.calls--
		m.bytes -= n + k
	}
	switch op {
	case 12:
		if m.authority&8 == 0 || (m.provider == nil && m.documents == nil) {
			return -4
		}
		m.syscalls++
		if m.provider != nil {
			return m.provider.call(req, dst)
		}
		value, s := m.dispatchCJ(req, dst)
		if s != ok {
			return int32(s) - 32
		}
		return value
	case 5:
		if n != 4 {
			return -1
		}
		size := m.v("encode_host_caps", le.Uint32(req), m.width, m.height)
		if int32(size) < 0 {
			return int32(size)
		}
		if size > k {
			return -5
		}
		return int32(copy(dst, view(m.validator, m.v("caps_ptr"), size)))
	case 1, 2, 11:
		if m.authority&8 == 0 {
			return -4
		}
		if n < 4 {
			return -1
		}
		var offset uint64
		var count uint32
		if op != 1 {
			if n < 12 {
				return -1
			}
			offset = uint64(le.Uint32(req))
			count = le.Uint32(req[4:])
			req = req[8:]
		}
		length := le.Uint32(req)
		req = req[4:]
		if op != 1 && length>>31 != 0 {
			if len(req) < 4 {
				return -1
			}
			offset |= uint64(le.Uint32(req)) << 32
			length &= 0x7fffffff
			req = req[4:]
		} else if offset+uint64(count) > 0xffffffff {
			return -1
		}
		if int(length) != len(req) || length == 0 {
			return -1
		}
		key, valid := pathName(string(req))
		data, found := m.files[key]
		if !valid || !found {
			return -3
		}
		if len(data) > int(m.maxFile) || count > k {
			return -5
		}
		if op == 1 {
			if k == 8 {
				le.PutUint64(dst, uint64(len(data)))
				return 8
			}
			if k < 4 {
				return -5
			}
			le.PutUint32(dst, uint32(len(data)))
			return 4
		}
		if offset > uint64(len(data)) {
			return -1
		}
		return int32(copy(dst[:count], data[offset:]))
	}
	return -4
}

func (m *machine) boot(ctx context.Context, cart, validator []byte) {
	m.ctx = ctx
	if m.provider == nil && m.documents == nil {
		m.documents = newNamespace()
	}
	m.width, m.height = 960, 600
	m.rt = wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfigCompiler().WithCustomSections(true).WithMemoryLimitPages(4096).WithCloseOnContextDone(true))
	_, err := m.rt.NewHostModuleBuilder("env").NewFunctionBuilder().WithFunc(m.sys).Export("fe_sys").Instantiate(ctx)
	must(err)
	m.validator, err = m.rt.Instantiate(ctx, validator)
	must(err)
	code, err := m.rt.CompileModule(ctx, cart)
	must(err)
	require(len(code.ImportedFunctions()) <= 1 && len(code.ImportedMemories()) == 0, "imports")
	var bom []byte
	for _, s := range code.CustomSections() {
		if s.Name() == "footbag.bom" {
			require(bom == nil, "duplicate BOM")
			bom = s.Data()
		}
	}
	require(len(bom) == 144 && m.v("memory_limits", 4096, 65536) == 1, "manifest")
	mem := code.ExportedMemories()["memory"]
	require(mem != nil, "memory")
	maximum, ok := mem.Max()
	require(ok, "maximum")
	grant := uint32(8)
	if m.pane {
		grant = 28
		m.files["sys/inputs"] = []byte("orbit\t\n")
		require(m.v("set_stage_b_parent", 1) == 1 && m.v("set_catalog_count", 1) == 1, "pane grants")
	}
	require(m.validator.Memory().Write(m.v("staging_ptr"), bom), "manifest copy")
	require(m.v("bom_validate_and_provision", 144, mem.Min(), maximum, 0x3fffff, 1, 960, 600, grant) == 0, "grant")
	m.stage = m.v("staging_ptr")
	m.capacity = m.v("staging_cap")
	m.ram = m.v("prov_ram_bytes")
	m.dt = m.v("prov_dt_units")
	m.authority = m.v("prov_authority")
	m.maxFile = m.v("prov_max_file_bytes")
	m.perTick = m.v("prov_max_syscalls")
	m.budget = m.v("prov_max_syscall_io")
	require(m.ram/65536 >= mem.Min() && m.ram/65536 <= maximum && m.authority&^grant == 0, "limits")
	require(m.ram%65536 == 0 && m.ram/65536 <= 4096, "memory grant")
	m.guest, err = m.rt.InstantiateModule(ctx, code, wazero.NewModuleConfig().WithName("cart").WithStartFunctions())
	must(err)
	if m.guest.ExportedFunction("fe_wasm_growable") == nil {
		_, ok = m.guest.Memory().Grow(m.ram/65536 - mem.Min())
		require(ok, "grow")
	}
	tx := m.v("prov_tx_bytes")
	if m.guest.ExportedFunction("fe_wasm_configure") != nil {
		require(m.g("fe_wasm_configure", m.ram, tx) == 0, "configure")
	}
	m.rx = m.g("fe_wasm_tick_in_ptr")
	m.rxCap = m.g("fe_wasm_tick_in_cap")
	m.tx = m.g("fe_wasm_cmd_buf_ptr")
	m.txCap = m.g("fe_wasm_cmd_buf_cap")
	require(m.tx != 0 && (m.rxCap|m.rx|m.tx)&15 == 0 && m.rxCap <= 80+15360, "unaligned or oversized command ring")
	require(m.txCap > 0 && m.txCap <= tx && uint64(m.tx)+uint64(m.txCap) <= uint64(m.ram) && uint64(m.rx)+uint64(m.rxCap) <= uint64(m.ram) && m.rxCap >= 80 && !overlap(m.rx, m.rxCap, m.tx, m.txCap), "ring bounds")
	view(m.guest, m.rx, m.rxCap)
	view(m.guest, m.tx, m.txCap)
	m.calls = m.perTick
	m.bytes = m.v("prov_max_init_io")
	m.bootstrap = true
	m.active = true
	require(m.g("fe_wasm_init") == 0, "init")
	m.active = false
}
func (m *machine) step(i uint32, rx []byte) []byte {
	require(len(rx) <= int(m.rxCap) && le.Uint32(rx) == i && m.guest.Memory().Write(m.rx, rx), "input")
	m.calls = m.perTick
	m.bytes = m.budget
	m.active = true
	n := m.g("fe_wasm_tick", i)
	m.pending = fragment{}
	m.active = false
	require(m.guest.Memory().Size() <= m.ram, "memory grant exceeded")
	if n == 0 {
		return nil
	}
	if n > m.txCap || n > m.capacity {
		panic(fmt.Sprintf("tick %d returned %d", i, int32(n)))
	}
	tx := view(m.guest, m.tx, n)
	require(m.validator.Memory().Write(m.stage, tx), "output")
	var started time.Time
	if m.measureChild {
		started = time.Now()
	}
	count := m.v("tx_prepare", n)
	require(int32(count) >= 0 && m.v("tx_commit") == count, "invalid commands")
	if m.measureChild {
		m.validateTime += time.Since(started)
	}
	if m.pane {
		return tx
	}
	return view(m.validator, m.stage, n)
}
func init() { cartridgeMain = runCart }
func (m *machine) input(i uint32, seq *uint32, ev []byte) []byte {
	require(m.v("rx_begin", i, i*m.dt, m.dt, 0, 0, 0, 0, 0, 0, 0, 0, 0) == 0, "rx_begin")
	for len(ev) > 0 {
		var x [9]uint32
		for j := range x {
			x[j] = le.Uint32(ev[4*j:])
		}
		var rc uint32
		switch x[0] {
		case 0:
		case 1:
			rc = m.v("rx_push_key", 0, *seq, x[1], x[2], x[3], m.rxCap)
		case 3:
			rc = m.v("rx_push_ptr", 0, *seq, x[1], x[2], x[3], x[4], x[5], x[6], x[7], x[8], m.rxCap)
		case 5:
			rc = m.v("rx_push_viewport", 0, *seq, x[1], x[2], x[3], m.rxCap)
			if rc == 0 {
				m.width, m.height = x[1], x[2]
			}
		case 7:
			require(m.pane, "surface state")
			rc = m.v("rx_push_surface_state", 0, *seq, 0, 2, 65537, 1, x[1], x[2], 0, 0, m.rxCap)
			require(rc == 0 && m.v("set_import_surface", 0, 65537, 1, x[1], x[2], 1) == 1, "live surface")
		case 8:
			require(m.pane, "catalog")
			require(m.validator.Memory().Write(m.stage, []byte("Orbit")) && m.validator.Memory().Write(m.stage+64, []byte("orbit")), "app name")
			rc = m.v("rx_push_app_catalog", 0, *seq, 0, 1, 3, 960, 540, 4, 5, 5, m.rxCap)
		default:
			panic("unknown event")
		}
		require(rc == 0, "input rejected")
		if x[0] != 0 {
			*seq++
		}
		ev = ev[36:]
	}
	size := m.v("rx_finish", 1)
	require(size >= 80 && size <= m.rxCap, "rx_finish")
	return view(m.validator, m.v("rx_ptr"), size)
}

func runCart(args []string) {
	require(len(args) == 3, "--cart PLAY WALK OUT | --cart PLAY --window DISPLAY | --cart CASES --case ID")
	duration := 2 * time.Minute
	if args[1] == "--window" {
		duration = 24 * time.Hour
	}
	ctx, cancel := context.WithTimeout(context.Background(), duration)
	defer cancel()
	if args[1] == "--case" || args[1] == "--dis" {
		caseRun(ctx, args[0], args[2], args[1] == "--dis")
		return
	}
	m := &machine{pane: args[1] == "--pane"}
	load := func(name string) []byte { return file(filepath.Join(args[0], name)) }
	if args[1] == "--child" {
		m.files = map[string][]byte{}
		m.boot(ctx, load(args[2]), load("host_validator.wasm"))
		defer m.rt.Close(ctx)
		var elapsed time.Duration
		var measured int
		defer func() {
			if measured > 0 {
				fmt.Fprintln(os.Stderr, "child_ns", measured, int64(elapsed), int64(m.validateTime))
			}
		}()
		buf := make([]byte, m.rxCap)
		for i := uint32(0); ; i++ {
			_, err := io.ReadFull(os.Stdin, buf[:4])
			if err == io.EOF {
				return
			}
			must(err)
			n := le.Uint32(buf)
			require(n >= 80 && n <= m.rxCap, "child input size")
			_, err = io.ReadFull(os.Stdin, buf[:n])
			must(err)
			// Stitch launches its child on frame 2, with 11 desktop warmups.
			m.measureChild = i >= 9
			start := time.Now()
			tx := m.step(i, buf[:n])
			if m.measureChild {
				elapsed += time.Since(start)
				measured++
			}
			_, err = os.Stdout.Write(word(uint32(len(tx))))
			must(err)
			// Preserve the original envelope after host validation.
			_, err = os.Stdout.Write(view(m.guest, m.tx, uint32(len(tx))))
			must(err)
		}
	}
	m.files = library(load("system.fgs1"))
	m.boot(ctx, load("stitch.wasm"), load("host_validator.wasm"))
	defer m.rt.Close(ctx)
	if args[1] == "--window" {
		m.window(args[2], filepath.Join(args[0], "stitch.wasm"))
		return
	}
	if m.pane {
		var record [36]byte
		seq := uint32(1)
		for i := uint32(0); ; i++ {
			_, err := io.ReadFull(os.Stdin, record[:])
			if err == io.EOF {
				return
			}
			must(err)
			start := time.Now()
			tx := m.step(i, m.input(i, &seq, record[:]))
			header := le.AppendUint64(word(uint32(len(tx))), uint64(time.Since(start)))
			_, err = os.Stdout.Write(header)
			must(err)
			_, err = os.Stdout.Write(tx)
			must(err)
		}
	}
	walk := file(args[1])
	require(len(walk)%36 == 0, "events")
	seq := uint32(1)
	var frames []byte
	for i := uint32(0); len(walk) > 0; i++ {
		start := time.Now()
		rx := m.input(i, &seq, walk[:36])
		tx := m.step(i, rx)
		elapsed := time.Since(start)
		fmt.Printf("%d %d %d %x %x\n", i, elapsed.Nanoseconds(), len(tx), sha256.Sum256(rx), sha256.Sum256(tx))
		if i < 16 {
			frames = le.AppendUint32(frames, uint32(len(tx)))
			frames = append(frames, tx...)
		}
		walk = walk[36:]
	}
	must(os.WriteFile(args[2], frames, 0600))
}
