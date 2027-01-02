#+build !freestanding
package stitch_session

import "core:testing"
import le "core:encoding/endian"
import res "../resource"
import "../../sdk/odin/pins"

@(test)
display_placement :: proc(t:^testing.T) {
    flags:=u32(16|8|pins.IMAGE_OUT)
    testing.expect(t,movable(flags,false,false))
    testing.expect(t,!movable(flags,true,false))
    testing.expect(t,!movable(flags,false,true))
    testing.expect(t,!movable(flags|pins.AUDIO_OUT,false,false))
    testing.expect(t,!movable(pins.IMAGE_OUT,false,false))
}

@(test)
named_connections_and_epoch_reuse :: proc(t:^testing.T) {
    slots:=[]Slot{
        {offer=res.LOCAL,name="prism",state=LIVE,epoch=1,pins=pins.IMAGE_OUT},
        {offer=res.LOCAL,name="crt",state=LIVE,epoch=2,inputs="image:in"},
        {offer=res.LOCAL,name="private",state=LIVE,epoch=3,secret=true,pins=pins.IMAGE_OUT},
    }
    g:Graph
    defer destroy_graph(&g)
    publish_graph(&g,slots)
    run :: proc(t:^testing.T,g:^Graph,slots:[]Slot,cmd,expected:string,shared:=false,stale:=false) {
        b:[128]byte
        le.put_u64(b[:],.Little,g.revision-u64(stale))
        copy(b[8:],cmd)
        graph_request(g,slots,b[:8+len(cmd)],shared)
        testing.expect_value(t,string(g.reply[:]),expected)
        publish_graph(g,slots)
    }
    run(t,&g,slots,"ls /proc","0 1")
    run(t,&g,slots,"open /proc/0/status","Ok")
    run(t,&g,slots,"read","prism  live  local  epoch 1")
    slots[0].flags|=1<<8
    run(t,&g,slots,"changed","changed")
    run(t,&g,slots,"read","prism  live  quic  epoch 1")
    run(t,&g,slots,"changed","unchanged")
    run(t,&g,slots,"write /proc/0/status fake","Denied")
    run(t,&g,slots,"write /env/colour blue","Ok")
    run(t,&g,slots,"bind /env/colour /mnt/theme","Ok")
    run(t,&g,slots,"cat /mnt/theme","blue")
    run(t,&g,slots,"write /mnt/theme red","Denied")
    run(t,&g,slots,"bind /proc/0/out/image /mnt/source","Ok")
    run(t,&g,slots,"bind /proc/0/out/image /proc/fake","Denied")
    op:="connect /mnt/source /proc/1/in/in"
    run(t,&g,slots,op,"Stale",stale=true)
    run(t,&g,slots,op,"Denied",shared=true)
    run(t,&g,slots,"connect /proc/2/out/image /proc/1/in/in","Absent")
    testing.expect(t,len(g.links)==0)
    run(t,&g,slots,op,"Ok")
    w,method:=input_route(&g,1,0)
    testing.expect(t,len(g.links)==1 && w.src_epoch==1 && method==.GPU)
    run(t,&g,slots,"connect /proc/0/out/events /proc/1/in/in","Invalid")
    testing.expect(t,len(g.links)==1 && g.links[0]==w)
    original,_:=res.open(&g.ns,0,"mnt/source",{.Connect})
    slots[0].epoch+=3
    publish_graph(&g,slots)
    _,err:=res.stat(&g.ns,original)
    testing.expect(t,err==.Stale && len(g.links)==0 && len(g.incoming)==0)
    run(t,&g,slots,"read","Stale")
    run(t,&g,slots,"close","Ok")
    run(t,&g,slots,op,"Absent")
}

