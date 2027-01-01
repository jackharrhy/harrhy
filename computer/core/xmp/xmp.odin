package xmp

import "core:c"

foreign import lib "system:xmp"
_ :: lib

VERSION     :: "4.7.4"
VERCODE     :: 0x040704
VER_MAJOR   :: 4
VER_MINOR   :: 7
VER_RELEASE :: 4
NAME_SIZE   :: 64   /* Size of module name and type */
KEY_OFF     :: 0x81 /* Note number for key off event */
KEY_CUT     :: 0x82 /* Note number for key cut event */
KEY_FADE    :: 0x83 /* Note number for fade event */

/* mixer parameter macros */

/* sample format flags */
FORMAT_8BIT     :: (1<<0) /* Mix to 8-bit instead of 16 */
FORMAT_UNSIGNED :: (1<<1) /* Mix to unsigned samples */
FORMAT_MONO     :: (1<<2) /* Mix to mono instead of stereo */
FORMAT_32BIT    :: (1<<3) /* Mix to 32-bit int instead of 16 */

/* player parameters */
PLAYER_AMP         :: 0  /* Amplification factor */
PLAYER_MIX         :: 1  /* Stereo mixing */
PLAYER_INTERP      :: 2  /* Interpolation type */
PLAYER_DSP         :: 3  /* DSP effect flags */
PLAYER_FLAGS       :: 4  /* Player flags */
PLAYER_CFLAGS      :: 5  /* Player flags for current module */
PLAYER_SMPCTL      :: 6  /* Sample control flags */
PLAYER_VOLUME      :: 7  /* Player module volume */
PLAYER_STATE       :: 8  /* Internal player state (read only) */
PLAYER_SMIX_VOLUME :: 9  /* SMIX volume */
PLAYER_DEFPAN      :: 10 /* Default pan setting */
PLAYER_MODE        :: 11 /* Player personality */
PLAYER_MIXER_TYPE  :: 12 /* Current mixer (read only) */
PLAYER_VOICES      :: 13 /* Maximum number of mixer voices */

/* interpolation types */
INTERP_NEAREST :: 0 /* Nearest neighbor */
INTERP_LINEAR  :: 1 /* Linear (default) */
INTERP_SPLINE  :: 2 /* Cubic spline */

/* dsp effect types */
DSP_LOWPASS  :: (1<<0) /* Lowpass filter effect */
DSP_ALL     :: (DSP_LOWPASS)

/* player state */
STATE_UNLOADED :: 0 /* Context created */
STATE_LOADED   :: 1 /* Module loaded */
STATE_PLAYING  :: 2 /* Module playing */

/* player flags */
FLAGS_VBLANK  :: (1<<0) /* Use vblank timing */
FLAGS_FX9BUG  :: (1<<1) /* Emulate FX9 bug */
FLAGS_FIXLOOP :: (1<<2) /* Emulate sample loop bug */
FLAGS_A500    :: (1<<3) /* Use Paula mixer in Amiga modules */

/* player modes */
MODE_AUTO         :: 0  /* Autodetect mode (default) */
MODE_MOD          :: 1  /* Play as a generic MOD player */
MODE_NOISETRACKER :: 2  /* Play using Noisetracker quirks */
MODE_PROTRACKER   :: 3  /* Play using Protracker quirks */
MODE_S3M          :: 4  /* Play as a generic S3M player */
MODE_ST3          :: 5  /* Play using ST3 bug emulation */
MODE_ST3GUS       :: 6  /* Play using ST3+GUS quirks */
MODE_XM           :: 7  /* Play as a generic XM player */
MODE_FT2          :: 8  /* Play using FT2 bug emulation */
MODE_IT           :: 9  /* Play using IT quirks */
MODE_ITSMP        :: 10 /* Play using IT sample mode quirks */

/* mixer types */
MIXER_STANDARD :: 0 /* Standard mixer */
MIXER_A500     :: 1 /* Amiga 500 */
MIXER_A500F    :: 2 /* Amiga 500 with led filter */

/* sample flags */
SMPCTL_SKIP  :: (1<<0) /* Don't load samples */

