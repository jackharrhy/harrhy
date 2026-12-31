# Build an owner-local cartridge. Keep the game and the SDK out of this tree.
export LC_ALL = C
export Q := $(CURDIR)
ifndef COMPUTER_ARCHIVE
$(error Set COMPUTER_ARCHIVE to the absolute path of the historical Footbag checkout)
endif
export A := $(COMPUTER_ARCHIVE)
export CACHE ?= $(abspath ../../../../target/kmquake2)
# Build products live in a fresh private scratch subdirectory.
export U := $(CACHE)/wasi
export T := $(SOURCE)
export GL_HEADER ?= /opt/homebrew/include/SDL2/SDL_opengl.h
export DATA
export FOOTBAG ?= $(A)/target/release/footbag
export CART := $(CACHE)/thirty_flights.wasm

.PHONY: all verify run
all:
	@sh tools/build.sh

verify:
	"$(FOOTBAG)" inspect "$(CART)" --verify --json
	FOOTBAG_ENGINE="$(A)" "$(FOOTBAG)" open "$(CART)" --ticks 30 --json

run:
	FOOTBAG_ENGINE="$(A)" "$(FOOTBAG)" open "$(CART)"
