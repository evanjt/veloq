// Package link is the client side of the Veloq link: pairing, reply frames and the data channel.
package link

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"net/netip"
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

// DirectCredentials are the ICE username fragment and password of a direct link, in lower-case hex.
type DirectCredentials struct {
	Ufrag string
	Pwd   string
}

// DirectCredentialsFor derives what a direct link checks connectivity under: an HMAC of both fingerprints under the pairing secret, one label for each.
func DirectCredentialsFor(secret []byte, browser, phone string) DirectCredentials {
	mac := func(label string) []byte {
		return digest(secret, append([][]byte{[]byte(label)}, lengthed(browser, phone)...)...)
	}
	return DirectCredentials{
		Ufrag: hex.EncodeToString(mac("veloq link direct ufrag")[:8]),
		Pwd:   hex.EncodeToString(mac("veloq link direct pwd")),
	}
}

// DirectDescription is the answer a client sets for a direct link: the phone as an ICE-lite agent at address, sending the first DTLS message. mid is the one the client's offer names.
func DirectDescription(credentials DirectCredentials, phoneFingerprint string, address netip.AddrPort, mid string) string {
	family := "IP4"
	if !address.Addr().Unmap().Is4() {
		family = "IP6"
	}
	ip := address.Addr().Unmap()
	lines := []string{
		"v=0",
		"o=- 1 2 IN IP4 127.0.0.1",
		"s=-",
		"t=0 0",
		"a=ice-lite",
		"a=group:BUNDLE " + mid,
		"m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
		fmt.Sprintf("c=IN %s %s", family, ip),
		"a=mid:" + mid,
		"a=ice-ufrag:" + credentials.Ufrag,
		"a=ice-pwd:" + credentials.Pwd,
		"a=fingerprint:" + phoneFingerprint,
		"a=setup:active",
		"a=sctp-port:5000",
		"a=max-message-size:262144",
		fmt.Sprintf("a=candidate:1 1 udp 2130706431 %s %d typ host", ip, address.Port()),
		"a=end-of-candidates",
	}
	return strings.Join(lines, "\r\n") + "\r\n"
}
