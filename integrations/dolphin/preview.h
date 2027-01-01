// SPDX-License-Identifier: GPL-2.0-or-later
#import <MetalPerformanceShaders/MetalPerformanceShaders.h>
#include "provider.h"
#include <zlib.h>

// The headless producer has no visible window. Tell macOS when this
// process is streaming, without preventing idle sleep system-wide.
void provider_activity(bool active) {
  static id token = nil;
  @autoreleasepool {
    NSProcessInfo *process = [NSProcessInfo processInfo];
    if (active && !token) {
      token = [process beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep
                                        reason:@"Streaming the local Stitch display"];
#if !__has_feature(objc_arc)
      [token retain];
#endif
    } else if (!active && token) {
      [process endActivity:token];
#if !__has_feature(objc_arc)
      [token release];
#endif
      token = nil;
    }
  }
}

// Only export a reduced preview when explicitly requested. Keep the
// 4K display on the device, and read back after the blit has finished.
static void export_preview(id<MTLCommandBuffer> cmd,id<MTLTexture> src) {
  static unsigned number=0;
  if (!getenv("GX_PROVIDER") || !provider_visible())
    return;
  const auto proof = provider_probe();
  if (proof) {
    const NSUInteger stride = src.width*4;
    const NSUInteger height = src.height;
    id<MTLBuffer> readback = [src.device newBufferWithLength:height*stride
      options:MTLResourceStorageModeShared];
    id<MTLBlitCommandEncoder> blit = [cmd blitCommandEncoder];
    [blit copyFromTexture:src sourceSlice:0 sourceLevel:0
        sourceOrigin:MTLOriginMake(0,0,0) sourceSize:MTLSizeMake(src.width,height,1)
        toBuffer:readback destinationOffset:0 destinationBytesPerRow:stride
        destinationBytesPerImage:height*stride];
    [blit endEncoding];
    [cmd addCompletedHandler:^(id<MTLCommandBuffer> b) {
      if (b.status==MTLCommandBufferStatusCompleted)
        fprintf(stderr,"PIXEL %u %lu %08lx\n",proof,(unsigned long)readback.length,
                crc32_z(0,(const Bytef*)readback.contents,readback.length));
    }];
#if !__has_feature(objc_arc)
    [readback release];
#endif
  }
  if (number++ % 2)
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
