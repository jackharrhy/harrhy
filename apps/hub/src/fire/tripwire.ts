/**
 * Paths no hub site serves but scanners always try: PHP and other server
 * scripts, dotfiles, WordPress, and well-known exploit endpoints. One stray
 * request is forgiven; a few in quick succession is a scanner, banned for a day.
 */
const TRIPWIRE =
  /\.(?:php\d?|phtml|asp|aspx|jsp|cgi)(?:$|[/?])|(?:^|\/)\.(?:env|git|svn|hg|aws|ssh|htaccess|htpasswd|ds_store|vscode|pypirc|netrc|docker|dev\.vars|npmrc|kube|terraform|pgpass|my\.cnf|bash_history|zsh_history)(?:$|[/.])|(?:^|\/)(?:wp-admin|wp-login|wp-content|wp-includes|xmlrpc|phpmyadmin|pma|cgi-bin|_ignition|actuator|boaform|hnap1)(?:$|[/.])|(?:^|\/)(?:config\.(?:json|ya?ml|ini|toml)|secrets\.(?:json|ya?ml)|(?:backup|dump|database)\.(?:sql|zip|tar)(?:\.gz)?)(?:$|[/?])|\/vendor\/phpunit\//i;

export function isTripwirePath(pathname: string): boolean {
  return TRIPWIRE.test(pathname);
}

export const TRIPWIRE_BAN_MS = 24 * 60 * 60_000;
export const TRIPWIRE_STRIKES = 3;
export const TRIPWIRE_WINDOW_MS = 5 * 60_000;
