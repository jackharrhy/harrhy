// Each player owns its clocks, filters and chip state. The Furnace executable
// and project parser stay on the authoring machine.
// Build just one core per instrument. Only the comparison player links all.
#include <stdint.h>
#include <string.h>
#ifndef SOLO
#define GB_CORE
#define AY_CORE
#define SN_CORE
#endif
#ifdef GB_CORE
#if defined(__wasm__) || !defined(SOLO)
#include "../../../../carts/pocket/dsp/support.c"
#else
// The native rack links one SameBoy implementation for both socket types.
#include "../../../../carts/pocket/dsp/gb/gb.h"
typedef struct { GB_gameboy_t gb; unsigned remaining; } pocket_t;
void pocket_reset(pocket_t *);
void pocket_write(pocket_t *, unsigned, unsigned);
void pocket_sample(pocket_t *, float *);
#endif
#endif
#ifdef AY_CORE
#include "cores/emu2149.c"
#endif
#ifdef SN_CORE
#define voltbl sn_voltbl
#define internal_refresh sn_refresh
#define update_output sn_update
#define mix_output sn_mix
#include "cores/emu76489.c"

#endif

typedef struct {
#ifdef SN_CORE
    SNG sn;
#endif
#ifdef AY_CORE
    PSG ay;
#endif
#ifdef GB_CORE
    pocket_t dmg;
#endif
#if defined(SN_CORE) || defined(AY_CORE)
    float dc[2][2];
#endif
} rack_t;

unsigned rack_bytes(void) { return sizeof(rack_t); }

void rack_reset(rack_t *r, unsigned sn, unsigned ay, unsigned ym, unsigned dmg) {
    memset(r, 0, sizeof *r);
#ifdef SN_CORE
    if (sn) {
        r->sn.clk = sn;
        r->sn.rate = 48000;
        SNG_set_quality(&r->sn, 1);
        SNG_reset(&r->sn);
    }
#endif
#ifdef AY_CORE
    if (ay) {
        r->ay.clk = ay;
        r->ay.rate = 48000;
        PSG_setVolumeMode(&r->ay, ym ? 1 : 2);
        PSG_setQuality(&r->ay, 1);
        PSG_reset(&r->ay);
    }
#endif
#ifdef GB_CORE
    if (dmg) {
        pocket_reset(&r->dmg);
        GB_set_highpass_filter_mode(&r->dmg.gb, GB_HIGHPASS_ACCURATE);
    }
#endif
}

void rack_write(rack_t *r, unsigned cmd, unsigned addr, unsigned value) {
    switch (cmd) {
#ifdef SN_CORE
    case 0x50:
        // Only tone dividers take a high byte. Some senders continue
        // a volume or noise latch without repeating the register bits.
        if (!(value & 0x80) && ((r->sn.adr & 1) || r->sn.adr == 6))
            value = 0x80 | (r->sn.adr << 4) | (value & 15);
        SNG_writeIO(&r->sn, value);
        break;
    case 0x4f: SNG_writeGGIO(&r->sn, value); break;
#endif
#ifdef AY_CORE
    case 0xa0: PSG_writeReg(&r->ay, addr, value); break;
#endif
#ifdef GB_CORE
    case 0xb3: pocket_write(&r->dmg, 0x10 + addr, value); break;
#endif
    }
}

void rack_sample(rack_t *r, unsigned chip, float *out) {
#ifdef GB_CORE
    if (chip == 2) { pocket_sample(&r->dmg, out); return; }
#endif
#if defined(SN_CORE) || defined(AY_CORE)
    int32_t raw[2];
#ifdef SN_CORE
    if (chip == 0) SNG_calc_stereo(&r->sn, raw);
#endif
#ifdef AY_CORE
    if (chip == 1) raw[0] = raw[1] = PSG_calc(&r->ay);
#endif
    // Both PSGs have a unipolar DAC. AC-couple before mixing.
    for (unsigned side = 0; side < 2; ++side) {
        float x = raw[side] / 16384.f;
        float *dc = &r->dc[chip][side];
        *dc += (x - *dc) * 0.00261457f;
        out[side] = x - *dc;
    }
#endif
}
