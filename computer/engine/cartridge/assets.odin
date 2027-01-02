package cartridge

import "core:fmt"
import "core:math"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../material"

@(private)
palette :: proc(b: ^Build, p: ^Project) -> string {
	unique: map[string]bool
	for id in p.entities { unique[id] = true }
	if a := kv3.get(p.game,0,"entities"); a >= 0 {
		for j := a+1; j < p.game[a].next; j = p.game[j].next {
			unique[kv3.text(p.game,j,"def")] = true
		}
	}
	ids := make([dynamic]string,0,len(unique))
	for id in unique { append(&ids,id) }
	slice.sort(ids[:])
	data := make([dynamic]byte,0,len(ids)*32)
	for id in ids {
		if !name(&data,id) { return fmt.aprintf("invalid entity name %s",id) }
	}
	if len(data) != 0 { asset(b,"entities.bin",data[:]) }
	return ""
}

@(private)
library :: proc(b: ^Build, p: ^Project, cues: []string) -> string {
	data := make([dynamic]byte,0,len(p.picker)*36+len(cues)*32)
	for item in p.picker {
		if !name(&data,item.id) { return fmt.aprintf("invalid material name %s",item.id) }
	}
	for file in cues {
		key,_,_ := strings.partition(file,".")
		if !name(&data,key) { return fmt.aprintf("invalid sound name %s",file) }
	}
	for item in p.picker {
		append(&data,byte(item.finish.tile))
		for v in item.finish.tint { append(&data,byte(math.round(clamp(v,0,1)*255))) }
	}
	asset(b,"library.bin",data[:])
	return radial(b)
}

// Average diffuse texels in linear light before filtering or packing.
mean_albedo :: proc(pixels: []byte, lut: ^[256]f64) -> [3]f32 {
	sum: [3]f64
	for i := 0; i < len(pixels); i += 4 {
		for k in 0..<3 { sum[k] += lut[pixels[i+k]] }
	}
	return cast([3]f32)(sum / f64(len(pixels)/4))
}

// Test the resized base level. Filtered mips of a cutout can contain
// fractional coverage, even though its original silhouette is binary.
Coverage :: enum u8 { Blend, Cutout, Opaque }

coverage :: proc(pixels: []byte) -> Coverage {
    result := Coverage.Opaque
    for i := 3; i < len(pixels); i += 4 {
        if pixels[i] == 255 { continue }
        if pixels[i] != 0 { return .Blend }
        result = .Cutout
    }
    return result
}

