package material

// Encode opaque colour tiles at cook time. Select endpoints along the
// longest colour chord, then fit indices against the quantized palette.
bc1 :: proc(src,dst: []byte, width,height: int) -> bool {
	if width<=0 || height<=0 || width%4!=0 || height%4!=0 ||
	   len(src)!=4*width*height || len(dst)!=width*height/2 { return false }
	Color :: [3]int
	error2 :: proc(a,b: Color)->int {
		d:=a-b
		return d.x*d.x+d.y*d.y+d.z*d.z
	}
	pack :: proc(c: Color)->int {
		return ((c.x*31+127)/255)<<11 | ((c.y*63+127)/255)<<5 | (c.z*31+127)/255
	}
	unpack :: proc(v:int)->Color {
		return {(v>>11)*255/31, (v>>5&63)*255/63, (v&31)*255/31}
	}
	for y:=0;y<height;y+=4 {
		for x:=0;x<width;x+=4 {
			pixels:[16]Color
			a,b,best:=0,0,-1
			for i in 0..<16 {
				k:=4*((y+i/4)*width+x+i%4)
				if src[k+3]!=255 { return false }
				pixels[i]={int(src[k]),int(src[k+1]),int(src[k+2])}
				for j in 0..=i {
					if d:=error2(pixels[i],pixels[j]); d>best { a,b,best=i,j,d }
				}
			}
			u,v:=pack(pixels[a]),pack(pixels[b])
			if u<v { u,v=v,u }
			if u==v { if u==0 { u+=1 } else { v-=1 } }
			p,q:=unpack(u),unpack(v)
			palette:=[4]Color{p,q,(p*2+q)/3,(p+q*2)/3}
			code:=u64(u)|u64(v)<<16
			for c,i in pixels {
				cost,index:=max(int),0
				for entry,j in palette {
					if d:=error2(entry,c); d<cost { cost,index=d,j }
				}
				code|=u64(index)<<uint(32+2*i)
			}
			at:=(y/4*width/4+x/4)*8
			for i in 0..<8 { dst[at+i]=byte(code>>uint(8*i)) }
		}
	}
	return true
}

// Encode the linear-light filtered levels, largest first. The last two
// levels still occupy one physical block each, with their edges extended.
bc1_chain :: proc(sheet: []byte, side: int, layers := 1) -> []byte {
	if mip_rows(side)==0 { return nil }
	size:=0
	for n:=side; n>0; n/=2 { size+=max(n,4)*max(n,4)/2 }
	out:=make([]byte,size)
	scratch:=make([]byte,4*side*side)
	defer delete(scratch)
	at:=0
	for n:=side; n>0; n/=2 {
		w:=max(n,4)
		if !copy_level(sheet,side,layers,layers-1,n,scratch[:4*n*n]) { delete(out); return nil }
		if n<4 {
			for j:=15; j>=0; j-=1 {
				k:=min(n-1,j/4)*n+min(n-1,j%4)
				copy(scratch[j*4:][:4],scratch[k*4:][:4])
			}
		}
		if !bc1(scratch[:4*w*w],out[at:][:w*w/2],w,w) { delete(out); return nil }
		at+=w*w/2
	}
	return out
}
