package ai

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"nex/internal/appdata"
	"nex/internal/core"
)

const (
	aiRunTimeout    = 15 * time.Minute
	aiRunRetention  = 10 * time.Minute
	aiMaxPromptLen  = 100 * 1024
	aiMaxImages     = 4
	aiMaxImageBytes = 12 * 1024 * 1024
	aiMaxEvents     = 2000
	aiMaxLineLen    = 8 * 1024 * 1024
	aiVersionTimout = 6 * time.Second
	aiShellTimeout  = 5 * time.Second
	aiSteerGrace    = 2500 * time.Millisecond
)

var (
	aiModelPattern   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`)
	aiSessionPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$`)
	aiProviders      = []aiProviderInfo{
		{ID: "claude", Name: "Claude Code", Binary: "claude"},
		{ID: "codex", Name: "Codex", Binary: "codex"},
	}
)

type aiProviderInfo struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Binary string `json:"-"`
}

type aiDetected struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Available bool   `json:"available"`
	Path      string `json:"path"`
	Version   string `json:"version"`
}

type aiEvent struct {
	Kind string `json:"kind"`
	Text string `json:"text"`
}

type aiRun struct {
	mu        sync.Mutex
	id        string
	provider  string
	cancel    context.CancelFunc
	events    []aiEvent
	done      bool
	exitCode  int
	sessionID string
	lastPoll  time.Time
	finished  time.Time
	stdin     io.WriteCloser
	stdinDone bool
	sent      int
	results   int
	grace     *time.Timer
}

type aiStore struct {
	imageRoot string
	mu        sync.Mutex
	runs      map[string]*aiRun
	pathCache string
	pathReady bool
	counter   int
}

func newAIStore(dir string) *aiStore {
	s := &aiStore{runs: map[string]*aiRun{}}
	if dir != "" {
		s.imageRoot = filepath.Join(dir, "tmp")
		sweepStaleImages(s.imageRoot)
	} else {
		s.imageRoot = filepath.Join(os.TempDir(), "nex-ai-tmp")
	}
	return s
}

func sweepStaleImages(root string) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), "ai-images-") {
			continue
		}
		if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > 24*time.Hour {
			os.RemoveAll(filepath.Join(root, e.Name()))
		}
	}
}

func (r *aiRun) add(kind, text string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.events) >= aiMaxEvents {
		return
	}
	r.events = append(r.events, aiEvent{Kind: kind, Text: text})
}

func (s *aiStore) loginPath() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pathReady {
		return s.pathCache
	}
	s.pathReady = true
	if runtime.GOOS == "windows" {
		return ""
	}
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/zsh"
	}
	ctx, cancel := context.WithTimeout(context.Background(), aiShellTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, shell, "-lc", `printf "__NEX_PATH__%s__NEX_END__" "$PATH"`).Output()
	if err != nil {
		return ""
	}
	text := string(out)
	start := strings.Index(text, "__NEX_PATH__")
	end := strings.Index(text, "__NEX_END__")
	if start < 0 || end < start {
		return ""
	}
	s.pathCache = text[start+len("__NEX_PATH__") : end]
	return s.pathCache
}

func (s *aiStore) searchDirs() []string {
	var dirs []string
	seen := map[string]bool{}
	add := func(d string) {
		if d != "" && !seen[d] {
			seen[d] = true
			dirs = append(dirs, d)
		}
	}
	for _, d := range filepath.SplitList(os.Getenv("PATH")) {
		add(d)
	}
	for _, d := range filepath.SplitList(s.loginPath()) {
		add(d)
	}
	if home, err := os.UserHomeDir(); err == nil {
		for _, rel := range []string{".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin", ".volta/bin", "bin", ".codex/bin", "AppData/Roaming/npm"} {
			add(filepath.Join(home, filepath.FromSlash(rel)))
		}
	}
	for _, d := range []string{"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"} {
		add(d)
	}
	return dirs
}

