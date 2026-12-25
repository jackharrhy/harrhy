import { tokens } from "../src/theme.ts";

// @ts-expect-error Misspelled token names are not valid references.
void tokens.control.boder;
