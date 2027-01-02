#!/usr/bin/env python3
"""Black-box checks for the stream.fdoc service, using the Python standard library."""
import os
from pathlib import Path
import select
from struct import pack, unpack
import subprocess
import unittest

EXE = Path(__file__).resolve().with_name("serve")
U64_MAX = (1 << 64) - 1
U32_MAX = (1 << 32) - 1


def frame(body):
    return pack("<I", len(body)) + body


def request(op, handle, extra=b""):
    return pack("<BI", op, handle) + extra


def answer(status=0, payload=b""):
    return frame(pack("<i", status) + payload)


class Documents(unittest.TestCase):
    def setUp(self):
        p = self.p = subprocess.Popen([EXE], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE, bufsize=0)
        self.addCleanup(self.finish)

    def finish(self):
        p = self.p
        if not p.stdin.closed:
            p.stdin.close()
        try:
            p.wait(timeout=3)
            self.assertEqual((p.returncode, p.stdout.read(), p.stderr.read()), (0, b"", b""))
        finally:
            if p.poll() is None:
                p.kill()
                p.wait()
            p.stdout.close()
            p.stderr.close()

    def take(self, count):
        result = bytearray()
        while len(result) < count:
            self.assertTrue(select.select([self.p.stdout], [], [], 3)[0], "timed out")
            part = os.read(self.p.stdout.fileno(), count - len(result))
            self.assertTrue(part, "unexpected EOF")
            result.extend(part)
        return bytes(result)

    def check(self, body, payload=b"", status=0):
        self.p.stdin.write(frame(body))
        expected = answer(status, payload)
        self.assertEqual(self.take(len(expected)), expected)

    def acquire(self, name, rights):
        self.p.stdin.write(frame(pack("<BH", 2, rights) + name))
        self.assertEqual(self.take(8), pack("<Ii", 8, 0))
        handle, = unpack("<I", self.take(4))
        self.assertNotEqual(handle, 0)
        return handle

    def stat(self, h, size, rev, rights):
        self.check(request(3, h), pack("<QQHHI", size, rev, rights, 0, 0))

    def read(self, h, payload=b"", start=0, count=U32_MAX, status=0):
        self.check(request(4, h, pack("<QI", start, count)), payload, status)

    def write(self, h, rev, payload, status=0):
        self.check(request(5, h, pack("<Q", rev) + payload), status=status)

    def seen(self, h, changed):
        self.check(request(6, h), bytes([changed]))

    def test_listing_and_exact_names(self):
        self.check(b"\x01", b"clock\nhello\nnotes\n")
        for mask, name in [(0, b"notes"), (2, b"hello"), (3, b"clock"), (8, b"notes"),
                           (1, b""), (1, b"/"), (1, b"//notes"), (1, b"notes\x00"),
                           (1, b"Notes"), (1, b"hello/"), (1, b"\xffnotes")]:
            self.check(pack("<BH", 2, mask) + name, status=-3)
        hello = self.acquire(b"/hello", 5)
        self.stat(hello, 6, 1, 5)
        self.read(hello, b"hello\n")
        self.read(hello, b"lo", 3, 2)
        self.read(hello, start=6)
        self.read(hello, start=2, count=0)
        for offset in [7, 1 << 32, 1 << 63, U64_MAX]:
            self.read(hello, start=offset, status=-1)
        self.write(hello, 18, b"", -3)
        self.seen(hello, 0)

    def test_contending_writers_and_independent_observers(self):
        a = self.acquire(b"notes", 7)
        b = self.acquire(b"/notes", 2)
        c = self.acquire(b"clock", 5)
        d = self.acquire(b"notes", 4)
        self.read(a)
        self.stat(b, 0, 1, 2)
        self.read(c, pack("<Q", 1))
        self.seen(c, 0)
        # Both editors based their replace on revision one. Pipeline all operations.
        batch = [request(5, a, pack("<Q", 1) + b"A"),
                 request(5, b, pack("<Q", 1) + b"B"),
                 request(5, b, pack("<Q", 1) + b"A"), request(6, d)]
        self.p.stdin.write(b"".join(map(frame, batch)))
        expected = answer() + answer(-5) * 2 + answer(0, b"\x01")
        self.assertEqual(self.take(len(expected)), expected)
        self.stat(a, 1, 2, 7)
        self.read(a, b"A")
        self.write(a, 2, b"A")
        self.write(a, U64_MAX, b"A", -5)
        self.seen(d, 0)
        self.seen(a, 1)
        self.seen(a, 0)
        self.write(b, 0, b"B")
        self.write(b, 3, b"")
        self.write(a, 0, b"")
        late = self.acquire(b"notes", 5)
        self.seen(late, 0)
        self.stat(c, 8, 4, 5)
        self.read(c, pack("<Q", 4))
        for observer in [a, c, d]:
            self.seen(observer, 1)
            self.seen(observer, 0)
        self.read(late)

    def test_binary_and_short_reads(self):
        h = self.acquire(b"notes", 7)
        data = bytes(range(256)) * 16
        wire = frame(request(5, h, pack("<Q", 1) + data))
        for start, end in [(0, 1), (1, 4), (4, 11), (11, 39), (39, len(wire))]:
            self.p.stdin.write(wire[start:end])
            if end < len(wire):
                self.assertFalse(select.select([self.p.stdout], [], [], .01)[0])
        self.assertEqual(self.take(8), answer())
        self.read(h, data)
        self.read(h, data[-4:], start=4092, count=1 << 31)
        self.stat(h, 4096, 2, 7)
        self.write(h, 2, data)
        self.write(h, 0, b"\0")
        self.stat(h, 1, 3, 7)
        self.read(h, b"\0")

    def test_limits_and_error_precedence(self):
        handles = [self.acquire(b"notes", 2) for _ in range(8)]
        self.assertEqual(len(set(handles)), 8)
        self.check(pack("<BH", 2, 1) + b"clock", status=-7)
        old = handles.pop()
        self.read(old, start=U64_MAX, status=-3)
        self.check(request(6, old), status=-3)
        for h in [0, old, old]:
            self.check(request(7, h))
        self.read(old, start=U64_MAX, status=-4)
        self.write(old, 999, b"z", -4)
        self.check(request(3, old), status=-4)
        self.check(request(6, old), status=-4)
        for _ in range(256):
            h = self.acquire(b"clock", 1)
            self.assertNotIn(h, handles + [old])
            handles.append(h)
            self.check(request(7, h))

    def test_bad_arguments_keep_stream_usable(self):
        for body in [b"\x01x", b"\x02", b"\x02\x01", b"\x03", b"\x04", b"\x05",
                     b"\x06", b"\x07", request(4, 0, bytes(13)), request(5, 0, bytes(7))]:
            self.check(body, status=-1)
        for op in [0, 8, 16, 255]:
            self.check(bytes([op]), status=-6)
        self.stat(self.acquire(b"notes", 1), 0, 1, 1)

    def test_revisions_past_one_byte(self):
        h = self.acquire(b"notes", 7)
        c = self.acquire(b"clock", 1)
        for rev in range(1, 300):
            self.write(h, rev, pack("<I", rev))
        self.stat(h, 4, 300, 7)
        self.read(c, pack("<Q", 300))
        self.seen(h, 1)
        self.seen(h, 0)

    def test_short_or_invalid_frame_closes_cleanly(self):
        for wire in [b"", b"\x01", b"\x03\0\0\0\x01", bytes(4), pack("<I", 4110),
                     pack("<I", U32_MAX)]:
            with self.subTest(wire=wire):
                result = subprocess.run([EXE], input=wire, capture_output=True, timeout=3)
                self.assertEqual((result.returncode, result.stdout, result.stderr), (0, b"", b""))
        self.p.stdin.write(pack("<I", 4110))
        self.p.wait(timeout=3)


