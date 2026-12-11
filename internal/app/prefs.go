package app

import (
	"encoding/json"
	"strings"

	"nex/internal/appdata"
	"nex/internal/core"
	"nex/internal/prefs"
)

func (a *App) DataDir() (string, error) {
	name := a.cfg.DataDirName
	if name == "" {
		name = a.cfg.Title
	}
	return appdata.Dir(name)
}

func (a *App) setupPreferences() {
	validators := map[string]prefs.Validator{"nex-theme": prefs.ValidTheme}
	for key, fn := range a.cfg.Preferences {
		if strings.HasPrefix(key, "nex-") {
			continue
		}
		validators[key] = fn
	}
	for key, fn := range a.builtinPreferences() {
		validators[key] = fn
	}
	dir, err := a.DataDir()
	if err != nil {
		dir = ""
	}
	env := a.cfg.PreferencesEnv
	if env == "" {
		env = "NEX_PREFS_FILE"
	}
	a.prefs = prefs.New(dir, env, validators)

	a.Register("sys.prefs.get", a.prefsGet)
	a.Register("sys.prefs.set", a.prefsSet)
	a.Register("sys.prefs.remove", a.prefsRemove)
	a.Register("sys.prefs.location", a.prefsLocation)
	a.Register("sys.prefs.setLocation", a.prefsSetLocation)
}

func (a *App) Preference(key string) (string, bool) {
	value, ok, err := a.prefs.Get(key)
	return value, ok && err == nil
}

func (a *App) SetPreference(key, value string) error {
	return a.prefs.Set(key, value)
}

func (a *App) prefsGet(c *core.Context, params json.RawMessage) (any, error) {
	var p struct {
		Key string `json:"key"`
	}
	if err := c.Bind(params, &p); err != nil {
		return nil, core.Errorf("bad_request", "%v", err)
	}
	values, err := a.prefs.All()
	if err != nil {
		return nil, core.Errorf("internal", "unable to read preferences")
	}
	if p.Key != "" {
		value, ok := values[p.Key]
		return map[string]any{"key": p.Key, "value": value, "exists": ok}, nil
	}
	return values, nil
}

func (a *App) prefsSet(c *core.Context, params json.RawMessage) (any, error) {
	var p struct {
		Key   string `json:"key"`
		Value string `json:"value"`
	}
	if err := c.Bind(params, &p); err != nil {
		return nil, core.Errorf("bad_request", "%v", err)
	}
	if err := c.Authorize(core.SecurityDecision{Category: "prefs", Operation: "set", Params: params}); err != nil {
		return nil, err
	}
	if err := a.prefs.Set(p.Key, p.Value); err != nil {
		if err == prefs.ErrInvalid {
			return nil, core.Errorf("bad_request", "invalid preference: %s", p.Key)
		}
		return nil, core.Errorf("internal", "unable to save preference")
	}
	return map[string]any{"ok": true}, nil
}

func (a *App) prefsRemove(c *core.Context, params json.RawMessage) (any, error) {
	var p struct {
		Key string `json:"key"`
	}
	if err := c.Bind(params, &p); err != nil {
		return nil, core.Errorf("bad_request", "%v", err)
	}
	if err := c.Authorize(core.SecurityDecision{Category: "prefs", Operation: "remove", Params: params}); err != nil {
		return nil, err
	}
	if err := a.prefs.Remove(p.Key); err != nil {
		return nil, core.Errorf("internal", "unable to save preferences")
	}
	return map[string]any{"ok": true}, nil
}

func (a *App) prefsLocation(_ *core.Context, _ json.RawMessage) (any, error) {
	location, err := a.prefs.Location()
	if err != nil {
		return nil, core.Errorf("internal", "unable to read preferences location")
	}
	return location, nil
}

func (a *App) prefsSetLocation(c *core.Context, params json.RawMessage) (any, error) {
	var p struct {
		Path string `json:"path"`
	}
	if err := c.Bind(params, &p); err != nil {
		return nil, core.Errorf("bad_request", "%v", err)
	}
	if err := c.Authorize(core.SecurityDecision{Category: "prefs", Operation: "setLocation", Path: p.Path}); err != nil {
		return nil, err
	}
	location, err := a.prefs.SetLocation(p.Path)
	if err != nil {
		return nil, core.Errorf("bad_request", "invalid or unwritable path")
	}
	return location, nil
}
