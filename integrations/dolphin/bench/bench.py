"""Local, offline analysis of Dolphin DFF v6. Requires Python 3.14+, LZ4, Odin and FFmpeg."""
import argparse, ctypes as C, ctypes.util, json, mmap, os, struct, subprocess as sp, tempfile
from collections import Counter
from compression import zstd
from fractions import Fraction
from pathlib import Path

here = Path(__file__).resolve().parent
u32 = struct.Struct('<I')
header = struct.Struct('<III'+'QI'*5+'IQIII8s24x')
frame = struct.Struct('<QIIIQI32x')
update = struct.Struct('<IIQIB3x')
packet = struct.Struct('<IIII')
write = struct.Struct('<IIIB')


def require(ok, why):
    if not ok:
        raise ValueError(why)


def take(data, off, n):
    require(off + n <= len(data), 'truncated input')
    return data[off:off+n]


class Capture:
    # Dolphin Source/Core/Core/FifoPlayer/FifoDataFile.cpp. Strip file offsets
    # and padding only. Memory writes must retain both order and FIFO position.
    def __init__(self, data):
        self.data = data
        h = header.unpack_from(data)
        require(h[0:2] == (0x0d01f1f0, 6) and h[2] <= 6, 'need Dolphin DFF v6')
        self.start, self.frames = h[11:13]
        require(self.frames and self.start + 64*self.frames <= len(data), 'invalid frame table')
        self.game = h[-1].rstrip(b'\0').decode('ascii')
        parts = [struct.pack('<8sIII', h[-1], h[13], h[16], h[17])]
        for i, count in zip([3,5,7,9,14], [256,256,4096,88,1048576]):
            require(h[i+1] == count, 'unexpected register or texture memory size')
            parts.append(take(data, h[i], count if i == 14 else count*4))
        self.init = b''.join(parts)
        self.detail = Counter()

    def read(self, i):
        off, size, lo, hi, table, n = frame.unpack_from(self.data, self.start+64*i)
        fifo = take(self.data, off, size)
        self.detail['fifo'] += size
        self.detail['metadata'] += packet.size + n*write.size
        writes, last = [], 0
        for j in range(n):
            pos, addr, p, length, kind = update.unpack_from(self.data, table+24*j)
            require(last <= pos <= size, 'invalid memory update order')
            last = pos
            self.detail[{1:'texture',2:'xf',4:'vertex',8:'tmem'}.get(kind, 'other')] += length
            writes.append((write.pack(pos,addr,length,kind), take(self.data,p,length)))
        return packet.pack(size,lo,hi,n), fifo, writes


def plain(item):
    head, fifo, writes = item
    return head + fifo + b''.join(h+d for h,d in writes)


def cached(item, ids, commands, resources):
    # Exact byte cache. Command blocks are fixed-size proxies, not semantic draw calls.
    def emit(b):
        if len(b) < 16:
            return b
        if b in ids:
            return b'\1'+u32.pack(ids[b])
        ids[b] = len(ids)
        return b'\0'+b
    head, fifo, writes = item
    out = [head]
    if commands:
        out.extend(emit(fifo[i:i+256]) for i in range(0,len(fifo),256))
    else:
        out.append(fifo)
    for h,d in writes:
        out.extend([h,emit(d) if resources else d])
    return b''.join(out)


def uncached(data, lookup, commands, resources):
    p = packet.size
    def get(n, use):
        nonlocal p
        if use and n >= 16:
            p += 1
            if data[p-1]:
                idx, = u32.unpack_from(data,p)
                p += 4
                require(len(lookup[idx]) == n, 'invalid cached length')
                return lookup[idx]
        b = take(data,p,n)
        p += n
        if use and n >= 16:
            lookup.append(b)
        return b
    size, _, _, n = packet.unpack_from(data)
    out = [data[:p]]
    if commands:
        out.extend(get(min(256,size-i),True) for i in range(0,size,256))
    else:
        out.append(get(size,False))
    for _ in range(n):
        h = get(write.size,False)
        out.extend([h,get(write.unpack(h)[2],resources)])
    require(p == len(data),'trailing bytes')
    return b''.join(out)


lz = C.CDLL(ctypes.util.find_library('lz4') or '/opt/homebrew/lib/liblz4.dylib')
def lz_size(b):
    bound = lz.LZ4_compressBound(len(b))
    buf = C.create_string_buffer(bound)
    n = lz.LZ4_compress_default(b,buf,len(b),bound)
    dst = C.create_string_buffer(len(b))
    require(n>0 and lz.LZ4_decompress_safe(buf,dst,n,len(b)) == len(b) and dst.raw==b,'lz4')
    return n


def zsize(b):
    tx = zstd.compress(b,3)
    require(zstd.decompress(tx)==b, 'zstd')
    return len(tx)


def stitch(exe, b):
    exe.stdin.write(u32.pack(len(b))+b)
    exe.stdin.flush()
    return u32.unpack(exe.stdout.read(4))[0]


