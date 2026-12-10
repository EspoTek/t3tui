// Makes t3tui.app's Dock icon bounce a few times when t3tui rings the bell,
// rather than until the app is clicked. dock/build-app.sh builds this into
// Contents/Frameworks/t3tui-attention.dylib, and the app's executable has the
// bundled Alacritty load it (DYLD_INSERT_LIBRARIES).
//
// Alacritty answers a bell in a window that isn't focused with a critical
// attention request (set_urgent in alacritty/src/display/window.rs), and macOS
// bounces the icon for a critical request until the app comes to the front.
// Alacritty has no setting for it, so this replaces NSApplication's
// requestUserAttention: with one that makes the same request and cancels it
// BOUNCE_SECONDS later. Clicking the app still stops it sooner.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <stdio.h>
#include <stdlib.h>

// The Dock bounces about once a second.
static const double BOUNCE_SECONDS = 3.0;

static NSInteger (*requestUserAttention)(id, SEL, NSRequestUserAttentionType);

static NSInteger requestBriefly(id app, SEL cmd, NSRequestUserAttentionType type) {
	NSInteger request = requestUserAttention(app, cmd, type);
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(BOUNCE_SECONDS * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
		[app cancelUserAttentionRequest:request];
	});
	return request;
}

__attribute__((constructor)) static void install(void) {
	// Only Alacritty takes it, not the shell and t3tui it starts.
	unsetenv("DYLD_INSERT_LIBRARIES");
	Method method = class_getInstanceMethod([NSApplication class], @selector(requestUserAttention:));
	if (!method) {
		fprintf(stderr, "t3tui-attention: NSApplication has no requestUserAttention:\n");
		abort();
	}
	requestUserAttention = (NSInteger (*)(id, SEL, NSRequestUserAttentionType))method_setImplementation(method, (IMP)requestBriefly);
}
