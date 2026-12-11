package library

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"nex/internal/appdata"
	nexpkg "nex/nex"
)

const (
	libraryDirName     = "libreria"
	maxSourceLen       = 8 << 20
	maxDepth           = 3
	libraryIndexName   = "index.json"
	libraryIndexFormat = "svg-designer-studio-library"
	svgExt             = ".svg"
)

var namePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,63}$`)

const seedName = "Example"

const seedSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <title>Example</title>
  <defs>
    <linearGradient id="example-accent" x1="140" y1="120" x2="380" y2="390" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#007AFF"/>
      <stop offset="100%" stop-color="#254DDB"/>
    </linearGradient>
  </defs>
  <rect x="32" y="32" width="448" height="448" rx="88" fill="#F4F7FB"/>
  <circle cx="256" cy="256" r="108" fill="none" stroke="url(#example-accent)" stroke-width="24"/>
  <path d="M312 300 L398 328 L346 396 Z" fill="#FFFFFF" stroke="#172033" stroke-width="8" stroke-linejoin="round"/>
</svg>
`

type store struct {
	mu  sync.Mutex
	dir string
	err error
}

type item struct {
	Name    string `json:"name"`
	Group   string `json:"group"`
	Base    string `json:"base"`
	Updated int64  `json:"updated"`
	Size    int64  `json:"size"`
}

type document struct {
	Name string `json:"name"`
	SVG  string `json:"svg"`
}

type indexEntry struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Group string `json:"group"`
	SVG   string `json:"svg"`
}

type libraryIndex struct {
	Format  string       `json:"format"`
	Version int          `json:"version"`
	Updated string       `json:"updated"`
	Files   []indexEntry `json:"files"`
}

type importResult struct {
	Imported int `json:"imported"`
	Skipped  int `json:"skipped"`
	Failed   int `json:"failed"`
}

func validID(id string, depth int) bool {
	parts := strings.Split(id, "/")
	if len(parts) == 0 || len(parts) > depth {
		return false
	}
	for _, part := range parts {
		if !namePattern.MatchString(part) {
			return false
		}
	}
	return true
}

func validItemID(id string) bool {
	return validID(id, maxDepth)
}

func validFolderID(id string) bool {
	return validID(id, maxDepth-1)
}

func splitID(id string) (string, string) {
	if i := strings.LastIndex(id, "/"); i >= 0 {
		return id[:i], id[i+1:]
	}
	return "", id
}

func newStore(dataDir string) *store {
	if dataDir == "" {
		return &store{err: errors.New("application data folder unavailable")}
	}
	s := &store{dir: filepath.Join(dataDir, libraryDirName)}
	s.err = s.ensure()
	return s
}

func (s *store) ensure() error {
	if _, err := os.Stat(s.dir); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	if err := appdata.AtomicWrite(filepath.Join(s.dir, seedName+svgExt), []byte(seedSVG), false); err != nil {
		return err
	}
	return s.writeIndexLocked()
}

func (s *store) path(id string) (string, error) {
	if !validItemID(id) {
		return "", errors.New("invalid file name")
	}
	return filepath.Join(s.dir, filepath.FromSlash(id)+svgExt), nil
}

func (s *store) folderPath(id string) (string, error) {
	if !validFolderID(id) {
		return "", errors.New("invalid folder name")
	}
	return filepath.Join(s.dir, filepath.FromSlash(id)), nil
}