@(test)
private_media_leases :: proc(t:^testing.T) {
    slots:=[]Slot{
        {offer=res.LOCAL,name="prism",state=LIVE,epoch=1,pins=pins.IMAGE_OUT},
        {offer=res.LOCAL,name="crt",state=LIVE,epoch=2,inputs="image:in"},
        {offer=res.LOCAL,name="secret",state=LIVE,epoch=3,secret=true,pins=pins.IMAGE_OUT},
    }
    g:Graph
    defer destroy_graph(&g)
    run :: proc(t:^testing.T,g:^Graph,slots:[]Slot,cmd,expected:string,shared:=false,stale:=false) {
        b:[128]byte
        le.put_u64(b[:],.Little,g.revision-u64(stale))
        copy(b[8:],cmd)
        graph_request(g,slots,b[:8+len(cmd)],shared)
        testing.expect_value(t,string(g.reply[:]),expected)
        publish_graph(g,slots)
    }
    testing.expect(t,!attach_media(&g,"../unknown","sink"))
    testing.expect(t,!mount_movie(&g,true))
    testing.expect(t,attach_media(&g,"mac","newport"))
    testing.expect(t,mount_provider(&g,true))
    run(t,&g,slots,"connect /dev/provider/image /net/to/newport/audio","Invalid")
    run(t,&g,slots,"connect /dev/provider/image /net/to/newport/image","Ok")
    run(t,&g,slots,"connect /dev/provider/audio /net/to/newport/audio","Ok")
    testing.expect(t,provider_track(&g,0) && provider_track(&g,1))
    old_provider:=g.media.provider
    testing.expect(t,mount_provider(&g,true))
    testing.expect(t,old_provider!=g.media.provider && !provider_track(&g,0) && !provider_track(&g,1))
    testing.expect(t,mount_provider(&g,false))
    testing.expect(t,mount_movie(&g,true))
    run(t,&g,slots,"connect /dev/movie /net/to/newport/audio","Invalid")
    run(t,&g,slots,"connect /dev/movie /net/to/newport/image","Denied",true)
    run(t,&g,slots,"connect /dev/movie /net/to/newport/image","Ok")
    testing.expect(t,g.media.tx[0].src.token==g.media.movie)
    run(t,&g,slots,"connect /dev/movie-audio /net/to/newport/audio","Ok")
    testing.expect(t,movie_track(&g,1))
    g.media.film.frames=100
    g.media.film.duration=4000
    run(t,&g,slots,"seek /dev/movie 4000","Invalid")
    run(t,&g,slots,"seek /dev/movie 1300","Ok")
    testing.expect(t,advance_movie(&g,5) && g.media.film.first==1300)
    testing.expect(t,mount_movie(&g,true))
    testing.expect(t,g.media.tx[0].src.token.generation==0)
    testing.expect(t,g.media.tx[1].src.token.generation==0)
    testing.expect(t,mount_movie(&g,false))
    run(t,&g,slots,"connect /dev/movie /net/to/newport/image","Absent")
    publish_graph(&g,slots)
    run(t,&g,slots,"bind /net/from/mac/image /mnt/live","Absent")
    offer_media(&g,3)
    run(t,&g,slots,"bind /net/from/mac/image /mnt/live","Ok")
    run(t,&g,slots,"connect /mnt/live /net/to/newport/image","Invalid")
    run(t,&g,slots,"connect /mnt/live /dev/speakers","Invalid")
    run(t,&g,slots,"connect /proc/2/out/image /net/to/newport/image","Absent")
    run(t,&g,slots,"connect /dev/mix /net/to/newport/audio","Denied",true)
    run(t,&g,slots,"connect /proc/0/out/image /net/to/newport/image","Ok")
    run(t,&g,slots,"connect /net/from/mac/audio /dev/speakers","Ok")
    run(t,&g,slots,"connect /mnt/live /proc/1/in/in","Ok")
    run(t,&g,slots,"stat /net/from/mac/image","Peer  Image  output  streaming")
    testing.expect(t,g.media.rx[0].epoch==2 && g.media.tx[0].epoch==1)
    run(t,&g,slots,"connect /proc/0/out/image /proc/1/in/in","Ok")
    run(t,&g,slots,"stat /net/from/mac/image","Peer  Image  output  idle")
    testing.expect(t,g.media.rx[0].epoch==0)
    run(t,&g,slots,"connect /mnt/live /proc/1/in/in","Conflict")
    slots[0].epoch=4
    publish_graph(&g,slots)
    testing.expect(t,g.media.tx[0].epoch==0)
    run(t,&g,slots,"connect /mnt/live /proc/1/in/in","Ok")
    offer_media(&g,2)
    testing.expect(t,g.media.rx[0].epoch==0 && g.media.rx[1].src.token.generation!=0)
    offer_media(&g,3)
    run(t,&g,slots,"stat /mnt/live","Absent")
    detach_media(&g)
    run(t,&g,slots,"stat /dev/mix","Absent")
    testing.expect(t,attach_media(&g,"room","room"))
    g.media.wall=2
    offer_media(&g,3)
    publish_graph(&g,slots)
    run(t,&g,slots,"stat /mnt/room/image","Peer  Image  output  streaming",true)
    run(t,&g,slots,"stat /mnt/room/audio","Peer  Audio  output  streaming",true)
    run(t,&g,slots,"connect /proc/0/out/image /proc/1/in/in","Denied",true)
    run(t,&g,slots,"connect /proc/0/out/image /net/to/room/image","Ok",true)
    run(t,&g,slots,"connect /dev/mix /net/to/room/audio","Ok",true)
    offer_media(&g,0)
    run(t,&g,slots,"stat /mnt/room/image","Absent",true)
    run(t,&g,slots,"stat /mnt/room/audio","Absent",true)
    testing.expect(t,g.media.rx[0].epoch==0 && g.media.tx[0].epoch==4)
    peer_offer(&g,2,3)
    publish_graph(&g,slots)
    testing.expect(t,media_peer(&g,0)==2 && media_peer(&g,1)==2)
    run(t,&g,slots,"disconnect /net/from/player2/audio /dev/speakers","Ok",true)
    testing.expect(t,media_peer(&g,1)==0)
    run(t,&g,slots,"connect /mnt/room/audio /dev/speakers","Stale",true,true)
    testing.expect(t,media_peer(&g,1)==0)
    run(t,&g,slots,"connect /mnt/room/audio /dev/speakers","Ok",true)
    testing.expect(t,media_peer(&g,1)==2)
    before:=g.media.rx
    choose_media(&g,{2,2})
    testing.expect(t,g.media.rx==before)
    choose_media(&g,{2,3})
    peer_offer(&g,3,3)
    publish_graph(&g,slots)
    testing.expect(t,media_peer(&g,0)==2 && media_peer(&g,1)==3)
    run(t,&g,slots,"stat /net/from/player3/image","Peer  Image  output  idle",true)
    peer_offer(&g,2,2)
    publish_graph(&g,slots)
    testing.expect(t,media_peer(&g,0)==0 && media_peer(&g,1)==3)
    choose_media(&g,{3,2})
    publish_graph(&g,slots)
    testing.expect(t,media_peer(&g,0)==3 && media_peer(&g,1)==2)
    peer_offer(&g,3,0)
    publish_graph(&g,slots)
    testing.expect(t,media_peer(&g,0)==0 && media_peer(&g,1)==2)
}

