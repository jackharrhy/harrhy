#pragma once
#include <stdint.h>
typedef struct st_project st_project;
st_project *st_open(const uint8_t *bytes, uint32_t size);
// Attach an editor to a PAT1 or dense XM score. The owner runs the graph.
// This view has no local transport, processors or audio output.
st_project *st_open_view(const uint8_t *bytes, uint32_t size);
void st_close(st_project *);
// st_data serializes the source document, XM, PAT1 or a read-only FBS1 bank.
st_project *st_open_full(const uint8_t *bytes,uint32_t size);
int32_t st_sampled(st_project *);
uint32_t st_data(st_project *, uint8_t *dst, uint32_t cap);
void st_play(st_project *, uint32_t enabled);
// One audio consumer per project, 48 kHz interleaved stereo. Stop before close.
void st_render(st_project *, float *samples, uint32_t frames);
// All calls except st_render run on the document thread. Text is UTF-8 and
// borrowed for the duration of emit. Colors are packed 0xAABBGGRR.
typedef struct {
    int32_t order,row,lane,field,first,bank,octave,instrument;
    int32_t rows,orders,lanes,instruments,playing,bpm;
} st_view;
typedef struct {
    uint32_t paper,dim,ink,header,beat,selection,playing,divider;
    uint32_t focus,playhead,buses[3],fields[5];
} st_grid_style;
void st_palette(st_grid_style *out);
typedef void (*st_emit)(void *,int32_t,int32_t,int32_t,int32_t,uint32_t,const char *,int32_t);
void st_draw(st_project *,st_view *,int32_t width,int32_t height,void *,st_emit);
void st_info(st_project *,st_view *);
int32_t st_point(st_project *,st_view *,int32_t width,int32_t height,int32_t x,int32_t y);
/* ASCII entry. Zero resets partial input. -5 awaits a digit, -4 is unhandled. */
int32_t st_type(st_project *,st_view *,int32_t ch);
int32_t st_edit(st_project *,st_view *,int32_t key);
int32_t st_replace(st_project *,const uint8_t *bytes,uint32_t size);
int32_t st_macro(st_project *,int32_t instrument,int32_t index,int32_t level);
int32_t st_tempo(st_project *,int32_t bpm);
void st_rewind(st_project *);
void st_planar(st_project *,float *,float *,uint32_t);
void st_lane(st_project *,int32_t lane,int32_t *bus,int32_t *voice);
// Main-thread monitors. st_scope writes 2*width values, st_monitor writes
// 64 FFT bins followed by 4*width stereo extrema. st_name takes 12 bytes.
// Latch the latest completed block once before reading any visible lanes.
void st_scope_begin(st_project *);
int32_t st_scope(st_project *,int32_t lane,float *,int32_t width);
int32_t st_monitor(st_project *,float *,int32_t width);
int32_t st_name(st_project *,int32_t instrument,uint8_t *);
int32_t st_speed(st_project *);
int32_t st_order(st_project *,int32_t);
void st_mute(st_project *,uint32_t mask);
// PCM extrema followed by up to 12 envelope points, and 5 metadata words.
int32_t st_sample(st_project *,int32_t instrument,int32_t key,float *data,int32_t width,int32_t *meta);
int32_t st_node(st_project *,int32_t index,uint8_t *name,int32_t capacity,uint32_t *sources);
int32_t st_cue(st_project *,int32_t order);
