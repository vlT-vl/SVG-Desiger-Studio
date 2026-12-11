package prefs

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func validUI(value string) bool {
	var ui struct {
		ShowSidebar *bool    `json:"showSidebar"`
		SplitPct    *float64 `json:"splitPct"`
	}
	if json.Unmarshal([]byte(value), &ui) != nil || ui.ShowSidebar == nil {
		return false
	}
	return ui.SplitPct == nil || *ui.SplitPct >= 18 && *ui.SplitPct <= 82
}

func testStore(t *testing.T) *Store {
	t.Helper()
	return New(filepath.Join(t.TempDir(), "Demo App"), "", map[string]Validator{
		"nex-theme": ValidTheme,
		"demo-ui":   validUI,
		"demo-path": func(v string) bool { return strings.HasPrefix(v, "/") },
	})
}

const uiValue = `{"showSidebar":false,"splitPct":41.5}`

func TestSettingsSurviveARestart(t *testing.T) {
	s := testStore(t)
	for key, value := range map[string]string{"nex-theme": "dark", "demo-ui": uiValue} {
		if err := s.Set(key, value); err != nil {
			t.Fatalf("set %s: %v", key, err)
		}
	}
	restarted := New(s.defaultDir, "", s.validators)
	got, err := restarted.All()
	if err != nil || got["nex-theme"] != "dark" || got["demo-ui"] != uiValue {
		t.Fatalf("settings lost after restart: %v %v", got, err)
	}
	if v, ok, _ := restarted.Get("demo-ui"); !ok || v != uiValue {
		t.Fatalf("Get returned %q %v", v, ok)
	}
}

func TestOneInvalidEntryDoesNotWipeTheOthers(t *testing.T) {
	s := testStore(t)
	if err := os.MkdirAll(s.defaultDir, 0o700); err != nil {
		t.Fatal(err)
	}
	stale := `{"nex-theme":"dark","demo-ui":"{\"oldField\":true}","unknown-key":"x","demo-path":"/a/b"}`
	if err := os.WriteFile(s.path, []byte(stale), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := s.All()
	if err != nil || got["nex-theme"] != "dark" || got["demo-path"] != "/a/b" {
		t.Fatalf("valid entries must survive: %v %v", got, err)
	}
	if _, ok := got["demo-ui"]; ok {
		t.Fatal("the invalid entry should be dropped")
	}
	if err := s.Set("nex-theme", "light"); err != nil {
		t.Fatal(err)
	}
	after, _ := s.All()
	if after["demo-path"] != "/a/b" || after["nex-theme"] != "light" {
		t.Fatalf("saving one setting must not erase the rest: %v", after)
	}
}

func TestCorruptFileReadsAsEmptyAndRecovers(t *testing.T) {
	s := testStore(t)
	if err := os.MkdirAll(s.defaultDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(s.path, []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := s.All(); err != nil || len(got) != 0 {
		t.Fatalf("corrupt file: %v %v", got, err)
	}
	if err := s.Set("nex-theme", "dark"); err != nil {
		t.Fatalf("saving over a corrupt file: %v", err)
	}
	if got, _ := s.All(); got["nex-theme"] != "dark" {
		t.Fatalf("not recovered: %v", got)
	}
}

func TestRejectsInvalidValuesAndUnknownKeys(t *testing.T) {
	s := testStore(t)
	for key, value := range map[string]string{
		"nex-theme": "purple",
		"unknown":   "x",
		"demo-ui":   `{"showSidebar":true,"splitPct":5}`,
		"demo-path": "/" + strings.Repeat("a", MaxValueLength),
	} {
		if err := s.Set(key, value); err != ErrInvalid {
			t.Fatalf("%s accepted: %v", key, err)
		}
	}
	if err := s.Set("demo-path", "/"+strings.Repeat("a", 1500)); err != nil {
		t.Fatalf("a long but realistic value must be accepted: %v", err)
	}
}

func TestRemove(t *testing.T) {
	s := testStore(t)
	_ = s.Set("nex-theme", "dark")
	_ = s.Set("demo-path", "/x")
	if err := s.Remove("nex-theme"); err != nil {
		t.Fatal(err)
	}
	got, _ := s.All()
	if _, ok := got["nex-theme"]; ok || got["demo-path"] != "/x" {
		t.Fatalf("remove touched the wrong keys: %v", got)
	}
}

func TestRelocateAndRestore(t *testing.T) {
	s := testStore(t)
	_ = s.Set("nex-theme", "dark")
	target := filepath.Join(t.TempDir(), "elsewhere", "prefs.json")
	loc, err := s.SetLocation(target)
	if err != nil || loc.Path != target || loc.IsDefault {
		t.Fatalf("relocate: %v %v", loc, err)
	}
	restarted := New(s.defaultDir, "", s.validators)
	if l, _ := restarted.Location(); l.Path != target {
		t.Fatalf("pointer not honoured after restart: %v", l)
	}
	if got, _ := restarted.All(); got["nex-theme"] != "dark" {
		t.Fatalf("values not carried to the new location: %v", got)
	}
	if _, err := s.SetLocation("relative/prefs.json"); err == nil {
		t.Fatal("a relative path must be refused")
	}
	if loc, err := s.SetLocation(""); err != nil || !loc.IsDefault {
		t.Fatalf("restore default: %v %v", loc, err)
	}
}

func TestEnvOverride(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Demo App")
	override := filepath.Join(t.TempDir(), "override.json")
	t.Setenv("DEMO_PREFS_FILE", override)
	s := New(dir, "DEMO_PREFS_FILE", map[string]Validator{"nex-theme": ValidTheme})
	if loc, _ := s.Location(); loc.Path != override {
		t.Fatalf("env override ignored: %v", loc)
	}
}

func TestMissingDataDir(t *testing.T) {
	s := New("", "", nil)
	if _, err := s.All(); err == nil {
		t.Fatal("a store without data folder must report an error")
	}
}
