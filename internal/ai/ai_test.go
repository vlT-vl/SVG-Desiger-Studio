package ai

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestBuildAIArgs(t *testing.T) {
	got, err := buildAIArgs(aiStartParams{Provider: "claude", Edits: true, Model: "sonnet", SessionID: "abc-1"}, nil)
	want := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "--model", "sonnet", "--resume", "abc-1"}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("claude args: %v, %v", got, err)
	}
	got, _ = buildAIArgs(aiStartParams{Provider: "claude"}, nil)
	if got[7] != "plan" {
		t.Fatalf("read-only must use plan mode: %v", got)
	}
	got, err = buildAIArgs(aiStartParams{Provider: "codex", Edits: false}, nil)
	want = []string{"exec", "--json", "--skip-git-repo-check", "-c", `sandbox_mode="read-only"`, "-"}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("codex args: %v, %v", got, err)
	}
	got, _ = buildAIArgs(aiStartParams{Provider: "codex", Edits: true, SessionID: "thread-1"}, nil)
	want = []string{"exec", "resume", "--json", "--skip-git-repo-check", "-c", `sandbox_mode="workspace-write"`, "thread-1", "-"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("codex resume args: %v", got)
	}
}

func TestBuildAIArgsRejectsInjection(t *testing.T) {
	for _, p := range []aiStartParams{
		{Provider: "claude", Model: "--dangerously-skip-permissions x"},
		{Provider: "claude", Model: "a b"},
		{Provider: "codex", SessionID: "--sandbox"},
		{Provider: "codex", SessionID: "x y"},
		{Provider: "other"},
	} {
		if _, err := buildAIArgs(p, nil); err == nil {
			t.Fatalf("accepted %+v", p)
		}
	}
}

func TestParseAILines(t *testing.T) {
	run := &aiRun{}
	parseAILine(run, "claude", []byte(`{"type":"result","result":"hello","session_id":"s1","is_error":false}`))
	parseAILine(run, "claude", []byte(`not json`))
	if run.sessionID != "s1" || len(run.events) != 1 || run.events[0] != (aiEvent{Kind: "text", Text: "hello"}) {
		t.Fatalf("claude: %+v", run)
	}
	run = &aiRun{}
	for _, line := range []string{
		`{"type":"thread.started","thread_id":"t1"}`,
		`{"type":"item.completed","item":{"type":"command_execution","command":"ls"}}`,
		`{"type":"item.completed","item":{"type":"agent_message","text":"done"}}`,
		`{"type":"turn.failed","error":{"message":"boom"}}`,
	} {
		parseAILine(run, "codex", []byte(line))
	}
	if run.sessionID != "t1" || len(run.events) != 3 || run.events[2].Kind != "error" || run.events[1].Text != "done" {
		t.Fatalf("codex: %+v", run)
	}
}

func TestStartRejectsBadInput(t *testing.T) {
	s := newAIStore(t.TempDir())
	if _, err := s.start(aiStartParams{Provider: "claude", Prompt: " ", Cwd: t.TempDir()}); err == nil {
		t.Fatal("empty prompt accepted")
	}
	if _, err := s.start(aiStartParams{Provider: "claude", Prompt: "x", Cwd: "relative"}); err == nil {
		t.Fatal("relative cwd accepted")
	}
	if _, err := s.start(aiStartParams{Provider: "claude", Prompt: "x", Cwd: "/nonexistent-dir-xyz"}); err == nil {
		t.Fatal("missing cwd accepted")
	}
}

func TestValidSettings(t *testing.T) {
	if !ValidSettings(`{"provider":"codex","cwd":"/tmp/x","edits":true,"model":""}`) {
		t.Fatal("valid settings rejected")
	}
	if !ValidSettings(`{"provider":"claude","edits":false,"width":520,"models":{"claude":"claude-opus-5-5","codex":"gpt-6.2-sol"}}`) {
		t.Fatal("per-provider models and width rejected")
	}
	for _, bad := range []string{
		`{"provider":"claude","edits":true,"width":50}`,
		`{"provider":"claude","edits":true,"width":5000}`,
		`{"provider":"claude","edits":true,"models":{"other":"x"}}`,
		`{"provider":"claude","edits":true,"models":{"claude":"--bad x"}}`,
		`{"provider":"other","edits":true}`,
		`{"provider":"claude"}`,
		`{"provider":"claude","edits":true,"cwd":"relative"}`,
		`{"provider":"claude","edits":true,"model":"--x y"}`,
	} {
		if ValidSettings(bad) {
			t.Fatalf("accepted %s", bad)
		}
	}
}