sheets :: proc(b: ^Build, p: ^Project, only := -1, previews: []byte = nil, compress := true) -> string {
	l := p.limits.sheets
	lut := material.linear_table()
	fmt.sbprintf(&b.profile,"TEXTURE_PACKET_BYTES :: %d\n",l.upload)
	// Mirrors the recipe byte in the unmapped stock sheet for CPU picking.
    // Keep the name behind each distinct surface when GPU slots are repacked.
    strings.write_string(&b.profile,"finish_keys := [?]struct{sheet,slot,key:u32,name:string}{\n")
    seen:=make(map[[2]u32]bool)
    keys:=make(map[u32]string)
    for binding in p.materials {
        sheet:=binding.finish.tile
        if sheet==0 { sheet=u32(len(p.images)+1) }
        if binding.finish.slot==0 { continue }
        slot:=binding.finish.slot-1
        if seen[{sheet,slot}] { continue }
        seen[{sheet,slot}]=true
        key:=u32(2166136261)
        for c in transmute([]byte)binding.key { key=(key~u32(c))*16777619 }
        if key==0 || key in keys { return fmt.aprintf("material name collision %s / %s",binding.key,keys[key]) }
        keys[key]=binding.key
        fmt.sbprintf(&b.profile,"    {{%d,%d,%d,%q}},\n",sheet,slot,key,binding.key)
    }
    strings.write_string(&b.profile,"}\nfinish_feed :: proc(sheet,slot:u32) -> u32 {\n")
	for coats,i in p.coatings {
		if i!=len(p.images) { continue }
		for coat,j in coats {
			if channel := material.feed(coat); channel != 0 {
				fmt.sbprintf(&b.profile,"    if sheet==%d && slot==%d do return %d\n",i+1,j,channel)
			}
		}
	}
	strings.write_string(&b.profile,"    return 0\n}\n")
	strings.write_string(&b.profile,"sheet_albedo := [ROOM_TILES][3]f32{")
	l.upload = l.file
	if len(p.coatings) != len(p.images)+1 { return "missing finish sheet" }
	images := make([]Payload,len(p.coatings))
	details := make([]Payload,len(p.details))
	if only >= len(p.coatings) { return "unknown finish sheet" }
	for path,i in p.images {
		if only < 0 || only == i { images[i] = load(b,.Tile,path) }
	}
	for path,i in p.details {
		if only >= 0 {
			used := false
			for coat in p.coatings[only] {
				for id in coat.maps { if int(id) == i+1 { used = true } }
			}
			if !used { continue }
		}
		details[i] = load(b,.Tile,path)
	}
	if b.err != "" { return b.err }
	preview := 4*l.side*l.side
	tiles := previews
	if only < 0 { tiles = make([]byte,len(p.images)*preview) }
	if len(tiles) != len(p.images)*preview { return "material layout changed, republish the game" }
	sides := make([]int,len(images))
	ends := make([]u32,len(images)+1)
	// No list means normal authoring quality. Resolve names before sharing
	// sheets so aliases cannot accidentally demote a selected finish.
	full := make([]bool,len(images))
	list := kv3.get(p.game,0,"detail_finishes")
	if list >= 0 {
		if p.game[list].kind != .Array { return "detail_finishes must be an array" }
		for j := list+1; j < p.game[list].next; j = p.game[j].next {
			id,ok := kv3.as_string(p.game,j)
			found := false
			for item in p.picker {
				if ok && item.id == id {
					found = true
					if item.finish.tile != 0 { full[item.finish.tile-1] = true }
				}
			}
			if !found { return fmt.aprintf("unknown detail finish %s",id) }
		}
	}
	for coats,i in p.coatings {
		if only >= 0 && only != i { ends[i+1] = ends[i]; continue }
		src := images[i]
		side := max(1,len(coats),src.width,src.height)
		for coat in coats {
			for id in coat.maps {
				if id == 0 { continue }
				if int(id) > len(details) { return "invalid detail index" }
				d := details[id-1]
				side = max(side,d.width,d.height)
			}
		}
		if list >= 0 && !full[i] { side = max(len(coats),min(side,p.limits.sheets.side)) }
		sides[i] = side
		l.side = side
		header: [1]u32
		if err := material.layout(p.coatings[i:i+1],l,header[:]); err != "" { return err }
		count := 1+(int(header[0])/(4*side)-5)/(side+2)
		height := 5+count*(side+2+material.mip_rows(side))
		if height > l.edge { return fmt.aprintf("material %d requires %d rows (device edge %d)",i,height,l.edge) }
		total := int(ends[i])+4*side*height
		if total > l.file || u64(total) > u64(max(u32)) { return "material sheets exceed file grant" }
		ends[i+1] = u32(total)
	}
	data := make([]byte,int(ends[len(images)]))
    alpha := make([]Coverage,len(images))
	for coats,i in p.coatings {
		if only >= 0 && only != i { continue }
		side := sides[i]
		row := 4*side
		maps := make([][]byte,len(details))
		for coat in coats {
			for id in coat.maps {
				if id == 0 || maps[id-1] != nil { continue }
				maps[id-1] = make([]byte,row*side)
				if !material.resize_tile(details[id-1].data,details[id-1].width,details[id-1].height,maps[id-1],side,.Data) { return "invalid detail map" }
			}
		}
		sheet := data[ends[i]:ends[i+1]]
		count := (len(sheet)/row-5)/(side+2+material.mip_rows(side))
		base := row*(5+count*(side+2))
		start := base-row*(side+2)
		white := i == len(p.images)
		if !material.write(p.coatings[i:i+1],maps,side,sheet[:start],white) { return "invalid finish images" }
		cell := sheet[start:base]
		if white {
			for &v in cell { v = 255 }
		} else {
			if !material.resize_tile(images[i].data,images[i].width,images[i].height,cell[row:len(cell)-row],side,.Albedo) { return "invalid material tile" }
			copy(cell[:row],cell[side*row:])
			copy(cell[(side+1)*row:],cell[row:])
		}
		strings.write_string(&b.profile,"{")
		alpha[i] = coverage(cell[row:len(cell)-row])
        for value in mean_albedo(cell[row:len(cell)-row],&lut) {
			literal(&b.profile,value)
			strings.write_byte(&b.profile,',')
		}
		strings.write_string(&b.profile,"},")
		if !material.build_mips(sheet,side,count) { return "invalid material mip layout" }
		if !white {
			// Bake the picker and ordinary tile from the same filtered colour
			// level as the world. Only odd-sized source sheets need resampling.
			small := tiles[i*preview:][:preview]
			if !material.copy_level(sheet,side,count,count-1,p.limits.sheets.side,small) &&
			   !material.resize_tile(cell[row:len(cell)-row],side,side,small,p.limits.sheets.side,.Albedo) {
				return "invalid preview mip"
			}
		}
	}
	// The small sheet keeps the finish columns and a usable fallback while
	// the GPU array streams. Never publish the large staging sheet as well.
	strings.write_string(&b.profile,"}\nCoverage :: enum u8 { Blend, Cutout, Opaque }\nsheet_coverage := [ROOM_TILES]Coverage{")
    for mode in alpha { fmt.sbprintf(&b.profile,".%v,",mode) }
    resident:=make([][]byte,len(images))
	strings.write_string(&b.profile,"}\nsheet_blocks := [ROOM_TILES]struct{path:cstring, side:u32}{")
	for side,i in sides {
		if only>=0 && only!=i { continue }
		sheet:=data[ends[i]:ends[i+1]]
		resident[i]=sheet
		w:=p.limits.sheets.side
		if compress && side>512 && len(p.coatings[i])==1 && p.coatings[i][0].metal_rough {
            // Albedo uses the ordinary mip stream. Bind just the filtered
            // 512² detail tail, avoiding a full uncompressed GPU duplicate.
            if blocks:=material.bc1_chain(sheet,side,2); blocks!=nil {
                tail:=material.tail_sheet(sheet,side,2,512)
                if tail==nil { return "invalid PBR tail" }
                tail[0],tail[1],tail[2],tail[3] = 0,0,128,191
                resident[i],sides[i]=tail,512
                name:=fmt.aprintf("finish_%d.bc1",i)
                asset(b,name,blocks)
                fmt.sbprintf(&b.profile,"{{\"assets/%s\",%d}},",name,side)
                continue
            }
        }
        if compress && side>w && len(p.coatings[i])<=w && len(sheet)==4*side*(5+side+2+material.mip_rows(side)) {
			if blocks:=material.bc1_chain(sheet,side); blocks!=nil {
				resident[i]=material.tail_sheet(sheet,side,1,w)
				if resident[i]==nil { return "invalid compressed material tail" }
				sides[i]=w
				name:=fmt.aprintf("finish_%d.bc1",i)
				asset(b,name,blocks)
				fmt.sbprintf(&b.profile,"{{\"assets/%s\",%d}},",name,side)
				continue
			}
		}
		strings.write_string(&b.profile,"{},")
	}
	for sheet,i in resident { ends[i+1]=ends[i]+u32(len(sheet)) }
	strings.write_string(&b.profile,"}\nsheet_sides := [ROOM_TILES]u32{")
	for side in sides { fmt.sbprintf(&b.profile,"%d,",side) }
	strings.write_string(&b.profile,"}\nsheet_offsets := [ROOM_TILES+1]u32{")
	for end in ends { fmt.sbprintf(&b.profile,"%d,",end) }
	fmt.sbprintf(&b.profile,"}\nSHEET_BYTES :: %d\n",ends[len(images)])
	strings.write_string(&b.profile,"sheet_paths := [ROOM_TILES]cstring{")
	for i in 0..<len(images) {
		if only >= 0 && only != i { continue }
		name := fmt.aprintf("finish_%d.rgba",i)
		asset(b,name,resident[i])
		fmt.sbprintf(&b.profile,"\"assets/%s\",",name)
	}
	strings.write_string(&b.profile,"}\n")
	strings.write_string(&b.profile,"sheet_tails := [ROOM_TILES]struct{path:cstring, bytes:u32, scale:f32}{")
	for coats,i in p.coatings {
		if only >= 0 && only != i { continue }
		side:=sides[i]
		sheet:=resident[i]
		w:=p.limits.sheets.side
		count:=(len(sheet)/(4*side)-5)/(side+2+material.mip_rows(side))
		if side<=w || len(coats)>w || material.mip_rows(side)==0 {
			strings.write_string(&b.profile,"{},")
			continue
		}
		tail:=material.tail_sheet(sheet,side,count,w)
		if tail==nil { return "invalid streaming mip tail" }
		name:=fmt.aprintf("finish_%d.tail",i)
		asset(b,name,tail)
		scale:=f32(1)
		for coat in coats { if coat.scale>0 { scale=min(scale,coat.scale) } }
		strings.write_byte(&b.profile,'{')
		fmt.sbprintf(&b.profile,"\"assets/%s\",%d,",name,len(tail))
		literal(&b.profile,scale)
		strings.write_string(&b.profile,"},")
	}
	strings.write_string(&b.profile,"}\n")
	// Picker tiles can also be drawn independently of a finish.
	strings.write_string(&b.profile,"tile_blocks := [ROOM_TILES]cstring{")
	for i in 0..<len(images) {
		if only >= 0 && only != i { continue }
		if i<len(p.images) {
			blocks:=make([]byte,preview/8)
			if material.bc1(tiles[i*preview:][:preview],blocks,p.limits.sheets.side,p.limits.sheets.side) {
				name:=fmt.aprintf("tile_%d.bc1",i)
				asset(b,name,blocks)
				fmt.sbprintf(&b.profile,"\"assets/%s\",",name)
				continue
			}
		}
		strings.write_string(&b.profile,"\"\",")
	}
	strings.write_string(&b.profile,"}\n")
	if len(tiles) > 0 { asset(b,"materials.rgba",tiles) }
	return ""
}

build :: proc(p: ^Project, reader: Reader) -> ([]File,string) {
	b := Build{reader = reader}
	cues := list(p.game,"sounds")
	if err := start(&b,p,len(cues)); err != "" { return nil,err }
	if err := definitions(&b,p); err != "" { return nil,err }
	if err := grades(&b,p); err != "" { return nil,err }
	index,problem := rooms(&b,p)
	if problem != "" { return nil,problem }
	if err := palette(&b,p); err != "" { return nil,err }
	if err := library(&b,p,cues); err != "" { return nil,err }
	if err := sheets(&b,p); err != "" { return nil,err }
	bank,fault := sounds(&b,cues)
	if fault != "" { return nil,fault }
	asset(&b,"rooms.bin",index)
	if len(bank) > 0 { asset(&b,"sounds.bank",bank) }
	if err := finish(&b,p); err != "" { return nil,err }
	write(&b,"config/profile.odin",transmute([]byte)strings.to_string(b.profile))
	return b.files[:],b.err
}
