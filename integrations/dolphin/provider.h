// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <cstdint>

// Private inherited byte stream. The host has no access to Dolphin objects.
void provider_image(const uint8_t* rgba);
void provider_sound(const int16_t* pcm, size_t samples);
void provider_start();
void provider_stop();
