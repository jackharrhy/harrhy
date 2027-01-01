// FBS1 v1 wire constants shared with the offline compiler. See sdk/board/fb_song.h.
package playback

Section :: enum { Orders, Patterns, Cells, Instruments, Samples, Envelope, DSP }
NAMES :: [Section]string{.Orders="ORD",.Patterns="PAT",.Cells="CEL",.Instruments="INS",.Samples="SMP",.Envelope="ENV",.DSP="DSP"}
STRIDES :: [Section]int{.Orders=8,.Patterns=12,.Cells=12,.Instruments=64,.Samples=40,.Envelope=4,.DSP=16}
HEADER :: 96

MAX_TRACKS :: 32
NOTE_OFF :: 121
Volume :: enum u8 { None, Set, Retrig, Down, Up, Pan }
Effect :: enum u8 {
	None, Arpeggio, Porta_Up, Porta_Down, Tone_Porta, Vibrato, Volume_Slide,
	Pan, Offset, Jump, Volume, Break, Speed, Retrig, Cut, Delay,
	Fine_Up, Fine_Down, Volume_Up, Volume_Down, Fade_In, Fade_Out, Track_Level, Pattern_Loop,
	Pattern_Delay, Multi_Retrig,
}
Mod :: enum u8 { AHDSR, Volume, Pitch, LFO0, LFO1, Envelope, Sustain, Loop }
Bus :: distinct u8
DRY :: Bus(0)
MASTER :: Bus(255)
Device :: enum u8 { None, Wow, Crumble, Distortion, Sinefold, Lofi, Filter, Maximizer }
Loop :: enum u8 { Off, Forward, Ping_Pong }

New_Note :: enum u8 { Release, Cut, Continue }
