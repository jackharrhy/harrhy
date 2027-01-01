package signal

// One register plane. Word zero tags the payload. A one-byte instrument
// number selects the same lane in the command and monitor directions.
Register_Bank :: [2*QUANTUM]u32
BANK_SLOTS :: len(Register_Bank)-1
BANK_MAGIC :: 0x314b4e42
METER_MAGIC :: 0x3152544d
MAP_MAGIC :: 0x3150414d
RETURN_PROVIDER :: u32(1)<<28
RETURN_RECEIVER :: u32(1)<<27
SCOPE_POINTS :: 256
// A connected audio return requests one dense plane after the meter vector.
// Index zero means no consumer. Descriptors retain the low 16 bits.
RETURN_SHIFT :: 16

bank_address :: proc(w:Words)->int {
    return 1+int(w[1]&255)+100*int(w[1]>>8&255)
}
