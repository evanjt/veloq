package link

import (
	"fmt"
	"strconv"
	"strings"
)

// DefaultRelay is the relay a room is a WebSocket path under when the client names none.
const DefaultRelay = "wss://auth.veloq.fit/link/"

const maxAddress = 200

// Endpoints are the relay and STUN server a client uses, each empty while it follows Veloq's own.
type Endpoints struct {
	// Relay is a WebSocket address ending in "/", to which a room id is appended.
	Relay string
	// STUN is a STUN server as host:port.
	STUN string
}

// EndpointsFromEnvironment reads VELOQ_RELAY and VELOQ_STUN through get. An address of the wrong shape is an error, since a phone that cannot meet the client says nothing.
func EndpointsFromEnvironment(get func(string) string) (Endpoints, error) {
	endpoints := Endpoints{
		Relay: strings.TrimSpace(get("VELOQ_RELAY")),
		STUN:  strings.TrimSpace(get("VELOQ_STUN")),
	}
	if endpoints.Relay != "" && !validRelay(endpoints.Relay) {
		return Endpoints{}, fmt.Errorf("VELOQ_RELAY is not a ws:// or wss:// address ending in /: %s", endpoints.Relay)
	}
	if endpoints.STUN != "" && !validSTUN(endpoints.STUN) {
		return Endpoints{}, fmt.Errorf("VELOQ_STUN is not host:port: %s", endpoints.STUN)
	}
	return endpoints, nil
}

// RelayBase is the relay a room id is appended to.
func (e Endpoints) RelayBase() string {
	if e.Relay != "" {
		return e.Relay
	}
	return DefaultRelay
}

// STUNURL is the STUN server the client asks for its public address.
func (e Endpoints) STUNURL() string {
	if e.STUN != "" {
		return "stun:" + e.STUN
	}
	return STUNServer
}

func validRelay(text string) bool {
	rest, found := strings.CutPrefix(text, "wss://")
	if !found {
		rest, found = strings.CutPrefix(text, "ws://")
	}
	if !found || len(text) > maxAddress || !strings.HasSuffix(rest, "/") || strings.HasPrefix(rest, "/") {
		return false
	}
	if strings.ContainsAny(rest, "?#") {
		return false
	}
	for _, c := range []byte(rest) {
		if c <= ' ' || c > '~' {
			return false
		}
	}
	return true
}

func validSTUN(text string) bool {
	cut := strings.LastIndex(text, ":")
	if cut < 0 || len(text) > maxAddress {
		return false
	}
	host, port := text[:cut], text[cut+1:]
	number, err := strconv.Atoi(port)
	if err != nil || number <= 0 || number > 65535 {
		return false
	}
	bracketed := strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]")
	if bracketed {
		host = host[1 : len(host)-1]
	}
	if host == "" {
		return false
	}
	for _, c := range []byte(host) {
		letter := c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9'
		if !letter && c != '.' && c != '-' && !(c == ':' && bracketed) {
			return false
		}
	}
	return true
}