/* limits */
MAX_KEYS       :: 121    /* Number of valid keys */
MAX_ENV_POINTS :: 32     /* Max number of envelope points */
MAX_MOD_LENGTH :: 256    /* Max number of patterns in module */
MAX_CHANNELS   :: 64     /* Max number of channels in module */
MAX_SRATE      :: 768000 /* max sampling rate (Hz) */
MIN_SRATE      :: 4000   /* min sampling rate (Hz) */
MIN_BPM        :: 20     /* min BPM */

/* frame rate = (50 * bpm / 125) Hz */
/* frame size = (sampling rate * channels * size) / frame rate */
MAX_FRAMESIZE :: (5*MAX_SRATE*2/MIN_BPM)

/* error codes */
END            :: 1
ERROR_INTERNAL :: 2 /* Internal error */
ERROR_FORMAT   :: 3 /* Unsupported module format */
ERROR_LOAD     :: 4 /* Error loading file */
ERROR_DEPACK   :: 5 /* Error depacking file */
ERROR_SYSTEM   :: 6 /* System error */
ERROR_INVALID  :: 7 /* Invalid parameter */
ERROR_STATE    :: 8 /* Invalid player state */

Channel :: struct {
	pan: i32, /* Channel pan (0x80 is center) */
	vol: i32, /* Channel volume */
	flg: i32, /* Channel flags */
}

CHANNEL_SYNTH    :: (1<<0)  /* Channel is synthesized */
CHANNEL_MUTE     :: (1<<1)  /* Channel is muted */
CHANNEL_SPLIT    :: (1<<2)  /* Split Amiga channel in bits 5-4 */
CHANNEL_SURROUND :: (1<<4)  /* Surround channel */

Pattern :: struct {
	rows:  i32,    /* Number of rows */
	index: [1]i32, /* Track index */
}

Event :: struct {
	note:  u8, /* Note number (0 means no note) */
	ins:   u8, /* Patch number */
	vol:   u8, /* Volume (0 to basevol) */
	fxt:   u8, /* Effect type */
	fxp:   u8, /* Effect parameter */
	f2t:   u8, /* Secondary effect type */
	f2p:   u8, /* Secondary effect parameter */
	_flag: u8, /* Internal (reserved) flags */
}

Track :: struct {
	rows:  i32,      /* Number of rows */
	event: [1]Event, /* Event data */
}

Envelope :: struct {
	flg:  i32, /* Flags */
	npt:  i32, /* Number of envelope points */
	scl:  i32, /* Envelope scaling */
	sus:  i32, /* Sustain start point */
	sue:  i32, /* Sustain end point */
	lps:  i32, /* Loop start point */
	lpe:  i32, /* Loop end point */
	data: [64]i16,
}

ENVELOPE_ON    :: (1<<0)  /* Envelope is enabled */
ENVELOPE_SUS   :: (1<<1)  /* Envelope has sustain point */
ENVELOPE_LOOP  :: (1<<2)  /* Envelope has loop */
ENVELOPE_FLT   :: (1<<3)  /* Envelope is used for filter */
ENVELOPE_SLOOP :: (1<<4)  /* Envelope has sustain loop */
ENVELOPE_CARRY :: (1<<5)  /* Don't reset envelope position */

Subinstrument :: struct {
	vol: i32, /* Default volume */
	gvl: i32, /* Global volume */
	pan: i32, /* Pan */
	xpo: i32, /* Transpose */
	fin: i32, /* Finetune */
	vwf: i32, /* Vibrato waveform */
	vde: i32, /* Vibrato depth */
	vra: i32, /* Vibrato rate */
	vsw: i32, /* Vibrato sweep */
	rvv: i32, /* Random volume/pan variation (IT) */
	sid: i32, /* Sample number */
	nna: i32, /* New note action */
	dct: i32, /* Duplicate check type */
	dca: i32, /* Duplicate check action */
	ifc: i32, /* Initial filter cutoff */
	ifr: i32, /* Initial filter resonance */
}

INST_NO_DEFAULT_PAN :: -1
INST_NNA_CUT        :: 0x00
INST_NNA_CONT       :: 0x01
INST_NNA_OFF        :: 0x02
INST_NNA_FADE       :: 0x03
INST_DCT_OFF        :: 0x00
INST_DCT_NOTE       :: 0x01
INST_DCT_SMP        :: 0x02
INST_DCT_INST       :: 0x03
INST_DCA_CUT        :: INST_NNA_CUT
INST_DCA_OFF        :: INST_NNA_OFF
INST_DCA_FADE       :: INST_NNA_FADE

