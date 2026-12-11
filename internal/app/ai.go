package app

import (
	"encoding/json"

	"nex/internal/ai"
	"nex/internal/core"
	"nex/internal/prefs"
)

var aiMethods = []string{
	"detect", "models", "start", "send", "poll", "stop",
	"chatLoad", "chatSave", "chatNew", "chatList", "chatOpen", "chatRename", "chatDelete",
}

func (a *App) builtinPreferences() map[string]prefs.Validator {
	if !a.cfg.EnableAI {
		return nil
	}
	return map[string]prefs.Validator{"nex-ai": ai.ValidSettings}
}

func (a *App) setupAI() {
	if !a.cfg.EnableAI {
		for _, method := range aiMethods {
			a.Register("sys.ai."+method, aiDisabled)
		}
		a.Register("sys.ai.status", func(_ *core.Context, _ json.RawMessage) (any, error) {
			return map[string]any{"enabled": false}, nil
		})
		return
	}
	dir, err := a.DataDir()
	if err != nil {
		dir = ""
	}
	ai.Register(a, dir)
	a.Register("sys.ai.status", func(_ *core.Context, _ json.RawMessage) (any, error) {
		return map[string]any{"enabled": true}, nil
	})
}

func aiDisabled(_ *core.Context, _ json.RawMessage) (any, error) {
	return nil, core.Errorf("not_enabled", "AI integration is disabled; set Config.EnableAI to use sys.ai.*")
}
