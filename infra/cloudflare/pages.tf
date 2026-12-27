import {
  to = cloudflare_pages_project.jack_camera
  id = "7a5ff04b3bb6b2612f631bfd318cb6ca/jack-camera"
}

resource "cloudflare_pages_project" "jack_camera" {
  account_id        = var.account_id
  name              = "jack-camera"
  production_branch = "main"

  build_config = {
    build_command   = "npm run build"
    destination_dir = "dist"
    root_dir        = ""
  }

  source = {
    type = "github"
    config = {
      owner                          = "jackharrhy"
      repo_name                      = "jack.camera"
      production_branch              = "main"
      pr_comments_enabled            = true
      preview_deployment_setting     = "all"
      production_deployments_enabled = true
    }
  }
}
