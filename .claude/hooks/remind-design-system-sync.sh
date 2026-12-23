#!/usr/bin/env bash
# PostToolUse hook for Bash and PowerShell: after a `git commit` that touches the app's
# design (colours, type, spacing, component styles, icons, logo, theme
# colour), remind Claude to sync the Spesa design system artifact — see
# "Design system" in CLAUDE.md. It only reminds; the sync itself (reading
# and republishing the artifact's files) is Claude's job in the same round.
input=$(cat)
cmd=$(printf '%s' "$input" | node -e 'const i=JSON.parse(require("fs").readFileSync(0,"utf8"));process.stdout.write(i.tool_input?.command??"")')
printf '%s' "$cmd" | grep -qE '\bgit[[:space:]]+(-C[[:space:]]+[^[:space:]]+[[:space:]]+)?commit\b' || exit 0

cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
changed=$(git diff-tree --no-commit-id --name-only -r HEAD 2>/dev/null) || exit 0

hits=$(printf '%s\n' "$changed" | grep -E '^(src/styles\.css|src/styles/.*\.css|src/fonts\.css|src/assets/fonts/.*|index\.html|src/lib/categoryPalette\.js|src/components/icons\.jsx|public/favicon\.svg|public/icon-[^/]*\.png|public/apple-touch-icon\.png)$')
# vite.config.js only counts when the PWA theme/background colour changed.
if printf '%s\n' "$changed" | grep -qx 'vite.config.js' &&
   git show HEAD -- vite.config.js | grep -qE '^[+-][^+-].*(theme_color|background_color)'; then
  hits=$(printf '%s\nvite.config.js (theme colour)' "$hits")
fi
hits=$(printf '%s' "$hits" | sed '/^$/d')
[ -z "$hits" ] && exit 0

sha=$(git rev-parse --short HEAD)
files=$(printf '%s' "$hits" | paste -sd, - | sed 's/,/, /g')
SHA="$sha" FILES="$files" node -e '
const { SHA: sha, FILES: files } = process.env
console.log(JSON.stringify({
  systemMessage: `Design files changed in ${sha} — the design system artifact needs syncing.`,
  hookSpecificOutput: {
    hookEventName: "PostToolUse",
    additionalContext: `Commit ${sha} changed design files (${files}). Sync the design system artifact in this same round, following "Design system" in CLAUDE.md, and say in your reply what was synced.`,
  },
}))'
