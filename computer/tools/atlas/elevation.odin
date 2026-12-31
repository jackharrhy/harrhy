package main

import "core:fmt"
import "core:math"
import "core:strings"

// Transform pixel centres in a single batch. Both sources use the same
// bilinear sampler, including footprints that cross Terrarium tile seams.
Grid :: struct {
    x,y:[]f64,
    left,top,w,h:int,
    data:[]f32,
}

locations :: proc(a:Area,utm,src:rawptr) -> (g:Grid,ok:bool) {
    g.x=make([]f64,a.pixels*a.pixels)
    g.y=make([]f64,len(g.x))
    for i in 0..<len(g.x) {
        g.x[i]=a.left+(f64(i%a.pixels)+0.5)*a.cell
        g.y[i]=a.top-(f64(i/a.pixels)+0.5)*a.cell
    }
    return g,transform(utm,src,g.x,g.y)
}

window :: proc(g:^Grid)->bool {
    if len(g.x)==0 {return false}
    right,bottom:=-max(int),-max(int)
    g.left,g.top=max(int),max(int)
    for u,i in g.x {
        v:=g.y[i]
        if !(abs(u)<1e9 && abs(v)<1e9) {return false}
        x,y:=int(math.floor(u)),int(math.floor(v))
        g.left,g.top=min(x,g.left),min(y,g.top)
        right,bottom=max(x+2,right),max(y+2,bottom)
    }
    g.w,g.h=right-g.left,bottom-g.top
    // A discontinuity in the projection must not allocate an entire world.
    if g.w*g.h>16*len(g.x) {return false}
    g.data=make([]f32,g.w*g.h)
    return true
}

resample :: proc(g:Grid)->[]f32 {
    out:=make([]f32,len(g.x))
    for u,i in g.x {
        v:=g.y[i]
        x,y:=math.floor(u),math.floor(v)
        k:=(int(y)-g.top)*g.w+int(x)-g.left
        p,q:=u-x,v-y
        north:=(1-p)*f64(g.data[k])+p*f64(g.data[k+1])
        south:=(1-p)*f64(g.data[k+g.w])+p*f64(g.data[k+g.w+1])
        h:=(1-q)*north+q*south
        if !(h>=-500 && h<=10000) {delete(out);return nil}
        out[i]=f32(h)
    }
    return out
}

lidar_grid :: proc(a:Area,utm:rawptr,kind:string)->[]f32 {
    url:=fmt.aprintf("/vsicurl/https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-lidar/NRCAN-St_Johns_2020_2-1m-%s.tif",kind)
    ds:=api.GDALOpenEx(strings.clone_to_cstring(url),2,nil,nil,nil)
    if ds==nil {return nil}
    defer api.GDALClose(ds)
    src:=api.GDALGetSpatialRef(ds)
    gt:[6]f64
    if src==nil || api.GDALGetGeoTransform(ds,&gt[0])!=0 || gt[1]<=0 || gt[5]>=0 || gt[2]!=0 || gt[4]!=0 {return nil}
    g,ok:=locations(a,utm,src)
    defer delete(g.x)
    defer delete(g.y)
    if !ok {return nil}
    for i in 0..<len(g.x) {
        g.x[i]=(g.x[i]-gt[0])/gt[1]-0.5
        g.y[i]=(g.y[i]-gt[3])/gt[5]-0.5
    }
    if !window(&g) {return nil}
    defer delete(g.data)
    if g.left<0 || g.top<0 || g.left+g.w>int(api.GDALGetRasterXSize(ds)) || g.top+g.h>int(api.GDALGetRasterYSize(ds)) {return nil}
    w,h:=i32(g.w),i32(g.h)
    band:=api.GDALGetRasterBand(ds,1)
    if band==nil || api.GDALRasterIO(band,0,i32(g.left),i32(g.top),w,h,raw_data(g.data),w,h,6,0,0)!=0 {return nil}
    return resample(g)
}

