// One codec context per grant. The bridge only deals with already negotiated
// VP8 and tight RGBA8. libvpx owns the prediction history for that grant.
#include <stdlib.h>
#include <string.h>
#include <vpx/vp8cx.h>
#include <vpx/vpx_decoder.h>
#include <vpx/vp8dx.h>

typedef struct {
    vpx_codec_ctx_t codec;
    vpx_image_t *image;
    int w, h;
    int64_t pts;
} Track;

void cj_end_track(Track *t) {
    if (!t) return;
    if (t->image) vpx_img_free(t->image);
    vpx_codec_destroy(&t->codec);
    free(t);
}

Track *cj_track(int w, int h, int hz, int writing) {
    if (w<=0 || h<=0 || hz<=0 || (w|h)&1) return NULL;
    Track *t=calloc(1,sizeof(*t));
    if (!t) return NULL;
    t->w=w;
    t->h=h;
    if (writing) {
        vpx_codec_enc_cfg_t c;
        if (vpx_codec_enc_config_default(vpx_codec_vp8_cx(),&c,0)) goto fail;
        c.g_w=w;
        c.g_h=h;
        c.g_timebase.num=1;
        c.g_timebase.den=hz;
        c.g_lag_in_frames=0;
        c.rc_end_usage=VPX_CBR;
        c.rc_dropframe_thresh=0;
        c.rc_target_bitrate=1+(unsigned)((uint64_t)w*h*hz*3/10000);
        c.kf_max_dist=hz;
        if (vpx_codec_enc_init(&t->codec,vpx_codec_vp8_cx(),&c,0)) goto fail;
        vpx_codec_control(&t->codec,VP8E_SET_CPUUSED,8);
        t->image=vpx_img_alloc(NULL,VPX_IMG_FMT_I420,w,h,16);
        if (!t->image) goto fail;
    } else {
        vpx_codec_dec_cfg_t c={1,w,h};
        if (vpx_codec_dec_init(&t->codec,vpx_codec_vp8_dx(),&c,0)) goto fail;
    }
    return t;
fail:
    cj_end_track(t);
    return NULL;
}

// BT.601 limited range with one chroma sample per 2x2 block.
int cj_encode(Track *t, const unsigned char *src, unsigned char *out, int capacity) {
    if (!t || !t->image) return 0;
    vpx_image_t *im=t->image;
    for (int y=0;y<t->h;y+=2) for (int x=0;x<t->w;x+=2) {
        int r=0,g=0,b=0;
        for (int j=0;j<2;j++) for (int i=0;i<2;i++) {
            const unsigned char *p=src+4*((y+j)*t->w+x+i);
            r+=p[0]; g+=p[1]; b+=p[2];
            im->planes[0][(y+j)*im->stride[0]+x+i]=16+((66*p[0]+129*p[1]+25*p[2]+128)>>8);
        }
        im->planes[1][y/2*im->stride[1]+x/2]=128+((-38*r-74*g+112*b+512)>>10);
        im->planes[2][y/2*im->stride[2]+x/2]=128+((112*r-94*g-18*b+512)>>10);
    }
    if (vpx_codec_encode(&t->codec,im,t->pts++,1,0,VPX_DL_REALTIME)) return 0;
    vpx_codec_iter_t it=NULL;
    const vpx_codec_cx_pkt_t *pkt;
    while ((pkt=vpx_codec_get_cx_data(&t->codec,&it))) {
        if (pkt->kind!=VPX_CODEC_CX_FRAME_PKT) continue;
        if (pkt->data.frame.sz>(size_t)capacity) return 0;
        memcpy(out,pkt->data.frame.buf,pkt->data.frame.sz);
        return (int)pkt->data.frame.sz;
    }
    return 0;
}

static unsigned char channel(int v) {
    v=(v+128)>>8;
    return v<0 ? 0 : v>255 ? 255 : v;
}

int cj_decode(Track *t, const unsigned char *bytes, int n, unsigned char *dst) {
    if (!t || t->image || n<3) return 0;
    // Only keyframes can change VP8 dimensions. Reject before allocation.
    if (!(bytes[0]&1)) {
        vpx_codec_stream_info_t info={.sz=sizeof(info)};
        if (vpx_codec_peek_stream_info(vpx_codec_vp8_dx(),bytes,n,&info) ||
            info.w!=(unsigned)t->w || info.h!=(unsigned)t->h) return 0;
    } else if (!t->pts) return 0;
    if (vpx_codec_decode(&t->codec,bytes,n,NULL,VPX_DL_REALTIME)) return 0;
    vpx_codec_iter_t it=NULL;
    vpx_image_t *im=vpx_codec_get_frame(&t->codec,&it);
    if (!im || im->fmt!=VPX_IMG_FMT_I420 || im->d_w!=(unsigned)t->w || im->d_h!=(unsigned)t->h) return 0;
    for (int y=0;y<t->h;y++) for (int x=0;x<t->w;x++) {
        int l=298*(im->planes[0][y*im->stride[0]+x]-16);
        int u=im->planes[1][y/2*im->stride[1]+x/2]-128;
        int v=im->planes[2][y/2*im->stride[2]+x/2]-128;
        *dst++=channel(l+409*v);
        *dst++=channel(l-100*u-208*v);
        *dst++=channel(l+516*u);
        *dst++=255;
    }
    t->pts++;
    return 1;
}
