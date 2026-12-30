import sirv from "sirv";

// The worker verifies seekability with HEAD before requesting individual pages.
export function serve(root: string) {
  return sirv(root, {
    dev: true,
    setHeaders(res) {
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    },
  });
}
