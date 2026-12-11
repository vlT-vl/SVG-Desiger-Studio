package integrity

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func selfCopy(t *testing.T) (string, []byte) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "bin")
	if err := os.WriteFile(path, data, 0o755); err != nil {
		t.Fatal(err)
	}
	return path, data
}

func TestSealVerifyAndTamper(t *testing.T) {
	path, orig := selfCopy(t)
	if err := verifyData(orig, true); !errors.Is(err, ErrUnsealed) {
		t.Fatalf("unsealed binary must be refused when required, got %v", err)
	}
	if err := verifyData(orig, false); err != nil {
		t.Fatalf("unsealed binary must pass when not required, got %v", err)
	}
	_, key, _ := ed25519.GenerateKey(rand.Reader)
	if err := Seal(path, key); err != nil {
		t.Fatal(err)
	}
	sealed, _ := os.ReadFile(path)
	if err := verifyData(sealed, true); err != nil {
		t.Fatalf("sealed binary must verify, got %v", err)
	}
	secs, _, err := analyze(sealed)
	if err != nil {
		t.Fatal(err)
	}
	checked := 0
	for _, s := range secs {
		if len(s.data) < 64 || s.name == "" {
			continue
		}
		mod := append([]byte(nil), sealed...)
		mod[s.off+len(s.data)/2] ^= 0x01
		if err := verifyData(mod, true); err == nil {
			t.Fatalf("flipping a byte in %q must break the seal", s.name)
		}
		checked++
	}
	if checked == 0 {
		t.Fatal("no section was checked")
	}
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	swapped := append([]byte(nil), sealed...)
	secs2, loc, _ := analyze(swapped)
	at := secs2[loc.sec].off + loc.idx + markerLen
	copy(swapped[at:], other.Public().(ed25519.PublicKey))
	if err := verifyData(swapped, true); err == nil {
		t.Fatal("replacing the public key without re-signing must fail")
	}
}

func TestExpectedCertificate(t *testing.T) {
	path, _ := selfCopy(t)
	pub, key, _ := ed25519.GenerateKey(rand.Reader)
	if err := Seal(path, key); err != nil {
		t.Fatal(err)
	}
	sealed, _ := os.ReadFile(path)
	if err := verifyDataWith(sealed, true, hex.EncodeToString(pub)); err != nil {
		t.Fatalf("seal from the pinned certificate must verify, got %v", err)
	}
	otherPub, _, _ := ed25519.GenerateKey(rand.Reader)
	if err := verifyDataWith(sealed, true, hex.EncodeToString(otherPub)); !errors.Is(err, ErrForeign) {
		t.Fatalf("seal from another certificate must be refused, got %v", err)
	}
}