Instrument :: struct {
	name: [32]i8,   /* Instrument name */
	vol:  i32,      /* Instrument volume */
	nsm:  i32,      /* Number of samples */
	rls:  i32,      /* Release (fadeout) */
	aei:  Envelope, /* Amplitude envelope info */
	pei:  Envelope, /* Pan envelope info */
	fei:  Envelope, /* Frequency envelope info */

	_map: [121]struct {
		ins: u8, /* Instrument number for each key */
		xpo: i8, /* Instrument transpose for each key */
	},

	sub:   [^]Subinstrument,
	extra: rawptr, /* Extra fields */
}

Sample :: struct {
	name: [32]i8, /* Sample name */
	len:  i32,    /* Sample length */
	lps:  i32,    /* Loop start */
	lpe:  i32,    /* Loop end */
	flg:  i32,    /* Flags */
	data: [^]u8,  /* Sample data */
}

SAMPLE_16BIT        :: (1<<0)  /* 16bit sample */
SAMPLE_LOOP         :: (1<<1)  /* Sample is looped */
SAMPLE_LOOP_BIDIR   :: (1<<2)  /* Bidirectional sample loop */
SAMPLE_LOOP_REVERSE :: (1<<3)  /* Backwards sample loop */
SAMPLE_LOOP_FULL    :: (1<<4)  /* Play full sample before looping */
SAMPLE_SLOOP        :: (1<<5)  /* Sample has sustain loop */
SAMPLE_SLOOP_BIDIR  :: (1<<6)  /* Bidirectional sustain loop */
SAMPLE_STEREO       :: (1<<7)  /* Interlaced stereo sample */
SAMPLE_SYNTH        :: (1<<15) /* Data contains synth patch */

Sequence :: struct {
	entry_point: i32,
	duration:    i32,
}

Module :: struct {
	name: [64]i8,        /* Module title */
	type: [64]i8,        /* Module format */
	pat:  i32,           /* Number of patterns */
	trk:  i32,           /* Number of tracks */
	chn:  i32,           /* Tracks per pattern */
	ins:  i32,           /* Number of instruments */
	smp:  i32,           /* Number of samples */
	spd:  i32,           /* Initial speed */
	bpm:  i32,           /* Initial BPM */
	len:  i32,           /* Module length in patterns */
	rst:  i32,           /* Restart position */
	gvl:  i32,           /* Global volume */
	xxp:  [^]^Pattern,   /* Patterns */
	xxt:  [^]^Track,     /* Tracks */
	xxi:  [^]Instrument, /* Instruments */
	xxs:  [^]Sample,     /* Samples */
	xxc:  [64]Channel,   /* Channel info */
	xxo:  [256]u8,       /* Orders */
}

MARK_SKIP  :: 0xfe /* S3M/IT-only: skip position */
MARK_END  :: 0xff  /* S3M/IT-only: end position */

Test_Info :: struct {
	name: [64]i8, /* Module title */
	type: [64]i8, /* Module format */
}

Module_Info :: struct {
	md5:           [16]u8,    /* MD5 message digest */
	vol_base:      i32,       /* Volume scale */
	mod:           ^Module,   /* Pointer to module data */
	comment:       cstring,   /* Comment text, if any */
	num_sequences: i32,       /* Number of valid sequences */
	seq_data:      ^Sequence, /* Pointer to sequence data */
}

Channel_Info :: struct {
	period:     u32,   /* Sample period (* 4096) */
	position:   u32,   /* Sample position */
	pitchbend:  i16,   /* Linear bend from base note*/
	note:       u8,    /* Current base note number */
	instrument: u8,    /* Current instrument number */
	sample:     u8,    /* Current sample number */
	volume:     u8,    /* Current volume */
	pan:        u8,    /* Current stereo pan */
	reserved:   u8,    /* Reserved */
	event:      Event, /* Current track event */
}