func TestParseCodexModels(t *testing.T) {
	data := []byte(`{"models":[
		{"slug":"b-model","display_name":"B","description":"second","visibility":"list","priority":2},
		{"slug":"a-model","display_name":"A","description":"first","visibility":"list","priority":1},
		{"slug":"hidden","display_name":"H","visibility":"hide","priority":3},
		{"slug":"--bad","display_name":"X","visibility":"list","priority":4}]}`)
	list, err := parseCodexModels(data, "")
	if err != nil || len(list.Models) != 2 || list.Models[0].ID != "a-model" || list.Default != "a-model" {
		t.Fatalf("unexpected: %+v, %v", list, err)
	}
	list, _ = parseCodexModels(data, "hidden")
	if list.Default != "hidden" || list.Models[0].ID != "hidden" || len(list.Models) != 3 {
		t.Fatalf("configured hidden model must be listed and default: %+v", list)
	}
	if _, err := parseCodexModels([]byte(`{"models":[]}`), ""); err == nil {
		t.Fatal("empty catalog accepted")
	}
}

func TestParseClaudeModels(t *testing.T) {
	ids := []string{"claude-sonnet-5-5", "claude-opus-5-5", "claude-opus-4-8", "claude-haiku-4-5-20251001", "claude-fable-5-2", "claude-opus-5", "not-a-model", "claude-sonnet-5-5"}
	list, err := parseClaudeModels(ids, map[string]string{"claude-fable-5-2": "Most capable"}, "sonnet")
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, m := range list.Models {
		got = append(got, m.ID)
	}
	want := []string{"claude-fable-5-2", "claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-sonnet-5-5", "claude-haiku-4-5-20251001"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("order: %v", got)
	}
	if list.Default != "claude-sonnet-5-5" || list.Models[0].Label != "Fable 5.2" || list.Models[0].Description != "Most capable" || list.Models[5].Label != "Haiku 4.5" {
		t.Fatalf("labels/default: %+v", list)
	}
	list, _ = parseClaudeModels(ids, nil, "claude-opus-4-8")
	if list.Default != "claude-opus-4-8" {
		t.Fatalf("full id default: %s", list.Default)
	}
	if list, _ = parseClaudeModels(ids, nil, ""); list.Default != "claude-fable-5-2" {
		t.Fatalf("fallback default: %s", list.Default)
	}
}

func TestBuildAIArgsWithImages(t *testing.T) {
	got, _ := buildAIArgs(aiStartParams{Provider: "claude", Images: []aiImageInput{{Data: "x"}}}, nil)
	want := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "plan"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("claude inline-image args: %v", got)
	}
	got, _ = buildAIArgs(aiStartParams{Provider: "claude", Edits: true, SessionID: "s1", Model: "claude-opus-5-5", Images: []aiImageInput{{Data: "x"}}}, nil)
	want = []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "--model", "claude-opus-5-5", "--resume", "s1"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("claude inline-image resume args: %v", got)
	}
	got, _ = buildAIArgs(aiStartParams{Provider: "codex"}, []string{"/a.png", "/b.jpg"})
	want = []string{"exec", "-i", "/a.png", "-i", "/b.jpg", "--json", "--skip-git-repo-check", "-c", `sandbox_mode="read-only"`, "-"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("codex image args: %v", got)
	}
	got, _ = buildAIArgs(aiStartParams{Provider: "codex", SessionID: "t1"}, []string{"/a.png"})
	if got[0] != "exec" || got[1] != "resume" || got[2] != "-i" {
		t.Fatalf("codex resume image args: %v", got)
	}
}

