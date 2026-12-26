import { mountClientRoot, readJsonScript } from "@harrhy/orbit/remix";
import { RefBoardApp, type RefInitialState } from "./view.tsx";

mountClientRoot("ref-app-root", () => {
  const initialState = readJsonScript<RefInitialState>("ref-state");
  return initialState ? <RefBoardApp {...initialState} /> : null;
});
