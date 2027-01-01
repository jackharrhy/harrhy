@echo off
setlocal
cd /d "%~dp0..\..\.."
if not exist target\pattern mkdir target\pattern
set out=%CD%\target\pattern
for %%i in (sn76489 aypsg dmgapu pocket) do (
 clang -fms-runtime-lib=dll -O2 -DNDEBUG -c carts\%%i\dsp\support.c -o "%out%\%%i.obj" || exit /b 1
 lib /nologo /out:"%out%\%%i.lib" "%out%\%%i.obj" || exit /b 1
)
for %%i in (kv3 color theme) do (
 clang -fms-runtime-lib=dll -O2 -ffp-contract=off -c sdk\fb_%%i.c -o "%out%\%%i.obj" || exit /b 1
)
lib /nologo /out:"%out%\computer_core_c89.lib" "%out%\kv3.obj" "%out%\color.obj" "%out%\theme.obj" || exit /b 1
set LIB=%out%;%LIB%
odin build libstitch/bridge -linker:lld -build-mode:dll -no-entry-point -o:speed -out:target/pattern/stitch.dll "-extra-linker-flags:pocket.lib ucrt.lib vcruntime.lib msvcrt.lib" || exit /b 1
cl /MD /nologo /O2 libstitch\tests\headless.c stitch.lib /Fe:target\pattern\test.exe || exit /b 1
if exist hosts\tracker\windows\main.c cl /MD /nologo /O2 hosts\tracker\windows\main.c stitch.lib winmm.lib user32.lib gdi32.lib /Fe:target\pattern\Pattern.exe /link /subsystem:windows
if errorlevel 1 exit /b 1
cl /MD /nologo /O2 libstitch\tests\measure.c stitch.lib /Fe:target\pattern\measure.exe
