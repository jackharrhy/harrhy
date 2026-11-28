export type MaterialTextureInfo = {
  url: string;
  width: number;
  height: number;
  renderMode: "retro" | "reality";
};

export const GURGUR_MATERIAL_TEXTURES: Readonly<
  Record<string, MaterialTextureInfo>
> = {
  "GURGUR/BUTTON": {
    url: "/textures/GURGUR/BUTTON.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/CAUTION": {
    url: "/textures/GURGUR/CAUTION.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/CONCRETE": {
    url: "/textures/GURGUR/CONCRETE.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/DANGER": {
    url: "/textures/GURGUR/DANGER.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/DOOR": {
    url: "/textures/GURGUR/DOOR.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/METAL": {
    url: "/textures/GURGUR/METAL.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/RAMP": {
    url: "/textures/GURGUR/RAMP.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/RUBBER": {
    url: "/textures/GURGUR/RUBBER.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/SKIP": {
    url: "/textures/GURGUR/SKIP.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/STONE": {
    url: "/textures/GURGUR/STONE.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/TRIGGER": {
    url: "/textures/GURGUR/TRIGGER.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/WOOD": {
    url: "/textures/GURGUR/WOOD.png",
    width: 64,
    height: 64,
    renderMode: "retro",
  },
  "GURGUR/adam": {
    url: "/textures/GURGUR/adam.png",
    width: 1118,
    height: 1486,
    renderMode: "retro",
  },
  "GURGUR/dylans1": {
    url: "/textures/GURGUR/dylans1.png",
    width: 1448,
    height: 1086,
    renderMode: "reality",
  },
  "GURGUR/dylans2": {
    url: "/textures/GURGUR/dylans2.png",
    width: 1448,
    height: 1086,
    renderMode: "reality",
  },
  "GURGUR/dylans3": {
    url: "/textures/GURGUR/dylans3.png",
    width: 1448,
    height: 1086,
    renderMode: "reality",
  },
  "GURGUR/dylans4": {
    url: "/textures/GURGUR/dylans4.png",
    width: 1448,
    height: 1086,
    renderMode: "reality",
  },
  "GURGUR/dylans5": {
    url: "/textures/GURGUR/dylans5.png",
    width: 1448,
    height: 1086,
    renderMode: "reality",
  },
  "GURGUR/dylans6": {
    url: "/textures/GURGUR/dylans6.png",
    width: 1448,
    height: 1086,
    renderMode: "reality",
  },
};

export const GURGUR_SPRITE_ASSETS: Readonly<Record<string, string>> = {
  crystal: "/sprites/crystal.png",
  fern: "/sprites/fern.png",
  lamp: "/sprites/lamp.png",
  sign: "/sprites/sign.png",
  terminal: "/sprites/terminal.png",
};

export const GURGUR_AUDIO_ASSETS: Readonly<Record<string, string>> = {
  dylan: "/gurgur-audio/dylan.mp3",
};
