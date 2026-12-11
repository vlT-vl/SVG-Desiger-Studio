package main

import (
	"encoding/json"

	nexpkg "nex/nex"
)

func svgDesignerPreferences() map[string]nexpkg.PreferenceValidator {
	return map[string]nexpkg.PreferenceValidator{
		"svg-designer-ui": validUISettings,
	}
}

func validUISettings(value string) bool {
	var ui struct {
		ShowOptimize    *bool    `json:"showOptimize"`
		ShowPrettify    *bool    `json:"showPrettify"`
		ShowColorPicker *bool    `json:"showColorPicker"`
		ShowLibrary     *bool    `json:"showLibrary"`
		SplitPct        *float64 `json:"splitPct"`
		VisibleTabs     []string `json:"visibleTabs"`
	}
	if json.Unmarshal([]byte(value), &ui) != nil {
		return false
	}
	if ui.ShowOptimize == nil || ui.ShowPrettify == nil || ui.ShowColorPicker == nil || len(ui.VisibleTabs) == 0 {
		return false
	}
	if ui.SplitPct != nil && (*ui.SplitPct < 18 || *ui.SplitPct > 82) {
		return false
	}
	allowed := map[string]bool{"preview": true, "react": true, "reactnative": true, "png": true, "datauri": true}
	seen := map[string]bool{}
	for _, tab := range ui.VisibleTabs {
		if !allowed[tab] || seen[tab] {
			return false
		}
		seen[tab] = true
	}
	return true
}
