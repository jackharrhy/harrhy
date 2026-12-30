package platform

import "base:intrinsics"
import "core:os"
import "core:thread"
import "core:time"
import w "core:sys/windows"
import a "vendor:windows/wasapi"
import "../audio"

// Explicitly requested, dedicated instrument output only. The shared SDL
// device remains available when the format or exclusive access is refused.
Exclusive :: struct {
    worker:^thread.Thread,
    running,stop:bool,
}

open_exclusive :: proc(m:^audio.Mixer,probe:^Clock_Probe)->^Output {
    buf:[16]u8
    if os.get_env(buf[:],"COMPUTER_WASAPI_EXCLUSIVE")!="1" {return nil}
    out:=new(Output)
    out.mixer,out.probe=m,probe
    t:=thread.create(wasapi_thread,.High,"WASAPI instrument")
    out.exclusive.worker=t
    t.data=out
    thread.start(t)
    for !intrinsics.atomic_load(&out.exclusive.running) {
        if intrinsics.atomic_load(&out.failed) {
            thread.destroy(t)
            release_output(out)
            return nil
        }
        time.sleep(time.Millisecond)
    }
    return out
}

wasapi_thread :: proc(t:^thread.Thread) {
    out:=(^Output)(t.data)
    defer intrinsics.atomic_store(&out.failed,true)
    if w.CoInitializeEx(nil,.MULTITHREADED)<0 {return}
    defer w.CoUninitialize()
    devices:^a.IMMDeviceEnumerator
    if w.CoCreateInstance(a.CLSID_MMDeviceEnumerator,nil,w.CLSCTX_ALL,a.IID_IMMDeviceEnumerator,cast(^rawptr)&devices)<0 {return}
    defer devices->Release()
    device:^a.IMMDevice
    if devices->GetDefaultAudioEndpoint(.Render,.Console,&device)<0 {return}
    defer device->Release()
    client:^a.IAudioClient
    if device->Activate(a.IID_IAudioClient,w.CLSCTX_ALL,nil,cast([^]rawptr)&client)<0 {return}
    defer if client!=nil {client->Release()}
    format:=a.WAVEFORMATEX{wFormatTag=a.WAVE_FORMAT(1),nChannels=2,nSamplesPerSec=audio.RATE,nAvgBytesPerSec=audio.RATE*4,nBlockAlign=4,wBitsPerSample=16}
    period:a.REFERENCE_TIME
    if client->GetDevicePeriod(nil,&period)<0 || period<=0 {return}
    count:u32
    result:=client->Initialize(.EXCLUSIVE,0x40000,period,period,&format,nil)
    if u32(result)==0x88890019 { // AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED
        if client->GetBufferSize(&count)<0 || count==0 {return}
        period=(i64(count)*10_000_000+audio.RATE/2)/audio.RATE
        client->Release()
        client=nil
        if device->Activate(a.IID_IAudioClient,w.CLSCTX_ALL,nil,cast([^]rawptr)&client)<0 {return}
        result=client->Initialize(.EXCLUSIVE,0x40000,period,period,&format,nil)
    }
    if result<0 {return}
    if client->GetBufferSize(&count)<0 || count==0 {return}
    event:=w.CreateEventW(nil,false,false,nil)
    if event==nil {return}
    defer w.CloseHandle(event)
    if client->SetEventHandle(event)<0 {return}
    render:^a.IAudioRenderClient
    if client->GetService(a.IID_IAudioRenderClient,cast(^rawptr)&render)<0 {return}
    defer render->Release()
    dst:[^]u8
    if render->GetBuffer(count,&dst)<0 || render->ReleaseBuffer(count,2)<0 {return}
    frames:=int(count)
    out.scratch=make([]f32,frames*2)
    intrinsics.atomic_store(&out.mixer.device_frames,frames)
    audio.start_ring(&out.ring,out.mixer,frames,dedicated=true)
    if client->Start()<0 {return}
    defer client->Stop()
    intrinsics.atomic_store(&out.exclusive.running,true)
    for !intrinsics.atomic_load(&out.exclusive.stop) {
        if w.WaitForSingleObject(event,1000)!=0 || render->GetBuffer(count,&dst)<0 {return}
        drain_device(out,out.scratch,frames)
        pcm:=cast([^]i16)dst
        for sample,i in out.scratch {pcm[i]=i16(clamp(sample,-1,1)*32767)}
        if render->ReleaseBuffer(count,0)<0 {return}
    }
}
