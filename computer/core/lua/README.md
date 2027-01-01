# Lua

The files in vendor are unmodified sources from
[Lua 5.5.1](https://www.lua.org/ftp/lua-5.5.1.tar.gz), SHA-256
`1c4b4068d67061f2a2231ad2b5422e77acea1487ea9890f6320af614f4373dce`.
The [license](vendor/lua.h#L524) travels with the sources.

[Runtime](runtime.c) builds a private VM. [Authoring](author.odin) copies
values across a short-lived boundary. Each invocation has separate memory
and instruction accounting. The conversion rejects sparse arrays, mixed
keys, excessive nesting, cycles and non-finite numbers. Empty tables are
arrays. Tag vectors and resources with `__kv3_type`. Generator scripts
declare `function build(p)` and use `g.box`, `g.socket` and friends. Machining
drawings put a Lua chunk in `gen_lua` that returns an array of features.

[Cartridges](../../sdk/lua/README.md) use the same sources for opt-in
drawing and control callbacks. Only trusted built-ins run native code.
The limited libraries and instruction counter are guardrails for authored
content. Do not treat this as security isolation for arbitrary downloaded
source. Never install a native plugin from a project or invitation.
