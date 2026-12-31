package player

import "../../../../core/assets"

AUDIO :: assets.AUDIO
CONTAIN :: assets.CONTAIN

application :: proc(image: Image) -> (App, string) {
    description, why := assets.describe_application(image.cart)
    if why != "" { return {}, why }
    return {description.info, image, description.inputs, description.payload, nil}, ""
}
