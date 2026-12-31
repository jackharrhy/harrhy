package simulation

import "engine:mapedit"

Transform :: mapedit.Transform

transform_item :: proc(id:u32,delta:Vec,mode:Transform) -> bool {
    return !busy() && stage(mapedit.transform_item(&doc.text,id,delta,mode))
}
