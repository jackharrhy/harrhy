package editor

import fe "computer:posix"
import bitmap "computer:vector/unicode"
import "core:unicode/utf8"
import v "computer:vector"
import "computer:draw"

work:[65536]u64
encoded:[524288]byte
glyph:[256]u32
keys:[256]rune

Editor_Palette :: struct {
    paper, bar, status_bar, line_hi, sel_bg, vim_pill: u32,
    ink, muted, punct: u32,
    accent, keyword, type_tok, number_tok, caret_block: u32,
}

palette_from_theme :: proc(t: ^v.Theme) -> Editor_Palette {
    return Editor_Palette{
        paper       = t.bg_win,
        bar         = t.bg_bar,
        status_bar  = t.bg_title_idle,
        line_hi     = v.surface_row_active(t),
        sel_bg      = v.surface_selection(t),
        vim_pill    = v.surface_toggle(t),
        ink         = t.ink_primary,
        muted       = t.ink_muted,
        punct       = t.ink_secondary,
        accent      = t.signal_ok,
        keyword     = v.role_signal(t, .Keyword),
        type_tok    = t.signal_warn,
        number_tok  = v.role_signal(t, .Literal),
        caret_block = v.color_alpha(t.signal_ok, 0x99),
    }
}

// Direct-mapped per-frame cache. A collision only rebuilds the shape.
letter :: proc(b:v.Canvas,ch:rune,x,y:int,ink:u32) {
    if ch<=32 {return}
    index:=int(ch)%len(glyph)
    if glyph[index]==0 || keys[index]!=ch {
        bits:[]u8
        if ch<127 {bits=ascii[(int(ch)-32)*16:][:16]}
        else {bits=bitmap.glyph(font_host,ch)}
        if len(bits)==0 {return}
        keys[index]=ch
        stride:=len(bits)/16
        v.shape_begin(b,0)
        for row in 0..<16 {
            for col:=0;col<stride*8; {
                if bits[row*stride+col/8]&(128>>uint(col%8))==0 {col+=1;continue}
                a:=col
                for col<stride*8 && bits[row*stride+col/8]&(128>>uint(col%8))!=0 {col+=1}
                v.move_to(b,f32(a),f32(row))
                v.line_to(b,f32(col),f32(row))
                v.line_to(b,f32(col),f32(row+1))
                v.line_to(b,f32(a),f32(row+1))
                v.close_path(b)
            }
        }
        glyph[index]=v.shape_end(b)
    }
    v.instance(b,0,glyph[index],f32(x),f32(y),1,0,0,1,ink)
}

label :: proc(b:v.Canvas,x,y:int,s:string,ink:u32) {
    pos:=x
    for ch in s {
        if pos+8>viewport.x {break}
        letter(b,ch,pos,y,ink)
        pos+=COL*max(1,utf8.normalized_east_asian_width(ch))
    }
}
number :: proc(b:v.Canvas,x,y,n:int,ink:u32) {
    left,value:=x,n
    for {
        letter(b,'0'+rune(value%10),left,y,ink)
        value/=10
        left-=COL
        if value==0 || left<0 {break}
    }
}
alpha :: proc(c:byte)->bool {return c>='a' && c<='z' || c>='A' && c<='Z' || c=='_'}
digit :: proc(c:byte)->bool {return c>='0' && c<='9'}

code :: proc(b:v.Canvas,pal:Editor_Palette,text:[]byte,y:int) {
    col:=0
    for i:=0;i<len(text) && col<left+cols(); {
        ch:=text[i]
        j,ink:=i+1,pal.ink
        if active.profile==.Text {j=len(text)}
        else if ch=='/' && j<len(text) && text[j]=='/' {
            j,ink=len(text),pal.muted
        } else if alpha(ch) {
            for j<len(text) && (alpha(text[j]) || digit(text[j])) {j+=1}
            switch string(text[i:j]) {
            case "let","fn","return","thread","if","else": ink=pal.keyword
            case "f32","f32x2","f32x3","f32x4","std","Color","Pixel","PixelInput","VertexInput": ink=pal.type_tok
            case: if j<len(text) && text[j]=='(' {ink=pal.accent}
            }
        } else if digit(ch) {ink=pal.number_tok}
        else {ink=pal.punct}
        for k:=i;k<j && col<left+cols(); {
            n,w:=cluster(text,k)
            if col>=left {
                for ch in string(text[k:n]) {
                    if ch!=0x200d && ch!=0xfe0f {letter(b,ch,GUTTER+(col-left)*COL,y,ink)}
                }
            }
            col+=w
            k=n
            j=max(j,n)
        }
        i=j
    }
}