func scan(root string) ([]item, error) {
	items := []item{}
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		rel, relErr := filepath.Rel(root, path)
		if relErr != nil || rel == "." {
			return nil
		}
		depth := strings.Count(filepath.ToSlash(rel), "/") + 1
		if d.IsDir() {
			if depth >= maxDepth || !namePattern.MatchString(d.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() || !strings.HasSuffix(strings.ToLower(d.Name()), svgExt) {
			return nil
		}
		rel = filepath.ToSlash(rel)
		id := rel[:len(rel)-len(svgExt)]
		if !validItemID(id) {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		group, base := splitID(id)
		items = append(items, item{Name: id, Group: group, Base: base, Updated: info.ModTime().Unix(), Size: info.Size()})
		return nil
	})
	sort.Slice(items, func(i, j int) bool {
		return strings.ToLower(items[i].Name) < strings.ToLower(items[j].Name)
	})
	return items, err
}

func (s *store) writeIndexLocked() error {
	items, err := scan(s.dir)
	if err != nil {
		return err
	}
	index := libraryIndex{
		Format:  libraryIndexFormat,
		Version: 1,
		Updated: time.Now().UTC().Format(time.RFC3339),
		Files:   make([]indexEntry, 0, len(items)),
	}
	for _, it := range items {
		index.Files = append(index.Files, indexEntry{ID: it.Name, Name: it.Base, Group: it.Group, SVG: it.Name + svgExt})
	}
	data, err := json.MarshalIndent(index, "", "  ")
	if err != nil {
		return err
	}
	return appdata.AtomicWrite(filepath.Join(s.dir, libraryIndexName), data, false)
}

func (s *store) list() ([]item, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return nil, s.err
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return nil, err
	}
	return scan(s.dir)
}

func readSource(path string) (string, error) {
	data, err := appdata.ReadFileCapped(path, maxSourceLen)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func (s *store) read(id string) (document, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return document{}, s.err
	}
	p, err := s.path(id)
	if err != nil {
		return document{}, err
	}
	svg, err := readSource(p)
	if err != nil {
		return document{}, err
	}
	return document{Name: id, SVG: svg}, nil
}

func (s *store) writeLocked(d document) error {
	if len(d.SVG) > maxSourceLen {
		return errors.New("file too large")
	}
	p, err := s.path(d.Name)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	return appdata.AtomicWrite(p, []byte(d.SVG), false)
}

func (s *store) write(d document) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	if err := s.writeLocked(d); err != nil {
		return err
	}
	return s.writeIndexLocked()
}

func (s *store) remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	p, err := s.path(id)
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil {
		return err
	}
	return s.writeIndexLocked()
}

func (s *store) rename(from, to string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	fromPath, err := s.path(from)
	if err != nil {
		return err
	}
	toPath, err := s.path(to)
	if err != nil {
		return err
	}
	if strings.EqualFold(from, to) && from != to {
		return errors.New("name differs only by case")
	}
	if _, err := os.Lstat(toPath); err == nil {
		return errors.New("a file with that name already exists")
	}
	if err := os.MkdirAll(filepath.Dir(toPath), 0o700); err != nil {
		return err
	}
	if err := os.Rename(fromPath, toPath); err != nil {
		return err
	}
	return s.writeIndexLocked()
}

func (s *store) duplicate(from, to string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	fromPath, err := s.path(from)
	if err != nil {
		return err
	}
	toPath, err := s.path(to)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(toPath); err == nil {
		return errors.New("a file with that name already exists")
	}
	svg, err := readSource(fromPath)
	if err != nil {
		return err
	}
	if err := s.writeLocked(document{Name: to, SVG: svg}); err != nil {
		return err
	}
	return s.writeIndexLocked()
}

func (s *store) folders() ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return nil, s.err
	}
	out := []string{}
	err := filepath.WalkDir(s.dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		rel, relErr := filepath.Rel(s.dir, path)
		if relErr != nil || rel == "." || !d.IsDir() {
			return nil
		}
		id := filepath.ToSlash(rel)
		if !validFolderID(id) {
			return filepath.SkipDir
		}
		out = append(out, id)
		return nil
	})
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i]) < strings.ToLower(out[j]) })
	return out, err
}

func (s *store) folderCreate(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	p, err := s.folderPath(id)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(p); err == nil {
		return errors.New("a folder with that name already exists")
	}
	return os.MkdirAll(p, 0o700)
}

func folderHeight(dir string) int {
	height := 0
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0
	}
	for _, e := range entries {
		if e.IsDir() {
			if h := 1 + folderHeight(filepath.Join(dir, e.Name())); h > height {
				height = h
			}
		}
	}
	return height
}

