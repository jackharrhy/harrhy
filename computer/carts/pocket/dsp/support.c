// One SameBoy APU per processor instance, no emulator frontend or ROM.
#include "gb/apu.c"
#include "gb/timing.c"

typedef struct {
    GB_gameboy_t gb;
    unsigned remaining;
} pocket_t;

unsigned pocket_bytes(void) { return sizeof(pocket_t); }

void pocket_reset(pocket_t *p) {
    memset(p, 0, sizeof *p);
    p->gb.model = GB_MODEL_DMG_B;
    GB_apu_init(&p->gb);
    GB_set_sample_rate(&p->gb, 262144);
    GB_apu_write(&p->gb, GB_IO_NR52, 0x80);
    GB_apu_write(&p->gb, GB_IO_NR50, 0x77);
    GB_apu_write(&p->gb, GB_IO_NR51, 0xff);
    for (int i=0;i<16;i++)
        GB_apu_write(&p->gb, GB_IO_WAV_START+i, i<8 ? 0x22*i+1 : 0xfe - 0x22*(i-8));
}

void pocket_write(pocket_t *p, unsigned reg, unsigned value) {
    GB_apu_write(&p->gb,reg,value);
}

// Integrate 262144 Hz chip samples over an exact 48 kHz interval.
// One chip sample covers 375 units and one mixer sample covers 2048.
void pocket_sample(pocket_t *p, float *out) {
    int left=0,right=0;
    for (unsigned need=2048;need;) {
        if (!p->remaining) {
            GB_advance_cycles(&p->gb,16);
            p->remaining=375;
        }
        unsigned n = p->remaining<need ? p->remaining : need;
        left += (int)n*p->gb.apu_output.final_sample.left;
        right += (int)n*p->gb.apu_output.final_sample.right;
        need-=n;
        p->remaining-=n;
    }
    out[0]=left*(1.f/(2048.f*16384.f));
    out[1]=right*(1.f/(2048.f*16384.f));
}
