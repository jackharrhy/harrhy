/* Generated from the ComputerJack specification. */
#ifndef COMPUTERJACK_SPEC_H
#define COMPUTERJACK_SPEC_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

// [abi/rights]
// Each right occupies one bit. The enum gives the bit positions. A set
// can hold several rights at once.
typedef uint16_t CJ_Rights;
#define CJ_Rights_Read ((CJ_Rights)1ULL)
#define CJ_Rights_Write ((CJ_Rights)2ULL)
#define CJ_Rights_Observe ((CJ_Rights)4ULL)
#define CJ_Rights_Connect ((CJ_Rights)8ULL)
#define CJ_Rights_Execute ((CJ_Rights)16ULL)
#define CJ_Rights_Delegate ((CJ_Rights)32ULL)
#define CJ_Rights_Control ((CJ_Rights)64ULL)

// [abi/kind]
// A resource has exactly one kind. The kind determines which operations
// it supports, even when the handle grants several rights.
typedef uint16_t CJ_Kind;
#define CJ_Kind_Document ((CJ_Kind)0ULL)
#define CJ_Kind_Events ((CJ_Kind)1ULL)
#define CJ_Kind_Image ((CJ_Kind)2ULL)
#define CJ_Kind_Audio ((CJ_Kind)3ULL)
#define CJ_Kind_Memory ((CJ_Kind)4ULL)
#define CJ_Kind_Control ((CJ_Kind)5ULL)
#define CJ_Kind_Material ((CJ_Kind)6ULL)
#define CJ_Kind_Mask ((CJ_Kind)7ULL)
#define CJ_Kind_Shader ((CJ_Kind)8ULL)

// [abi/stream-direction]
// Each endpoint declares its own direction.
typedef uint32_t CJ_Stream_Direction;
#define CJ_Stream_Direction_Offer ((CJ_Stream_Direction)1ULL)
#define CJ_Stream_Direction_Request ((CJ_Stream_Direction)2ULL)

// [abi/stream-kind]
// These are wire tags for a stream. Resource handles use .
typedef uint32_t CJ_Stream_Kind;
#define CJ_Stream_Kind_Image ((CJ_Stream_Kind)0ULL)
#define CJ_Stream_Kind_Audio ((CJ_Stream_Kind)1ULL)

// [abi/handle]
// Treat this pair as one opaque value. A host that reuses a slot must change
// its generation. Generation zero is reserved for invalid handles.
typedef struct {
    uint32_t slot; /* @ 0 */
    uint32_t gen; /* @ 4 */
} CJ_Handle;
_Static_assert(_Alignof(CJ_Handle) == 4, "CJ_Handle alignment mismatch");
_Static_assert(sizeof(CJ_Handle) == 8, "CJ_Handle size mismatch");
_Static_assert(offsetof(CJ_Handle, slot) == 0, "CJ_Handle.slot offset mismatch");
_Static_assert(offsetof(CJ_Handle, gen) == 4, "CJ_Handle.gen offset mismatch");

// [abi/stat]
// Size is the length of a document in bytes. Other resources report zero
// for size. Rights describe the open handle. The host must set reserved to zero.
typedef struct {
    uint64_t size; /* @ 0 */
    uint64_t revision; /* @ 8 */
    CJ_Rights rights; /* @ 16 */
    CJ_Kind kind; /* @ 18 */
    uint32_t reserved; /* @ 20 */
} CJ_Stat;
_Static_assert(_Alignof(CJ_Stat) == 8, "CJ_Stat alignment mismatch");
_Static_assert(sizeof(CJ_Stat) == 24, "CJ_Stat size mismatch");
_Static_assert(offsetof(CJ_Stat, size) == 0, "CJ_Stat.size offset mismatch");
_Static_assert(offsetof(CJ_Stat, revision) == 8, "CJ_Stat.revision offset mismatch");
_Static_assert(offsetof(CJ_Stat, rights) == 16, "CJ_Stat.rights offset mismatch");
_Static_assert(offsetof(CJ_Stat, kind) == 18, "CJ_Stat.kind offset mismatch");
_Static_assert(offsetof(CJ_Stat, reserved) == 20, "CJ_Stat.reserved offset mismatch");

// [abi/page]
// Each versioned read starts with the revision and the length of the entire
// document in bytes. The payload follows immediately at byte 16.
typedef struct {
    uint64_t revision; /* @ 0 */
    uint64_t size; /* @ 8 */
} CJ_Page;
_Static_assert(_Alignof(CJ_Page) == 8, "CJ_Page alignment mismatch");
_Static_assert(sizeof(CJ_Page) == 16, "CJ_Page size mismatch");
_Static_assert(offsetof(CJ_Page, revision) == 0, "CJ_Page.revision offset mismatch");
_Static_assert(offsetof(CJ_Page, size) == 8, "CJ_Page.size offset mismatch");