func (s *store) folderRename(from, to string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	fromPath, err := s.folderPath(from)
	if err != nil {
		return err
	}
	toPath, err := s.folderPath(to)
	if err != nil {
		return err
	}
	if info, err := os.Lstat(fromPath); err != nil || !info.IsDir() {
		return errors.New("folder not found")
	}
	if from == to {
		return nil
	}
	if strings.HasPrefix(to+"/", from+"/") {
		return errors.New("a folder cannot be moved into itself")
	}
	if len(strings.Split(to, "/"))+folderHeight(fromPath) > maxDepth-1 {
		return errors.New("too many nested levels")
	}
	if strings.EqualFold(from, to) {
		tmp := fromPath + ".sds-tmp"
		if err := os.Rename(fromPath, tmp); err != nil {
			return err
		}
		if err := os.Rename(tmp, toPath); err != nil {
			os.Rename(tmp, fromPath)
			return err
		}
		return s.writeIndexLocked()
	}
	if _, err := os.Lstat(toPath); err == nil {
		return errors.New("a folder with that name already exists")
	}
	if err := os.MkdirAll(filepath.Dir(toPath), 0o700); err != nil {
		return err
	}
	if err := os.Rename(fromPath, toPath); err != nil {
		return err
	}
	return s.writeIndexLocked()
}

func (s *store) folderRemove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	p, err := s.folderPath(id)
	if err != nil {
		return err
	}
	return os.Remove(p)
}

func sourceDocuments(src string) ([]document, int) {
	var ids []string
	if data, err := os.ReadFile(filepath.Join(src, libraryIndexName)); err == nil {
		var index libraryIndex
		if json.Unmarshal(data, &index) == nil && index.Format == libraryIndexFormat {
			for _, e := range index.Files {
				ids = append(ids, e.ID)
			}
		}
	}
	if ids == nil {
		items, _ := scan(src)
		for _, it := range items {
			ids = append(ids, it.Name)
		}
	}
	failed := 0
	docs := make([]document, 0, len(ids))
	for _, id := range ids {
		if !validItemID(id) {
			failed++
			continue
		}
		svg, err := readSource(filepath.Join(src, filepath.FromSlash(id)+svgExt))
		if err != nil || strings.TrimSpace(svg) == "" {
			failed++
			continue
		}
		docs = append(docs, document{Name: id, SVG: svg})
	}
	return docs, failed
}

func (s *store) importFolder(src string) (importResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return importResult{}, s.err
	}
	src, ok := appdata.CleanAbsolutePath(src)
	if !ok {
		return importResult{}, errors.New("invalid path")
	}
	if info, err := os.Stat(src); err != nil || !info.IsDir() {
		return importResult{}, errors.New("not a folder")
	}
	if absSrc, err := filepath.EvalSymlinks(src); err == nil {
		if absDst, err := filepath.EvalSymlinks(s.dir); err == nil && absSrc == absDst {
			return importResult{}, errors.New("source is the library itself")
		}
	}
	docs, failed := sourceDocuments(src)
	result := importResult{Failed: failed}
	for _, d := range docs {
		p, _ := s.path(d.Name)
		if _, err := os.Lstat(p); err == nil {
			result.Skipped++
			continue
		}
		if err := s.writeLocked(d); err != nil {
			result.Failed++
			continue
		}
		result.Imported++
	}
	return result, s.writeIndexLocked()
}

