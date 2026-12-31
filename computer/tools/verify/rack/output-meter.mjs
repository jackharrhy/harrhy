// Playwright init script. Measure the final mix after local monitor gain.
// Room playback may connect another worklet directly to the same device.
export function measureOutput() {
  const connect = AudioNode.prototype.connect;
  const meters = new WeakMap();
  AudioNode.prototype.connect = function (dest, ...args) {
    if (dest !== this.context.destination)
      return connect.call(this, dest, ...args);
    let meter = meters.get(dest);
    if (!meter) {
      meter = this.context.createAnalyser();
      meters.set(dest, meter);
      const silent = this.context.createGain();
      silent.gain.value = 0;
      connect.call(meter, silent);
      connect.call(silent, dest);
      const samples = new Float32Array(meter.fftSize);
      window.level = () => {
        meter.getFloatTimeDomainData(samples);
        return Math.max(...samples.map(Math.abs));
      };
    }
    connect.call(this, meter, ...args);
    return dest;
  };
}
