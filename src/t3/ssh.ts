// How t3tui reaches a linked machine's shell: over ssh, by the first label of
// the address T3 links it at (chriss-mac-mini-1 for
// chriss-mac-mini-1.tail3d823d.ts.net), as Tailscale's MagicDNS names it.
// BatchMode makes a missing key fail at once instead of asking for a password.
export const sshHostOf = (url: string): string => new URL(url).hostname.split('.')[0]!;
export const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'];
