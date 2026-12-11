package updater

import (
	"net/http"
	"testing"
)

func authRequest(t *testing.T, rawURL string) *http.Request {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	return req
}

func TestAuthorizeOnlyOwnReleases(t *testing.T) {
	u := &Updater{cfg: Config{SourceURL: "https://github.com/vlT-vl/demo", Token: "secret"}}
	cases := []struct {
		url    string
		auth   bool
		octets bool
	}{
		{"https://api.github.com/repos/vlT-vl/demo/releases", true, false},
		{"https://api.github.com/repos/vlT-vl/demo/releases/assets/42", true, true},
		{"https://api.github.com/repos/vlT-vl/other/releases", false, false},
		{"https://api.github.com/repos/vlT-vl/demo/issues", false, false},
		{"http://api.github.com/repos/vlT-vl/demo/releases", false, false},
		{"https://example.com/repos/vlT-vl/demo/releases", false, false},
		{"https://objects.githubusercontent.com/repos/vlT-vl/demo/releases/assets/42", false, false},
	}
	for _, c := range cases {
		req := authRequest(t, c.url)
		u.authorize(req)
		if got := req.Header.Get("Authorization") != ""; got != c.auth {
			t.Fatalf("%s: authorization=%v, want %v", c.url, got, c.auth)
		}
		if got := req.Header.Get("Accept") == "application/octet-stream"; got != c.octets {
			t.Fatalf("%s: octet-stream=%v, want %v", c.url, got, c.octets)
		}
	}
}

func TestPublicSourceNeverAuthorizes(t *testing.T) {
	u := &Updater{cfg: Config{SourceURL: "https://github.com/vlT-vl/demo"}}
	req := authRequest(t, "https://api.github.com/repos/vlT-vl/demo/releases")
	u.authorize(req)
	if req.Header.Get("Authorization") != "" {
		t.Fatal("no token must mean no Authorization header")
	}
	if u.privateSource() {
		t.Fatal("no token must mean a public source")
	}
	asset := githubAsset{BrowserDownloadURL: "https://github.com/x", APIURL: "https://api.github.com/y"}
	if u.assetURL(asset) != asset.BrowserDownloadURL {
		t.Fatal("public source must download from browser_download_url")
	}
	u.cfg.Token = "secret"
	if u.assetURL(asset) != asset.APIURL || !u.privateSource() {
		t.Fatal("private source must download through the API asset URL")
	}
}

func TestFeedSourceNeverAuthorizes(t *testing.T) {
	u := &Updater{cfg: Config{SourceURL: "https://updates.example.com/feed.json", Token: "secret"}}
	req := authRequest(t, "https://api.github.com/repos/vlT-vl/demo/releases")
	u.authorize(req)
	if req.Header.Get("Authorization") != "" || u.privateSource() {
		t.Fatal("a feed source must never send the token")
	}
}
