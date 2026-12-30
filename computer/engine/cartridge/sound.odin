package cartridge

import "core:fmt"
import "core:math"
import "core:strings"
import "../../core/kv3"

Cue :: struct {
	files: []string,
	gain, low, high, distance: f32,
	looping: bool,
	bus: string,
}

recording :: proc(file: string) -> bool {
	stem,_,ext := strings.partition(file,".")
	return valid_name(stem) && (ext == "ogg" || ext == "wav")
}

// Resolve nearest overrides first. Only events selected by the project
// and their ancestors are required for a bank.
resolve :: proc(d: kv3.Document, id: string) -> (Cue,string) {
	events := kv3.get(d,0,"events")
	if events < 0 { return {},"missing events" }
	fields: map[string]int
	seen: map[int]bool
	key := id
	for {
		event := kv3.get(d,events,key)
		if event < 0 { return {},fmt.aprintf("unknown sound %s",key) }
		if event in seen { return {},fmt.aprintf("sound inheritance cycle at %s",key) }
		seen[event] = true
		for j := event+1; j < d[event].next; j = d[j].next {
			if d[j].key not_in fields { fields[d[j].key] = j }
		}
		base := kv3.get(d,event,"base")
		if base < 0 { break }
		parent,ok := kv3.as_string(d,base)
		if !ok { return {},"invalid base" }
		key = parent
	}
	if defaults := kv3.get(d,0,"defaults"); defaults >= 0 {
		for j := defaults+1; j < d[defaults].next; j = d[j].next {
			if d[j].key not_in fields { fields[d[j].key] = j }
		}
	}
	a,found := fields["streams"]
	if !found || d[a].kind != .Array || d[a].count == 0 { return {},"expected one or more sound streams" }
	files := make([dynamic]string,0,d[a].count)
	for j := a+1; j < d[a].next; j = d[j].next {
		path,ok := kv3.as_string(d,j)
		file := strings.trim_prefix(path,"data/sfx/")
		if !ok || file == path || !recording(file) { return {},"expected a data/sfx/ recording" }
		append(&files,file)
	}
	values := [4]f32{-6.5,0.94,1.06,45}
	for k,i in ([4]string{"volume_db","pitch_min","pitch_max","max_distance"}) {
		if j,ok := fields[k]; ok {
			n,valid := kv3.as_number(d,j)
			if !valid || math.is_nan(f32(n)) || math.is_inf(f32(n)) { return {},fmt.aprintf("invalid %s",k) }
			values[i] = f32(n)
		}
	}
	db,low,high,distance := values.x,values.y,values.z,values.w
	gain := math.pow(f32(10),db/20)
	if math.is_inf(gain) || low <= 0 || high < low || distance <= 0 { return {},"invalid gain, pitch interval or range" }
	flags := [2]bool{true,false}
	for k,i in ([2]string{"spatial","loop"}) {
		if j,ok := fields[k]; ok {
			if d[j].kind != .Bool { return {},fmt.aprintf("invalid %s",k) }
			flags[i] = d[j].value.integer != 0
		}
	}
	bus := "Master"
	if j,ok := fields["bus"]; ok {
		bus,_ = kv3.as_string(d,j)
		switch bus {
		case "Master","Ambient","SFX","Music","UI":
		case: return {},"unknown sound bus"
		}
	}
	return {files[:],gain,low,high,distance if flags[0] else 0,flags[1],strings.to_upper(bus)},""
}

sounds :: proc(b: ^Build, ids: []string) -> ([]byte,string) {
	source: kv3.Document
	keys: map[string]bool
	samples,loops := 0,0
	rows,recordings: Text
	bank: [dynamic]byte
	for id,i in ids {
		key,sep,_ := strings.partition(id,".")
		if !valid_name(key) { return nil,"invalid sound name" }
		cue: Cue
		if sep != "" {
			if !recording(id) { return nil,fmt.aprintf("invalid recording %s",id) }
			cue = Cue{[]string{id},1,1,1,45,false,"MASTER"}
		} else {
			if source == nil {
				source = document(b,"data/sfx/default.fsfx")
				if b.err != "" { return nil,b.err }
			}
			err: string
			cue,err = resolve(source,id)
			if err != "" { return nil,fmt.aprintf("%s: %s",id,err) }
		}
		symbol,_ := strings.replace_all(strings.to_upper(key),"-","_")
		if symbol in keys { return nil,fmt.aprintf("duplicate sound %s",key) }
		keys[symbol] = true
		fmt.sbprintf(&b.profile,"SFX_%s :: %d\n",symbol,i)
		if cue.looping { loops += 1 }
		fmt.sbprintf(&rows,"    {{%d, %d, ",samples,len(cue.files))
		for v in ([4]f32{cue.gain,cue.low,cue.high,cue.distance}) {
			literal(&rows,v)
			strings.write_string(&rows,", ")
		}
		fmt.sbprintf(&rows,"%d, .%s}},\n",loops if cue.looping else 0,cue.bus)
		for file in cue.files {
			record := load(b,.Recording,file)
			if b.err != "" { return nil,b.err }
			if record.frames <= 0 || len(record.data) <= 8 || len(record.data) > int(max(i32))-len(bank) {
				return nil,fmt.aprintf("invalid or oversized recording %s",file)
			}
			// Skip the QOA file header when addressing the first frame.
			fmt.sbprintf(&recordings,"    {{%d, %d}},\n",len(bank)+8,record.frames)
			append(&bank,..record.data)
			samples += 1
		}
	}
	fmt.sbprintf(&b.profile,"SOUND_LOOPS :: %d\nSOUND_COUNT :: %d\n",loops,len(keys))
	fmt.sbprintf(&b.profile,"recordings := [%d]Recording{{\n%s}}\n",samples,strings.to_string(recordings))
	fmt.sbprintf(&b.profile,"sound_cues := [SOUND_COUNT]Cue{{\n%s}}\n",strings.to_string(rows))
	return bank[:],""
}
