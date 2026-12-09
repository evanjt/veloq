package link

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net/netip"
	"os"
	"path/filepath"
)

// Saved is what a paired client keeps: its certificate as PEM, the pairing secret and the phone's fingerprint.
type Saved struct {
	Certificate string `json:"certificate"`
	Secret      string `json:"secret"`
	Phone       string `json:"phone"`
	// PhoneAddress is where the phone's direct listener last said it was open, as address:port.
	PhoneAddress string `json:"phoneAddress,omitempty"`
}

// Address is the kept phone address, when there is one that reads as an address and port.
func (s Saved) Address() (netip.AddrPort, bool) {
	address, err := netip.ParseAddrPort(s.PhoneAddress)
	return address, err == nil
}

// WithHello keeps the address a hello names, when it differs from the one kept. It reports whether the pairing changed.
func (s *Saved) WithHello(hello Hello) bool {
	address, named := hello.DirectAddress()
	if !named || address.String() == s.PhoneAddress {
		return false
	}
	s.PhoneAddress = address.String()
	return true
}

// Load reads the pairing kept at path, or returns nil when there is none yet.
func Load(path string) (*Saved, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var saved Saved
	if err := json.Unmarshal(data, &saved); err != nil {
		return nil, err
	}
	return &saved, nil
}

// Save writes the pairing to path, readable by its owner alone.
func (s Saved) Save(path string) error {
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}
