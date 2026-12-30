alias feWord = u32;

fn feIndex(r1: vec3<u32>, r2: vec3<u32>) -> u32 {
    let r6: u32 = r1[0u];
    let r8: u32 = r1[1u];
    let r10: u32 = r2[0u];
    let r11: u32 = r8 * r10;
    let r12: u32 = r11 * 64u;
    let r13: u32 = r6 + r12;
    return r13;
}


fn feAllowed(r1: u32, r2: u32, r3: u32, r4: u32) -> bool {
    let r11: bool = r1 < r2;
    let r13: bool = r3 == 0u;
    let r16: bool = r1 < r4;
    let r17: bool = r13 | r16;
    let r18: bool = r11 & r17;
    return r18;
}

@compute @workgroup_size(64)
fn feKernel(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
    let i = feIndex(id,groups);
    if feAllowed(i,root.extent.x,root.indirect,arguments[0]) { compute(i); }
}
