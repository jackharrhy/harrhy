// Offline, one engine and one locally supplied module per process.
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <vector>
#include <libopenmpt/libopenmpt.h>
#include "libxmp/include/xmp.h"
#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#else
#include <dlfcn.h>
#endif
extern "C" {
#include "cplayer/xrns_player.h"
int xrns_do_n_samples(XRNSPlaybackState *,int,int);
int xrns_done_producing_samples(XRNSPlaybackState *,unsigned);
}

using Clock = std::chrono::steady_clock;
constexpr int rate = 48000, frames = 128, samples = 2*frames;
double us(Clock::time_point t) {
    return std::chrono::duration<double,std::micro>(Clock::now()-t).count();
}
struct Player {
    openmpt_module *m = nullptr;
    xmp_context x = nullptr;
    XRNSPlaybackState *r = nullptr;
    int (*render)(float*) = nullptr;
    bool load(const char *name, std::vector<char>& data, bool xm) {
        if (!strcmp(name,"mpt")) {
            m = openmpt_module_create_from_memory2(data.data(),data.size(),nullptr,nullptr,nullptr,nullptr,nullptr,nullptr,nullptr);
            return m && openmpt_module_set_render_param(m,3,2) && openmpt_module_set_render_param(m,4,0)
                && openmpt_module_ctl_set_text(m,"play.at_end","stop");
        }
        if (!strcmp(name,"xmp")) {
            x = xmp_create_context();
            return x && !xmp_load_module_from_memory(x,data.data(),long(data.size()))
                && !xmp_start_player(x,rate,0) && !xmp_set_player(x,XMP_PLAYER_INTERP,XMP_INTERP_LINEAR);
        }
        if (!strcmp(name,"xrns")) {
            r = xrns_create_playback_state_from_bytes(data.data(),unsigned(data.size()));
            return r != nullptr;
        }
        return false;
    }
    bool block(float* out) {
        if (m) return openmpt_module_read_interleaved_float_stereo(m,rate,frames,out)==frames;
        if (x) {
            short buf[samples];
            if (xmp_play_buffer(x,buf,sizeof buf,1)) return false;
            for(int i=0;i<samples;i++) out[i]=buf[i]/32768.f;
            return true;
        }
        if (r) return xrns_do_n_samples(r,frames,0)>=0 && !xrns_produce_samples(r,frames,out)
                    && !xrns_done_producing_samples(r,frames);
        return render && render(out);
    }
    ~Player() {
        if (m) openmpt_module_destroy(m);
        if (x) {xmp_release_module(x);xmp_free_context(x);}
        if (r) xrns_free_playback_state(r);
    }
};
int main(int argc,char** argv) {
    if(argc!=4) return 1;
    std::ifstream file(argv[2],std::ios::binary);
    std::vector<char> data((std::istreambuf_iterator<char>(file)),{});
    int count = std::atoi(argv[3]) * rate / frames;
    constexpr int warm = 750;
    if(data.empty() || count<=warm) return 2;
    std::vector<double> times(count-warm);
    Player player;
    using Init = int(*)(char*,intptr_t,int);
    Init open = nullptr;
    if(!strcmp(argv[1],"odin")) {
#ifdef _WIN32
        auto lib=LoadLibraryA(".\\graph.dll");
        auto sym=[&](const char* s){return GetProcAddress(lib,s);};
#else
#ifdef __APPLE__
        auto lib=dlopen("./graph.dylib",RTLD_NOW);
#else
        auto lib=dlopen("./graph.so",RTLD_NOW);
#endif
        auto sym=[&](const char* s){return dlsym(lib,s);};
#endif
        if(!lib) return 3;
        open=reinterpret_cast<Init>(sym("bench_open"));
        player.render=reinterpret_cast<decltype(player.render)>(sym("bench_render"));
        if(!open || !player.render) return 4;
    }
    bool xm=std::strstr(argv[2],".xm")!=nullptr;
    auto t=Clock::now();
    if(!(open ? open(data.data(),data.size(),xm) : player.load(argv[1],data,xm))) return 5;
    double load=us(t), total=0, energy=0, peak=0;
    int missed=0, active=0;
    float buf[samples]={};
    for(int i=0;i<count;i++){
        t=Clock::now();
        if(!player.block(buf)){std::fprintf(stderr,"stopped at %d\n",i);return 6;}
        auto dt=us(t);
        if(i>=warm) {
            times[i-warm]=dt;
            total+=dt;
            missed+=dt>1e6*frames/rate;
        }
        double e=0;
        for(double v:buf){peak=std::max(peak,std::abs(v));e+=v*v;}
        if(!std::isfinite(e))return 7;
        energy+=e;
        active+=e>1e-9;
    }
    std::sort(times.begin(),times.end());
    if(!active) return 8;
    std::printf("RESULT %.3f %.4f %.4f %.4f %.4f %d %.7f %.7f %d\n",load/1000,total/times.size(),
        times[times.size()*95/100],times[times.size()*99/100],times.back(),missed,
        std::sqrt(energy/count/samples),peak,active);
}