func (s *store) exportFolder(dest string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return 0, s.err
	}
	dest, ok := appdata.CleanAbsolutePath(dest)
	if !ok {
		return 0, errors.New("invalid path")
	}
	if info, err := os.Stat(dest); err != nil || !info.IsDir() {
		return 0, errors.New("not a folder")
	}
	if absDst, err := filepath.EvalSymlinks(dest); err == nil {
		if absSrc, err := filepath.EvalSymlinks(s.dir); err == nil && strings.HasPrefix(absDst+string(filepath.Separator), absSrc+string(filepath.Separator)) {
			return 0, errors.New("destination is inside the library")
		}
	}
	if err := s.writeIndexLocked(); err != nil {
		return 0, err
	}
	items, err := scan(s.dir)
	if err != nil {
		return 0, err
	}
	root := filepath.Join(dest, libraryDirName)
	for _, it := range items {
		p, _ := s.path(it.Name)
		svg, err := readSource(p)
		if err != nil {
			return 0, err
		}
		out := filepath.Join(root, filepath.FromSlash(it.Name)+svgExt)
		if err := os.MkdirAll(filepath.Dir(out), 0o700); err != nil {
			return 0, err
		}
		if err := appdata.AtomicWrite(out, []byte(svg), false); err != nil {
			return 0, err
		}
	}
	data, err := os.ReadFile(filepath.Join(s.dir, libraryIndexName))
	if err != nil {
		return 0, err
	}
	if err := appdata.AtomicWrite(filepath.Join(root, libraryIndexName), data, false); err != nil {
		return 0, err
	}
	return len(items), nil
}

func bind(c *nexpkg.Context, params json.RawMessage, v any) error {
	if err := c.Bind(params, v); err != nil {
		return nexpkg.Errorf("bad_request", "%v", err)
	}
	return nil
}

type nameParams struct {
	Name string `json:"name"`
}

type moveParams struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type pathParams struct {
	Path string `json:"path"`
}

func ok() (any, error) {
	return map[string]any{"ok": true}, nil
}

func Register(a *nexpkg.App) {
	dataDir, _ := a.DataDir()
	s := newStore(dataDir)

	a.Handle("lib.location", func(_ *nexpkg.Context, _ json.RawMessage) (any, error) {
		if s.err != nil {
			return nil, nexpkg.Errorf("internal", "library unavailable")
		}
		return map[string]string{"path": s.dir}, nil
	})
	a.Handle("lib.list", func(_ *nexpkg.Context, _ json.RawMessage) (any, error) {
		items, err := s.list()
		if err != nil {
			return nil, nexpkg.Errorf("internal", "unable to read library")
		}
		return items, nil
	})
	a.Handle("lib.read", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p nameParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		d, err := s.read(p.Name)
		if err != nil {
			return nil, nexpkg.Errorf("not_found", "file not found")
		}
		return d, nil
	})
	a.Handle("lib.write", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p document
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		if err := s.write(p); err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to save file")
		}
		return ok()
	})
	a.Handle("lib.delete", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p nameParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		if err := s.remove(p.Name); err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to delete file")
		}
		return ok()
	})
	a.Handle("lib.rename", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p moveParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		if err := s.rename(p.From, p.To); err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to rename file")
		}
		return ok()
	})
	a.Handle("lib.duplicate", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p moveParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		if err := s.duplicate(p.From, p.To); err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to duplicate file")
		}
		return ok()
	})
	a.Handle("lib.folders", func(_ *nexpkg.Context, _ json.RawMessage) (any, error) {
		folders, err := s.folders()
		if err != nil {
			return nil, nexpkg.Errorf("internal", "unable to read library")
		}
		return folders, nil
	})
	a.Handle("lib.folderCreate", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p nameParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		if err := s.folderCreate(p.Name); err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to create folder")
		}
		return ok()
	})
	a.Handle("lib.folderRename", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p moveParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		if err := s.folderRename(p.From, p.To); err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to rename folder")
		}
		return ok()
	})
	a.Handle("lib.folderDelete", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p nameParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		if err := s.folderRemove(p.Name); err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to delete folder (it must be empty)")
		}
		return ok()
	})
	a.Handle("lib.importFolder", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p pathParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		result, err := s.importFolder(p.Path)
		if err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to import library")
		}
		return result, nil
	})
	a.Handle("lib.exportFolder", func(c *nexpkg.Context, params json.RawMessage) (any, error) {
		var p pathParams
		if err := bind(c, params, &p); err != nil {
			return nil, err
		}
		count, err := s.exportFolder(p.Path)
		if err != nil {
			return nil, nexpkg.Errorf("bad_request", "unable to export library")
		}
		return map[string]any{"exported": count}, nil
	})
}
