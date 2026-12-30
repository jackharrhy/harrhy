package editor

Mode :: enum { Normal, Insert, Visual, Command }
mode:Mode
vim:bool
pending:u8
register:[]byte
register_n:int
linewise:bool

set_mode :: proc(m:Mode) {
    typing,repeats=false,0
    mode,pending,anchor=m,0,caret
    reveal()
}

yank :: proc(a,b:int,whole:bool)->bool {
    if b<=a {return false}
    n:=b-a
    if len(register)<n+1 {
        block,err:=allocate(max(n+1,len(register)*2))
        if err!=.None {return false}
        register=block
    }
    register_n=copy(register,doc[a:b])
    if whole && register[register_n-1]!='\n' {
        register[register_n]='\n'
        register_n+=1
    }
    linewise=whole
    return true
}

class :: proc(b:byte)->int {
    if b<=32 {return 0}
    if b>=128 || alpha(b) || digit(b) {return 1}
    return 2
}

repeats:int
visual_line:bool

motion :: proc(ch:byte,origin:int)->(int,bool) {
    i:=origin
    switch ch {
    case 'h': i=max(start(i),prev_char(i))
    case 'l': i=min(end(i),next_char(i))
    case 'j','k':
        r:=line(i)+(1 if ch=='j' else -1)
        if r>=0 && r<=line(len(doc)) {i=at_column(row_start(r),cells(start(i),i))}
    case '0': i=start(i)
    case '^':
        i=start(i)
        for i<len(doc) && doc[i]==' ' {i+=1}
    case '$': i=end(i)
    case 'G': i=start(len(doc))
    case 'w','W':
        if i<len(doc) {
            k:=class(doc[i])
            for i<len(doc) && (class(doc[i])==k || ch=='W' && doc[i]>32) {i=next_char(i)}
            for i<len(doc) && class(doc[i])==0 {i+=1}
        }
    case 'e':
        i=next_char(i)
        for i<len(doc) && doc[i]<=32 {i+=1}
        for i<len(doc) {
            n:=next_char(i)
            if n>=len(doc) || class(doc[n])!=class(doc[i]) {break}
            i=n
        }
    case 'b','B':
        for i>0 && class(doc[i-1])==0 {i-=1}
        if i>0 {
            k:=class(doc[i-1])
            for i>0 && (class(doc[i-1])==k || ch=='B' && doc[i-1]>32) {i=prev_char(i)}
        }
    case: return i,false
    }
    return i,true
}

selection :: proc()->(int,int) {
    a,b:=min(caret,anchor),max(caret,anchor)
    if mode==.Visual {
        if visual_line {return start(a),next_char(end(b))}
        b=next_char(b)
    }
    return a,b
}

normal :: proc(ch:byte) {
    dirty=true
    if mode==.Command {
        if ch=='w' {pending=ch}
        return
    }
    if digit(ch) && (ch!='0' || repeats!=0) && pending!='r' {
        repeats=min(len(doc)+1,repeats*10+int(ch-'0'))
        return
    }
    if mode!=.Visual && pending==0 && (ch=='g' || ch=='d' || ch=='c' || ch=='y' || ch=='r') {pending=ch;return}
    op,count:=pending,max(1,repeats)
    pending,repeats=0,0
    if op=='g' && ch=='g' {caret=row_start(count-1);anchor=caret;reveal();return}
    if op=='r' {
        if ch<128 && caret<end(caret) {replace(caret,next_char(caret),string([]byte{ch}))}
        return
    }
    dst:=caret
    moved:=false
    for _ in 0..<count {
        before:=dst
        dst,moved=motion(ch,dst)
        if !moved || dst==before || ch=='G' {break}
    }
    if op=='d' || op=='y' || op=='c' || mode==.Visual && (ch=='y' || ch=='d' || ch=='c') {
        a,b:=caret,caret
        whole:=false
        if mode==.Visual {
            op,whole=ch,visual_line
            a,b=selection()
        } else if op==ch {
            whole=op!='c'
            a=start(caret)
            b=row_start(line(a)+count)
            if !whole && b>a && doc[b-1]=='\n' {b-=1}
        } else if moved {
            a,b=min(caret,dst),max(caret,dst)
            if ch=='e' {b=next_char(b)}
            if ch=='j' || ch=='k' {a,b,whole=start(a),next_char(end(b)),true}
        } else {return}
        if yank(a,b,whole) {
            if op!='y' {replace(a,b,"")} else {caret=a}
        }
        set_mode(.Insert if op=='c' else .Normal)
        return
    }
    if moved {
        caret=dst
        if mode!=.Visual {anchor=caret}
        reveal()
        return
    }
    switch ch {
    case '/': start_find()
    case 'n','N': repeat_find(1 if ch=='n' else -1)
    case ':': set_mode(.Command)
    case 'v','V': visual_line=ch=='V';set_mode(.Normal if mode==.Visual else .Visual)
    case 'i','I','a','A':
        if ch=='I' {caret,_=motion('^',caret)}
        if ch=='a' {caret=min(end(caret),next_char(caret))}
        if ch=='A' {caret=end(caret)}
        set_mode(.Insert)
    case 'o','O':
        i:=end(caret) if ch=='o' else start(caret)
        replace(i,i,"\n")
        if ch=='O' {caret=i}
        set_mode(.Insert)
        typing=true
    case 'J':
        i:=end(caret)
        if i<len(doc) {
            k:=i+1
            for k<len(doc) && doc[k]==' ' {k+=1}
            replace(i,k," ")
        }
    case 'D','C':
        if yank(caret,end(caret),false) {replace(caret,end(caret),"")}
        if ch=='C' {set_mode(.Insert)}
    case 'x':
        if mode==.Visual {normal('d')}
        else {
            k:=caret
            last:=end(caret)
            for _ in 0..<count {if k>=last {break}; k=next_char(k)}
            if yank(caret,k,false) {replace(caret,k,"")}
        }
    case 'u': for _ in 0..<count {travel(false)}
    case 'p','P':
        if register_n==0 {return}
        i:=caret
        if linewise {
            i=start(caret) if ch=='P' else min(len(doc),end(caret)+1)
            if ch=='p' && i>0 && doc[i-1]!='\n' {replace(i,i,"\n");i+=1}
        } else if ch=='p' {i=min(end(caret),next_char(caret))}
        for j in 0..<count {replace(i,i,string(register[:register_n]),j>0)}
        if linewise {caret=i}
        set_mode(.Normal)
    }
}