paint :: proc(r:draw.Ring)->fe.Error {
    w,h:=viewport.x,viewport.y
    pal:=palette_from_theme(&theme)
    mode_paper:=v.paper(&theme)
    b:=v.begin(work[:],u32(w),u32(h),mode_paper,{6800,128,0,1})
    if b==nil {return .No_Memory}
    glyph={}
    v.rect(b,0,0,f32(w),f32(h),pal.paper)
    v.rect(b,0,0,f32(w),BAR-2,pal.bar)
    title:=active.name if active.name!="" else "untitled.txt"
    room:=max(0,(w-395)/COL)
    if room>0 {
        label(b,10,9,">",pal.accent)
        label(b,29,9,title[:min(room,len(title))],pal.ink)
    }
    if w>=374 {label(b,w-354,9,"Bento" if active.profile==.Bento else "Text",pal.keyword)}
    if w>=290 {
        if vim {v.rect(b,f32(w-277),5,59,24,pal.vim_pill)}
        label(b,w-261,9,"Vim",pal.accent if vim else pal.muted)
    }
    if w>210 && linked!="" && active.name==linked {label(b,w-193,9,"Reset",pal.muted)}
    if w>145 {
        label(b,w-131,9,"<",pal.ink if active.undo.cursor>0 else pal.muted)
        label(b,w-94,9,">",pal.ink if active.undo.cursor<active.undo.count else pal.muted)
    }
    if w>=76 && linked!="" && active.name==linked {
        v.rect(b,f32(w-70),5,63,24,pal.accent)
        label(b,w-61,9,"Run >",pal.paper)
    }
    row:=line(caret)
    lo,hi:=selection()
    at:=row_start(top)
    for j in 0..<rows() {
        last:=end(at)
        y:=BAR+j*ROW
        if row==j+top {v.rect(b,0,f32(y),f32(w),ROW,pal.line_hi)}
        a,z:=max(cells(at,min(lo,last))-left,0),min(cells(at,min(hi,last))-left,cols())
        if z>a {v.rect(b,f32(GUTTER+a*COL),f32(y),f32((z-a)*COL),ROW,pal.sel_bg)}
        number(b,26,y+1,j+top+1,pal.accent if row==j+top else pal.muted)
        code(b,pal,doc[at:last],y+1)
        if cells(at,last)>left+cols() {letter(b,'>',w-9,y+1,pal.muted)}
        if left>0 {letter(b,'<',GUTTER-12,y+1,pal.muted)}
        if caret>=at && caret<=last {
            col:=cells(at,caret)-left
            if col>=0 && col<cols() {v.rect(b,f32(GUTTER+col*COL),f32(y+1),f32(COL if mode!=.Insert else 2),16,pal.caret_block if mode!=.Insert else pal.accent)}
        }
        if last==len(doc) {break}
        at=last+1
    }
    v.rect(b,0,f32(h-BAR+1),f32(w),BAR,pal.status_bar)
    status:=string(notice[:notice_n])
    if active.name=="" {status="Scratch"}
    else if linked!=active.name {status="Offline"}
    else if cooldown!=0 {status="Editing..."}
    else if status=="" {status="Linking..."}
    if warning!="" {status=warning}
    if finding {
        label(b,12,h-25,"Find /",pal.accent)
        n:=max(0,(w-100)/COL)
        offset:=query_len
        for _ in 0..<n {
            if offset==0 {break}
            offset=prev_in(query,offset)
        }
        label(b,84,h-25,string(query[offset:query_len]),pal.ink if found else pal.number_tok)
    } else if len(status)*COL+24>w && w>42 {
        stride:=(w-24)/COL
        for stride<len(status) && stride>0 && status[stride]&0xc0==0x80 {stride-=1}
        label(b,12,h-33,status[:stride],pal.number_tok)
        label(b,12,h-17,status[stride:],pal.number_tok)
    } else {
        x:=12
        if vim {
            name:="NORMAL"
            if mode==.Insert {name="INSERT"}
            if mode==.Visual {name="VISUAL"}
            if mode==.Command {name=":w" if pending=='w' else ":"}
            v.rect(b,0,f32(h-BAR+1),76,BAR,pal.keyword)
            label(b,10,h-25,name,pal.paper)
            x=88
        }
        label(b,x,h-25,status,pal.accent if status=="Live" else pal.number_tok)
        if x+len(status)*COL+180<w {
            label(b,w-165,h-25,"Ln",pal.muted)
            number(b,w-105,h-25,row+1,pal.ink)
            label(b,w-80,h-25,"Col",pal.muted)
            number(b,w-18,h-25,cells(start(caret),caret)+1,pal.ink)
        }
    }
    return v.submit(r,b,encoded[:],mode_paper,features)
}
