"""Run a command under a pseudo-terminal of a fixed size, relaying stdin to it
and its output to stdout. Used by shoot.ts.

    uv run --no-project python -I scripts/ptybridge.py <cols> <rows> <command...>
"""

import fcntl
import os
import pty
import select
import struct
import sys
import termios

cols, rows = int(sys.argv[1]), int(sys.argv[2])
argv = sys.argv[3:]
if not argv:
    raise SystemExit("ptybridge: no command given")

pid, master = pty.fork()
if pid == 0:
    # Set the size on the child's own terminal before exec, so the program
    # sees the right size on its very first read.
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    os.execvp(argv[0], argv)

stdin = sys.stdin.fileno()
stdout = sys.stdout.fileno()
while True:
    ready, _, _ = select.select([master, stdin], [], [])
    if master in ready:
        try:
            data = os.read(master, 65536)
        except OSError:
            break
        if not data:
            break
        os.write(stdout, data)
    if stdin in ready:
        data = os.read(stdin, 4096)
        if not data:
            break
        os.write(master, data)

_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
