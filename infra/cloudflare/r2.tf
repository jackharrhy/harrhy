locals {
  r2_buckets = {
    "jack-camera"     = "files.jack.camera"
    "hyper-localized" = "hyper-localized.jack.camera"
    "jacks-garden"    = "garden.jack.camera"
  }
}

# Adopt pre-existing R2 buckets into state.
import {
  to = cloudflare_r2_bucket.this["jack-camera"]
  id = "7a5ff04b3bb6b2612f631bfd318cb6ca/jack-camera/default"
}

import {
  to = cloudflare_r2_bucket.this["hyper-localized"]
  id = "7a5ff04b3bb6b2612f631bfd318cb6ca/hyper-localized/default"
}

import {
  to = cloudflare_r2_bucket.this["jacks-garden"]
  id = "7a5ff04b3bb6b2612f631bfd318cb6ca/jacks-garden/default"
}

resource "cloudflare_r2_bucket" "this" {
  for_each = local.r2_buckets

  account_id = var.account_id
  name       = each.key
}

import {
  to = cloudflare_r2_custom_domain.this["jack-camera"]
  id = "7a5ff04b3bb6b2612f631bfd318cb6ca/jack-camera/files.jack.camera"
}

import {
  to = cloudflare_r2_custom_domain.this["hyper-localized"]
  id = "7a5ff04b3bb6b2612f631bfd318cb6ca/hyper-localized/hyper-localized.jack.camera"
}

import {
  to = cloudflare_r2_custom_domain.this["jacks-garden"]
  id = "7a5ff04b3bb6b2612f631bfd318cb6ca/jacks-garden/garden.jack.camera"
}

resource "cloudflare_r2_custom_domain" "this" {
  for_each = local.r2_buckets

  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.this[each.key].name
  domain      = each.value
  zone_id     = cloudflare_zone.this["jack.camera"].id
  enabled     = true

  lifecycle {
    ignore_changes = [min_tls]
  }
}
