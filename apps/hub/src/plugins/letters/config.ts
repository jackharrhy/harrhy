import { LETTER_FONTS, type LetterFontKey } from "./orb.ts";

export const LETTER_FONT_LABELS: Record<LetterFontKey, string> = {
  handwritten: "Handwritten",
  book: "Book",
  plain: "Plain",
};

export interface LettersBlockConfig {
  buttonLabel: string;
  heading: string;
  letterLabel: string;
  letterPlaceholder: string;
  nameLabel: string;
  submitLabel: string;
  sentNotice: string;
  showEmail: boolean;
  emailLabel: string;
  showFontPicker: boolean;
  fontLabel: string;
  defaultFont: LetterFontKey;
  showPermission: boolean;
  permissionLabel: string;
  permissionDefault: boolean;
  showBoard: boolean;
  boardHeading: string;
  emptyText: string;
  replySignature: string;
}

export const LETTERS_DEFAULTS: LettersBlockConfig = {
  buttonLabel: "write to steve",
  heading: "dear steve,",
  letterLabel: "letter",
  letterPlaceholder: "Dear Steve…",
  nameLabel: "name",
  submitLabel: "send letter",
  sentNotice: "letter sent — thank you.",
  showEmail: true,
  emailLabel: "email (optional, private)",
  showFontPicker: true,
  fontLabel: "font",
  defaultFont: "handwritten",
  showPermission: true,
  permissionLabel: "Steve may publish this letter and my name.",
  permissionDefault: true,
  showBoard: true,
  boardHeading: "letters from steve",
  emptyText: "none yet.",
  replySignature: "Steve",
};

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === "") return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === "false" || lower === "0" || lower === "no" || lower === "off") {
    return false;
  }
  if (lower === "true" || lower === "1" || lower === "yes" || lower === "on") {
    return true;
  }
  return fallback;
}

function parseFont(raw: string | undefined): LetterFontKey {
  if (raw && (LETTER_FONTS as readonly string[]).includes(raw)) {
    return raw as LetterFontKey;
  }
  return LETTERS_DEFAULTS.defaultFont;
}

export function parseLettersConfig(
  props: Record<string, string>,
): LettersBlockConfig {
  return {
    buttonLabel: props.buttonLabel || LETTERS_DEFAULTS.buttonLabel,
    heading: props.heading || LETTERS_DEFAULTS.heading,
    letterLabel: props.letterLabel || LETTERS_DEFAULTS.letterLabel,
    letterPlaceholder:
      props.letterPlaceholder !== undefined
        ? props.letterPlaceholder
        : LETTERS_DEFAULTS.letterPlaceholder,
    nameLabel: props.nameLabel || LETTERS_DEFAULTS.nameLabel,
    submitLabel: props.submitLabel || LETTERS_DEFAULTS.submitLabel,
    sentNotice: props.sentNotice || LETTERS_DEFAULTS.sentNotice,
    showEmail: parseBool(props.showEmail, LETTERS_DEFAULTS.showEmail),
    emailLabel: props.emailLabel || LETTERS_DEFAULTS.emailLabel,
    showFontPicker: parseBool(
      props.showFontPicker,
      LETTERS_DEFAULTS.showFontPicker,
    ),
    fontLabel: props.fontLabel || LETTERS_DEFAULTS.fontLabel,
    defaultFont: parseFont(props.defaultFont),
    showPermission: parseBool(
      props.showPermission,
      LETTERS_DEFAULTS.showPermission,
    ),
    permissionLabel: props.permissionLabel || LETTERS_DEFAULTS.permissionLabel,
    permissionDefault: parseBool(
      props.permissionDefault,
      LETTERS_DEFAULTS.permissionDefault,
    ),
    showBoard: parseBool(props.showBoard, LETTERS_DEFAULTS.showBoard),
    boardHeading: props.boardHeading || LETTERS_DEFAULTS.boardHeading,
    emptyText:
      props.emptyText !== undefined
        ? props.emptyText
        : LETTERS_DEFAULTS.emptyText,
    replySignature:
      props.replySignature !== undefined
        ? props.replySignature
        : LETTERS_DEFAULTS.replySignature,
  };
}