func (s *aiStore) findBinary(name string) string {
	names := []string{name}
	if runtime.GOOS == "windows" {
		names = []string{name + ".exe", name + ".cmd", name + ".bat", name}
	}
	for _, dir := range s.searchDirs() {
		for _, n := range names {
			path := filepath.Join(dir, n)
			info, err := os.Stat(path)
			if err != nil || info.IsDir() {
				continue
			}
			if runtime.GOOS != "windows" && info.Mode()&0111 == 0 {
				continue
			}
			return path
		}
	}
	return ""
}

func (s *aiStore) environment(binary string) []string {
	parts := []string{filepath.Dir(binary)}
	parts = append(parts, s.searchDirs()...)
	seen := map[string]bool{}
	var unique []string
	for _, p := range parts {
		if !seen[p] {
			seen[p] = true
			unique = append(unique, p)
		}
	}
	env := make([]string, 0, len(os.Environ())+1)
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, "PATH=") {
			env = append(env, kv)
		}
	}
	return append(env, "PATH="+strings.Join(unique, string(os.PathListSeparator)))
}

func (s *aiStore) detect() []aiDetected {
	result := make([]aiDetected, 0, len(aiProviders))
	var wg sync.WaitGroup
	var mu sync.Mutex
	found := map[string]aiDetected{}
	for _, p := range aiProviders {
		wg.Add(1)
		go func(p aiProviderInfo) {
			defer wg.Done()
			d := aiDetected{ID: p.ID, Name: p.Name}
			if path := s.findBinary(p.Binary); path != "" {
				d.Available = true
				d.Path = path
				ctx, cancel := context.WithTimeout(context.Background(), aiVersionTimout)
				cmd := exec.CommandContext(ctx, path, "--version")
				cmd.Env = s.environment(path)
				if out, err := cmd.Output(); err == nil {
					d.Version = strings.TrimSpace(strings.SplitN(string(out), "\n", 2)[0])
				}
				cancel()
			}
			mu.Lock()
			found[p.ID] = d
			mu.Unlock()
		}(p)
	}
	wg.Wait()
	for _, p := range aiProviders {
		result = append(result, found[p.ID])
	}
	return result
}

type aiImageInput struct {
	Data string `json:"data"`
}

type aiStartParams struct {
	Images    []aiImageInput `json:"images"`
	Provider  string         `json:"provider"`
	Prompt    string         `json:"prompt"`
	Cwd       string         `json:"cwd"`
	Edits     bool           `json:"edits"`
	Model     string         `json:"model"`
	SessionID string         `json:"sessionId"`
}

func buildAIArgs(p aiStartParams, imagePaths []string) ([]string, error) {
	if p.Model != "" && !aiModelPattern.MatchString(p.Model) {
		return nil, errors.New("invalid model")
	}
	if p.SessionID != "" && !aiSessionPattern.MatchString(p.SessionID) {
		return nil, errors.New("invalid session")
	}
	switch p.Provider {
	case "claude":
		mode := "plan"
		if p.Edits {
			mode = "acceptEdits"
		}
		args := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", mode}
		if p.Model != "" {
			args = append(args, "--model", p.Model)
		}
		if p.SessionID != "" {
			args = append(args, "--resume", p.SessionID)
		}
		return args, nil
	case "codex":
		sandbox := "read-only"
		if p.Edits {
			sandbox = "workspace-write"
		}
		args := []string{"exec"}
		if p.SessionID != "" {
			args = append(args, "resume")
		}
		for _, path := range imagePaths {
			args = append(args, "-i", path)
		}
		args = append(args, "--json", "--skip-git-repo-check", "-c", fmt.Sprintf("sandbox_mode=%q", sandbox))
		if p.Model != "" {
			args = append(args, "-m", p.Model)
		}
		if p.SessionID != "" {
			args = append(args, p.SessionID)
		}
		return append(args, "-"), nil
	}
	return nil, errors.New("unknown provider")
}