read_tile :: proc(g:^Grid,z,x,y:int)->bool {
    n:=1<<uint(z)
    url:=fmt.aprintf("/vsicurl/https://s3.amazonaws.com/elevation-tiles-prod/terrarium/%d/%d/%d.png",z,(x+n)%n,y)
    tile:=api.GDALOpenEx(strings.clone_to_cstring(url),2,nil,nil,nil)
    if tile==nil {return false}
    defer api.GDALClose(tile)
    if api.GDALGetRasterXSize(tile)!=256 || api.GDALGetRasterYSize(tile)!=256 {return false}
    rgb:=[3][]byte{}
    for &channel,i in rgb {
        channel=make([]byte,256*256)
        band:=api.GDALGetRasterBand(tile,i32(i+1))
        if band==nil || api.GDALRasterIO(band,0,0,0,256,256,raw_data(channel),256,256,1,0,0)!=0 {return false}
    }
    for j in max(g.top,y*256)..<min(g.top+g.h,y*256+256) {
        for i in max(g.left,x*256)..<min(g.left+g.w,x*256+256) {
            k:=(j&255)*256+(i&255)
            g.data[(j-g.top)*g.w+i-g.left]=f32(rgb[0][k])*256+f32(rgb[1][k])+f32(rgb[2][k])/256-32768
        }
    }
    for channel in rgb {delete(channel)}
    return true
}

coarse_grid :: proc(a:Area,utm,deg:rawptr)->[]f32 {
    g,ok:=locations(a,utm,deg)
    defer delete(g.x)
    defer delete(g.y)
    if !ok {return nil}
    z:=clamp(int(math.floor(math.log2(156543*math.cos(a.lat*math.PI/180)/a.cell))),1,14)
    k:=f64(int(128)<<uint(z))
    for i in 0..<len(g.x) {
        g.x[i]=k*(1+g.x[i]/180)-0.5
        g.y[i]=k*(1-math.asinh(math.tan(g.y[i]*math.PI/180))/math.PI)-0.5
    }
    if !window(&g) {return nil}
    defer delete(g.data)
    for y in g.top>>8..=(g.top+g.h-1)>>8 {
        for x in g.left>>8..=(g.left+g.w-1)>>8 {
            if !read_tile(&g,z,x,y) {return nil}
        }
    }
    return resample(g)
}

write_grid :: proc(file:string,a:Area,utm:rawptr,values:[]f32)->bool {
    driver:=api.GDALGetDriverByName("GTiff")
    if driver==nil || len(values)!=a.pixels*a.pixels {return false}
    n:=i32(a.pixels)
    ds:=api.GDALCreate(driver,strings.clone_to_cstring(file),n,n,1,6,nil)
    if ds==nil {return false}
    gt:=[6]f64{a.left,a.cell,0,a.top,0,-a.cell}
    ok:=api.GDALSetGeoTransform(ds,&gt[0])==0 && api.GDALSetSpatialRef(ds,utm)==0 &&
        api.GDALRasterIO(api.GDALGetRasterBand(ds,1),1,0,0,n,n,raw_data(values),n,n,6,0,0)==0
    return api.GDALClose(ds)==0 && ok
}

elevation :: proc(dir:string,a:^Area,utm,deg:rawptr)->bool {
    ground:=path(dir,"dtm.tif")
    if a.lon> -53.2 && a.lon< -52.5 && a.lat>47.25 && a.lat<47.9 && a.cell==1 {
        dtm:=lidar_grid(a^,utm,"dtm")
        if len(dtm)>0 {
            dsm:=lidar_grid(a^,utm,"dsm")
            if len(dsm)>0 {
                a.elevation="NRCan HRDEM St Johns 2020 LiDAR"
                return write_grid(ground,a^,utm,dtm) && write_grid(path(dir,"dsm.tif"),a^,utm,dsm)
            }
        }
        fmt.eprintln("LiDAR unavailable, falling back to coarse terrain")
    }
    a.elevation="Mapzen terrain tiles (coarse)"
    return write_grid(ground,a^,utm,coarse_grid(a^,utm,deg))
}
