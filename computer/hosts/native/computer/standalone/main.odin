// Standalone build proof for systems without the game or its dependencies.
package main

import ".."
import _ "direct:registry"

main :: proc() {
    computer.start()
}
