package resource

// IDs are local to one host. Sharing an integer with a peer never implies
// a shared device. Cross-host offers are made by a trusted adapter.
Backend :: enum u8 { None, GPU, DSP, Document, Events, Ring, Stream }
Offer :: struct {
    device, chip, region: u64,
    document, events, stream: bool,
}
LOCAL :: Offer{device=1,chip=1,document=true,events=true}

negotiate :: proc(kind:Kind, a,b:Offer) -> Backend {
    switch kind {
    case .Image,.Material,.Mask:
        if a.device!=0 && a.device==b.device {return .GPU}
    case .Audio:
        if a.chip!=0 && a.chip==b.chip {return .DSP}
    case .Bytes,.Bento:
        if a.document && b.document {return .Document}
    case .Control,.Events:
        if a.events && b.events {return .Events}
    case .Memory:
    }
    if a.region!=0 && a.region==b.region {return .Ring}
    if a.stream && b.stream && kind!=.Memory {return .Stream}
    return .None
}
