package library

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func testStore(t *testing.T) *store {
	t.Helper()
	s := newStore(t.TempDir())
	if s.err != nil {
		t.Fatal(s.err)
	}
	return s
}

func TestSeedsExampleOnce(t *testing.T) {
	s := testStore(t)
	items, err := s.list()
	if err != nil || len(items) != 1 || items[0].Name != seedName {
		t.Fatalf("unexpected seed: %+v, %v", items, err)
	}
	if err := s.remove(seedName); err != nil {
		t.Fatal(err)
	}
	if err := s.ensure(); err != nil {
		t.Fatal(err)
	}
	if items, _ = s.list(); len(items) != 0 {
		t.Fatalf("seed must not return after the folder exists: %+v", items)
	}
}

func TestRoundTripRenameDuplicateDelete(t *testing.T) {
	s := testStore(t)
	want := document{Name: "icons/Logo", SVG: "<svg/>"}
	if err := s.write(want); err != nil {
		t.Fatal(err)
	}
	if got, err := s.read("icons/Logo"); err != nil || got != want {
		t.Fatalf("got %+v, %v", got, err)
	}
	if err := s.rename("icons/Logo", "brand/Logo"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.read("icons/Logo"); err == nil {
		t.Fatal("old name still readable")
	}
	if err := s.rename("brand/Logo", seedName); err == nil {
		t.Fatal("rename onto existing file must fail")
	}
	if err := s.duplicate("brand/Logo", "brand/Logo-copy"); err != nil {
		t.Fatal(err)
	}
	if got, err := s.read("brand/Logo-copy"); err != nil || got.SVG != "<svg/>" {
		t.Fatalf("duplicate: %+v, %v", got, err)
	}
	if err := s.remove("brand/Logo"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(s.dir, "icons")); err != nil {
		t.Fatal("empty folder must be kept")
	}
	if err := s.folderRemove("icons"); err != nil {
		t.Fatal(err)
	}
	if err := s.folderRemove("brand"); err == nil {
		t.Fatal("non-empty folder removed")
	}
}

func TestRejectsUnsafeNames(t *testing.T) {
	s := testStore(t)
	for _, name := range []string{"", "../evil", "a/../b", "a//b", "a/b/c/d", "/abs", ".hidden", "1abc", "a b", "x.svg", "a/"} {
		if err := s.write(document{Name: name, SVG: "<svg/>"}); err == nil {
			t.Fatalf("name %q accepted", name)
		}
		if _, err := s.read(name); err == nil {
			t.Fatalf("name %q readable", name)
		}
	}
	for _, name := range []string{"a/b/c", "../x", ""} {
		if err := s.folderCreate(name); err == nil {
			t.Fatalf("folder %q accepted", name)
		}
	}
}

func TestIndexAndFolders(t *testing.T) {
	s := testStore(t)
	for _, id := range []string{"nex/keystack/Logo", "nex/keystack/Splash", "web/Hero"} {
		if err := s.write(document{Name: id, SVG: "<svg/>"}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.folderCreate("empty"); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(s.dir, libraryIndexName))
	if err != nil {
		t.Fatal(err)
	}
	var index libraryIndex
	if err := json.Unmarshal(data, &index); err != nil || index.Format != libraryIndexFormat || len(index.Files) != 4 {
		t.Fatalf("bad index: %+v, %v", index, err)
	}
	folders, err := s.folders()
	if err != nil || len(folders) != 4 {
		t.Fatalf("folders: %v, %v", folders, err)
	}
	if err := s.folderRename("nex", "web/nex"); err == nil {
		t.Fatal("folder moved beyond the depth limit")
	}
	if err := s.folderRename("web", "site"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.read("site/Hero"); err != nil {
		t.Fatal("file not moved with its folder")
	}
}

func TestImportExport(t *testing.T) {
	s := testStore(t)
	if err := s.write(document{Name: "set/Star", SVG: "<svg><path/></svg>"}); err != nil {
		t.Fatal(err)
	}
	dest := t.TempDir()
	n, err := s.exportFolder(dest)
	if err != nil || n != 2 {
		t.Fatalf("export: %d, %v", n, err)
	}
	other := testStore(t)
	result, err := other.importFolder(filepath.Join(dest, libraryDirName))
	if err != nil || result.Imported != 1 || result.Skipped != 1 {
		t.Fatalf("import: %+v, %v", result, err)
	}
	loose := t.TempDir()
	os.WriteFile(filepath.Join(loose, "Loose.svg"), []byte("<svg/>"), 0o600)
	os.WriteFile(filepath.Join(loose, "notes.txt"), []byte("x"), 0o600)
	result, err = other.importFolder(loose)
	if err != nil || result.Imported != 1 {
		t.Fatalf("loose import: %+v, %v", result, err)
	}
	if _, err := s.exportFolder(s.dir); err == nil {
		t.Fatal("export into the library itself must fail")
	}
}
