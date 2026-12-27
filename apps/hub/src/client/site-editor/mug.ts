import cuppaModel from "../mug/cuppa.txt?raw";
import PicoCADViewer from "../mug/pico-cad-viewer.js";

let previewMug:
  | { canvas: HTMLCanvasElement; viewer: InstanceType<typeof PicoCADViewer> }
  | undefined;

export function mountPreviewMug(root: HTMLElement): void {
  const slot = root.querySelector<HTMLElement>("[data-mug-slot]");
  if (!slot) return;
  const home = slot.dataset.mugHome === "true";
  const width = home ? 250 : 100;
  const height = home ? 180 : 50;

  const ownerDoc = root.ownerDocument;
  if (!previewMug || previewMug.canvas.ownerDocument !== ownerDoc) {
    const canvas =
      slot.querySelector("canvas") ?? ownerDoc.createElement("canvas");
    canvas.setAttribute("aria-label", "Spinning tea mug");
    const viewer = new PicoCADViewer({
      canvas,
      fov: 15,
      resolution: { width, height },
    });
    previewMug = { canvas, viewer };
    viewer.backgroundColor = [0, 0, 0, 0];
    viewer.load(cuppaModel);

    let spin = 0;
    viewer.startDrawLoop((dt: number) => {
      spin += dt;
      viewer.setTurntableCamera(8, spin, 0.07, { x: 0, y: 0.6, z: 0 });
      viewer.setLightDirectionFromCamera();
    });
  }

  previewMug.canvas.width = width;
  previewMug.canvas.height = height;
  previewMug.viewer.setResolution(width, height);
  if (previewMug.canvas.parentElement !== slot) {
    slot.replaceChildren(previewMug.canvas);
  }
}