@(test)
mismatched_devices_do_not_replace_a_working_link :: proc(t:^testing.T) {
    slots:=[]Slot{
        {offer=res.LOCAL,state=LIVE,epoch=1,pins=pins.AUDIO_OUT,inputs=";audio:l,audio:r"},
        {offer=res.LOCAL,state=LIVE,epoch=2,inputs="audio:main"},
        {offer={chip=2},state=LIVE,epoch=3,pins=pins.AUDIO_OUT},
    }
    g:Graph
    defer destroy_graph(&g)
    testing.expect(t,apply_change(&g,slots,{.Connect,0,pins.send(1),1,pins.SPEAKER,-1}).changed)
    testing.expect(t,!apply_change(&g,slots,{.Connect,2,pins.AUDIO,1,pins.SPEAKER,-1}).changed)
    publish_graph(&g,slots)
    testing.expect(t,len(g.links)==1 && g.links[0].src_port==0 && g.backends[0]==.DSP)
    old,_:=res.open(&g.ns,0,"proc/0/status",{.Read})
    slots[0].epoch=4
    renew(&g,0,1,4)
    publish_graph(&g,slots)
    _,issue:=res.stat(&g.ns,old)
    testing.expect(t,issue==.Stale && len(g.links)==1 && g.links[0].src_epoch==4)
    slots[0].offer.chip=2
    publish_graph(&g,slots)
    testing.expect(t,len(g.links)==0 && len(g.backends)==0)
}

