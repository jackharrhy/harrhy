"""Pace the private replay stream on the sending machine. No disk spool."""

import sys, threading, queue, time

q = queue.Queue(2048)


def feed():
    try:
        while data := sys.stdin.buffer.read1(8192):
            q.put((time.monotonic(), data))
    finally:
        q.put(None)


threading.Thread(target=feed, daemon=True).start()
end = 0.0
while item := q.get():
    stamp, data = item
    end = max(end, stamp) + len(data) * 8 / 4700000
    time.sleep(max(0.0, end - time.monotonic()))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()
