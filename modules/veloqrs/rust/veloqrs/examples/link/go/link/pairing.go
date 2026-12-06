// Package link is the client side of the Veloq link: pairing, reply frames and the data channel.
package link

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"strings"
)

// PairingTTL is how long an invitation lasts, in seconds.
const PairingTTL = 120

// SecretBytes is the length of a pairing secret.
const SecretBytes = 32

// Role names the side a proof is made by, so one side's proof never verifies as the other's.
type Role string

const (
	RoleBrowser Role = "browser"
	RolePhone   Role = "phone"
)

// lengthed writes each field behind its four-byte big-endian length.
func lengthed(fields ...string) [][]byte {
	var parts [][]byte
	for _, field := range fields {
		parts = append(parts, binary.BigEndian.AppendUint32(nil, uint32(len(field))), []byte(field))
	}
	return parts
}

// digest is HMAC-SHA256 under key over the parts in order.
func digest(key []byte, parts ...[]byte) []byte {
	mac := hmac.New(sha256.New, key)
	for _, part := range parts {
		mac.Write(part)
	}
	return mac.Sum(nil)
}

// Proof is the HMAC a side sends to show it holds the secret, over its role and both fingerprints.
func Proof(secret []byte, role Role, browser, phone string) []byte {
	return digest(secret, lengthed(string(role), browser, phone)...)
}

// ProofsMatch compares two proofs in constant time.
func ProofsMatch(expected, given []byte) bool {
	return hmac.Equal(expected, given)
}

// RoomFor is the room a linked client and the phone meet in to reconnect.
func RoomFor(secret []byte, browser, phone string) string {
	parts := append([][]byte{[]byte("veloq link room")}, lengthed(browser, phone)...)
	return base64.RawURLEncoding.EncodeToString(digest(secret, parts...))
}

// FingerprintOf is the fingerprint of a certificate's DER bytes, in the pins' spelling.
func FingerprintOf(certificate []byte) string {
	sum := sha256.Sum256(certificate)
	return "sha-256 " + colons(sum[:])
}

// colons writes bytes as upper-case hex pairs joined by colons.
func colons(bytes []byte) string {
	pairs := make([]string, len(bytes))
	for i, b := range bytes {
		pairs[i] = fmt.Sprintf("%02X", b)
	}
	return strings.Join(pairs, ":")
}

// Spell puts a fingerprint in the spelling pins are kept under: hash name lower case, hex upper case.
func Spell(fingerprint string) (string, bool) {
	hash, hex, found := strings.Cut(strings.TrimSpace(fingerprint), " ")
	if !found {
		return "", false
	}
	return strings.ToLower(hash) + " " + strings.ToUpper(strings.TrimSpace(hex)), true
}

// OfferedFingerprint reads the fingerprint an SDP announces, in the pins' spelling.
func OfferedFingerprint(sdp string) (string, bool) {
	for _, line := range strings.Split(sdp, "\n") {
		if value, found := strings.CutPrefix(strings.TrimSpace(line), "a=fingerprint:"); found {
			return Spell(value)
		}
	}
	return "", false
}

// EncodeSecret writes bytes as unpadded URL-safe base64, the form secrets and proofs travel in.
func EncodeSecret(bytes []byte) string {
	return base64.RawURLEncoding.EncodeToString(bytes)
}

// DecodeSecret reads the bytes EncodeSecret wrote.
func DecodeSecret(text string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(text)
}
