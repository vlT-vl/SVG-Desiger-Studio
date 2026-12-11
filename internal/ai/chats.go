package ai

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"nex/internal/appdata"
	"nex/internal/core"
)

const (
	chatFileName      = "ai-chats.json"
	chatMaxMessages   = 500
	chatMaxTextLen    = 200 * 1024
	chatMaxImages     = 4
	chatMaxImageLen   = 60 * 1024
	chatMaxChats      = 200
	chatMaxFileBytes  = 32 * 1024 * 1024
	chatTitleLen      = 80
	chatNameLen       = 80
	chatCurrentFormat = 2
)

var chatIDPattern = regexp.MustCompile(`^[a-f0-9]{16}$`)

type chatMessage struct {
	Role   string   `json:"role"`
	Text   string   `json:"text"`
	Images []string `json:"images,omitempty"`
}

type chatRecord struct {
	ID        string        `json:"id"`
	Provider  string        `json:"provider"`
	Cwd       string        `json:"cwd"`
	Title     string        `json:"title"`
	Name      string        `json:"name"`
	Messages  []chatMessage `json:"messages"`
	SessionID string        `json:"sessionId"`
	Created   int64         `json:"created"`
	Updated   int64         `json:"updated"`
}

type chatSummary struct {
	ID       string `json:"id"`
	Cwd      string `json:"cwd"`
	Title    string `json:"title"`
	Custom   bool   `json:"custom"`
	Updated  int64  `json:"updated"`
	Messages int    `json:"messages"`
}

type chatFile struct {
	Version int                   `json:"version"`
	Chats   map[string]chatRecord `json:"chats"`
	Active  map[string]string     `json:"active"`
}

type chatStore struct {
	mu   sync.Mutex
	path string
	err  error
}

func newChatStore(dir string) *chatStore {
	if dir == "" {
		return &chatStore{err: errors.New("application data folder unavailable")}
	}
	return &chatStore{path: filepath.Join(dir, chatFileName)}
}

func chatKey(provider, cwd string) (string, string, error) {
	if provider != "claude" && provider != "codex" {
		return "", "", errors.New("unknown provider")
	}
	if cwd != "" {
		clean, ok := appdata.CleanAbsolutePath(cwd)
		if !ok {
			return "", "", errors.New("invalid working directory")
		}
		cwd = clean
	}
	return provider + "\n" + cwd, cwd, nil
}

func newChatID() string {
	raw := make([]byte, 8)
	if _, err := rand.Read(raw); err != nil {
		return hex.EncodeToString([]byte(time.Now().Format("150405.000000")))[:16]
	}
	return hex.EncodeToString(raw)
}

func emptyChatFile() chatFile {
	return chatFile{Version: chatCurrentFormat, Chats: map[string]chatRecord{}, Active: map[string]string{}}
}

func (s *chatStore) readLocked() chatFile {
	data, err := appdata.ReadFileCapped(s.path, chatMaxFileBytes)
	if err != nil {
		return emptyChatFile()
	}
	var raw struct {
		Version int                        `json:"version"`
		Chats   map[string]json.RawMessage `json:"chats"`
		Active  map[string]string          `json:"active"`
	}
	if json.Unmarshal(data, &raw) != nil || raw.Chats == nil {
		return emptyChatFile()
	}
	file := emptyChatFile()
	if raw.Version >= 2 {
		for id, entry := range raw.Chats {
			var rec chatRecord
			if json.Unmarshal(entry, &rec) == nil && chatIDPattern.MatchString(id) && rec.ID == id {
				file.Chats[id] = rec
			}
		}
		for key, id := range raw.Active {
			if _, ok := file.Chats[id]; ok {
				file.Active[key] = id
			}
		}
		return file
	}
	for key, entry := range raw.Chats {
		parts := strings.SplitN(key, "\n", 2)
		if len(parts) != 2 {
			continue
		}
		var old struct {
			Messages  []chatMessage `json:"messages"`
			SessionID string        `json:"sessionId"`
			Updated   int64         `json:"updated"`
		}
		if json.Unmarshal(entry, &old) != nil || len(old.Messages) == 0 {
			continue
		}
		digest := sha256.Sum256([]byte(key))
		id := hex.EncodeToString(digest[:8])
		file.Chats[id] = chatRecord{
			ID: id, Provider: parts[0], Cwd: parts[1], Title: chatTitle(old.Messages),
			Messages: old.Messages, SessionID: old.SessionID, Created: old.Updated * 1000, Updated: old.Updated * 1000,
		}
		file.Active[key] = id
	}
	return file
}

func validRole(role string) bool {
	switch role {
	case "user", "assistant", "activity", "error":
		return true
	}
	return false
}

