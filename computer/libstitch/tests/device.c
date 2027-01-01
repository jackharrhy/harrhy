// Exercise Pattern on the default output clock. Silence the completed mix so
// diagnostic noise never reaches the speakers. No changes to system settings.
#include "../stitch.h"
#include <miniaudio.h>
#include <stdatomic.h>
#include <stdio.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "bench.h"

#ifndef _WIN32
#include <unistd.h>
#endif

enum { warm = 375, blocks = 3750, quantum = 128 };
static struct {
    st_project *project;
    atomic_int count;
    int bad, callback_late;
    double times[blocks], peak;
} run;

static void render(ma_device *dev, void *output, const void *input, ma_uint32 frames) {
    (void)dev; (void)input;
    float *buf = output;
    int n = atomic_load(&run.count);
    if (frames != quantum) run.bad++;
    if (n < warm + blocks) {
        double start = now();
        st_render(run.project, buf, frames);
        double us = now() - start;
        if (n >= warm) {
            run.times[n - warm] = us;
            run.callback_late += us > frames * (1e6 / 48000);
            for (unsigned i = 0; i < 2 * frames; i++) {
                if (!isfinite(buf[i])) run.bad++;
                if (fabs(buf[i]) > run.peak) run.peak = fabs(buf[i]);
            }
        }
        atomic_store(&run.count, n + 1);
    }
    memset(output, 0, sizeof(float) * 2 * frames);
}

static void emit(void *p, int x, int y, int w, int h, uint32_t color, const char *s, int size) {
    (void)x; (void)y; (void)w; (void)h; (void)color; (void)s; (void)size;
    (*(int *)p)++;
}

int main(int argc, char **argv) {
    CHECK(argc == 2);
    FILE *f = fopen(argv[1], "rb");
    CHECK(f);
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    CHECK(size > 4 && size <= (16 << 20));
    rewind(f);
    uint8_t *data = malloc(size);
    CHECK(data && fread(data, 1, size, f) == (size_t)size);
    fclose(f);
    run.project = st_open(data, (uint32_t)size);
    CHECK(run.project && st_sampled(run.project));
    ma_device_config cfg = ma_device_config_init(ma_device_type_playback);
    cfg.playback.format = ma_format_f32;
    cfg.playback.channels = 2;
    cfg.sampleRate = 48000;
    cfg.periodSizeInFrames = quantum;
    cfg.dataCallback = render;
    ma_device dev;
    if (ma_device_init(NULL, &cfg, &dev) != MA_SUCCESS) return 2;
    const char *backend = ma_get_backend_name(dev.pContext->backend);
    printf("%s %s device %u Hz period %u x %u\n", backend, dev.playback.name,
           dev.playback.internalSampleRate,dev.playback.internalPeriodSizeInFrames,dev.playback.internalPeriods);
    CHECK(dev.pContext->backend != ma_backend_null);
    st_view view = {0};
    view.field = 4;
    st_info(run.project, &view);
    float monitor[64+4*256];
    int draws=0, edits=0, calls=0, next=warm;
    st_play(run.project, 1);
    double started = now();
    CHECK(ma_device_start(&dev) == MA_SUCCESS);
    while (atomic_load(&run.count) < warm + blocks && now() - started < 20e6) {
        int n = atomic_load(&run.count);
        if (n >= next) {
            st_draw(run.project, &view, 1040, 700, &calls, emit);
            CHECK(st_monitor(run.project,monitor,256)==256);
            st_scope_begin(run.project);
            for (int i=0; i<view.lanes; i++) CHECK(st_scope(run.project,i,monitor,100)==100);
            if (!(draws%30) && memcmp(data,"FBS1",4)) {
                CHECK(st_edit(run.project,&view,-1));
                CHECK(st_replace(run.project,data,(uint32_t)size));
                edits++;
            }
            draws++;
            next = warm + (draws * 1600 + quantum - 1) / quantum;
        }
#ifdef _WIN32
        Sleep(1);
#else
        usleep(1000);
#endif
    }
    ma_device_uninit(&dev);
    CHECK(atomic_load(&run.count)==warm+blocks && !run.bad && draws && calls && run.peak>0);
    qsort(run.times,blocks,sizeof(double),cmp);
    printf("Pattern us p50 %.2f p95 %.2f p99 %.2f max %.2f late %d/%d grid %d edit+undo %d peak %.6f\n",
        run.times[blocks/2],run.times[blocks*95/100],run.times[blocks*99/100],
        run.times[blocks-1],run.callback_late,blocks,draws,edits,run.peak);
    st_close(run.project);
    free(data);
    return 0;
}
