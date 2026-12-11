package ai

import (
	"encoding/json"
	"path/filepath"
)

func ValidSettings(value string) bool {
	var ai struct {
		Provider string            `json:"provider"`
		Cwd      string            `json:"cwd"`
		Edits    *bool             `json:"edits"`
		Model    string            `json:"model"`
		Models   map[string]string `json:"models"`
		Width    int               `json:"width"`
	}
	if json.Unmarshal([]byte(value), &ai) != nil || ai.Edits == nil {
		return false
	}
	if ai.Provider != "claude" && ai.Provider != "codex" {
		return false
	}
	if ai.Model != "" && !aiModelPattern.MatchString(ai.Model) {
		return false
	}
	if ai.Width != 0 && (ai.Width < 300 || ai.Width > 1600) {
		return false
	}
	for provider, model := range ai.Models {
		if (provider != "claude" && provider != "codex") || (model != "" && !aiModelPattern.MatchString(model)) {
			return false
		}
	}
	return ai.Cwd == "" || filepath.IsAbs(ai.Cwd)
}
