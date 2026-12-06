// t3tui-exchange <a> <b>
//
// Exchanges two paths in one atomic step, so that an installed t3tui is a
// whole copy at every moment of an update: the old one before, the new one
// after. Node has no call for it. This is built for each release
// (scripts/build-exchange.sh) and ships inside it, so the SHA-512 in the
// signed manifest covers it like the rest of the copy, and the installer
// (src/update/install.ts) runs the one in the copy it has just checked.
//
// macOS: renamex_np(2) with RENAME_SWAP. Linux: renameat2(2) with
// RENAME_EXCHANGE, called by number because the C library's wrapper is
// newer than some of the systems a release runs on.
#define _GNU_SOURCE
#include <errno.h>
#include <stdio.h>
#include <string.h>

#ifdef __APPLE__
#include <sys/stdio.h>
static int exchange(const char *a, const char *b) { return renamex_np(a, b, RENAME_SWAP); }
#else
#include <fcntl.h>
#include <sys/syscall.h>
#include <unistd.h>
#ifndef RENAME_EXCHANGE
#define RENAME_EXCHANGE (1 << 1)
#endif
static int exchange(const char *a, const char *b) { return (int)syscall(SYS_renameat2, AT_FDCWD, a, AT_FDCWD, b, RENAME_EXCHANGE); }
#endif

int main(int argc, char **argv) {
	if (argc != 3) {
		fprintf(stderr, "usage: t3tui-exchange <path> <path>\n");
		return 2;
	}
	// Both must be named in full: nothing here depends on the folder it runs in.
	if (argv[1][0] != '/' || argv[2][0] != '/') {
		fprintf(stderr, "t3tui-exchange: both paths must be absolute\n");
		return 2;
	}
	if (exchange(argv[1], argv[2]) != 0) {
		fprintf(stderr, "exchanging %s and %s: %s\n", argv[1], argv[2], strerror(errno));
		return 1;
	}
	return 0;
}