@(test)
library_bindings_are_local_launch_snapshots :: proc(t:^testing.T) {
    parent, child, other: Graph
    defer destroy_graph(&parent)
    defer destroy_graph(&child)
    defer destroy_graph(&other)
    cmd :: proc(g:^Graph, command:string) -> string {
        bytes:[128]byte
        le.put_u64(bytes[:],.Little,g.revision)
        copy(bytes[8:],command)
        graph_request(g,nil,bytes[:8+len(command)],false)
        return string(g.reply[:])
    }
    for graph in ([]^Graph{&parent, &child, &other}) {
        testing.expect(t,publish_library(graph,"lib/font/italic.fvec"))
        testing.expect(t,publish_library(graph,"lib/theme/bond.fgs1"))
        testing.expect(t,publish_library(graph,"lib/theme/graphite.fgs1"))
        testing.expect(t,publish_library(graph,"lib/license/Inter.txt"))
        testing.expect(t,!publish_library(graph,"lib/../sys/audio"))
        publish_graph(graph,nil)
    }
    testing.expect_value(t,cmd(&parent,"write /lib/font/italic.fvec nope"),"Denied")
    testing.expect_value(t,cmd(&parent,"bind /lib/font/italic.fvec /mnt/font/ui.fvec"),"Ok")
    testing.expect_value(t,cmd(&parent,"bind /lib/theme/bond.fgs1 /mnt/theme/active.fgs1"),"Ok")
    testing.expect_value(t,cmd(&parent,"bind /lib/license/Inter.txt /mnt/lib/notice"),"Ok")
    testing.expect(t,!bind_library(&parent,"mnt/docs/active","lib/font/italic.fvec"))
    testing.expect(t,!bind_library(&parent,"mnt/font/ui.fvec","sys/audio"))
    inherit_library(&child,&parent)
    testing.expect_value(t,library_target(&child,"mnt/theme/active.fgs1"),"lib/theme/bond.fgs1")
    testing.expect(t,select_theme(&child,0))
    testing.expect_value(t,library_target(&child,"mnt/theme/active.fgs1"),"lib/theme/graphite.fgs1")
    testing.expect_value(t,library_target(&parent,"mnt/theme/active.fgs1"),"lib/theme/bond.fgs1")
    testing.expect_value(t,library_target(&child,"mnt/lib/notice"),"lib/license/Inter.txt")
    testing.expect_value(t,cmd(&child,"unbind /mnt/font/ui.fvec"),"Ok")
    testing.expect_value(t,library_target(&parent,"mnt/font/ui.fvec"),"lib/font/italic.fvec")
    testing.expect_value(t,library_target(&child,"mnt/font/ui.fvec"),"")
    testing.expect_value(t,library_target(&other,"mnt/theme/active.fgs1"),"")
}

