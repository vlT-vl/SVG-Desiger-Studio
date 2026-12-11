#include "webview/webview.h"

#include <stdint.h>

extern void nexWebviewDispatchCallback(uintptr_t id);

static void nex_dispatch_cb(webview_t w, void *arg) {
    (void)w;
    nexWebviewDispatchCallback((uintptr_t)arg);
}

void nexWebviewDispatch(webview_t w, uintptr_t arg) {
    webview_dispatch(w, nex_dispatch_cb, (void *)arg);
}
