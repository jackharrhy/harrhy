package instruments

import "core:encoding/json"
import "core:os"
import "core:strings"
import "../platform"

when #config(COMPUTER_PRESENTER,false) {
    // Only a local desktop with a state path gets a preference file.
    Audio_Preferences :: struct {output:string, midi,frames:u32}

    preferences :: proc(s:^Sound,path:string) {

        s.midi.preferences=strings.clone(path)
        data,err:=os.read_entire_file(path,context.allocator)
        if err!=nil {return}
        defer delete(data)
        prefs:Audio_Preferences
        if json.unmarshal(data,&prefs,.JSON)!=nil {
            delete(prefs.output)
            return
        }
        p:=&s.playback
        p.preferred_uid=prefs.output
        p.device=platform.resolve_output(prefs.output)
        p.period=prefs.frames
        s.midi.selected=prefs.midi
    }

    save_preferences :: proc(s:^Sound)->bool {
        path:=s.midi.preferences
        p:=&s.playback
        data,issue:=json.marshal(Audio_Preferences{p.preferred_uid,s.midi.selected,p.period})
        if issue!=nil {return false}
        defer delete(data)
        dir:=os.dir(path)
        if err:=os.make_directory_all(dir,{.Read_User,.Write_User,.Execute_User}); err!=nil && err!=.Exist {return false}
        f,err:=os.create_temp_file(dir,".audio-*")
        if err!=nil {return false}
        tmp:=strings.clone(os.name(f))
        defer delete(tmp)
        n,e:=os.write(f,data)
        closed:=os.close(f)
        if n!=len(data) || e!=nil || closed!=nil || os.rename(tmp,path)!=nil {
            os.remove(tmp)
            return false
        }
        return true
    }
}