func sanitizeMessages(in []chatMessage) []chatMessage {
	if len(in) > chatMaxMessages {
		in = in[len(in)-chatMaxMessages:]
	}
	out := make([]chatMessage, 0, len(in))
	for _, m := range in {
		if !validRole(m.Role) {
			continue
		}
		if len(m.Text) > chatMaxTextLen {
			m.Text = m.Text[:chatMaxTextLen]
		}
		var images []string
		for _, img := range m.Images {
			if len(images) >= chatMaxImages {
				break
			}
			if strings.HasPrefix(img, "data:image/") && len(img) <= chatMaxImageLen {
				images = append(images, img)
			}
		}
		m.Images = images
		out = append(out, m)
	}
	return out
}

func cleanChatName(name string) string {
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, name)
	name = strings.Join(strings.Fields(name), " ")
	if runes := []rune(name); len(runes) > chatNameLen {
		name = string(runes[:chatNameLen])
	}
	return name
}

func effectiveTitle(rec chatRecord) string {
	if rec.Name != "" {
		return rec.Name
	}
	return rec.Title
}

func chatTitle(messages []chatMessage) string {
	for _, m := range messages {
		if m.Role != "user" {
			continue
		}
		text := strings.Join(strings.Fields(m.Text), " ")
		if text == "" {
			if len(m.Images) > 0 {
				return "Screenshot"
			}
			continue
		}
		runes := []rune(text)
		if len(runes) > chatTitleLen {
			return string(runes[:chatTitleLen]) + "…"
		}
		return text
	}
	return "New chat"
}

func (s *chatStore) writeLocked(file chatFile) error {
	if len(file.Chats) > chatMaxChats {
		active := map[string]bool{}
		for _, id := range file.Active {
			active[id] = true
		}
		type aged struct {
			id      string
			updated int64
		}
		var all []aged
		for id, r := range file.Chats {
			if !active[id] {
				all = append(all, aged{id, r.Updated})
			}
		}
		sort.Slice(all, func(i, j int) bool { return all[i].updated > all[j].updated })
		keep := chatMaxChats - len(active)
		if keep < 0 {
			keep = 0
		}
		for i := keep; i < len(all); i++ {
			delete(file.Chats, all[i].id)
		}
	}
	data, err := json.Marshal(file)
	if err != nil {
		return err
	}
	if len(data) > chatMaxFileBytes {
		return errors.New("chat history too large")
	}
	return appdata.AtomicWrite(s.path, data, true)
}

