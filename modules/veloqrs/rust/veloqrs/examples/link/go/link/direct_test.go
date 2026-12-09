package link

import (
	"encoding/json"
	"errors"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func helloWith(t *testing.T, text string) Hello {
	t.Helper()
	var hello Hello
	if err := json.Unmarshal([]byte(text), &hello); err != nil {
		t.Fatal(err)
	}
	return hello
}

func TestAHelloNamesTheDirectAddressOnlyWhenItIsValid(t *testing.T) {
	good := helloWith(t, `{"direct":{"address":"192.0.2.10","port":29170}}`)
	if address, ok := good.DirectAddress(); !ok || address.String() != "192.0.2.10:29170" {
		t.Fatalf("got %v %v", address, ok)
	}
	for _, text := range []string{
		`{}`,
		`{"direct":{"address":"not an address","port":1}}`,
		`{"direct":{"address":"192.0.2.10","port":70000}}`,
		`{"direct":{"address":"192.0.2.10","port":0}}`,
	} {
		if _, ok := helloWith(t, text).DirectAddress(); ok {
			t.Errorf("%s read as an address", text)
		}
	}
}

func TestTheSavedAddressChangesOnlyWhenAHelloNamesAnotherOne(t *testing.T) {
	var saved Saved
	hello := helloWith(t, `{"direct":{"address":"192.0.2.10","port":29170}}`)
	if !saved.WithHello(hello) || saved.PhoneAddress != "192.0.2.10:29170" {
		t.Fatalf("the address was not kept: %q", saved.PhoneAddress)
	}
	if saved.WithHello(hello) {
		t.Error("the same address reported a change")
	}
	if saved.WithHello(helloWith(t, `{}`)) || saved.PhoneAddress != "192.0.2.10:29170" {
		t.Error("a hello with no address dropped the kept one")
	}
}

func TestADirectDescriptionRepeatsTheOffersMid(t *testing.T) {
	text := DirectDescription(DirectCredentials{"ab", "cd"}, "sha-256 BB", netip.MustParseAddrPort("[2001:db8::1]:4000"), "audio")
	for _, want := range []string{"a=mid:audio\r\n", "a=group:BUNDLE audio\r\n", "c=IN IP6 2001:db8::1\r\n", "2130706431 2001:db8::1 4000 typ host\r\n"} {
		if !strings.Contains(text, want) {
			t.Errorf("missing %q", want)
		}
	}
	if midOf("v=0\r\na=mid:0\r\n") != "0" || midOf("v=0") != "0" {
		t.Error("midOf")
	}
}

func TestADirectOnlyReconnectWithNoAddressNeverReachesTheRelay(t *testing.T) {
	relayed := false
	exchange := func(string, string, time.Duration) (string, error) { relayed = true; return "", nil }
	_, _, err := Reconnect(exchange, Settings{DirectOnly: true}, Saved{})
	if !errors.Is(err, ErrNoPhoneAddress) || relayed {
		t.Fatalf("err %v, relayed %v", err, relayed)
	}
}
