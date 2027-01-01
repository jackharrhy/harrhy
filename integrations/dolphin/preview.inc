// SPDX-License-Identifier: GPL-2.0-or-later
#import <MetalPerformanceShaders/MetalPerformanceShaders.h>
#include "provider.h"

// Only export a reduced preview when explicitly requested. Keep the
// 4K display on the device, and read back after the blit has finished.
static void export_preview(id<MTLCommandBuffer> cmd,id<MTLTexture> src) {
  static unsigned number=0;
  if (!getenv("GX_PROVIDER") || number++ % 2)
    return;
  id<MTLDevice> device=src.device;
  MTLTextureDescriptor* desc=[MTLTextureDescriptor
    texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm width:640 height:360 mipmapped:NO];
  desc.usage=MTLTextureUsageShaderWrite | MTLTextureUsageShaderRead;
  desc.storageMode=MTLStorageModeShared;
  id<MTLTexture> dst=[device newTextureWithDescriptor:desc];
  MPSImageBilinearScale* scale=[[MPSImageBilinearScale alloc] initWithDevice:device];
  [scale encodeToCommandBuffer:cmd sourceTexture:src destinationTexture:dst];
  [cmd addCompletedHandler:^(id<MTLCommandBuffer> b) {
    if (b.status!=MTLCommandBufferStatusCompleted)
      return;
    std::vector<uint8_t> rgba(640*360*4);
    [dst getBytes:rgba.data() bytesPerRow:640*4 fromRegion:MTLRegionMake2D(0,0,640,360) mipmapLevel:0];
    provider_image(rgba.data());
  }];
#if !__has_feature(objc_arc)
  [scale release];
  [dst release];
#endif
}
