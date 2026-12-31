---
type: C4 Component
title: Browser publisher
status: stable
groma:
  id: web-bundle
  parent: web
  code:
    - scanner: odin
      file: computer/hosts/web/bundle.odin
    - scanner: odin
      file: computer/hosts/web/desktop.odin
  technology: Odin
description: Packages the Wasm runtime, host scripts and selected cartridges for the browser.
---
