@compute @workgroup_size(feSize.x,feSize.y,feSize.z)
fn feKernel(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_id) local: vec3u, @builtin(local_invocation_index) index: u32, @builtin(workgroup_id) group: vec3u, @builtin(num_workgroups) groups: vec3u) {
    grid(id,local,index,group,groups);
}
