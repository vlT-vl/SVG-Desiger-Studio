package integrity

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"debug/elf"
	"debug/macho"
	"debug/pe"
	_ "embed"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
)

//go:embed seal.bin
var sealData string

var Required string

var Expected string

const (
	markerLen = 16
	pubLen    = ed25519.PublicKeySize
	sigLen    = ed25519.SignatureSize
	sealLen   = markerLen + pubLen + sigLen
)

var (
	ErrUnsealed = errors.New("executable is not sealed")
	ErrTampered = errors.New("executable seal does not match its content")
	ErrForeign  = errors.New("executable is sealed by an unknown certificate")
	errFormat   = errors.New("unsupported executable format")
	errSeal     = errors.New("seal not found exactly once")
)

type section struct {
	name string
	off  int
	data []byte
}

type location struct {
	sec int
	idx int
}

func sections(data []byte) ([]section, error) {
	r := bytes.NewReader(data)
	var out []section
	add := func(name string, off, size uint64) error {
		if size == 0 {
			return nil
		}
		if off > uint64(len(data)) || size > uint64(len(data))-off {
			return errFormat
		}
		out = append(out, section{name: name, off: int(off), data: data[off : off+size]})
		return nil
	}
	switch {
	case bytes.HasPrefix(data, []byte("\x7fELF")):
		f, err := elf.NewFile(r)
		if err != nil {
			return nil, err
		}
		for _, s := range f.Sections {
			if s.Type == elf.SHT_NOBITS {
				continue
			}
			if err := add(s.Name, s.Offset, s.FileSize); err != nil {
				return nil, err
			}
		}
	case bytes.HasPrefix(data, []byte("MZ")):
		f, err := pe.NewFile(r)
		if err != nil {
			return nil, err
		}
		for _, s := range f.Sections {
			if err := add(s.Name, uint64(s.Offset), uint64(s.Size)); err != nil {
				return nil, err
			}
		}
	case len(data) >= 4 && (binary.LittleEndian.Uint32(data) == macho.Magic64 || binary.LittleEndian.Uint32(data) == macho.Magic32):
		f, err := macho.NewFile(r)
		if err != nil {
			return nil, err
		}
		for _, s := range f.Sections {
			if s.Offset == 0 {
				continue
			}
			if err := add(s.Seg+","+s.Name, uint64(s.Offset), s.Size); err != nil {
				return nil, err
			}
		}
	default:
		return nil, errFormat
	}
	return out, nil
}

func locate(secs []section, marker []byte) (location, error) {
	found := 0
	var loc location
	for i, s := range secs {
		rest := s.data
		base := 0
		for {
			at := bytes.Index(rest, marker)
			if at < 0 {
				break
			}
			if base+at+sealLen <= len(s.data) {
				loc = location{sec: i, idx: base + at}
			}
			found++
			rest = rest[at+1:]
			base += at + 1
		}
	}
	if found != 1 {
		return location{}, errSeal
	}
	return loc, nil
}

func digest(secs []section, loc location) []byte {
	h := sha256.New()
	var n [8]byte
	zero := make([]byte, pubLen+sigLen)
	for i, s := range secs {
		io.WriteString(h, s.name)
		binary.LittleEndian.PutUint64(n[:], uint64(len(s.data)))
		h.Write(n[:])
		if i != loc.sec {
			h.Write(s.data)
			continue
		}
		start := loc.idx + markerLen
		h.Write(s.data[:start])
		h.Write(zero)
		h.Write(s.data[start+pubLen+sigLen:])
	}
	return h.Sum(nil)
}

func allZero(b []byte) bool {
	for _, c := range b {
		if c != 0 {
			return false
		}
	}
	return true
}

func analyze(data []byte) ([]section, location, error) {
	if len(sealData) != sealLen {
		return nil, location{}, errSeal
	}
	secs, err := sections(data)
	if err != nil {
		return nil, location{}, err
	}
	loc, err := locate(secs, []byte(sealData[:markerLen]))
	return secs, loc, err
}

func verifyData(data []byte, required bool) error {
	return verifyDataWith(data, required, "")
}

func verifyDataWith(data []byte, required bool, expected string) error {
	secs, loc, err := analyze(data)
	if err != nil {
		return err
	}
	seal := secs[loc.sec].data[loc.idx : loc.idx+sealLen]
	pub := seal[markerLen : markerLen+pubLen]
	sig := seal[markerLen+pubLen:]
	if allZero(pub) && allZero(sig) {
		if required {
			return ErrUnsealed
		}
		return nil
	}
	if !ed25519.Verify(ed25519.PublicKey(pub), digest(secs, loc), sig) {
		return ErrTampered
	}
	if expected != "" && !strings.EqualFold(hex.EncodeToString(pub), expected) {
		return ErrForeign
	}
	return nil
}

func Verify() error {
	path, err := os.Executable()
	if err != nil {
		return err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return verifyDataWith(data, Required == "1", strings.TrimSpace(Expected))
}

func Seal(path string, key ed25519.PrivateKey) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	secs, loc, err := analyze(data)
	if err != nil {
		return fmt.Errorf("seal %s: %w", path, err)
	}
	sig := ed25519.Sign(key, digest(secs, loc))
	at := secs[loc.sec].off + loc.idx + markerLen
	copy(data[at:], key.Public().(ed25519.PublicKey))
	copy(data[at+pubLen:], sig)
	if err := verifyData(data, true); err != nil {
		return fmt.Errorf("seal %s: %w", path, err)
	}
	return os.WriteFile(path, data, info.Mode())
}