// [abi/gpu-cmd]
// Each graphics command starts with this eight-byte header. The byte count
// covers the payload alone. Round the combined size up to a multiple of 16
// bytes. Reject a short header, an overlong payload or missing padding before
// reading the command. Check lengths without wrapping a 32-bit addition.
typedef struct {
    uint16_t opcode; /* @ 0 */
    uint16_t flags; /* @ 2 */
    uint32_t bytes; /* @ 4 */
} CJ_Cmd_Header;
_Static_assert(_Alignof(CJ_Cmd_Header) == 4, "CJ_Cmd_Header alignment mismatch");
_Static_assert(sizeof(CJ_Cmd_Header) == 8, "CJ_Cmd_Header size mismatch");
_Static_assert(offsetof(CJ_Cmd_Header, opcode) == 0, "CJ_Cmd_Header.opcode offset mismatch");
_Static_assert(offsetof(CJ_Cmd_Header, flags) == 2, "CJ_Cmd_Header.flags offset mismatch");
_Static_assert(offsetof(CJ_Cmd_Header, bytes) == 4, "CJ_Cmd_Header.bytes offset mismatch");

// [abi/stream-profile]
// For images, width and height count pixels and rate counts frames per second.
// For audio, the same fields hold sample rate, channels and packets per second.
// Formats is a mask of permitted encodings. The selected profile names one.
typedef struct {
    uint32_t width; /* @ 0 */
    uint32_t height; /* @ 4 */
    uint32_t rate; /* @ 8 */
    uint32_t formats; /* @ 12 */
} CJ_Stream_Profile;
_Static_assert(_Alignof(CJ_Stream_Profile) == 4, "CJ_Stream_Profile alignment mismatch");
_Static_assert(sizeof(CJ_Stream_Profile) == 16, "CJ_Stream_Profile size mismatch");
_Static_assert(offsetof(CJ_Stream_Profile, width) == 0, "CJ_Stream_Profile.width offset mismatch");
_Static_assert(offsetof(CJ_Stream_Profile, height) == 4, "CJ_Stream_Profile.height offset mismatch");
_Static_assert(offsetof(CJ_Stream_Profile, rate) == 8, "CJ_Stream_Profile.rate offset mismatch");
_Static_assert(offsetof(CJ_Stream_Profile, formats) == 12, "CJ_Stream_Profile.formats offset mismatch");

// [abi/endpoint]
// The direction and kind belong to the endpoint. The same profile words
// can describe stereo audio or a wide strip of pixels.
typedef struct {
    CJ_Stream_Direction direction; /* @ 0 */
    CJ_Stream_Kind kind; /* @ 4 */
    CJ_Stream_Profile profile; /* @ 8 */
} CJ_Endpoint;
_Static_assert(_Alignof(CJ_Endpoint) == 4, "CJ_Endpoint alignment mismatch");
_Static_assert(sizeof(CJ_Endpoint) == 24, "CJ_Endpoint size mismatch");
_Static_assert(offsetof(CJ_Endpoint, direction) == 0, "CJ_Endpoint.direction offset mismatch");
_Static_assert(offsetof(CJ_Endpoint, kind) == 4, "CJ_Endpoint.kind offset mismatch");
_Static_assert(offsetof(CJ_Endpoint, profile) == 8, "CJ_Endpoint.profile offset mismatch");

// Return the byte count of the immediate child names, each followed by a
// line feed. Report Exhausted without writing a partial listing.
int32_t cj_list(const char * path, uint8_t * dst, uint32_t cap);

// Open a name with the requested rights. On failure return a handle with
// both fields zero. This call does not distinguish a missing resource from
// a denied request.
CJ_Handle cj_open(const char * path, CJ_Rights rights);

// Write one complete CJ_Stat to the destination. Return its size in bytes.
// A buffer smaller than the record is invalid.
int32_t cj_stat(CJ_Handle handle, uint8_t * dst, uint32_t cap);

// Require Read. Copy up to cap bytes of a document starting at offset and
// return the count. Reading exactly at the end returns zero. An offset past
// the end is invalid. With nonzero capacity, a read before the end must
// make progress or report an error. The C adapter rejects a capacity above
// 4,194,304 bytes with Exhausted.
int32_t cj_read(CJ_Handle handle, uint64_t offset, uint8_t * dst, uint32_t cap);

// Require Read. Return a page header and as
// many document bytes as fit starting at offset. The return count includes
// the 16-byte header. At the end, return the header alone. Past the end,
// report Invalid. Report Exhausted if the header or the first remaining byte
// does not fit, or if cap exceeds 4 MiB.
int32_t cj_read_version(CJ_Handle handle, uint64_t offset, uint8_t * dst, uint32_t cap);

// Require Write. Replace the whole document with len bytes. An empty
// replacement clears it. If expected is nonzero and differs from the current
// revision, report a conflict. Return zero on success, including an unchanged
// write. Failure preserves both the bytes and the revision.
int32_t cj_write(CJ_Handle handle, uint64_t expected, const uint8_t * src, uint32_t len);

// Require Observe. Return one if the revision has changed since opening or
// the last successful check, otherwise zero. A failed check consumes no change.
int32_t cj_changed(CJ_Handle handle);

// Release this open handle. Closing it again has no effect.
void cj_close(CJ_Handle handle);

// Check the two endpoints and select a common
// stream profile. Return its 16 bytes or report
// Unsupported. A destination smaller than 16 bytes is invalid. This query
// grants no access and leaves existing connections unchanged.
int32_t cj_negotiate(CJ_Endpoint offer, CJ_Endpoint request, uint8_t * dst, uint32_t cap);

#endif /* COMPUTERJACK_SPEC_H */
