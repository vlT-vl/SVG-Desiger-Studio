package ai

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testChats(t *testing.T) *chatStore {
	t.Helper()
	return &chatStore{path: filepath.Join(t.TempDir(), "sub", chatFileName)}
}

func user(text string) chatMessage { return chatMessage{Role: "user", Text: text} }

func saveID(t *testing.T, s *chatStore, provider, cwd, id string, msgs []chatMessage, session string) string {
	t.Helper()
	rec, err := s.save(provider, cwd, id, msgs, session)
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	return rec.ID
}

func TestChatsPersistAcrossStoreInstances(t *testing.T) {
	s := testChats(t)
	msgs := []chatMessage{{Role: "user", Text: "make it red", Images: []string{"data:image/jpeg;base64,AAAA"}}, {Role: "assistant", Text: "done"}}
	id := saveID(t, s, "claude", "/work/a", "", msgs, "sess-1")
	if id == "" {
		t.Fatal("no id")
	}
	again := &chatStore{path: s.path}
	rec, err := again.load("claude", "/work/a")
	if err != nil || rec.ID != id || len(rec.Messages) != 2 || rec.SessionID != "sess-1" || rec.Messages[0].Images[0] != "data:image/jpeg;base64,AAAA" || rec.Title != "make it red" {
		t.Fatalf("reload after restart: %+v, %v", rec, err)
	}
	if other, _ := again.load("claude", "/work/b"); len(other.Messages) != 0 || other.ID != "" {
		t.Fatalf("chats must be separate per working directory: %+v", other)
	}
	if codex, _ := again.load("codex", "/work/a"); len(codex.Messages) != 0 {
		t.Fatalf("chats must be separate per provider: %+v", codex)
	}
}

func TestChatsSaveUpdatesTheSameChat(t *testing.T) {
	s := testChats(t)
	id := saveID(t, s, "codex", "/w", "", []chatMessage{user("first")}, "")
	id2 := saveID(t, s, "codex", "/w", id, []chatMessage{user("first"), {Role: "assistant", Text: "ok"}}, "t-1")
	if id2 != id {
		t.Fatalf("update must keep the id: %q vs %q", id2, id)
	}
	list, _ := s.list("codex")
	if len(list) != 1 || list[0].Messages != 2 || list[0].Title != "first" || list[0].Custom {
		t.Fatalf("list: %+v", list)
	}
}

func TestRenameChat(t *testing.T) {
	s := testChats(t)
	id := saveID(t, s, "claude", "/w", "", []chatMessage{user("a very long first message about the logo")}, "s1")
	rec, err := s.rename(id, "  Logo   redesign \n ")
	if err != nil || rec.Name != "Logo redesign" {
		t.Fatalf("rename: %+v %v", rec, err)
	}
	list, _ := s.list("claude")
	if list[0].Title != "Logo redesign" || !list[0].Custom {
		t.Fatalf("the list must show the custom name: %+v", list)
	}
	again := saveID(t, s, "claude", "/w", id, []chatMessage{user("a very long first message about the logo"), {Role: "assistant", Text: "ok"}}, "s1")
	if again != id {
		t.Fatal("id changed")
	}
	if loaded, _ := s.load("claude", "/w"); loaded.Name != "Logo redesign" || len(loaded.Messages) != 2 {
		t.Fatalf("continuing the chat must keep its name: %+v", loaded)
	}
	cleared, err := s.rename(id, "   ")
	if err != nil || cleared.Name != "" {
		t.Fatalf("clearing: %+v %v", cleared, err)
	}
	if list, _ = s.list("claude"); list[0].Custom || !strings.HasPrefix(list[0].Title, "a very long first message") {
		t.Fatalf("an empty name falls back to the automatic title: %+v", list)
	}
}

