# The README recording. Real jadectl from this checkout, a simulated Jade server, fictional data.
# Re-record from the repo root:  vhs assets/demo.tape
# scripts/demo/setup.sh gives the shell a throwaway HOME and stub `claude`/`open`, so your own configs are never touched.

Output assets/demo.gif

Set Shell bash
Set FontFamily "Menlo"
Set FontSize 14
Set LineHeight 1.25
Set Width 1400
Set Height 820
Set Padding 30
Set TypingSpeed 40ms
Set CursorBlink false
Set Theme { "name": "Jade Ink", "background": "#161514", "foreground": "#E4E0D8", "cursor": "#E4E0D8", "selection": "#3A3835", "black": "#161514", "brightBlack": "#6E6A63", "red": "#D9776B", "brightRed": "#E58F84", "green": "#9DBF8E", "brightGreen": "#B3D2A5", "yellow": "#D8B26E", "brightYellow": "#E6C68C", "blue": "#7FA6E8", "brightBlue": "#9BBCF0", "magenta": "#B99BD8", "brightMagenta": "#CBB3E4", "cyan": "#86BDB8", "brightCyan": "#A2D0CB", "white": "#E4E0D8", "brightWhite": "#F5F2EC" }

Hide
Type "source scripts/demo/setup.sh 2>/dev/null" Enter
Sleep 1.5s
Show

Type "npx jadectl --help" Sleep 400ms Enter
Sleep 4.5s

Hide
Type "clear" Enter
Show
Type "npx jadectl connect" Sleep 400ms Enter
Sleep 8s

Hide
Type "clear" Enter
Show
Type "# Later, the agent works from its shell:" Sleep 300ms Enter
Type "jadectl next" Sleep 300ms Enter
Sleep 3.5s
Type 'jadectl progress "Running the auth tests"' Sleep 300ms Enter
Sleep 1.5s
Type 'jadectl checkpoint --done "Fixed auth/callback.ts, test added" --next "Open the PR"' Sleep 300ms Enter
Sleep 1.5s
Type "jadectl live" Sleep 300ms Enter
Sleep 2s
Type 'jadectl done --note "PR #482"' Sleep 300ms Enter
Sleep 4s
