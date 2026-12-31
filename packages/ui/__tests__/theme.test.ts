import { tokens } from "../src/theme.ts";

// @ts-expect-error Misspelled token names are not valid references.
if (tokens.control.boder !== undefined)
  throw new Error("Unexpected theme token");