func TestRenameSanitizesAndValidates(t *testing.T) {
	s := testChats(t)
	id := saveID(t, s, "codex", "", "", []chatMessage{user("x")}, "")
	rec, err := s.rename(id, "bad\x00\x07name\ttab")
	if err != nil || rec.Name != "bad name tab" {
		t.Fatalf("control characters must become spaces: %q %v", rec.Name, err)
	}
	long := strings.Repeat("è", chatNameLen+40)
	rec, _ = s.rename(id, long)
	if len([]rune(rec.Name)) != chatNameLen {
		t.Fatalf("name length in characters: %d", len([]rune(rec.Name)))
	}
	if _, err := s.rename("../x", "n"); err == nil {
		t.Fatal("invalid id accepted")
	}
	if _, err := s.rename("0123456789abcdef", "n"); err == nil {
		t.Fatal("unknown chat accepted")
	}
}

func TestNewChatKeepsHistoryAndOpenRestoresIt(t *testing.T) {
	s := testChats(t)
	first := saveID(t, s, "claude", "/w", "", []chatMessage{user("old chat")}, "s-old")
	if err := s.startNew("claude", "/w"); err != nil {
		t.Fatal(err)
	}
	if rec, _ := s.load("claude", "/w"); len(rec.Messages) != 0 || rec.ID != "" {
		t.Fatalf("after new chat the active chat is empty: %+v", rec)
	}
	second := saveID(t, s, "claude", "/w", "", []chatMessage{user("new chat")}, "s-new")
	if second == first {
		t.Fatal("a new chat must get a new id")
	}
	list, _ := s.list("claude")
	if len(list) != 2 || list[0].ID != second || list[1].ID != first {
		t.Fatalf("history newest first: %+v", list)
	}
	rec, err := s.open("claude", first)
	if err != nil || rec.SessionID != "s-old" || rec.Messages[0].Text != "old chat" {
		t.Fatalf("open: %+v %v", rec, err)
	}
	if active, _ := s.load("claude", "/w"); active.ID != first {
		t.Fatalf("opened chat becomes the active one: %+v", active)
	}
	if _, err := s.open("codex", first); err == nil {
		t.Fatal("a chat must not open under another provider")
	}
}

func TestChatsDeleteAndEmptySave(t *testing.T) {
	s := testChats(t)
	id := saveID(t, s, "claude", "/w", "", []chatMessage{user("x")}, "")
	if err := s.remove(id); err != nil {
		t.Fatal(err)
	}
	if rec, _ := s.load("claude", "/w"); rec.ID != "" {
		t.Fatalf("deleted chat still active: %+v", rec)
	}
	if err := s.remove("not-an-id"); err == nil {
		t.Fatal("invalid id accepted")
	}
	if rec, err := s.save("claude", "/w", "", nil, ""); err != nil || rec.ID != "" {
		t.Fatalf("empty chat without id is a no-op: %q %v", rec.ID, err)
	}
	id = saveID(t, s, "claude", "/w", "", []chatMessage{user("y")}, "")
	if _, err := s.save("claude", "/w", id, nil, ""); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.list("claude"); len(list) != 0 {
		t.Fatalf("emptied chat must disappear: %+v", list)
	}
}

func TestChatsSanitizeAndLimits(t *testing.T) {
	s := testChats(t)
	long := strings.Repeat("x", chatMaxTextLen+10)
	msgs := []chatMessage{
		{Role: "hacker", Text: "dropped"},
		{Role: "assistant", Text: long, Images: []string{"http://evil/x.png", "data:image/png;base64," + strings.Repeat("A", chatMaxImageLen)}},
	}
	saveID(t, s, "codex", "", "", msgs, "")
	rec, _ := s.load("codex", "")
	if len(rec.Messages) != 1 || len(rec.Messages[0].Text) != chatMaxTextLen || len(rec.Messages[0].Images) != 0 {
		t.Fatalf("sanitize: %d msgs", len(rec.Messages))
	}
	many := make([]chatMessage, chatMaxMessages+50)
	for i := range many {
		many[i] = user("m")
	}
	many[len(many)-1].Text = "last"
	saveID(t, s, "claude", "", "", many, "")
	rec, _ = s.load("claude", "")
	if len(rec.Messages) != chatMaxMessages || rec.Messages[len(rec.Messages)-1].Text != "last" {
		t.Fatalf("message cap keeps the newest: %d", len(rec.Messages))
	}
	for _, bad := range []func() error{
		func() error { _, err := s.save("other", "", "", many, ""); return err },
		func() error { _, err := s.save("claude", "relative/dir", "", many, ""); return err },
		func() error { _, err := s.save("claude", "", "", many, "--bad"); return err },
		func() error { _, err := s.save("claude", "", "../x", many, ""); return err },
	} {
		if bad() == nil {
			t.Fatal("invalid input accepted")
		}
	}
}

