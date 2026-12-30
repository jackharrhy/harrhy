// A local source only. All downstream processing uses the GPU image pins.
export class CameraInput {
  private element = document.createElement("video");
  private buffer = new OffscreenCanvas(320, 180).getContext("2d", {
    willReadFrequently: true,
  })!;
  private closed = false;
  private serial = 0;
  private last = -1;

  async start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: 320, height: 180, frameRate: 30 },
      });
      if (this.closed) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.element.muted = true;
      this.element.playsInline = true;
      this.element.srcObject = stream;
      await this.element.play();
    } catch (error) {
      this.stop();
      console.warn("Camera unavailable", error);
    }
  }
  stop() {
    this.closed = true;
    const stream = this.element.srcObject;
    if (stream instanceof MediaStream)
      stream.getTracks().forEach((t) => t.stop());
    this.element.srcObject = null;
  }
  frame() {
    const v = this.element;
    if (this.closed || v.readyState < 2 || v.currentTime === this.last) return;
    this.last = v.currentTime;
    const { width: w, height: h } = this.buffer.canvas;
    this.buffer.drawImage(v, 0, 0, w, h);
    const bytes = new Uint8Array(12 + w * h * 4);
    const header = new DataView(bytes.buffer);
    header.setUint32(0, w, true);
    header.setUint32(4, h, true);
    header.setUint32(8, ++this.serial, true);
    bytes.set(this.buffer.getImageData(0, 0, w, h).data, 12);
    return bytes;
  }
}