def measure(cap, fps, exe):
    # Each non-Stitch message has two u32 lengths. Frame sequence is implicit.
    names = ['raw','stitch','lz4','zstd','zstd_5s_batch','zstd_5s_flush',
             'updates_5s','fifo_blocks_5s','both_5s']
    initial = zsize(cap.init)
    bootstrap = {k:initial+8 for k in names}
    bootstrap.update(raw=len(cap.init)+8,stitch=stitch(exe,cap.init),lz4=lz_size(cap.init)+8)
    costs = {k:[] for k in names}
    step = round(5*fps)
    for start in range(0,cap.frames,step):
        end = min(cap.frames,start+step)
        streams = [(zstd.ZstdCompressor(3),zstd.ZstdDecompressor(),{},[]) for _ in range(4)]
        batch = bytearray()
        for i in range(start,end):
            item = cap.read(i)
            b = plain(item)
            batch.extend(b)
            for k,n in zip(names[:4], [len(b)+8,stitch(exe,b),lz_size(b)+8,zsize(b)+8]):
                costs[k].append((i,i,n))
            for j,(enc,dec,ids,lookup) in enumerate(streams):
                opts = (bool(j&2),bool(j&1))
                src = cached(item,ids,*opts) if j else b
                tx = enc.compress(src,enc.FLUSH_FRAME if i==end-1 else enc.FLUSH_BLOCK)
                decoded = dec.decompress(tx)
                require((uncached(decoded,lookup,*opts) if j else decoded)==b, 'rolling cache')
                costs[names[5+j]].append((i,i,len(tx)+8))
        costs['zstd_5s_batch'].append((end-1,start,zsize(batch)+8))
    return {k:score(costs[k],bootstrap[k],fps,cap.frames) for k in names}


def score(chunks,startup,fps,n):
    # Optimistic constant-rate ordered delivery. Frame zero captured at t=0.
    def delay(rate):
        sent = startup*8/rate
        worst = sent
        for ready, want, size in chunks:
            sent = max(sent,ready/fps)+size*8/rate
            worst = max(worst,sent-want/fps)
        return worst
    lo, hi = 0, 5e6
    while delay(hi)>5:
        hi *= 2
    for _ in range(40):
        mid = (lo+hi)/2
        if delay(mid)>5: lo = mid
        else: hi = mid
    total = sum(x[2] for x in chunks)
    return dict(start_bytes=startup,body_bytes=total,body_mbps=round(total*8*fps/n/1e6,4),
                min_mbps_5s=round(hi/1e6,4),buffer_s_at_5mbps=round(delay(5e6),4))


def video(path,fps,n,tmp):
    import re
    def probe(p, fields):
        s = sp.check_output(['ffprobe','-v','error','-select_streams','v:0',
                             '-show_entries',fields,'-of','json',str(p)])
        return json.loads(s)
    info = probe(path,'stream=width,height,avg_frame_rate')['streams'][0]
    require(abs(float(Fraction(info['avg_frame_rate']))-fps)<0.001,'video rate mismatch')
    ff = ['ffmpeg','-nostdin','-loglevel','error','-threads','2','-i',str(path)]
    results = {'source':info}
    for codec, opts in [
        ('libx264',['-preset','veryfast','-tune','zerolatency','-crf','20']),
        ('libx265',['-preset','fast','-crf','23','-x265-params',
                    'pools=2:frame-threads=1:log-level=error:bframes=0:rc-lookahead=0:scenecut=0']),
        ('libsvtav1',['-preset','9','-crf','30','-svtav1-params','lp=2:pred-struct=1'])]:
        dst = tmp/(codec+'.mkv')
        sp.run(ff+['-map','0:v:0','-an','-pix_fmt','yuv420p','-fps_mode','passthrough',
                   '-c:v',codec,'-threads','2','-g',str(round(5*fps)),*opts,str(dst)],check=True)
        pkts = probe(dst,'packet=size,pts_time')['packets']
        require(len(pkts)==n,'video must contain one complete matching DFF replay')
        require(all(abs(float(p['pts_time'])-i/fps)<.002 for i,p in enumerate(pkts)),
                'video timing or packet order mismatch')
        ss = sp.run(['ffmpeg','-nostdin','-v','info','-i',str(path),'-i',str(dst),
                     '-filter_complex','[0:v]format=yuv420p,settb=AVTB,setpts=N*1000[a];'
                     '[1:v]format=yuv420p,settb=AVTB,setpts=N*1000[b];[a][b]ssim',
                     '-an','-f','null','-'],stderr=sp.PIPE,text=True,check=True)
        r = score([(i,i,int(p['size'])+8) for i,p in enumerate(pkts)],0,fps,n)
        r['ssim_yuv420'] = float(re.findall(r'All:([0-9.]+)',ss.stderr)[-1])
        results[codec] = r
    return results


def run(path,fps,ref=None):
    with tempfile.TemporaryDirectory() as work, open(path,'rb') as file, \
            mmap.mmap(file.fileno(),0,access=mmap.ACCESS_READ) as data:
        cap = Capture(data)
        tmp = Path(work)
        net = Path(os.environ.get('CJ_NETWORK',here.parents[2]/'computer/core/network'))
        binary = tmp/'stitch'
        sp.run(['odin','build',str(here/'stitch.odin'),'-file','-o:speed',
                *(['-extra-linker-flags:-fuse-ld=/usr/bin/ld'] if os.sys.platform == 'darwin' else []), '-collection:network='+str(net),'-out:'+str(binary)],check=True)
        with sp.Popen([binary],stdin=sp.PIPE,stdout=sp.PIPE) as exe:
            try:
                sizes = measure(cap,fps,exe)
                exe.stdin.write(u32.pack(0))
            finally:
                exe.stdin.close()
            require(exe.wait()==0, 'Stitch round trip')
        report = dict(game=cap.game,frames=cap.frames,fps=fps,seconds=cap.frames/fps,
                      data_bytes=cap.detail,initial_bytes=len(cap.init),gx=sizes)
        if ref:
            report['video'] = video(ref,fps,cap.frames,tmp)
        return report


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('capture',type=Path)
    parser.add_argument('--fps',required=True,type=Fraction,help='measured DFF frames per second')
    parser.add_argument('--video',type=Path,help='one complete lossless pass at capture rate')
    args = parser.parse_args()
    require(1<=args.fps<=240,'fps')
    print(json.dumps(run(args.capture,float(args.fps),args.video),indent=2))
