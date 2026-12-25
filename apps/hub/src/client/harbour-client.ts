import { bindUiEnhancements } from "@harrhy/ui/client";

if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      bindUiEnhancements(document);
    },
    { once: true },
  );
} else {
  bindUiEnhancements(document);
}
