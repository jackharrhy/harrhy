// Offline cost of one live stereo grant. No device, transport or music data.
#include <opus.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
static double now(void) {
    static LARGE_INTEGER hz;
    LARGE_INTEGER t;
    if (!hz.QuadPart) QueryPerformanceFrequency(&hz);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart * 1e6 / hz.QuadPart;
}
#else
#include <time.h>
static double now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1e6 + t.tv_nsec * 0.001;
}
#endif

enum { rate = 48000, seconds = 10, warm = 1 };
static opus_int16 input[(seconds + warm) * rate * 2];
static int cmp(const void *a, const void *b) {
    double x = *(const double *)a, y = *(const double *)b;
    return (x > y) - (x < y);
}
static void run(int frames, int application) {
    int error, lookahead, bytes = 0, missed = 0;
    int hz = rate / frames, count = seconds * hz;
    double times[400 * seconds], encode = 0, decode = 0;
    unsigned char packet[1275];
    opus_int16 out[1920];
    OpusEncoder *enc = opus_encoder_create(rate, 2, application, &error);
    OpusDecoder *dec = opus_decoder_create(rate, 2, &error);
    if (!enc || !dec || opus_encoder_ctl(enc, OPUS_SET_BITRATE(96000)) ||
        opus_encoder_ctl(enc, OPUS_GET_LOOKAHEAD(&lookahead))) exit(2);
    for (int i = -warm * hz; i < count; i++) {
        const opus_int16 *p = input + (i + warm * hz) * frames * 2;
        double start = now();
        int n = opus_encode(enc, p, frames, packet, sizeof packet);
        double mid = now();
        if (n < 1 || opus_decode(dec, packet, n, out, frames, 0) != frames) exit(3);
        double end = now();
        if (i < 0) continue;
        times[i] = end - start;
        missed += times[i] >= 1e6 / hz;
        encode += mid - start;
        decode += end - mid;
        bytes += n;
    }
    qsort(times, count, sizeof(double), cmp);
    printf("%s,%d,%d,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%d\n",
           application == OPUS_APPLICATION_AUDIO ? "audio" : "lowdelay", frames, lookahead,
           times[count/2], times[count*95/100], times[count*99/100],
           encode / seconds / 1000, decode / seconds / 1000,
           bytes * .008 / seconds, (bytes + count * 32) * .008 / seconds, missed);
    opus_encoder_destroy(enc);
    opus_decoder_destroy(dec);
}
int main(void) {
    // Non-silent, repeatable stereo noise with transients.
    uint32_t seed = 71;
    int state[2] = {0};
    for (size_t i = 0; i < sizeof(input)/sizeof(*input); i++) {
        seed = 1664525u * seed + 1013904223u;
        int v = ((int)(seed >> 16) - 32768);
        state[i%2] = (state[i%2] * 7 + v) / 8;
        input[i] = (opus_int16)(state[i%2] / 2 + (i % 9701 < 160 ? v / 2 : 0));
    }
    puts(opus_get_version_string());
    puts("mode,frames,lookahead_frames,p50_us,p95_us,p99_us,encode_ms_per_s,decode_ms_per_s,payload_kbps,with_header_kbps,misses");
    for (int lap = 0; lap < 5; lap++) {
        int sizes[] = {120, 240, 480, 960};
        for (int i = 0; i < 4; i++) {
            int n = sizes[(i+lap)%4];
            run(n, OPUS_APPLICATION_AUDIO);
            if (n == 120) run(n, OPUS_APPLICATION_RESTRICTED_LOWDELAY);
        }
    }
    return 0;
}