@(test)
conditional_prompt_writes :: proc(t:^testing.T) {
    g:Graph
    defer destroy_graph(&g)
    publish_graph(&g,nil)
    send :: proc(g:^Graph,command:string,shared:=false) -> string {
        b:[128]byte
        le.put_u64(b[:],.Little,g.revision)
        copy(b[8:],command)
        graph_request(g,nil,b[:8+len(command)],shared)
        return string(g.reply[:])
    }
    testing.expect_value(t,send(&g,"write /env/a x 1"),"Conflict")
    testing.expect_value(t,send(&g,"stat /env/a"),"Absent")
    testing.expect_value(t,send(&g,"write /env/a x 0"),"Ok")
    testing.expect_value(t,send(&g,"write /env/a y 2",true),"Denied")
    testing.expect_value(t,send(&g,"write /env/a y 4294967298"),"Conflict")
    testing.expect_value(t,send(&g,"write /env/a y 18446744073709551616"),"Invalid")
    testing.expect_value(t,send(&g,"write /env/a y bad"),"Invalid")
    testing.expect_value(t,send(&g,"cat /env/a"),"x")
}

@(test)
explicit_subdesktop_grants :: proc(t:^testing.T) {
    parent,child:Graph
    defer destroy_graph(&parent)
    defer destroy_graph(&child)
    slots:=[]Slot{{name="stitch",offer=res.LOCAL,state=LIVE,epoch=9,pins=pins.IMAGE_OUT}}
    publish_graph(&parent,slots)
    cmd :: proc(g:^Graph,slots:[]Slot,command:string) -> string {
        bytes:[128]byte
        le.put_u64(bytes[:],.Little,g.revision)
        copy(bytes[8:],command)
        graph_request(g,slots,bytes[:8+len(command)],false)
        return string(g.reply[:])
    }
    testing.expect_value(t,cmd(&parent,slots,"write /env/style graphite"),"Ok")
    testing.expect_value(t,cmd(&child,nil,"cat /env/style"),"Absent")
    testing.expect_value(t,cmd(&parent,slots,"bind /env/style /child/0/theme"),"Ok")
    testing.expect(t,receive_files(&child,child_files(&parent,9)))
    testing.expect_value(t,cmd(&child,nil,"open /mnt/parent/theme"),"Ok")
    testing.expect_value(t,cmd(&child,nil,"read"),"graphite")
    testing.expect_value(t,cmd(&child,nil,"bind /mnt/parent/theme /mnt/alias"),"Denied")
    testing.expect(t,!receive_files(&child,child_files(&parent,9)))
    testing.expect_value(t,cmd(&parent,slots,"write /env/style bond"),"Ok")
    testing.expect(t,receive_files(&child,child_files(&parent,9)))
    testing.expect_value(t,cmd(&child,nil,"changed"),"changed")
    testing.expect_value(t,cmd(&child,nil,"read"),"bond")
    testing.expect_value(t,cmd(&parent,slots,"unbind /child/0/theme"),"Ok")
    testing.expect(t,receive_files(&child,child_files(&parent,9)))
    testing.expect_value(t,cmd(&child,nil,"read"),"Stale")
    testing.expect_value(t,cmd(&parent,slots,"bind /env/style /child/0/theme"),"Ok")
    slots[0].epoch+=1
    publish_graph(&parent,slots)
    testing.expect(t,len(child_files(&parent,9))==0 && len(child_files(&parent,10))==0)
}

@(test)
timed_signals_keep_their_kind_across_dsp_routes :: proc(t:^testing.T) {
    slots:=[]Slot{
        {offer=res.LOCAL,state=LIVE,epoch=1,pins=pins.AUDIO_OUT,inputs=";clock:tick"},
        {offer=res.LOCAL,state=LIVE,epoch=2,pins=pins.AUDIO_OUT,inputs="clock:sync;notes:a,notes:b"},
        {offer=res.LOCAL,state=LIVE,epoch=3,pins=pins.AUDIO_OUT,inputs="clock:sync;notes:a,notes:b"},
        {offer=res.LOCAL,state=LIVE,epoch=4,pins=pins.AUDIO_OUT,inputs="notes:left,notes:right"},
        {offer=res.LOCAL,state=LIVE,epoch=5,inputs="audio:main"},
    }
    g:Graph
    defer destroy_graph(&g)
    for dst in u32(1)..<3 {
        testing.expect(t,apply_change(&g,slots,{.Connect,0,pins.CLOCK,dst,pins.input(slots[dst].inputs,0),-1}).changed)
    }
    testing.expect(t,apply_change(&g,slots,{.Connect,1,pins.send(1,pins.NOTES),3,pins.input(slots[3].inputs,1),-1}).changed)
    testing.expect(t,!apply_change(&g,slots,{.Connect,1,pins.NOTES,4,pins.SPEAKER,-1}).changed)
    testing.expect(t,!apply_change(&g,slots,{.Connect,1,pins.AUDIO,4,pins.SPEAKER,-1}).changed)
    testing.expect(t,!apply_change(&g,slots,{.Connect,0,pins.CLOCK,3,pins.input(slots[3].inputs,0),-1}).changed)
    publish_graph(&g,slots)
    testing.expect(t,len(g.links)==3)
    for backend in g.backends {testing.expect(t,backend==.DSP)}
}

