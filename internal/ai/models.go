package ai

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const aiModelsTimeout = 20 * time.Second

type aiModel struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description"`
}

type aiModelList struct {
	Models  []aiModel `json:"models"`
	Default string    `json:"default"`
	Source  string    `json:"source"`
}

var (
	codexConfigModel = regexp.MustCompile(`(?m)^\s*model\s*=\s*"([^"]+)"`)
	claudeModelID    = regexp.MustCompile(`^claude-([a-z]+)((?:-\d+)+)$`)
	claudeFamilies   = []string{"fable", "opus", "sonnet", "haiku"}
)

func parseCodexModels(data []byte, configured string) (aiModelList, error) {
	var catalog struct {
		Models []struct {
			Slug        string `json:"slug"`
			DisplayName string `json:"display_name"`
			Description string `json:"description"`
			Visibility  string `json:"visibility"`
			Priority    int    `json:"priority"`
		} `json:"models"`
	}
	if err := json.Unmarshal(data, &catalog); err != nil {
		return aiModelList{}, err
	}
	sort.SliceStable(catalog.Models, func(i, j int) bool { return catalog.Models[i].Priority < catalog.Models[j].Priority })
	list := aiModelList{Source: "codex debug models"}
	known := map[string]bool{}
	for _, m := range catalog.Models {
		if !aiModelPattern.MatchString(m.Slug) {
			continue
		}
		known[m.Slug] = true
		if m.Visibility == "list" {
			label := m.DisplayName
			if label == "" {
				label = m.Slug
			}
			list.Models = append(list.Models, aiModel{ID: m.Slug, Label: label, Description: m.Description})
		}
	}
	if configured != "" && aiModelPattern.MatchString(configured) {
		present := false
		for _, m := range list.Models {
			if m.ID == configured {
				present = true
			}
		}
		if !present {
			list.Models = append([]aiModel{{ID: configured, Label: configured, Description: "Configured in config.toml"}}, list.Models...)
		}
		list.Default = configured
	}
	if list.Default == "" && len(list.Models) > 0 {
		list.Default = list.Models[0].ID
	}
	if len(list.Models) == 0 {
		return list, errors.New("empty model catalog")
	}
	return list, nil
}

type claudeModelKey struct {
	family  int
	version []int
}

func claudeLabel(id string) (string, claudeModelKey, bool) {
	m := claudeModelID.FindStringSubmatch(id)
	if m == nil {
		return "", claudeModelKey{}, false
	}
	family := m[1]
	var parts []string
	var version []int
	for _, p := range strings.Split(strings.Trim(m[2], "-"), "-") {
		if len(p) >= 8 {
			continue
		}
		n, err := strconv.Atoi(p)
		if err != nil {
			return "", claudeModelKey{}, false
		}
		parts = append(parts, p)
		version = append(version, n)
	}
	rank := len(claudeFamilies)
	for i, f := range claudeFamilies {
		if f == family {
			rank = i
		}
	}
	name := strings.ToUpper(family[:1]) + family[1:]
	return name + " " + strings.Join(parts, "."), claudeModelKey{family: rank, version: version}, true
}

func compareVersions(a, b []int) int {
	for i := 0; i < len(a) || i < len(b); i++ {
		var x, y int
		if i < len(a) {
			x = a[i]
		}
		if i < len(b) {
			y = b[i]
		}
		if x != y {
			if x > y {
				return 1
			}
			return -1
		}
	}
	return 0
}

func parseClaudeModels(ids []string, descriptions map[string]string, configured string) (aiModelList, error) {
	type entry struct {
		model aiModel
		key   claudeModelKey
	}
	var entries []entry
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] || !aiModelPattern.MatchString(id) {
			continue
		}
		label, key, ok := claudeLabel(id)
		if !ok {
			continue
		}
		seen[id] = true
		entries = append(entries, entry{model: aiModel{ID: id, Label: label, Description: descriptions[id]}, key: key})
	}
	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].key.family != entries[j].key.family {
			return entries[i].key.family < entries[j].key.family
		}
		return compareVersions(entries[i].key.version, entries[j].key.version) > 0
	})
	list := aiModelList{Source: "Claude Code model data"}
	for _, e := range entries {
		list.Models = append(list.Models, e.model)
	}
	if len(list.Models) == 0 {
		return list, errors.New("no models found")
	}
	if seen[configured] {
		list.Default = configured
	} else if configured != "" {
		for _, m := range list.Models {
			if strings.HasPrefix(m.ID, "claude-"+configured+"-") {
				list.Default = m.ID
				break
			}
		}
	}
	if list.Default == "" {
		list.Default = list.Models[0].ID
	}
	return list, nil
}

func claudePaths() (settings, state string) {
	home, _ := os.UserHomeDir()
	if dir := os.Getenv("CLAUDE_CONFIG_DIR"); dir != "" {
		return filepath.Join(dir, "settings.json"), filepath.Join(dir, ".claude.json")
	}
	return filepath.Join(home, ".claude", "settings.json"), filepath.Join(home, ".claude.json")
}

func (s *aiStore) claudeModels() (aiModelList, error) {
	settingsPath, statePath := claudePaths()
	configured := ""
	if data, err := os.ReadFile(settingsPath); err == nil {
		var cfg struct {
			Model string `json:"model"`
		}
		if json.Unmarshal(data, &cfg) == nil {
			configured = strings.TrimSpace(cfg.Model)
		}
	}
	data, err := os.ReadFile(statePath)
	if err != nil {
		return aiModelList{}, err
	}
	var state struct {
		Costs   map[string]json.RawMessage `json:"additionalModelCostsCache"`
		Options []struct {
			Value       string `json:"value"`
			Description string `json:"description"`
		} `json:"additionalModelOptionsCache"`
	}
	if err := json.Unmarshal(data, &state); err != nil {
		return aiModelList{}, err
	}
	ids := make([]string, 0, len(state.Costs))
	for id := range state.Costs {
		ids = append(ids, id)
	}
	descriptions := map[string]string{}
	for _, opt := range state.Options {
		id := opt.Value
		if i := strings.Index(id, "["); i >= 0 {
			id = id[:i]
		}
		ids = append(ids, id)
		if i := strings.Index(opt.Description, "·"); i >= 0 {
			descriptions[id] = strings.TrimSpace(opt.Description[i+len("·"):])
		}
	}
	return parseClaudeModels(ids, descriptions, configured)
}

func (s *aiStore) codexModels() (aiModelList, error) {
	binary := s.findBinary("codex")
	if binary == "" {
		return aiModelList{}, errors.New("cli not found")
	}
	ctx, cancel := context.WithTimeout(context.Background(), aiModelsTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, "debug", "models")
	cmd.Env = s.environment(binary)
	out, err := cmd.Output()
	if err != nil {
		return aiModelList{}, err
	}
	configured := ""
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		if h, err := os.UserHomeDir(); err == nil {
			home = filepath.Join(h, ".codex")
		}
	}
	if data, err := os.ReadFile(filepath.Join(home, "config.toml")); err == nil {
		if m := codexConfigModel.FindSubmatch(data); m != nil {
			configured = string(m[1])
		}
	}
	return parseCodexModels(out, configured)
}

func (s *aiStore) models(provider string) (aiModelList, error) {
	switch provider {
	case "claude":
		return s.claudeModels()
	case "codex":
		return s.codexModels()
	}
	return aiModelList{}, errors.New("unknown provider")
}