func TestChatsPruneKeepsActiveAndNewest(t *testing.T) {
	s := testChats(t)
	var firstID string
	for i := 0; i < chatMaxChats+10; i++ {
		cwd := "/w/" + strings.Repeat("d", i%30+1)
		id := saveID(t, s, "claude", cwd, "", []chatMessage{user("x")}, "")
		if i == 0 {
			firstID = id
		}
		if err := s.startNew("claude", cwd); err != nil {
			t.Fatal(err)
		}
	}
	file := s.readLocked()
	if len(file.Chats) > chatMaxChats {
		t.Fatalf("history cap: %d", len(file.Chats))
	}
	if _, ok := file.Chats[firstID]; ok {
		t.Fatal("oldest chat must have been pruned first")
	}
}

func TestChatsMigrateVersionOneFile(t *testing.T) {
	s := testChats(t)
	old := map[string]any{
		"version": 1,
		"chats": map[string]any{
			"claude\n/work/a": map[string]any{"messages": []chatMessage{user("legacy question")}, "sessionId": "s-legacy", "updated": 1700000000},
			"codex\n":         map[string]any{"messages": []chatMessage{}, "sessionId": "", "updated": 1},
		},
	}
	data, _ := json.Marshal(old)
	if err := os.MkdirAll(filepath.Dir(s.path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(s.path, data, 0600); err != nil {
		t.Fatal(err)
	}
	rec, err := s.load("claude", "/work/a")
	if err != nil || rec.ID == "" || rec.SessionID != "s-legacy" || rec.Title != "legacy question" || len(rec.Messages) != 1 {
		t.Fatalf("migrated chat: %+v %v", rec, err)
	}
	if list, _ := s.list("codex"); len(list) != 0 {
		t.Fatalf("empty legacy chats are dropped: %+v", list)
	}
	saveID(t, s, "claude", "/work/a", rec.ID, []chatMessage{user("legacy question"), user("more")}, "s-legacy")
	if again, _ := (&chatStore{path: s.path}).load("claude", "/work/a"); again.ID != rec.ID || len(again.Messages) != 2 {
		t.Fatalf("after migration the file is v2 and stable: %+v", again)
	}
}

func TestChatsWithoutNameFieldStillLoad(t *testing.T) {
	s := testChats(t)
	if err := os.MkdirAll(filepath.Dir(s.path), 0700); err != nil {
		t.Fatal(err)
	}
	v2 := `{"version":2,"chats":{"0123456789abcdef":{"id":"0123456789abcdef","provider":"claude","cwd":"/w","title":"hello","messages":[{"role":"user","text":"hello"}],"sessionId":"","created":1,"updated":2}},"active":{"claude\n/w":"0123456789abcdef"}}`
	if err := os.WriteFile(s.path, []byte(v2), 0600); err != nil {
		t.Fatal(err)
	}
	rec, err := s.load("claude", "/w")
	if err != nil || rec.ID != "0123456789abcdef" || rec.Name != "" {
		t.Fatalf("a v2 file written before names existed must load: %+v %v", rec, err)
	}
	if _, err := s.rename(rec.ID, "Named"); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.list("claude"); list[0].Title != "Named" {
		t.Fatalf("%+v", list)
	}
}

func TestChatsCorruptFileIsIgnored(t *testing.T) {
	s := testChats(t)
	saveID(t, s, "claude", "", "", []chatMessage{user("hi")}, "")
	if err := os.WriteFile(s.path, []byte("{not json"), 0600); err != nil {
		t.Fatal(err)
	}
	rec, err := s.load("claude", "")
	if err != nil || len(rec.Messages) != 0 {
		t.Fatalf("corrupt file must read as empty: %+v, %v", rec, err)
	}
	saveID(t, s, "claude", "", "", []chatMessage{user("again")}, "")
}