@(test)
registers_are_timed_but_never_speaker_samples :: proc(t:^testing.T) {
    slots:=[]Slot{
        {offer=res.LOCAL,state=LIVE,epoch=1,pins=pins.AUDIO_OUT,inputs=";registers:sn,registers:gb"},
        {offer=res.LOCAL,state=LIVE,epoch=2,pins=pins.AUDIO_OUT,inputs="registers:reg"},
        {offer=res.LOCAL,state=LIVE,epoch=3,inputs="audio:in"},
        {offer=res.LOCAL,state=LIVE,epoch=4,pins=pins.AUDIO_OUT,inputs=";notes:melody"},
    }
    g:Graph
    defer destroy_graph(&g)
    pin:=pins.send(1,pins.REGISTERS)
    dst:=pins.input(slots[1].inputs,0)
    testing.expect(t,!apply_change(&g,slots,{.Connect,0,pin,2,pins.SPEAKER,-1}).changed)
    testing.expect(t,!apply_change(&g,slots,{.Connect,3,pins.NOTES,1,dst,-1}).changed)
    testing.expect(t,!apply_change(&g,slots,{.Connect,0,pins.send(2,pins.REGISTERS),1,dst,-1}).changed)
    testing.expect(t,apply_change(&g,slots,{.Connect,0,pin,1,dst,-1}).changed)
    publish_graph(&g,slots)
    testing.expect(t,len(g.links)==1 && g.backends[0]==.DSP)
}

@(test)
voice_driver_is_a_typed_boundary :: proc(t:^testing.T) {
    slots:=[]Slot{
        {offer=res.LOCAL,state=LIVE,epoch=1,pins=pins.AUDIO_OUT,inputs="clock:sync;events:a,events:b,events:c"},
        {offer=res.LOCAL,state=LIVE,epoch=2,pins=pins.AUDIO_OUT,inputs="events:in;registers:reg"},
        {offer=res.LOCAL,state=LIVE,epoch=3,pins=pins.AUDIO_OUT,inputs="registers:reg"},
        {offer=res.LOCAL,state=LIVE,epoch=4,inputs="audio:in"},
    }
    g:Graph
    defer destroy_graph(&g)
    events:=pins.send(2,pins.EVENTS)
    dst:=pins.input(slots[1].inputs,0)
    reg:=pins.input(slots[2].inputs,0)
    testing.expect(t,pins.kind(events,dst)==.Events)
    testing.expect(t,!apply_change(&g,slots,{.Connect,0,events,3,pins.SPEAKER,-1}).changed)
    testing.expect(t,!apply_change(&g,slots,{.Connect,0,events,2,reg,-1}).changed)
    testing.expect(t,apply_change(&g,slots,{.Connect,0,events,1,dst,-1}).changed)
    testing.expect(t,apply_change(&g,slots,{.Connect,1,pins.REGISTERS,2,reg,-1}).changed)
    publish_graph(&g,slots)
    testing.expect(t,len(g.links)==2)
    for backend in g.backends {testing.expect(t,backend==.DSP)}
}