func TestDecodeAndSaveImages(t *testing.T) {
	png := base64.StdEncoding.EncodeToString(append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 16)...))
	decoded, err := decodeImages([]aiImageInput{{Data: png}, {Data: png}})
	if err != nil || len(decoded) != 2 || decoded[0].mime != "image/png" {
		t.Fatalf("decode: %v %v", decoded, err)
	}
	dir, paths, err := saveImages(t.TempDir(), decoded)
	if err != nil || len(paths) != 2 || filepath.Ext(paths[0]) != ".png" {
		t.Fatalf("save: %v %v", paths, err)
	}
	if info, err := os.Stat(paths[1]); err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("image file mode: %v %v", info, err)
	}
	os.RemoveAll(dir)
	notImage := base64.StdEncoding.EncodeToString([]byte("#!/bin/sh\necho hi"))
	if _, err := decodeImages([]aiImageInput{{Data: notImage}}); err == nil {
		t.Fatal("non-image accepted")
	}
	if _, err := decodeImages([]aiImageInput{{Data: "%%%not base64"}}); err == nil {
		t.Fatal("invalid base64 accepted")
	}
	many := make([]aiImageInput, aiMaxImages+1)
	for i := range many {
		many[i] = aiImageInput{Data: png}
	}
	if _, err := decodeImages(many); err == nil {
		t.Fatal("too many images accepted")
	}
	if dir, paths, err := saveImages(t.TempDir(), nil); dir != "" || paths != nil || err != nil {
		t.Fatal("no images must be a no-op")
	}
}

func TestClaudeImageInput(t *testing.T) {
	line, err := claudeImageInput("hello", []decodedImage{{ext: ".png", mime: "image/png", bytes: []byte("abc")}})
	if err != nil || line[len(line)-1] != '\n' {
		t.Fatalf("line: %q %v", line, err)
	}
	var msg struct {
		Type    string `json:"type"`
		Message struct {
			Role    string `json:"role"`
			Content []struct {
				Type   string `json:"type"`
				Text   string `json:"text"`
				Source struct {
					Type      string `json:"type"`
					MediaType string `json:"media_type"`
					Data      string `json:"data"`
				} `json:"source"`
			} `json:"content"`
		} `json:"message"`
	}
	if err := json.Unmarshal(line, &msg); err != nil {
		t.Fatal(err)
	}
	c := msg.Message.Content
	if msg.Type != "user" || msg.Message.Role != "user" || len(c) != 2 || c[0].Type != "image" || c[0].Source.MediaType != "image/png" || c[0].Source.Data != base64.StdEncoding.EncodeToString([]byte("abc")) || c[1].Type != "text" || c[1].Text != "hello" {
		t.Fatalf("unexpected message: %+v", msg)
	}
}

func TestStartAcceptsImageOnlyPrompt(t *testing.T) {
	s := newAIStore(t.TempDir())
	s.imageRoot = t.TempDir()
	_, err := s.start(aiStartParams{Provider: "claude", Prompt: " ", Cwd: t.TempDir(), Images: []aiImageInput{{Data: "%%%"}}})
	if err == nil || err.Error() == "invalid prompt" {
		t.Fatalf("image-only prompt must pass prompt validation, got %v", err)
	}
}

func TestSweepStaleImages(t *testing.T) {
	root := t.TempDir()
	old := filepath.Join(root, "ai-images-old")
	fresh := filepath.Join(root, "ai-images-fresh")
	other := filepath.Join(root, "keep-me")
	for _, d := range []string{old, fresh, other} {
		if err := os.MkdirAll(d, 0700); err != nil {
			t.Fatal(err)
		}
	}
	past := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(old, past, past); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(other, past, past); err != nil {
		t.Fatal(err)
	}
	sweepStaleImages(root)
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("stale image dir not removed")
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Fatal("fresh image dir removed")
	}
	if _, err := os.Stat(other); err != nil {
		t.Fatal("unrelated dir removed")
	}
}
