package webview

/*
#cgo CFLAGS: -I${SRCDIR}/include
#cgo CXXFLAGS: -I${SRCDIR}/include -DWEBVIEW_STATIC

#cgo linux CXXFLAGS: -DWEBVIEW_GTK -std=c++11
#cgo linux LDFLAGS: -ldl

#cgo darwin CXXFLAGS: -DWEBVIEW_COCOA -std=c++11
#cgo darwin LDFLAGS: -framework WebKit -ldl

#cgo windows CXXFLAGS: -DWEBVIEW_EDGE -std=c++14
#cgo windows LDFLAGS: -static -ladvapi32 -lole32 -lshell32 -lshlwapi -luser32 -lversion

#include "webview/webview.h"

#include <stdlib.h>
#include <stdint.h>

void nexWebviewDispatch(webview_t w, uintptr_t arg);
*/
import "C"

import (
	"errors"
	"runtime"
	"sync"
	"unsafe"
)

func init() {
	runtime.LockOSThread()
}

type Hint int

const (
	HintNone  Hint = C.WEBVIEW_HINT_NONE
	HintFixed Hint = C.WEBVIEW_HINT_FIXED
	HintMin   Hint = C.WEBVIEW_HINT_MIN
	HintMax   Hint = C.WEBVIEW_HINT_MAX
)

var ErrCreate = errors.New("webview: native window could not be created")

type WebView struct {
	w C.webview_t
}

var (
	mu       sync.Mutex
	next     uintptr
	dispatch = map[uintptr]func(){}
)

func New(debug bool) (*WebView, error) {
	flag := C.int(0)
	if debug {
		flag = 1
	}
	w := C.webview_create(flag, nil)
	if w == nil {
		return nil, ErrCreate
	}
	return &WebView{w: w}, nil
}

func Version() string {
	info := C.webview_version()
	if info == nil {
		return ""
	}
	v := C.GoString(&info.version_number[0])
	if pre := C.GoString(&info.pre_release[0]); pre != "" {
		v += pre
	}
	return v
}

func (w *WebView) Destroy()   { C.webview_destroy(w.w) }
func (w *WebView) Run()       { C.webview_run(w.w) }
func (w *WebView) Terminate() { C.webview_terminate(w.w) }

func (w *WebView) Window() unsafe.Pointer { return C.webview_get_window(w.w) }

func (w *WebView) Navigate(url string) {
	s := C.CString(url)
	defer C.free(unsafe.Pointer(s))
	C.webview_navigate(w.w, s)
}

func (w *WebView) SetTitle(title string) {
	s := C.CString(title)
	defer C.free(unsafe.Pointer(s))
	C.webview_set_title(w.w, s)
}

func (w *WebView) SetSize(width, height int, hint Hint) {
	C.webview_set_size(w.w, C.int(width), C.int(height), C.webview_hint_t(hint))
}

func (w *WebView) Init(js string) {
	s := C.CString(js)
	defer C.free(unsafe.Pointer(s))
	C.webview_init(w.w, s)
}

func (w *WebView) Eval(js string) {
	s := C.CString(js)
	defer C.free(unsafe.Pointer(s))
	C.webview_eval(w.w, s)
}

func (w *WebView) Dispatch(f func()) {
	mu.Lock()
	for dispatch[next] != nil {
		next++
	}
	id := next
	dispatch[id] = f
	mu.Unlock()
	C.nexWebviewDispatch(w.w, C.uintptr_t(id))
}

//export nexWebviewDispatchCallback
func nexWebviewDispatchCallback(id C.uintptr_t) {
	mu.Lock()
	f := dispatch[uintptr(id)]
	delete(dispatch, uintptr(id))
	mu.Unlock()
	if f != nil {
		f()
	}
}
