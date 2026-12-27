locals {
  zones = toset([
    "andrewgossecomposer.com",
    "burger.beauty",
    "cheesetown.rocks",
    "compscibois.com",
    "harrhy.xyz",
    "jack.camera",
    "jackharrhy.com",
    "jackharrhy.dev",
    "notsca.red",
    "rotund.org",
    "siliconharbour.dev",
    "stackcoin.world",
    "steve-letter-writ.ing",
    "stickertrade.ca",
    "tracks.lat",
    "untempleos.dev",
    "useairlock.dev",
  ])
}

# Adopt the pre-existing jack.camera zone into OpenTofu state.
import {
  to = cloudflare_zone.this["jack.camera"]
  id = "534e90be9f1cda5c77fb8bec846f66b0"
}

resource "cloudflare_zone" "this" {
  for_each = local.zones

  account = {
    id = var.account_id
  }
  name = each.key
  type = "full"
}
