set -eu
python3 src/adapt.py dolphin station
cp FifoRecorder.cpp dolphin/Source/Core/Core/FifoPlayer/
cp AudioCommon.cpp dolphin/Source/Core/AudioCommon/
ln -sfn "$PWD/dolphin/Data/Sys" build/Binaries/Sys
