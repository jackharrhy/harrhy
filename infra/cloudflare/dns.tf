locals {
  # Zones where both apex and `*` point to bowring (OVH VPS), DNS-only (unproxied).
  bowring_apex_and_wildcard_zones = toset([
    "andrewgossecomposer.com",
    "burger.beauty",
    "compscibois.com",
    "harrhy.xyz",
    "jackharrhy.com",
    "jackharrhy.dev",
    "rotund.org",
    "stickertrade.ca",
  ])

  # Zones where only apex points to bowring (OVH VPS), DNS-only (unproxied).
  bowring_apex_only_zones = toset([
    "notsca.red",
    "siliconharbour.dev",
    "stackcoin.world",
    "steve-letter-writ.ing",
  ])

  bowring_base_records = merge(
    {
      for z in setunion(local.bowring_apex_and_wildcard_zones, local.bowring_apex_only_zones) :
      "${z}/@/A" => {
        zone    = z
        name    = z
        type    = "A"
        content = var.bowring_ipv4
        ttl     = 300
      }
    },
    {
      for z in setunion(local.bowring_apex_and_wildcard_zones, local.bowring_apex_only_zones) :
      "${z}/@/AAAA" => {
        zone    = z
        name    = z
        type    = "AAAA"
        content = var.bowring_ipv6
        ttl     = 300
      }
    },
    {
      for z in local.bowring_apex_and_wildcard_zones :
      "${z}/*/A" => {
        zone    = z
        name    = "*.${z}"
        type    = "A"
        content = var.bowring_ipv4
        ttl     = 300
      }
    },
    {
      for z in local.bowring_apex_and_wildcard_zones :
      "${z}/*/AAAA" => {
        zone    = z
        name    = "*.${z}"
        type    = "AAAA"
        content = var.bowring_ipv6
        ttl     = 300
      }
    },
  )

  # Domain-specific records (email, DKIM, SPF, DMARC, sub-wildcards, Tailscale, Pages).
  # Note: Dynamic A records `home.jackharrhy.dev` and `cheesetown.rocks` are managed by
  # `infra/hosts/newport/ddns/cf-ddns.sh` and intentionally excluded here.
  extra_records = {
    # ── andrewgossecomposer.com ─────────────────────────────────────────────
    "andrewgossecomposer.com/@/TXT/google" = {
      zone    = "andrewgossecomposer.com"
      name    = "andrewgossecomposer.com"
      type    = "TXT"
      content = "\"google-site-verification=oxAB3V7yVnIuGRwMZBz9faEWM6GiN2IvxXTpfy5CpZs\""
      ttl     = 300
    }

    # ── harrhy.xyz ──────────────────────────────────────────────────────────
    "harrhy.xyz/@/MX/10" = {
      zone     = "harrhy.xyz"
      name     = "harrhy.xyz"
      type     = "MX"
      content  = "us1-smtp.messagingengine.com"
      priority = 10
      ttl      = 300
    }
    "harrhy.xyz/@/MX/20" = {
      zone     = "harrhy.xyz"
      name     = "harrhy.xyz"
      type     = "MX"
      content  = "us2-smtp.messagingengine.com"
      priority = 20
      ttl      = 300
    }
    "harrhy.xyz/@/TXT/spf" = {
      zone    = "harrhy.xyz"
      name    = "harrhy.xyz"
      type    = "TXT"
      content = "\"v=spf1 include:spf.messagingengine.com ~all\""
      ttl     = 300
    }
    "harrhy.xyz/*.4orm/A" = {
      zone    = "harrhy.xyz"
      name    = "*.4orm.harrhy.xyz"
      type    = "A"
      content = var.bowring_ipv4
      ttl     = 300
    }
    "harrhy.xyz/*.4orm/AAAA" = {
      zone    = "harrhy.xyz"
      name    = "*.4orm.harrhy.xyz"
      type    = "AAAA"
      content = var.bowring_ipv6
      ttl     = 300
    }
    "harrhy.xyz/*.arthur/A" = {
      zone    = "harrhy.xyz"
      name    = "*.arthur.harrhy.xyz"
      type    = "A"
      content = var.bowring_ipv4
      ttl     = 300
    }
    "harrhy.xyz/*.arthur/AAAA" = {
      zone    = "harrhy.xyz"
      name    = "*.arthur.harrhy.xyz"
      type    = "AAAA"
      content = var.bowring_ipv6
      ttl     = 300
    }
    "harrhy.xyz/footbag/CNAME" = {
      zone    = "harrhy.xyz"
      name    = "footbag.harrhy.xyz"
      type    = "CNAME"
      content = "home.jackharrhy.dev"
      ttl     = 300
    }
    "harrhy.xyz/_nightmail.mail/TXT" = {
      zone    = "harrhy.xyz"
      name    = "_nightmail.mail.harrhy.xyz"
      type    = "TXT"
      content = "\"89582d95-362b-47c3-a855-118d503b4d49\""
      ttl     = 300
    }
    "harrhy.xyz/reply.mail/MX" = {
      zone     = "harrhy.xyz"
      name     = "reply.mail.harrhy.xyz"
      type     = "MX"
      content  = "inbound.mx.nightmail.dev"
      priority = 10
      ttl      = 300
    }
    "harrhy.xyz/fm1._domainkey/CNAME" = {
      zone    = "harrhy.xyz"
      name    = "fm1._domainkey.harrhy.xyz"
      type    = "CNAME"
      content = "fm1.harrhy.xyz.dkim.fmhosted.com"
      ttl     = 300
    }
    "harrhy.xyz/fm2._domainkey/CNAME" = {
      zone    = "harrhy.xyz"
      name    = "fm2._domainkey.harrhy.xyz"
      type    = "CNAME"
      content = "fm2.harrhy.xyz.dkim.fmhosted.com"
      ttl     = 300
    }
    "harrhy.xyz/fm3._domainkey/CNAME" = {
      zone    = "harrhy.xyz"
      name    = "fm3._domainkey.harrhy.xyz"
      type    = "CNAME"
      content = "fm3.harrhy.xyz.dkim.fmhosted.com"
      ttl     = 300
    }
    "harrhy.xyz/ses-dkim-1/CNAME" = {
      zone    = "harrhy.xyz"
      name    = "3wf3i5geky3m5gbnfwdsqfli5ic32nzg._domainkey.mail.harrhy.xyz"
      type    = "CNAME"
      content = "3wf3i5geky3m5gbnfwdsqfli5ic32nzg.dkim.amazonses.com"
      ttl     = 300
    }
    "harrhy.xyz/ses-dkim-2/CNAME" = {
      zone    = "harrhy.xyz"
      name    = "hhcuplxfgojx64b73mfxi7dxxaaqn6u4._domainkey.mail.harrhy.xyz"
      type    = "CNAME"
      content = "hhcuplxfgojx64b73mfxi7dxxaaqn6u4.dkim.amazonses.com"
      ttl     = 300
    }
    "harrhy.xyz/ses-dkim-3/CNAME" = {
      zone    = "harrhy.xyz"
      name    = "zrglix35yhtih3ns4lqxheiegkhozajd._domainkey.mail.harrhy.xyz"
      type    = "CNAME"
      content = "zrglix35yhtih3ns4lqxheiegkhozajd.dkim.amazonses.com"
      ttl     = 300
    }

    # ── jackharrhy.com ──────────────────────────────────────────────────────
    "jackharrhy.com/@/MX/10" = {
      zone     = "jackharrhy.com"
      name     = "jackharrhy.com"
      type     = "MX"
      content  = "us1-smtp.messagingengine.com"
      priority = 10
      ttl      = 300
    }
    "jackharrhy.com/@/MX/20" = {
      zone     = "jackharrhy.com"
      name     = "jackharrhy.com"
      type     = "MX"
      content  = "us2-smtp.messagingengine.com"
      priority = 20
      ttl      = 300
    }
    "jackharrhy.com/@/TXT/spf" = {
      zone    = "jackharrhy.com"
      name    = "jackharrhy.com"
      type    = "TXT"
      content = "\"v=spf1 include:zoho.com include:spf.messagingengine.com ~all\""
      ttl     = 300
    }
    "jackharrhy.com/*/MX/10" = {
      zone     = "jackharrhy.com"
      name     = "*.jackharrhy.com"
      type     = "MX"
      content  = "us1-smtp.messagingengine.com"
      priority = 10
      ttl      = 300
    }
    "jackharrhy.com/*/MX/20" = {
      zone     = "jackharrhy.com"
      name     = "*.jackharrhy.com"
      type     = "MX"
      content  = "us2-smtp.messagingengine.com"
      priority = 20
      ttl      = 300
    }
    "jackharrhy.com/fm1._domainkey/CNAME" = {
      zone    = "jackharrhy.com"
      name    = "fm1._domainkey.jackharrhy.com"
      type    = "CNAME"
      content = "fm1.jackharrhy.com.dkim.fmhosted.com"
      ttl     = 300
    }
    "jackharrhy.com/fm2._domainkey/CNAME" = {
      zone    = "jackharrhy.com"
      name    = "fm2._domainkey.jackharrhy.com"
      type    = "CNAME"
      content = "fm2.jackharrhy.com.dkim.fmhosted.com"
      ttl     = 300
    }
    "jackharrhy.com/fm3._domainkey/CNAME" = {
      zone    = "jackharrhy.com"
      name    = "fm3._domainkey.jackharrhy.com"
      type    = "CNAME"
      content = "fm3.jackharrhy.com.dkim.fmhosted.com"
      ttl     = 300
    }
    "jackharrhy.com/www/CNAME" = {
      zone    = "jackharrhy.com"
      name    = "www.jackharrhy.com"
      type    = "CNAME"
      content = "jackharrhy.com"
      ttl     = 43200
    }

    # ── jackharrhy.dev ──────────────────────────────────────────────────────
    "jackharrhy.dev/pi/A" = {
      zone    = "jackharrhy.dev"
      name    = "pi.jackharrhy.dev"
      type    = "A"
      content = var.newport_tailscale_ip
      ttl     = 300
    }
    "jackharrhy.dev/*.pi/A" = {
      zone    = "jackharrhy.dev"
      name    = "*.pi.jackharrhy.dev"
      type    = "A"
      content = var.newport_tailscale_ip
      ttl     = 300
    }
    "jackharrhy.dev/craft/CNAME" = {
      zone    = "jackharrhy.dev"
      name    = "craft.jackharrhy.dev"
      type    = "CNAME"
      content = "home.jackharrhy.dev"
      ttl     = 300
    }
    "jackharrhy.dev/_atproto/TXT" = {
      zone    = "jackharrhy.dev"
      name    = "_atproto.jackharrhy.dev"
      type    = "TXT"
      content = "\"did=did:plc:fag4zgsjdw6cf4eepa4dx4eo\""
      ttl     = 300
    }
    "jackharrhy.dev/_dmarc/TXT" = {
      zone    = "jackharrhy.dev"
      name    = "_dmarc.jackharrhy.dev"
      type    = "TXT"
      content = "\"v=DMARC1; p=quarantine; sp=quarantine; np=reject; rua=mailto:reports@dmarc.jackharrhy.dev;\""
      ttl     = 300
    }
    "jackharrhy.dev/dmarc/MX" = {
      zone     = "jackharrhy.dev"
      name     = "dmarc.jackharrhy.dev"
      type     = "MX"
      content  = "inbound-smtp.us-east-1.amazonaws.com"
      priority = 10
      ttl      = 300
    }
    "jackharrhy.dev/reply/MX" = {
      zone     = "jackharrhy.dev"
      name     = "reply.jackharrhy.dev"
      type     = "MX"
      content  = "inbound-smtp.us-east-1.amazonaws.com"
      priority = 10
      ttl      = 300
    }
    "jackharrhy.dev/mail/MX" = {
      zone     = "jackharrhy.dev"
      name     = "mail.jackharrhy.dev"
      type     = "MX"
      content  = "feedback-smtp.us-east-1.amazonaws.com"
      priority = 10
      ttl      = 14400
    }
    "jackharrhy.dev/mail/TXT" = {
      zone    = "jackharrhy.dev"
      name    = "mail.jackharrhy.dev"
      type    = "TXT"
      content = "\"v=spf1 include:amazonses.com -all\""
      ttl     = 300
    }
    "jackharrhy.dev/send.resend/MX" = {
      zone     = "jackharrhy.dev"
      name     = "send.resend.jackharrhy.dev"
      type     = "MX"
      content  = "feedback-smtp.us-east-1.amazonaws.com"
      priority = 10
      ttl      = 300
    }
    "jackharrhy.dev/send.resend/TXT" = {
      zone    = "jackharrhy.dev"
      name    = "send.resend.jackharrhy.dev"
      type    = "TXT"
      content = "\"v=spf1 include:amazonses.com ~all\""
      ttl     = 300
    }
    "jackharrhy.dev/resend._domainkey.resend/TXT" = {
      zone    = "jackharrhy.dev"
      name    = "resend._domainkey.resend.jackharrhy.dev"
      type    = "TXT"
      content = "\"p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDF06wZi9qBtcYOmTw7I1Buc93JQFksYSYqIE4h70POFYW0t8+0NvtdYDPnyfm6ht4EBMrButnK1WZvxB5qXDWObj02DU728LWJJnCcOGGAM6V5PQyQiq8Zk5vDjBNU4LhBT71lVWaidX8Y8japboIOpF34O/LMFnACmuDzbHHH2QIDAQAB\""
      ttl     = 300
    }
    "jackharrhy.dev/ses-dkim-1/CNAME" = {
      zone    = "jackharrhy.dev"
      name    = "7h6dhwrk74zirrg5qyqwq2e7egmw6cw3._domainkey.jackharrhy.dev"
      type    = "CNAME"
      content = "7h6dhwrk74zirrg5qyqwq2e7egmw6cw3.dkim.amazonses.com"
      ttl     = 300
    }
    "jackharrhy.dev/ses-dkim-2/CNAME" = {
      zone    = "jackharrhy.dev"
      name    = "gjlwqnv2ie3ck4oz3ilbe3dsz772spid._domainkey.jackharrhy.dev"
      type    = "CNAME"
      content = "gjlwqnv2ie3ck4oz3ilbe3dsz772spid.dkim.amazonses.com"
      ttl     = 300
    }
    "jackharrhy.dev/ses-dkim-3/CNAME" = {
      zone    = "jackharrhy.dev"
      name    = "ipla44i2qmuf5zudrr7yoapiuzlhobhz._domainkey.jackharrhy.dev"
      type    = "CNAME"
      content = "ipla44i2qmuf5zudrr7yoapiuzlhobhz.dkim.amazonses.com"
      ttl     = 300
    }

    # ── rotund.org ──────────────────────────────────────────────────────────
    "rotund.org/jellyfin/CNAME" = {
      zone    = "rotund.org"
      name    = "jellyfin.rotund.org"
      type    = "CNAME"
      content = "home.jackharrhy.dev"
      ttl     = 300
    }

    # ── siliconharbour.dev ──────────────────────────────────────────────────
    "siliconharbour.dev/@/MX/10" = {
      zone     = "siliconharbour.dev"
      name     = "siliconharbour.dev"
      type     = "MX"
      content  = "fwd1.porkbun.com"
      priority = 10
      ttl      = 14400
    }
    "siliconharbour.dev/@/MX/20" = {
      zone     = "siliconharbour.dev"
      name     = "siliconharbour.dev"
      type     = "MX"
      content  = "fwd2.porkbun.com"
      priority = 20
      ttl      = 14400
    }
    "siliconharbour.dev/@/TXT/spf" = {
      zone    = "siliconharbour.dev"
      name    = "siliconharbour.dev"
      type    = "TXT"
      content = "\"v=spf1 include:_spf.porkbun.com include:amazonses.com -all\""
      ttl     = 300
    }
    "siliconharbour.dev/@/TXT/google" = {
      zone    = "siliconharbour.dev"
      name    = "siliconharbour.dev"
      type    = "TXT"
      content = "\"google-site-verification=5q311nXABXQ_UGCXIuBA5rOm0fi5TBqESGXS_HOqbW0\""
      ttl     = 300
    }
    "siliconharbour.dev/_dmarc/TXT" = {
      zone    = "siliconharbour.dev"
      name    = "_dmarc.siliconharbour.dev"
      type    = "TXT"
      content = "\"v=DMARC1; p=quarantine; sp=quarantine; np=reject; rua=mailto:reports@dmarc.siliconharbour.dev;\""
      ttl     = 300
    }
    "siliconharbour.dev/dmarc/MX" = {
      zone     = "siliconharbour.dev"
      name     = "dmarc.siliconharbour.dev"
      type     = "MX"
      content  = "inbound-smtp.us-east-1.amazonaws.com"
      priority = 10
      ttl      = 300
    }
    "siliconharbour.dev/reply/MX" = {
      zone     = "siliconharbour.dev"
      name     = "reply.siliconharbour.dev"
      type     = "MX"
      content  = "inbound-smtp.us-east-1.amazonaws.com"
      priority = 10
      ttl      = 300
    }
    "siliconharbour.dev/mail/MX" = {
      zone     = "siliconharbour.dev"
      name     = "mail.siliconharbour.dev"
      type     = "MX"
      content  = "feedback-smtp.us-east-1.amazonaws.com"
      priority = 10
      ttl      = 14400
    }
    "siliconharbour.dev/mail/TXT" = {
      zone    = "siliconharbour.dev"
      name    = "mail.siliconharbour.dev"
      type    = "TXT"
      content = "\"v=spf1 include:amazonses.com -all\""
      ttl     = 300
    }
    "siliconharbour.dev/ses-dkim-1/CNAME" = {
      zone    = "siliconharbour.dev"
      name    = "4z7sgn3ihxkl7767v6xmipf543qu7ksx._domainkey.siliconharbour.dev"
      type    = "CNAME"
      content = "4z7sgn3ihxkl7767v6xmipf543qu7ksx.dkim.amazonses.com"
      ttl     = 300
    }
    "siliconharbour.dev/ses-dkim-2/CNAME" = {
      zone    = "siliconharbour.dev"
      name    = "nokllh2nvfivbp5avyivvb7uousrfrpc._domainkey.siliconharbour.dev"
      type    = "CNAME"
      content = "nokllh2nvfivbp5avyivvb7uousrfrpc.dkim.amazonses.com"
      ttl     = 300
    }
    "siliconharbour.dev/ses-dkim-3/CNAME" = {
      zone    = "siliconharbour.dev"
      name    = "zsdsg63vhgr27h2falnmdkcvrlubxmdg._domainkey.siliconharbour.dev"
      type    = "CNAME"
      content = "zsdsg63vhgr27h2falnmdkcvrlubxmdg.dkim.amazonses.com"
      ttl     = 300
    }

    # ── tracks.lat ──────────────────────────────────────────────────────────
    "tracks.lat/@/A" = {
      zone    = "tracks.lat"
      name    = "tracks.lat"
      type    = "A"
      content = var.tracks_ipv4
      ttl     = 300
    }
    "tracks.lat/@/AAAA" = {
      zone    = "tracks.lat"
      name    = "tracks.lat"
      type    = "AAAA"
      content = var.tracks_ipv6
      ttl     = 300
    }

    # ── jack.camera (Cloudflare Pages; R2 custom domains managed in r2.tf) ─
    "jack.camera/@/CNAME" = {
      zone    = "jack.camera"
      name    = "jack.camera"
      type    = "CNAME"
      content = "jack-camera.pages.dev"
      ttl     = 1
      proxied = true
    }
  }

  all_dns_records = merge(local.bowring_base_records, local.extra_records)
}

# Adopt pre-existing jack.camera apex CNAME into state.
import {
  to = cloudflare_dns_record.this["jack.camera/@/CNAME"]
  id = "534e90be9f1cda5c77fb8bec846f66b0/e10fe60e93667b50ae18519f9daec827"
}

resource "cloudflare_dns_record" "this" {
  for_each = local.all_dns_records

  zone_id  = cloudflare_zone.this[each.value.zone].id
  name     = each.value.name
  type     = each.value.type
  content  = each.value.content
  ttl      = each.value.ttl
  proxied  = try(each.value.proxied, false)
  priority = try(each.value.priority, null)
}
