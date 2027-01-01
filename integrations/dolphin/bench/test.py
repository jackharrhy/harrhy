"""Synthetic binary layout + video pipeline test only. No gameplay or valid GX draws."""
import tempfile, random, subprocess
from pathlib import Path
from bench import frame, update, header, run, Capture, score


def fixture(count):
    rng = random.Random(512)
    sizes = [256,256,4096,88,1048576]
    parts = [bytearray(128),bytearray(count*64)]
    offsets = []
    for s in sizes:
        offsets.extend((sum(map(len,parts)),s))
        parts.append(bytes(s if s==1048576 else 4*s))
    header.pack_into(parts[0],0,0x0d01f1f0,6,1,*offsets[:8],128,count,1,
                     *offsets[8:],24<<20,64<<20,b'TEST')
    common = rng.randbytes(4096)
    pos = sum(map(len,parts))
    for i in range(count):
        fifo = common[:1024]+rng.randbytes(63) if i%3 else rng.randbytes(1024)
        writes = [(2,1,common),(4,4,common[:256]),(4,2,b'x')] if i%4 else []
        frame.pack_into(parts[1],64*i,pos,len(fifo),0,65536,pos+len(fifo),len(writes))
        table = bytearray(len(writes)*24)
        parts.extend([fifo,table])
        pos += len(fifo)+len(table)
        for j,(at,kind,value) in enumerate(writes):
            update.pack_into(table,24*j,at,j*128,pos,len(value),kind)
            parts.append(value)
            pos += len(value)
    return b''.join(parts)


with tempfile.TemporaryDirectory() as d:
    trace, ref = Path(d)/'probe.dff',Path(d)/'probe.mkv'
    trace.write_bytes(fixture(321))
    try:
        Capture(trace.read_bytes()[:-80]).read(320)
        raise AssertionError('truncation went undetected')
    except ValueError:
        pass
    subprocess.run(['ffmpeg','-loglevel','error','-f','lavfi','-i','testsrc2=s=128x96:r=60',
                    '-frames:v','321','-c:v','ffv1','-threads','2',str(ref)],check=True)
    report = run(trace,60,ref)
    assert report['game']=='TEST' and report['frames']==321
    assert report['data_bytes']['texture']==4096*240
    assert len(report['gx'])==9 and len(report['video'])==4
    assert score([(299,0,625000)],0,60,300)['min_mbps_5s']==300
    print('PASS • synthetic DFF, 321 frames, 9 GX modes, 3 video encoders, timing and truncation checks')
