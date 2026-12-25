/**
 * Smooth off-thread image decoding for large HTML canvas boards.
 *
 * Pre-decodes candidate images before assigning `src` so visible frames never
 * flash blank, and cancels superseded loads on teardown.
 */

export class BoardImageLoader {
  private pending = new WeakMap<
    HTMLImageElement,
    { source: string; image: HTMLImageElement }
  >();

  load(element: HTMLImageElement, source: string): void {
    element.dataset.original = source;
    if (element.getAttribute("src") === source && element.complete) {
      element.dataset.imageState = "ready";
      return;
    }
    if (this.pending.get(element)?.source === source) return;
    this.cancelPending(element);

    const probe = new Image();
    probe.referrerPolicy = element.referrerPolicy;
    const candidate = { source, image: probe };
    this.pending.set(element, candidate);
    probe.src = source;

    void probe.decode().then(
      () => {
        if (this.pending.get(element) !== candidate) return;
        this.pending.delete(element);
        if (!element.isConnected) return;
        element.src = source;
        element.dataset.imageState = "ready";
      },
      () => {
        if (this.pending.get(element) !== candidate) return;
        this.pending.delete(element);
        if (!element.isConnected) return;
        // Fallback to direct assignment so browser native handling still runs.
        element.src = source;
        element.dataset.imageState = "ready";
      },
    );
  }

  forget(element: HTMLImageElement): void {
    this.cancelPending(element);
  }

  private cancelPending(element: HTMLImageElement): void {
    const candidate = this.pending.get(element);
    if (!candidate) return;
    this.pending.delete(element);
    candidate.image.removeAttribute("src");
  }
}