class Guest(unittest.TestCase):
    def test_only_supervisor_controls_the_turn_and_its_handles(self):
        def start(turn, actor):
            return pack("<BIBB", 1, turn, actor, 0)

        def rx(turn):
            return pack("<8I", turn, 0, 0, 5, 1, 0, 0, turn) + bytes(48)

        def call(op, handle=0, arg=0, data=b""):
            return pack("<BIIIIQ", 2, 32, op, handle, int(bool(handle)), arg) + data

        acquire = call(1, arg=3, data=b"project/notes")
        finish = bytes([3])
        page = pack("<II", 0, 1005) + bytes(996)
        tail = pack("<II", 996, 1005) + bytes(9)
        cases = [
            (acquire, answer(-1)),                 # no actor
            (start(0, 1), answer(0, rx(0))),
            (start(0, 2), answer(-1)),             # nested turn
            (acquire, answer(0, pack("<II", 1, 1))),
            (call(10, 1, 1, page), answer()),
            (finish + bytes(15), answer(-1)),     # truncated command
            (finish, answer()),
            (start(1, 2), answer(0, rx(1))),
            (call(3, 1), answer(-4)),             # private to actor one
            (finish, answer()),
            (start(2, 1), answer(0, rx(2))),
            (call(10, 1, 1, tail), answer(-1)),   # expired upload
            (call(3, 1), answer()),               # no partial publish
            (finish, answer()),
        ]
        result = subprocess.run([EXE, "--guest"], input=b"".join(frame(q) for q, _ in cases),
                                capture_output=True, timeout=3, check=True)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(result.stdout, b"".join(r for _, r in cases))


if __name__ == "__main__":
    unittest.main(verbosity=2)
