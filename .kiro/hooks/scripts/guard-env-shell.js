// PreToolUse guard for shell commands: blocks commands that would read secret files.
// Exit 2 = block (message on stderr). Complements block-secret-reads.json (read_file only).
let d = '';
process.stdin.on('data', (c) => (d += c)).on('end', () => {
  let cmd = '';
  try {
    const j = JSON.parse(d);
    const i = j.toolInput || j.tool_input || j.input || j;
    cmd = String(i.command || '');
  } catch (e) {}

  // 1. Explicit reference to an env/secret file (templates ending in .example are fine).
  const secretRef =
    /(^|[\s\/'"=])\.env(\.[A-Za-z0-9_-]+)*(?![A-Za-z0-9_.-])/g;
  // Drop exclude/glob arguments first so `--exclude='.env*'` is not mistaken for a read.
  const scrubbed = cmd.replace(/(--exclude(-dir)?|--glob|-g)[= ]\s*['"]?!?\S*/g, ' ');
  const refs = (scrubbed.match(secretRef) || []).filter((m) => !/\.example$/.test(m));
  const other =
    /\.(pem|key|p12|keystore)(\s|$|['"])|\.aws\/credentials|\.ngrok\.rendered\.yml|(secret|credential)s?\.(json|ya?ml|txt)\b/i;

  // 2. Recursive search over directories without excluding env files.
  const recursive =
    /\b(grep|egrep|fgrep)\b[^|;&]*\s-[A-Za-z]*[rR]|\bgrep\b[^|;&]*--recursive|\b(rg|ag|ack)\b/;
  const excludesEnv = /(--exclude(-dir)?[= ]['"]?\*?\.env|--exclude[= ]['"]?\.env|-g\s+['"]?!\S*\.env|--glob[= ]['"]?!\S*\.env)/;
  const unsafeSearch = recursive.test(cmd) && !excludesEnv.test(cmd);

  if (refs.length || other.test(scrubbed) || unsafeSearch) {
    console.error(
      'Blocked: this shell command may read secret files (.env*, keys, credentials). ' +
        'Use *.example templates, ask the user, or add --exclude=\'.env*\' to recursive searches. ' +
        'See AGENTS.md gotcha #85 and .kiro/steering/security.md.'
    );
    process.exit(2);
  }
  process.exit(0);
});
