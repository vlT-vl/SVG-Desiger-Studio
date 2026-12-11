package updater

import (
	"net/http"
	"strings"
)

var buildToken string

func (u *Updater) token() string {
	if token := strings.TrimSpace(u.cfg.Token); token != "" {
		return token
	}
	return strings.TrimSpace(buildToken)
}

func (u *Updater) privateSource() bool {
	return u.token() != "" && u.releasesPath() != ""
}

func (u *Updater) releasesPath() string {
	if !isGitHubSource(u.cfg.SourceURL) {
		return ""
	}
	owner, repo, err := githubRepo(u.cfg.SourceURL)
	if err != nil {
		return ""
	}
	return "/repos/" + owner + "/" + repo + "/releases"
}

func (u *Updater) authorize(req *http.Request) {
	token := u.token()
	prefix := u.releasesPath()
	if token == "" || prefix == "" || req.URL.Scheme != "https" || !strings.EqualFold(req.URL.Hostname(), "api.github.com") {
		return
	}
	path := req.URL.Path
	asset := strings.HasPrefix(path, prefix+"/assets/")
	if path != prefix && !asset {
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if asset {
		req.Header.Set("Accept", "application/octet-stream")
	}
}

func (u *Updater) assetURL(asset githubAsset) string {
	if u.token() != "" && asset.APIURL != "" {
		return asset.APIURL
	}
	return asset.BrowserDownloadURL
}
