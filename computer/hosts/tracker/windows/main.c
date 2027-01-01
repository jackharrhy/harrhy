#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmsystem.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../../../libstitch/stitch.h"

static st_project *doc;
static st_view view;
static HFONT font;
static HWAVEOUT sink;
static WAVEHDR queue[4];
static float blocks[4][1024];

static void refill(WAVEHDR *h) {
    st_render(doc,(float *)h->lpData,h->dwBufferLength / 8);
    waveOutWrite(sink,h,sizeof *h);
}
static void stop(void) {
    if(!sink)return;
    st_play(doc,0);
    waveOutReset(sink);
    for(int i=0;i<4;i++)waveOutUnprepareHeader(sink,queue+i,sizeof(WAVEHDR));
    waveOutClose(sink);
    sink=NULL;
}
static void start(HWND hwnd) {
    WAVEFORMATEX format={3,2,48000,384000,8,32,0};
    if(waveOutOpen(&sink,WAVE_MAPPER,&format,(DWORD_PTR)hwnd,0,CALLBACK_WINDOW)) {
        sink=NULL;
        MessageBoxA(hwnd,"Cannot open a stereo output.","Pattern",MB_ICONWARNING);
        return;
    }
    st_play(doc,1);
    for(int i=0;i<4;i++) {
        WAVEHDR *h=queue+i;
        memset(h,0,sizeof *h);
        h->lpData=(char *)blocks[i];
        h->dwBufferLength=sizeof blocks[i];
        waveOutPrepareHeader(sink,h,sizeof *h);
        refill(h);
    }
}
static void command(void *ctx,int x,int y,int w,int h,unsigned ink,const char *text,int len) {
    HDC dc=ctx;
    if(len) {
        SetTextColor(dc,ink&0xffffff);
        TextOutA(dc,x,y-9,text,len);
    } else {
        RECT area={x,y,x+w,y+h};
        SetDCBrushColor(dc,ink&0xffffff);
        FillRect(dc,&area,GetStockObject(DC_BRUSH));
    }
}
static void paint(HWND win,HDC dest,int capture) {
    RECT r;
    GetClientRect(win,&r);
    int w=r.right,h=r.bottom-42;
    if(w<=0||h<=0)return;
    BITMAPINFO bi={0};
    bi.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
    bi.bmiHeader.biWidth=w;
    bi.bmiHeader.biHeight=-(h+42);
    bi.bmiHeader.biPlanes=1;
    bi.bmiHeader.biBitCount=32;
    void *bits=NULL;
    HDC dc=CreateCompatibleDC(dest);
    HBITMAP bitmap=CreateDIBSection(dest,&bi,DIB_RGB_COLORS,&bits,NULL,0);
    if(!bitmap){DeleteDC(dc);return;}
    HGDIOBJ old=SelectObject(dc,bitmap);
    SelectObject(dc,font);
    SetTextAlign(dc,TA_CENTER|TA_TOP);
    SetBkMode(dc,TRANSPARENT);
    st_grid_style palette;
    st_palette(&palette);
    command(dc,0,0,w,42,palette.header,NULL,0);
    const char *label="PATTERN     /     SPACE   Play or pause       Click   Change value       S   Save copy";
    command(dc,w/2,21,0,0,palette.ink,label,(int)strlen(label));
    SetViewportOrgEx(dc,0,42,NULL);
    st_draw(doc,&view,w,h,dc,command);
    SetViewportOrgEx(dc,0,0,NULL);
    BitBlt(dest,0,0,w,h+42,dc,0,0,SRCCOPY);
    if(capture) {
        GdiFlush();
        FILE *out=fopen("windows.bmp","wb");
        BITMAPFILEHEADER head={0};
        head.bfType=0x4d42;
        head.bfOffBits=sizeof head+sizeof bi.bmiHeader;
        head.bfSize=head.bfOffBits+w*(h+42)*4;
        fwrite(&head,sizeof head,1,out);
        fwrite(&bi.bmiHeader,sizeof bi.bmiHeader,1,out);
        fwrite(bits,4,w*(h+42),out);
        fclose(out);
    }
    SelectObject(dc,old);
    DeleteDC(dc);
    DeleteObject(bitmap);
}
static char copy_path[MAX_PATH];
static unsigned char *read_document(const char *path,unsigned *size) {
    FILE *fp=fopen(path,"rb");
    if(!fp)return NULL;
    long end=fseek(fp,0,SEEK_END)==0 ? ftell(fp) : -1;
    rewind(fp);
    unsigned char *data=end>0 ? malloc(end) : NULL;
    if(data && fread(data,1,end,fp)!=(unsigned)end){free(data);data=NULL;}
    fclose(fp);
    *size=data?(unsigned)end:0;
    return data;
}
static unsigned save(void) {
    unsigned n=st_data(doc,NULL,0);
    unsigned char *data=n?malloc(n):NULL;
    if(!data)return 0;
    FILE *fp=st_data(doc,data,n)==n ? fopen(copy_path,"wb") : NULL;
    unsigned size=fp?(unsigned)fwrite(data,1,n,fp):0;
    free(data);
    if(fp && fclose(fp))return 0;
    return size==n?n:0;
}
static LRESULT CALLBACK proc(HWND win,UINT msg,WPARAM a,LPARAM b) {
    switch(msg) {
    case WM_PAINT: {
        PAINTSTRUCT ps;
        HDC dc=BeginPaint(win,&ps);
        paint(win,dc,0);
        EndPaint(win,&ps);
        return 0;
    }
    case WM_LBUTTONDOWN: {
        RECT r;
        GetClientRect(win,&r);
        if(st_point(doc,&view,r.right,r.bottom-42,LOWORD(b),HIWORD(b)-42))
            st_edit(doc,&view,-1);
        break;
    }
    case WM_KEYDOWN:
        if(b&(1<<30))return 0;
        if(a=='S')save();
        if(a==VK_SPACE){if(sink)stop();else start(win);}
        break;
    case MM_WOM_DONE:
        if(sink==(HWAVEOUT)a && (((WAVEHDR*)b)->dwFlags&WHDR_DONE))refill((WAVEHDR *)b);
        break;
    case WM_DESTROY:
        stop();PostQuitMessage(0);return 0;
    default:return DefWindowProcA(win,msg,a,b);
    }
    InvalidateRect(win,NULL,FALSE);
    return 0;
}
int WINAPI WinMain(HINSTANCE inst,HINSTANCE prev,char *args,int mode) {
    int xm=!strcmp(args,"--proof-xm"),proof=xm||!strcmp(args,"--proof");
    size_t len=strlen(args);
    if(len>=2 && args[0]=='"' && args[len-1]=='"'){args[len-1]=0;args++;}
    const char *path=xm?"E1M777.xm":proof?"target\\pattern\\Levels.pat1":args;
    unsigned n=0;
    unsigned char *original=*path?read_document(path,&n):NULL;
    if(*path && !original)return 1;
    doc=st_open(original,n);
    if(!doc){free(original);return 1;}
    if(snprintf(copy_path,sizeof copy_path,"%s.edit.%s",proof||!*path?"Pattern":path,
                st_sampled(doc)?"xm":"pat1")>=sizeof copy_path)return 1;
    if(!proof)free(original);
    view.octave=4;
    WNDCLASSA cls={0};
    cls.hInstance=inst;cls.lpszClassName="Pattern";cls.lpfnWndProc=proc;
    cls.hCursor=LoadCursor(NULL,IDC_ARROW);
    RegisterClassA(&cls);
    font=CreateFontA(-16,0,0,0,FW_MEDIUM,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,"Consolas");
    HWND win=CreateWindowA("Pattern","Pattern",WS_OVERLAPPEDWINDOW,CW_USEDEFAULT,CW_USEDEFAULT,1166,752,NULL,NULL,inst,NULL);
    if(!win)return 2;
    if(proof) {
        SendMessage(win,WM_LBUTTONDOWN,0,MAKELPARAM(85,84));
        unsigned saved=save(),length=0;
        if(!saved)return 3;
        unsigned char *data=read_document(copy_path,&length);
        if(!data||length!=saved||(length==n&&!memcmp(data,original,n)))return 4;
        free(original);
        st_close(doc);doc=st_open(data,length);
        unsigned char *check=malloc(length);
        if(!check||!doc||st_data(doc,check,length)!=length||memcmp(data,check,length))return 5;
        free(data);free(check);
        st_play(doc,1);
        for(int i=0;i<80;i++)st_render(doc,blocks[0],512);
        HDC dc=GetDC(win);
        paint(win,dc,1);
        ReleaseDC(win,dc);
        if(view.playing<1)return 6;
        DestroyWindow(win);
    } else ShowWindow(win,mode);
    MSG m;
    while(GetMessage(&m,NULL,0,0)>0){TranslateMessage(&m);DispatchMessage(&m);}
    DeleteObject(font);
    st_close(doc);
    return 0;
}