Frame_Info :: struct {
	pos:           i32,              /* Current position */
	pattern:       i32,              /* Current pattern */
	row:           i32,              /* Current row in pattern */
	num_rows:      i32,              /* Number of rows in current pattern */
	frame:         i32,              /* Current frame */
	speed:         i32,              /* Current replay speed */
	bpm:           i32,              /* Current bpm */
	time:          i32,              /* Current module time in ms */
	total_time:    i32,              /* Estimated replay time in ms*/
	frame_time:    i32,              /* Frame replay time in us */
	buffer:        rawptr,           /* Pointer to sound buffer */
	buffer_size:   i32,              /* Used buffer size */
	total_size:    i32,              /* Total buffer size */
	volume:        i32,              /* Current master volume */
	loop_count:    i32,              /* Loop counter */
	virt_channels: i32,              /* Number of virtual channels */
	virt_used:     i32,              /* Used virtual channels */
	sequence:      i32,              /* Current sequence */
	channel_info:  [64]Channel_Info, /* Current channel information */
} /* Current frame information */

Callbacks :: struct {
	read_func:  proc "c" (dest: rawptr, len: c.ulong, nmemb: c.ulong, priv: rawptr) -> c.ulong,
	seek_func:  proc "c" (priv: rawptr, offset: c.long, whence: i32) -> i32,
	tell_func:  proc "c" (priv: rawptr) -> c.long,
	close_func: proc "c" (priv: rawptr) -> i32,
}

Context :: distinct rawptr

@(default_calling_convention="c", link_prefix="xmp_")
foreign lib {
	syserrno                   :: proc() -> i32 ---
	create_context             :: proc() -> Context ---
	free_context               :: proc(Context) ---
	load_module                :: proc(Context, cstring) -> i32 ---
	load_module_from_memory    :: proc(Context, rawptr, c.long) -> i32 ---
	load_module_from_file      :: proc(Context, rawptr, c.long) -> i32 ---
	load_module_from_callbacks :: proc(Context, rawptr, Callbacks) -> i32 ---
	test_module                :: proc(cstring, ^Test_Info) -> i32 ---
	test_module_from_memory    :: proc(rawptr, c.long, ^Test_Info) -> i32 ---
	test_module_from_file      :: proc(rawptr, ^Test_Info) -> i32 ---
	test_module_from_callbacks :: proc(rawptr, Callbacks, ^Test_Info) -> i32 ---
	scan_module                :: proc(Context) ---
	release_module             :: proc(Context) ---
	start_player               :: proc(Context, i32, i32) -> i32 ---
	play_frame                 :: proc(Context) -> i32 ---
	play_buffer                :: proc(Context, rawptr, i32, i32) -> i32 ---
	get_frame_info             :: proc(Context, ^Frame_Info) ---
	end_player                 :: proc(Context) ---
	inject_event               :: proc(Context, i32, ^Event) ---
	get_module_info            :: proc(Context, ^Module_Info) ---
	get_format_list            :: proc() -> ^cstring ---
	next_position              :: proc(Context) -> i32 ---
	prev_position              :: proc(Context) -> i32 ---
	set_position               :: proc(Context, i32) -> i32 ---
	set_row                    :: proc(Context, i32) -> i32 ---
	set_tempo_factor           :: proc(Context, f64) -> i32 ---
	set_tempo_factor_relative  :: proc(Context, f64) -> i32 ---
	get_tempo_factor           :: proc(Context) -> f64 ---
	get_tempo_factor_relative  :: proc(Context) -> f64 ---
	stop_module                :: proc(Context) ---
	restart_module             :: proc(Context) ---
	seek_time                  :: proc(Context, i32) -> i32 ---
	seek_time_frame            :: proc(Context, i32) -> i32 ---
	channel_mute               :: proc(Context, i32, i32) -> i32 ---
	channel_vol                :: proc(Context, i32, i32) -> i32 ---
	set_player                 :: proc(Context, i32, i32) -> i32 ---
	get_player                 :: proc(Context, i32) -> i32 ---
	set_instrument_path        :: proc(Context, cstring) -> i32 ---

	/* External sample mixer API */
	start_smix           :: proc(Context, i32, i32) -> i32 ---
	end_smix             :: proc(Context) ---
	smix_play_instrument :: proc(Context, i32, i32, i32, i32) -> i32 ---
	smix_play_sample     :: proc(Context, i32, i32, i32, i32) -> i32 ---
	smix_channel_pan     :: proc(Context, i32, i32) -> i32 ---
	smix_load_sample     :: proc(Context, i32, cstring) -> i32 ---
	smix_release_sample  :: proc(Context, i32) -> i32 ---
}

