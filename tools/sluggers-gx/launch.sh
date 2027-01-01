set -eu
mkdir -p profile/Config
printf '[Wiimote1]\nSource = 1\nExtension = None\n[Wiimote2]\nSource = 0\n[Wiimote3]\nSource = 0\n[Wiimote4]\nSource = 0\n' >profile/Config/WiimoteNew.ini
exec "$1" -p headless -u "$PWD/profile" -v "$2" -C 'Dolphin.DSP.Backend=No Audio Output' -C Dolphin.Core.CPUThread=False -C Dolphin.Core.EmulationSpeed=0.0 -C Graphics.Hacks.ImmediateXFBEnable=True -C Graphics.Hacks.CapImmediateXFB=False -C Dolphin.Interface.UsePanicHandlers=False -C Dolphin.Analytics.Enabled=False -C Dolphin.Core.WiiSDCard=False -C Dolphin.Core.WiiKeyboard=False -C Dolphin.DSP.Volume=0 -e "$3"