func detectImageExt(data []byte) string {
	switch {
	case bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")):
		return ".png"
	case bytes.HasPrefix(data, []byte("\xff\xd8\xff")):
		return ".jpg"
	case bytes.HasPrefix(data, []byte("GIF87a")), bytes.HasPrefix(data, []byte("GIF89a")):
		return ".gif"
	case len(data) > 12 && bytes.Equal(data[0:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")):
		return ".webp"
	}
	return ""
}

type decodedImage struct {
	ext   string
	mime  string
	bytes []byte
}

func decodeImages(images []aiImageInput) ([]decodedImage, error) {
	if len(images) > aiMaxImages {
		return nil, errors.New("too many images")
	}
	mimes := map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
	out := make([]decodedImage, 0, len(images))
	for _, img := range images {
		if base64.StdEncoding.DecodedLen(len(img.Data)) > aiMaxImageBytes+4 {
			return nil, errors.New("image too large")
		}
		data, err := base64.StdEncoding.DecodeString(img.Data)
		ext := detectImageExt(data)
		if err != nil || ext == "" || len(data) > aiMaxImageBytes {
			return nil, errors.New("unsupported image")
		}
		out = append(out, decodedImage{ext: ext, mime: mimes[ext], bytes: data})
	}
	return out, nil
}

func saveImages(root string, images []decodedImage) (dir string, paths []string, err error) {
	if len(images) == 0 {
		return "", nil, nil
	}
	if err = os.MkdirAll(root, 0700); err != nil {
		return "", nil, err
	}
	dir, err = os.MkdirTemp(root, "ai-images-")
	if err != nil {
		return "", nil, err
	}
	for i, img := range images {
		path := filepath.Join(dir, fmt.Sprintf("image-%d%s", i+1, img.ext))
		if writeErr := os.WriteFile(path, img.bytes, 0600); writeErr != nil {
			os.RemoveAll(dir)
			return "", nil, writeErr
		}
		paths = append(paths, path)
	}
	return dir, paths, nil
}

func claudeImageInput(prompt string, images []decodedImage) ([]byte, error) {
	type block map[string]any
	content := make([]block, 0, len(images)+1)
	for _, img := range images {
		content = append(content, block{
			"type": "image",
			"source": block{
				"type":       "base64",
				"media_type": img.mime,
				"data":       base64.StdEncoding.EncodeToString(img.bytes),
			},
		})
	}
	content = append(content, block{"type": "text", "text": prompt})
	line, err := json.Marshal(map[string]any{
		"type":    "user",
		"message": map[string]any{"role": "user", "content": content},
	})
	if err != nil {
		return nil, err
	}
	return append(line, '\n'), nil
}

func (s *aiStore) prune() {
	for id, run := range s.runs {
		run.mu.Lock()
		stale := run.done && time.Since(run.lastPoll) > aiRunRetention && time.Since(run.finished) > aiRunRetention
		run.mu.Unlock()
		if stale {
			delete(s.runs, id)
		}
	}
}

func (s *aiStore) start(p aiStartParams) (string, error) {
	if len(p.Prompt) > aiMaxPromptLen || (strings.TrimSpace(p.Prompt) == "" && len(p.Images) == 0) {
		return "", errors.New("invalid prompt")
	}
	if strings.TrimSpace(p.Prompt) == "" {
		p.Prompt = "Please look at the attached image(s)."
	}
	cwd, ok := appdata.CleanAbsolutePath(p.Cwd)
	if !ok {
		return "", errors.New("invalid working directory")
	}
	if info, err := os.Stat(cwd); err != nil || !info.IsDir() {
		return "", errors.New("working directory not found")
	}
	decoded, err := decodeImages(p.Images)
	if err != nil {
		return "", err
	}
	var imageDir string
	var imagePaths []string
	if p.Provider == "codex" {
		imageDir, imagePaths, err = saveImages(s.imageRoot, decoded)
		if err != nil {
			return "", err
		}
	}
	cleanup := func() {
		if imageDir != "" {
			os.RemoveAll(imageDir)
		}
	}
	args, err := buildAIArgs(p, imagePaths)
	if err != nil {
		cleanup()
		return "", err
	}
	binary := ""
	for _, info := range aiProviders {
		if info.ID == p.Provider {
			binary = s.findBinary(info.Binary)
		}
	}
	if binary == "" {
		cleanup()
		return "", errors.New("cli not found")
	}
	stdin := []byte(p.Prompt)
	if p.Provider == "claude" {
		stdin, err = claudeImageInput(p.Prompt, decoded)
		if err != nil {
			cleanup()
			return "", err
		}
	}

	s.mu.Lock()
	s.prune()
	for _, existing := range s.runs {
		existing.mu.Lock()
		running := !existing.done
		existing.mu.Unlock()
		if running {
			s.mu.Unlock()
			cleanup()
			return "", errors.New("another run is in progress")
		}
	}
	s.counter++
	id := fmt.Sprintf("run-%d-%d", time.Now().UnixNano(), s.counter)
	ctx, cancel := context.WithTimeout(context.Background(), aiRunTimeout)
	run := &aiRun{id: id, provider: p.Provider, cancel: cancel, lastPoll: time.Now(), sessionID: p.SessionID}
	s.runs[id] = run
	s.mu.Unlock()

	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir = cwd
	cmd.Env = s.environment(binary)
	var stdinPipe io.WriteCloser
	if p.Provider == "claude" {
		stdinPipe, err = cmd.StdinPipe()
		if err != nil {
			cancel()
			cleanup()
			s.finish(run, -1)
			return "", err
		}
		run.stdin = stdinPipe
	} else {
		cmd.Stdin = bytes.NewReader(stdin)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &limitedWriter{buf: &stderr, max: 8 * 1024}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		cleanup()
		s.finish(run, -1)
		return "", err
	}
	if err := cmd.Start(); err != nil {
		cancel()
		cleanup()
		s.finish(run, -1)
		return "", err
	}

	if stdinPipe != nil {
		if _, err := stdinPipe.Write(stdin); err != nil {
			cancel()
			cmd.Wait()
			cleanup()
			s.finish(run, -1)
			return "", err
		}
		run.mu.Lock()
		run.sent = 1
		run.mu.Unlock()
	}

	go func() {
		defer cancel()
		defer cleanup()
		defer run.closeStdin()
		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 0, 64*1024), aiMaxLineLen)
		for scanner.Scan() {
			run.mu.Lock()
			before := run.results
			run.mu.Unlock()
			parseAILine(run, p.Provider, scanner.Bytes())
			run.armGrace(before)
		}
		waitErr := cmd.Wait()
		code := 0
		if waitErr != nil {
			code = -1
			var exitErr *exec.ExitError
			if errors.As(waitErr, &exitErr) {
				code = exitErr.ExitCode()
			}
			if ctx.Err() == context.Canceled {
				run.add("activity", "Stopped")
			} else if ctx.Err() == context.DeadlineExceeded {
				run.add("error", "The run timed out")
			} else if msg := strings.TrimSpace(stderr.String()); msg != "" {
				run.add("error", tail(msg, 1500))
			} else {
				run.add("error", fmt.Sprintf("The CLI exited with code %d", code))
			}
		}
		s.finish(run, code)
	}()
	return id, nil
}

