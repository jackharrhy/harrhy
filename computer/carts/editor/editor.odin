package editor

import fe "computer:posix"

foreign import memory "footbag.o"
foreign memory {
    fe_wasm_arena :: proc "c"(bytes:u32)->rawptr ---
}

doc:[]byte
caret,anchor,top,left:int
typing:bool
ROW :: 19
COL :: 9
GUTTER :: 48
BAR :: 35

rows :: proc()->int {return max(1,(viewport.y-2*BAR)/ROW)}
cols :: proc()->int {return max(1,(viewport.x-GUTTER-9)/COL)}
start :: proc(p:int)->int {
    i:=p
    for i>0 && doc[i-1]!='\n' {i-=1}
    return i
}
end :: proc(p:int)->int {
    i:=p
    for i<len(doc) && doc[i]!='\n' {i+=1}
    return i
}
line :: proc(p:int)->int {
    n:=0
    for b in doc[:p] {if b=='\n' {n+=1}}
    return n
}
row_start :: proc(n:int)->int {
    i:=0
    for j:=0;j<n && i<len(doc);j+=1 {i=min(len(doc),end(i)+1)}
    return i
}
reveal :: proc() {
    row,col:=line(caret),cells(start(caret),caret)
    top=clamp(top,max(0,row-rows()+1),row)
    left=clamp(left,max(0,col-cols()+1),col)
    dirty=true
}
changed :: proc() {
    anchor=caret
    cooldown=90
    revision+=1
    reveal()
}

key :: proc(code,mods:u32) {
    if code>=74 && code<=82 || code>=40 && code<=43 || code==76 || mods&10!=0 {typing=false}
    if mods&10!=0 && code==9 {start_find();return}
    if finding {
        switch code {
        case 41: caret,anchor=find_origin,find_origin;finding=false
        case 40: finding=false
        case 42: query_len=prev_in(query,query_len);seek(find_origin,1)
        case 82,81: repeat_find(-1 if code==82 else 1)
        }
        reveal()
        return
    }
    if vim && code==41 {set_mode(.Normal);return}
    if mode==.Command && code==40 {
        if pending=='w' {cooldown=0;revision+=1}
        set_mode(.Normal)
        return
    }
    if vim && mode!=.Insert && mods&10!=0 && code==21 {travel(true);return}
    if vim && mode!=.Insert && (code==40 || code==43) {return}
    cmd:=mods&10!=0
    if cmd && code==4 {anchor,caret=0,len(doc);reveal();return}
    if cmd && code==29 {travel(mods&1!=0);return}
    a,b:=min(caret,anchor),max(caret,anchor)
    col:=cells(start(caret),caret)
    switch code {
    case 40:
        if cmd {cooldown=0;revision+=1;dirty=true;return}
        replace(a,b,"\n");return
    case 43: replace(a,b,"    ");return
    case 42,76:
        if a==b {
            if code==42 {a=prev_char(a)} else {b=next_char(b)}
        }
        if a!=b {replace(a,b,"")}
        return
    case 74: caret=start(caret)
    case 77: caret=end(caret)
    case 80: caret=start(caret) if cmd else prev_char(caret)
    case 79: caret=end(caret) if cmd else next_char(caret)
    case 82,81,75,78:
        dir:=-1 if code==82 || code==75 else 1
        stride:=rows() if code==75 || code==78 else 1
        i:=row_start(max(0,line(caret)+dir*stride))
        caret=at_column(i,col)
    case: return
    }
    if mods&1==0 && mode!=.Visual {anchor=caret}
    reveal()
}

pointer :: proc(h:fe.Host,p:fe.Pointer) {
    x,y:=int(p.x),int(p.y)
    if p.kind==1 {typing=false}
    if p.wheel_x!=0 || p.wheel_y!=0 {
        if p.wheel_x!=0 {
            width,current:=0,0
            for i:=0;i<len(doc); {
                j,w:=cluster(doc,i)
                if doc[i]=='\n' {current=0} else {current+=w;width=max(width,current)}
                i=j
            }
            left=clamp(left+int(p.wheel_x*3),0,max(0,width-cols()+1))
        }
        top=clamp(top+int(p.wheel_y*3),0,max(0,line(len(doc))-rows()+1))
        dirty=true
        return
    }
    if p.kind==1 {
        finding=false
        if y<BAR {
            if x>=viewport.x-72 {
                cooldown=0
                revision+=1
            } else if x>=viewport.x-135 {travel(x>=viewport.x-101)}
            else if x>=viewport.x-207 {
                if active.name!="" && linked==active.name {
                    if n,e:=fe.file_size(h,"mnt/pin/source");e==.None && n<=u32(max(i32)) {
                        if len(mounted)<int(n) {
                            block,issue:=allocate(int(n))
                            if issue!=.None {return}
                            mounted=block
                        }
                        if bytes,err:=fe.read_file(h,"/mnt/pin/source",mounted);err==.None {
                            replace(0,len(doc),string(bytes));caret,anchor=0,0;reveal()
                        }
                    }
                }
            } else if x>=viewport.x-282 {vim=!vim;preference_edits+=1;set_mode(.Normal if vim else .Insert)}
            else if x>=viewport.x-364 {active.profile=.Text if active.profile==.Bento else .Bento;preference_edits+=1;dirty=true}
            else {
                if active.next!=nil {select_document(active.next)} else {select_document(first)}
            }
            return
        }
        dragging=true
    }
    if dragging && (p.kind==1 || p.kind==0 || p.kind==2) {
        i:=row_start(max(0,top+(y-BAR)/ROW))
        caret=at_column(i,left+(x-GUTTER+COL/2)/COL)
        if p.kind==1 {anchor=caret}
        reveal()
    }
    if p.kind==2 || p.kind==4 {dragging=false}
}
