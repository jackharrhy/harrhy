// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <cstdint>

// Private inherited byte stream. The host has no access to Dolphin objects.
void provider_image(const uint8_t *rgba);
void provider_sound(const int16_t *pcm, size_t samples);
void provider_activity(bool active);
void provider_start();
void provider_stop();

// Probe-only frame index. Zero means that the presentation belongs to setup.
uint32_t provider_probe();
bool provider_visible();
