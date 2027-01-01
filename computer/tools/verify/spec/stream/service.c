/* Standalone document service. The parent owns both ends of the launch. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

typedef uint8_t Byte;
enum { LIST=1, OPEN, STAT, READ, WRITE, CHANGED, CLOSE };
enum { Invalid=-1, Denied=-3, Stale=-4, Conflict=-5, Unsupported=-6, Exhausted=-7 };
enum { Clock, Hello, Notes };
static const char *names[] = {"clock", "hello", "notes"};
static Byte clock_bytes[8] = {1}, hello[] = "hello\n", notes[4096];
static const Byte *data[] = {clock_bytes, hello, notes};
static size_t lengths[] = {8, 6, 0};
static uint64_t revisions[] = {1, 1, 1};
static uint32_t last;
typedef struct { uint32_t id; int doc, rights; uint64_t observed; } Open;
static Open files[8];

static uint64_t get(const Byte *p, int n) {
    uint64_t value = 0;
    while (n) value = (value << 8) | p[--n];
    return value;
}
static void put(Byte *p, uint64_t value, int n) {
    while (n--) { *p++ = (Byte)value; value >>= 8; }
}
static int open_doc(const Byte *p, size_t n, Byte *out) {
    if (n < 2) return Invalid;
    unsigned rights = (unsigned)get(p, 2);
    p += 2; n -= 2;
    if (n && *p == '/') { p++; n--; }
    int d = 0;
    while (d < 3 && (strlen(names[d]) != n || memcmp(p, names[d], n))) d++;
    if (d == 3 || !rights || (rights & ~(d == Notes ? 7u : 5u))) return Denied;
    if (last == UINT32_MAX) return Exhausted;
    for (Open *f = files; f < files + 8; f++) {
        if (f->id) continue;
        *f = (Open){++last, d, (int)rights, revisions[d]};
        put(out, last, 4);
        return 4;
    }
    return Exhausted;
}

/* A nonnegative result is the reply payload length. */
static int handle(int op, const Byte *p, size_t n, Byte *out) {
    if (op == LIST) {
        if (n) return Invalid;
        memcpy(out, "clock\nhello\nnotes\n", 18);
        return 18;
    }
    if (op == OPEN) return open_doc(p, n, out);
    if (op < STAT || op > CLOSE) return Unsupported;
    if (op == WRITE ? n < 12 : n != (op == READ ? 16u : 4u)) return Invalid;
    uint32_t id = (uint32_t)get(p, 4);
    Open *f = files;
    while (f < files + 8 && f->id != id) f++;
    if (!id || f == files + 8) return op == CLOSE ? 0 : Stale;
    int d = f->doc;
    uint64_t rev = revisions[d];
    switch (op) {
    case CLOSE: f->id = 0; return 0;
    case STAT:
        put(out, lengths[d], 8);
        put(out + 8, rev, 8);
        put(out + 16, f->rights, 8); /* document kind and reserved bytes are zero */
        return 24;
    case CHANGED:
        if (!(f->rights & 4)) return Denied;
        *out = rev != f->observed;
        f->observed = rev;
        return 1;
    case READ: {
        if (!(f->rights & 1)) return Denied;
        uint64_t at = get(p + 4, 8), count = get(p + 12, 4);
        if (at > lengths[d]) return Invalid;
        size_t available = lengths[d] - (size_t)at;
        if (count > available) count = available;
        memcpy(out, data[d] + at, (size_t)count);
        return (int)count;
    }
    case WRITE: {
        if (!(f->rights & 2)) return Denied;
        uint64_t expected = get(p + 4, 8);
        if (expected && expected != rev) return Conflict;
        n -= 12;
        if (n == lengths[d] && !memcmp(notes, p + 12, n)) return 0;
        if (rev == UINT64_MAX) return Exhausted;
        memcpy(notes, p + 12, n);
        lengths[d] = n;
        revisions[Clock] = revisions[Notes] = rev + 1;
        put(clock_bytes, rev + 1, 8);
        return 0;
    }
    }
    return Unsupported;
}

int main(void) {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    Byte in[1 + 12 + sizeof notes], reply[8 + sizeof notes];
    while (fread(in, 1, 4, stdin) == 4) {
        uint64_t n = get(in, 4);
        if (!n || n > sizeof in || fread(in, 1, (size_t)n, stdin) != n) break;
        int result = handle(in[0], in + 1, (size_t)n - 1, reply + 8);
        size_t len = result < 0 ? 0 : (size_t)result;
        put(reply, len + 4, 4);
        put(reply + 4, (uint32_t)(result < 0 ? result : 0), 4);
        if (fwrite(reply, 1, len + 8, stdout) != len + 8 || fflush(stdout)) return 1;
    }
    return ferror(stdin) != 0;
}
