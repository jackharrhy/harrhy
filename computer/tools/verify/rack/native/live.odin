// Trusted local .als fixtures only. Project arrangement MIDI onto the starter
// patch without opening referenced samples, recording audio or loading plugins.
package main

import "core:compress/deflate"
import "core:encoding/xml"
import "core:fmt"
import "core:math"
import "core:slice"
import "core:strconv"
import "../../../../programs/tracker"

Element :: xml.Element_ID

field :: proc(doc:^xml.Document,id:Element,path:..string)->string {
    node:=id
    for name in path {
        child,ok:=xml.find_child_by_ident(doc,node,name)
        if !ok {return ""}
        node=child
    }
    value,_:=xml.find_attribute_val_by_key(doc,node,"Value")
    return value
}

number :: proc(text:string)->f64 {
    v,ok:=strconv.parse_f64(text)
    assert(ok && !math.is_nan(v) && !math.is_inf(v),"missing or invalid Live number")
    return v
}

arrangement :: proc(data:[]byte)->([]tracker.Event,bool) {
    xml_data:[dynamic]byte
    defer delete(xml_data)
    if deflate.decompress_gzip_from_bytes(&xml_data,data)!=nil {return nil,false}
    options:=xml.DEFAULT_OPTIONS
    options.flags+={.Input_May_Be_Modified}
    doc,err:=xml.parse_bytes(xml_data[:],options)
    if doc==nil {return nil,false}
    defer xml.destroy(doc)
    if err!=.None {return nil,false}
    return live_notes(doc)
}

live_notes :: proc(doc:^xml.Document)->([]tracker.Event,bool) {
    tempo_id:string
    bpm:f64
    for el,i in doc.elements {
        if el.ident!="Tempo" || doc.elements[el.parent].ident!="Mixer" {continue}
        bpm=number(field(doc,Element(i),"Manual"))
        target,ok:=xml.find_child_by_ident(doc,Element(i),"AutomationTarget")
        if ok {tempo_id,_=xml.find_attribute_val_by_key(doc,target,"Id")}
    }
    assert(bpm>0,"expected a project tempo")
    events:[dynamic]tracker.Event
    tracks:=make(map[Element]u32)
    defer delete(tracks)
    clips,audio_clips,disabled:=0,0,0
    for element,i in doc.elements {
        id:=Element(i)
        if element.ident=="AudioClip" {audio_clips+=1}
        if element.ident=="AutomationEnvelope" && tempo_id!="" &&
           field(doc,id,"EnvelopeTarget","PointeeId")==tempo_id {
            automation,ok:=xml.find_child_by_ident(doc,id,"Automation")
            if ok {
                list,found:=xml.find_child_by_ident(doc,automation,"Events")
                if found {
                    _,multiple:=xml.find_child_by_ident(doc,list,"FloatEvent",1)
                    assert(!multiple,"tempo automation requires a tempo map")
                }
            }
        }
        if element.ident!="MidiClip" || field(doc,id,"Disabled")=="true" {continue}
        // Exclude Session slots, take lanes, freeze data and device presets.
        parent:=id
        for tag in ([?]string{"Events","ArrangerAutomation","ClipTimeable","MainSequencer","DeviceChain","MidiTrack"}) {
            if parent==0 {break}
            parent=doc.elements[parent].parent
            if doc.elements[parent].ident!=tag {parent=0;break}
        }
        if parent==0 {continue}
        assert(field(doc,id,"Loop","LoopOn")=="false","looped clips require explicit expansion")
        if parent not_in tracks {tracks[parent]=u32(len(tracks))}
        ch:=tracks[parent]
        assert(ch<16,"each MIDI track needs a distinct channel on this rack")
        clips+=1
        start:=number(field(doc,id,"CurrentStart"))
        end:=number(field(doc,id,"CurrentEnd"))
        offset:=number(field(doc,id,"Loop","LoopStart"))+number(field(doc,id,"Loop","StartRelative"))
        notes,ok:=xml.find_child_by_ident(doc,id,"Notes")
        if !ok {continue}
        keys,found:=xml.find_child_by_ident(doc,notes,"KeyTracks")
        if !found {continue}
        for v in doc.elements[keys].value {
            key,is_key:=v.(Element)
            if !is_key || doc.elements[key].ident!="KeyTrack" {continue}
            pitch:=number(field(doc,key,"MidiKey"))
            assert(pitch>=0 && pitch<=127)
            messages,has_notes:=xml.find_child_by_ident(doc,key,"Notes")
            if !has_notes {continue}
            for msg in doc.elements[messages].value {
                n,is_note:=msg.(Element)
                if !is_note || doc.elements[n].ident!="MidiNoteEvent" {continue}
                enabled,_:=xml.find_attribute_val_by_key(doc,n,"IsEnabled")
                if enabled=="false" {disabled+=1;continue}
                at,_:=xml.find_attribute_val_by_key(doc,n,"Time")
                duration,_:=xml.find_attribute_val_by_key(doc,n,"Duration")
                velocity,_:=xml.find_attribute_val_by_key(doc,n,"Velocity")
                on:=start+number(at)-offset
                off:=min(on+number(duration),end)
                if on<start || on>=end || off<=on || on<0 {continue}
                vel:=u32(clamp(math.round(number(velocity)),1,127))
                key_word:=ch | u32(pitch)<<8
                append(&events,tracker.Event{i64(math.round(on*60e9/bpm)),key_word|0x90|vel<<16})
                append(&events,tracker.Event{i64(math.round(off*60e9/bpm)),key_word|0x80})
            }
        }
    }
    fmt.println("Live arrangement MIDI tracks",len(tracks),"clips",clips,"disabled notes",disabled,
                "audio clips in file",audio_clips,"BPM",bpm)
    slice.sort_by(events[:],proc(a,b:tracker.Event)->bool {
        if a.ns!=b.ns {return a.ns<b.ns}
        return (a.word&0xf0)<(b.word&0xf0)
    })
    return events[:],len(events)>0
}
