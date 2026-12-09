package link

import (
	"encoding/json"
	"testing"
	"time"
)

func environment(values map[string]string) func(string) string {
	return func(name string) string { return values[name] }
}

func TestTheRelayAndSTUNServerDefaultToVeloqsAndFollowTheEnvironment(t *testing.T) {
	plain, err := EndpointsFromEnvironment(environment(nil))
	if err != nil {
		t.Fatal(err)
	}
	if plain.RelayBase() != DefaultRelay || plain.STUNURL() != STUNServer {
		t.Fatalf("defaults: %q %q", plain.RelayBase(), plain.STUNURL())
	}
	own, err := EndpointsFromEnvironment(environment(map[string]string{
		"VELOQ_RELAY": " wss://relay.example.org/rooms/ ",
		"VELOQ_STUN":  "203.0.113.9:3478",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if own.RelayBase() != "wss://relay.example.org/rooms/" || own.STUNURL() != "stun:203.0.113.9:3478" {
		t.Fatalf("named: %q %q", own.RelayBase(), own.STUNURL())
	}
}

func TestAnAddressOfTheWrongShapeIsRefused(t *testing.T) {
	for name, value := range map[string]string{
		"VELOQ_RELAY": "https://relay.example.org/link/",
	} {
		if _, err := EndpointsFromEnvironment(environment(map[string]string{name: value})); err == nil {
			t.Fatalf("%s=%s was accepted", name, value)
		}
	}
	for _, value := range []string{"wss://relay.example.org/link", "wss:///link/", "wss://relay.example.org/link/?x=1"} {
		if _, err := EndpointsFromEnvironment(environment(map[string]string{"VELOQ_RELAY": value})); err == nil {
			t.Fatalf("relay %q was accepted", value)
		}
	}
	for _, value := range []string{"stun.example.org", "stun.example.org:0", "stun.example.org:70000", ":3478"} {
		if _, err := EndpointsFromEnvironment(environment(map[string]string{"VELOQ_STUN": value})); err == nil {
			t.Fatalf("stun %q was accepted", value)
		}
	}
}

func TestAnInvitationNamesTheAddressesOnlyWhenTheClientHasItsOwn(t *testing.T) {
	read := func(endpoints Endpoints) map[string]any {
		_, _, text, err := invite("sha-256 AA:AA", time.Unix(1000, 0), endpoints)
		if err != nil {
			t.Fatal(err)
		}
		var fields map[string]any
		if err := json.Unmarshal([]byte(text), &fields); err != nil {
			t.Fatal(err)
		}
		return fields
	}
	plain := read(Endpoints{})
	if _, has := plain["relay"]; has {
		t.Fatalf("a default invitation named a relay: %v", plain)
	}
	if _, has := plain["stun"]; has {
		t.Fatalf("a default invitation named a STUN server: %v", plain)
	}
	named := read(Endpoints{Relay: "wss://relay.example.org/rooms/", STUN: "203.0.113.9:3478"})
	if named["relay"] != "wss://relay.example.org/rooms/" || named["stun"] != "203.0.113.9:3478" {
		t.Fatalf("named: %v", named)
	}
}