func (s *chatStore) load(provider, cwd string) (chatRecord, error) {
	key, _, err := chatKey(provider, cwd)
	if err != nil {
		return chatRecord{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return chatRecord{}, s.err
	}
	file := s.readLocked()
	rec, ok := file.Chats[file.Active[key]]
	if !ok {
		return chatRecord{Messages: []chatMessage{}}, nil
	}
	return rec, nil
}

func (s *chatStore) save(provider, cwd, id string, messages []chatMessage, sessionID string) (chatRecord, error) {
	key, cleanCwd, err := chatKey(provider, cwd)
	if err != nil {
		return chatRecord{}, err
	}
	if sessionID != "" && !aiSessionPattern.MatchString(sessionID) {
		return chatRecord{}, errors.New("invalid session")
	}
	if id != "" && !chatIDPattern.MatchString(id) {
		return chatRecord{}, errors.New("invalid chat id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return chatRecord{}, s.err
	}
	file := s.readLocked()
	messages = sanitizeMessages(messages)
	now := time.Now().UnixMilli()
	for _, other := range file.Chats {
		if other.Updated >= now {
			now = other.Updated + 1
		}
	}
	existing, found := file.Chats[id]
	if id != "" && (!found || existing.Provider != provider || existing.Cwd != cleanCwd) {
		id = ""
		found = false
	}
	if len(messages) == 0 && sessionID == "" {
		if found {
			delete(file.Chats, id)
			delete(file.Active, key)
			return chatRecord{}, s.writeLocked(file)
		}
		return chatRecord{}, nil
	}
	rec := chatRecord{ID: id, Provider: provider, Cwd: cleanCwd, Messages: messages, SessionID: sessionID, Created: now, Updated: now}
	if found {
		rec.Created = existing.Created
		rec.Name = existing.Name
	} else {
		rec.ID = newChatID()
	}
	rec.Title = chatTitle(messages)
	file.Chats[rec.ID] = rec
	file.Active[key] = rec.ID
	return rec, s.writeLocked(file)
}

func (s *chatStore) startNew(provider, cwd string) error {
	key, _, err := chatKey(provider, cwd)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	file := s.readLocked()
	if _, ok := file.Active[key]; !ok {
		return nil
	}
	delete(file.Active, key)
	return s.writeLocked(file)
}

func (s *chatStore) list(provider string) ([]chatSummary, error) {
	if provider != "claude" && provider != "codex" {
		return nil, errors.New("unknown provider")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return nil, s.err
	}
	out := []chatSummary{}
	for _, rec := range s.readLocked().Chats {
		if rec.Provider == provider && len(rec.Messages) > 0 {
			out = append(out, chatSummary{ID: rec.ID, Cwd: rec.Cwd, Title: effectiveTitle(rec), Custom: rec.Name != "", Updated: rec.Updated, Messages: len(rec.Messages)})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Updated > out[j].Updated })
	return out, nil
}

func (s *chatStore) open(provider, id string) (chatRecord, error) {
	if !chatIDPattern.MatchString(id) {
		return chatRecord{}, errors.New("invalid chat id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return chatRecord{}, s.err
	}
	file := s.readLocked()
	rec, ok := file.Chats[id]
	if !ok || rec.Provider != provider {
		return chatRecord{}, errors.New("chat not found")
	}
	file.Active[provider+"\n"+rec.Cwd] = id
	return rec, s.writeLocked(file)
}

func (s *chatStore) rename(id, name string) (chatRecord, error) {
	if !chatIDPattern.MatchString(id) {
		return chatRecord{}, errors.New("invalid chat id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return chatRecord{}, s.err
	}
	file := s.readLocked()
	rec, ok := file.Chats[id]
	if !ok {
		return chatRecord{}, errors.New("chat not found")
	}
	rec.Name = cleanChatName(name)
	file.Chats[id] = rec
	return rec, s.writeLocked(file)
}

func (s *chatStore) remove(id string) error {
	if !chatIDPattern.MatchString(id) {
		return errors.New("invalid chat id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	file := s.readLocked()
	if _, ok := file.Chats[id]; !ok {
		return nil
	}
	delete(file.Chats, id)
	for key, active := range file.Active {
		if active == id {
			delete(file.Active, key)
		}
	}
	return s.writeLocked(file)
}

func registerChatHandlers(a core.Registrar, dir string) {
	store := newChatStore(dir)
	type base struct {
		Provider string `json:"provider"`
		Cwd      string `json:"cwd"`
	}
	fail := func(msg string) error { return core.Errorf("bad_request", "%s", msg) }
	a.Register("sys.ai.chatLoad", func(c *core.Context, params json.RawMessage) (any, error) {
		var p base
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		rec, err := store.load(p.Provider, p.Cwd)
		if err != nil {
			return nil, fail("unable to load the chat")
		}
		return rec, nil
	})
	a.Register("sys.ai.chatSave", func(c *core.Context, params json.RawMessage) (any, error) {
		var p struct {
			base
			ID        string        `json:"id"`
			Messages  []chatMessage `json:"messages"`
			SessionID string        `json:"sessionId"`
		}
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		rec, err := store.save(p.Provider, p.Cwd, p.ID, p.Messages, p.SessionID)
		if err != nil {
			return nil, fail("unable to save the chat")
		}
		return map[string]any{"id": rec.ID, "title": effectiveTitle(rec), "custom": rec.Name != ""}, nil
	})
	a.Register("sys.ai.chatNew", func(c *core.Context, params json.RawMessage) (any, error) {
		var p base
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		if err := store.startNew(p.Provider, p.Cwd); err != nil {
			return nil, fail("unable to start a new chat")
		}
		return map[string]any{"ok": true}, nil
	})
	a.Register("sys.ai.chatList", func(c *core.Context, params json.RawMessage) (any, error) {
		var p base
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		list, err := store.list(p.Provider)
		if err != nil {
			return nil, fail("unable to list the chats")
		}
		return list, nil
	})
	a.Register("sys.ai.chatOpen", func(c *core.Context, params json.RawMessage) (any, error) {
		var p struct {
			Provider string `json:"provider"`
			ID       string `json:"id"`
		}
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		rec, err := store.open(p.Provider, p.ID)
		if err != nil {
			return nil, fail("unable to open the chat")
		}
		return rec, nil
	})
	a.Register("sys.ai.chatRename", func(c *core.Context, params json.RawMessage) (any, error) {
		var p struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		}
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		rec, err := store.rename(p.ID, p.Name)
		if err != nil {
			return nil, fail("unable to rename the chat")
		}
		return map[string]any{"id": rec.ID, "title": effectiveTitle(rec), "custom": rec.Name != ""}, nil
	})
	a.Register("sys.ai.chatDelete", func(c *core.Context, params json.RawMessage) (any, error) {
		var p struct {
			ID string `json:"id"`
		}
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		if err := store.remove(p.ID); err != nil {
			return nil, fail("unable to delete the chat")
		}
		return map[string]any{"ok": true}, nil
	})
}