func (r *aiRun) closeStdin() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.grace != nil {
		r.grace.Stop()
		r.grace = nil
	}
	if r.stdin != nil && !r.stdinDone {
		r.stdinDone = true
		r.stdin.Close()
	}
}

func (r *aiRun) armGrace(resultsBefore int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.grace != nil {
		r.grace.Stop()
		r.grace = nil
	}
	if r.stdin == nil || r.stdinDone || r.results == resultsBefore {
		return
	}
	r.grace = time.AfterFunc(aiSteerGrace, r.closeStdin)
}

var errNotSteerable = errors.New("this run cannot take more messages")

func (s *aiStore) steer(id, prompt string, images []aiImageInput) error {
	if len(prompt) > aiMaxPromptLen || (strings.TrimSpace(prompt) == "" && len(images) == 0) {
		return errors.New("invalid prompt")
	}
	if strings.TrimSpace(prompt) == "" {
		prompt = "Please look at the attached image(s)."
	}
	decoded, err := decodeImages(images)
	if err != nil {
		return err
	}
	line, err := claudeImageInput(prompt, decoded)
	if err != nil {
		return err
	}
	s.mu.Lock()
	run := s.runs[id]
	s.mu.Unlock()
	if run == nil {
		return errors.New("unknown run")
	}
	run.mu.Lock()
	defer run.mu.Unlock()
	if run.stdin == nil || run.stdinDone || run.done {
		return errNotSteerable
	}
	if run.grace != nil {
		run.grace.Stop()
		run.grace = nil
	}
	if _, err := run.stdin.Write(line); err != nil {
		return errNotSteerable
	}
	run.sent++
	return nil
}

