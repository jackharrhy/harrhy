/*
FE-POSIX guest calls. A Host is borrowed from the current callback. On Wasm
its valid value is zero. Never save it in a checkpoint.

Reads borrow the caller's storage. Use the returned prefix only after
checking the error. Neither the input nor the command ring can serve as a
syscall response buffer. Path lookup uses only the guest's mounts.
*/
package fe
