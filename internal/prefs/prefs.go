package prefs

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"nex/internal/appdata"
)

const MaxValueLength = 2048

var ErrInvalid = errors.New("invalid preference")

type Validator func(value string) bool

type Location struct {
	Path      string `json:"path"`
	IsDefault bool   `json:"isDefault"`
}

type pointer struct {
	Path string `json:"path"`
}

type Store struct {
	mu          sync.Mutex
	path        string
	defaultDir  string
	defaultPath string
	pointerPath string
	pathErr     error
	validators  map[string]Validator
}

func ValidTheme(value string) bool {
	return value == "system" || value == "light" || value == "dark"
}

func New(dataDir, envVar string, validators map[string]Validator) *Store {
	s := &Store{validators: map[string]Validator{}}
	for key, fn := range validators {
		if key != "" && fn != nil {
			s.validators[key] = fn
		}
	}
	if dataDir == "" {
		s.pathErr = errors.New("application data folder unavailable")
		return s
	}
	s.defaultDir = dataDir
	s.defaultPath = filepath.Join(dataDir, "prefs.json")
	s.pointerPath = filepath.Join(dataDir, "location.json")
	s.path = s.defaultPath
	if envVar != "" {
		if envPath := strings.TrimSpace(os.Getenv(envVar)); envPath != "" {
			if path, ok := s.startupEnvPath(envPath); ok {
				s.path = path
			}
			return s
		}
	}
	if path, ok := s.readPointer(); ok {
		s.path = path
	}
	return s
}

func (s *Store) Valid(key, value string) bool {
	if len(value) > MaxValueLength {
		return false
	}
	fn, ok := s.validators[key]
	return ok && fn(value)
}

func (s *Store) Keys() []string {
	keys := make([]string, 0, len(s.validators))
	for key := range s.validators {
		keys = append(keys, key)
	}
	return keys
}

func (s *Store) decode(data []byte) (map[string]string, bool) {
	var stored map[string]string
	if err := json.Unmarshal(data, &stored); err != nil || stored == nil {
		return map[string]string{}, false
	}
	kept := make(map[string]string, len(stored))
	for key, value := range stored {
		if s.Valid(key, value) {
			kept[key] = value
		}
	}
	return kept, true
}

func (s *Store) read(path string) (map[string]string, bool, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return map[string]string{}, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	values, valid := s.decode(data)
	return values, valid, nil
}

func (s *Store) startupEnvPath(path string) (string, bool) {
	path, ok := appdata.CleanAbsolutePath(path)
	if !ok || path == s.pointerPath || !appdata.RegularOrMissing(path) {
		return "", false
	}
	return path, true
}

func (s *Store) readPointer() (string, bool) {
	data, err := os.ReadFile(s.pointerPath)
	if err != nil {
		return "", false
	}
	var p pointer
	if json.Unmarshal(data, &p) != nil {
		return "", false
	}
	path, ok := appdata.CleanAbsolutePath(p.Path)
	if !ok || path == s.pointerPath {
		return "", false
	}
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	if _, err := os.ReadFile(path); err != nil {
		return "", false
	}
	return path, true
}

func (s *Store) write(path string, values map[string]string) error {
	data, err := json.Marshal(values)
	if err != nil {
		return err
	}
	return appdata.AtomicWrite(path, data, filepath.Dir(path) == s.defaultDir)
}

func (s *Store) readLocked() (map[string]string, error) {
	if s.pathErr != nil {
		return nil, s.pathErr
	}
	values, _, err := s.read(s.path)
	return values, err
}

func (s *Store) All() (map[string]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.readLocked()
}

func (s *Store) Get(key string) (string, bool, error) {
	values, err := s.All()
	if err != nil {
		return "", false, err
	}
	value, ok := values[key]
	return value, ok, nil
}

func (s *Store) Set(key, value string) error {
	if !s.Valid(key, value) {
		return ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	values, err := s.readLocked()
	if err != nil {
		return err
	}
	values[key] = value
	return s.write(s.path, values)
}

func (s *Store) Remove(key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	values, err := s.readLocked()
	if err != nil {
		return err
	}
	if _, ok := values[key]; !ok {
		return nil
	}
	delete(values, key)
	return s.write(s.path, values)
}

func (s *Store) locationLocked() (Location, error) {
	if s.pathErr != nil {
		return Location{}, s.pathErr
	}
	return Location{Path: s.path, IsDefault: s.path == s.defaultPath}, nil
}

func (s *Store) Location() (Location, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.locationLocked()
}

func (s *Store) SetLocation(requested string) (Location, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pathErr != nil {
		return Location{}, s.pathErr
	}
	target := s.defaultPath
	if requested != "" {
		var ok bool
		target, ok = appdata.CleanAbsolutePath(requested)
		if !ok {
			return Location{}, errors.New("invalid path")
		}
	}
	if target == s.pointerPath || !appdata.RegularOrMissing(target) {
		return Location{}, errors.New("invalid path")
	}
	current, _, err := s.read(s.path)
	if err != nil {
		return Location{}, err
	}
	targetValues, valid, err := s.read(target)
	if err != nil {
		return Location{}, err
	}
	if !valid {
		targetValues = current
	}
	if err := s.write(target, targetValues); err != nil {
		return Location{}, err
	}
	data, err := json.Marshal(pointer{Path: target})
	if err != nil {
		return Location{}, err
	}
	if err := appdata.AtomicWrite(s.pointerPath, data, true); err != nil {
		return Location{}, err
	}
	s.path = target
	return s.locationLocked()
}