func tail(text string, max int) string {
	if len(text) <= max {
		return text
	}
	return "…" + text[len(text)-max:]
}

type limitedWriter struct {
	buf *bytes.Buffer
	max int
}

func (w *limitedWriter) Write(p []byte) (int, error) {
	if remaining := w.max - w.buf.Len(); remaining > 0 {
		if len(p) > remaining {
			w.buf.Write(p[:remaining])
		} else {
			w.buf.Write(p)
		}
	}
	return len(p), nil
}

func (s *aiStore) finish(run *aiRun, code int) {
	run.mu.Lock()
	run.done = true
	run.exitCode = code
	run.finished = time.Now()
	run.mu.Unlock()
}

func parseAILine(run *aiRun, provider string, line []byte) {
	line = bytes.TrimSpace(line)
	if len(line) == 0 || line[0] != '{' {
		return
	}
	switch provider {
	case "claude":
		var msg struct {
			Type      string `json:"type"`
			Result    string `json:"result"`
			IsError   bool   `json:"is_error"`
			SessionID string `json:"session_id"`
		}
		if json.Unmarshal(line, &msg) != nil {
			return
		}
		run.mu.Lock()
		if msg.Type == "result" {
			run.results++
		}
		if msg.SessionID != "" {
			run.sessionID = msg.SessionID
		}
		run.mu.Unlock()
		if msg.Result != "" {
			if msg.IsError {
				run.add("error", msg.Result)
			} else {
				run.add("text", msg.Result)
			}
		}
	case "codex":
		var msg struct {
			Type     string `json:"type"`
			ThreadID string `json:"thread_id"`
			Message  string `json:"message"`
			Error    struct {
				Message string `json:"message"`
			} `json:"error"`
			Item struct {
				Type    string `json:"type"`
				Text    string `json:"text"`
				Command string `json:"command"`
			} `json:"item"`
		}
		if json.Unmarshal(line, &msg) != nil {
			return
		}
		switch msg.Type {
		case "thread.started":
			run.mu.Lock()
			run.sessionID = msg.ThreadID
			run.mu.Unlock()
		case "item.completed":
			switch msg.Item.Type {
			case "agent_message":
				if msg.Item.Text != "" {
					run.add("text", msg.Item.Text)
				}
			case "command_execution":
				run.add("activity", "Ran "+tail(msg.Item.Command, 160))
			case "file_change":
				run.add("activity", "Edited files")
			}
		case "error":
			run.add("error", firstNonEmpty(msg.Message, msg.Error.Message, "Codex reported an error"))
		case "turn.failed":
			run.add("error", firstNonEmpty(msg.Error.Message, msg.Message, "The turn failed"))
		}
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

type aiPollResult struct {
	Events    []aiEvent `json:"events"`
	Next      int       `json:"next"`
	Done      bool      `json:"done"`
	ExitCode  int       `json:"exitCode"`
	SessionID string    `json:"sessionId"`
}

func (s *aiStore) poll(id string, from int) (aiPollResult, error) {
	s.mu.Lock()
	run := s.runs[id]
	s.mu.Unlock()
	if run == nil {
		return aiPollResult{}, errors.New("unknown run")
	}
	run.mu.Lock()
	defer run.mu.Unlock()
	run.lastPoll = time.Now()
	if from < 0 || from > len(run.events) {
		from = len(run.events)
	}
	events := append([]aiEvent{}, run.events[from:]...)
	return aiPollResult{Events: events, Next: len(run.events), Done: run.done, ExitCode: run.exitCode, SessionID: run.sessionID}, nil
}

func (s *aiStore) stop(id string) {
	s.mu.Lock()
	run := s.runs[id]
	s.mu.Unlock()
	if run != nil {
		run.cancel()
	}
}

func Register(a core.Registrar, dir string) {
	registerChatHandlers(a, dir)
	store := newAIStore(dir)
	a.Register("sys.ai.detect", func(_ *core.Context, _ json.RawMessage) (any, error) {
		return store.detect(), nil
	})
	a.Register("sys.ai.models", func(c *core.Context, params json.RawMessage) (any, error) {
		var p struct {
			Provider string `json:"provider"`
		}
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		list, err := store.models(p.Provider)
		if err != nil {
			return nil, core.Errorf("not_found", "models unavailable")
		}
		return list, nil
	})
	a.Register("sys.ai.start", func(c *core.Context, params json.RawMessage) (any, error) {
		var p aiStartParams
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		operation := "start"
		if p.Edits {
			operation = "start.edits"
		}
		if err := c.Authorize(core.SecurityDecision{Category: "ai", Operation: operation, Path: p.Cwd, Command: p.Provider}); err != nil {
			return nil, err
		}
		id, err := store.start(p)
		if err != nil {
			return nil, core.Errorf("bad_request", "%v", err)
		}
		return map[string]string{"id": id}, nil
	})
	a.Register("sys.ai.send", func(c *core.Context, params json.RawMessage) (any, error) {
		var p struct {
			ID     string         `json:"id"`
			Prompt string         `json:"prompt"`
			Images []aiImageInput `json:"images"`
		}
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		if err := c.Authorize(core.SecurityDecision{Category: "ai", Operation: "send"}); err != nil {
			return nil, err
		}
		if err := store.steer(p.ID, p.Prompt, p.Images); err != nil {
			if errors.Is(err, errNotSteerable) {
				return nil, core.Errorf("not_steerable", "%v", err)
			}
			return nil, core.Errorf("bad_request", "%v", err)
		}
		return map[string]any{"ok": true}, nil
	})
	a.Register("sys.ai.poll", func(c *core.Context, params json.RawMessage) (any, error) {
		var p struct {
			ID   string `json:"id"`
			From int    `json:"from"`
		}
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		result, err := store.poll(p.ID, p.From)
		if err != nil {
			return nil, core.Errorf("not_found", "unknown run")
		}
		return result, nil
	})
	a.Register("sys.ai.stop", func(c *core.Context, params json.RawMessage) (any, error) {
		var p struct {
			ID string `json:"id"`
		}
		if err := bindParams(c, params, &p); err != nil {
			return nil, err
		}
		store.stop(p.ID)
		return map[string]any{"ok": true}, nil
	})
}

func bindParams(c *core.Context, params json.RawMessage, v any) error {
	if err := c.Bind(params, v); err != nil {
		return core.Errorf("bad_request", "%v", err)
	}
	return nil
}
