package link

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"time"
)

// Exchange moves the offer to the phone waiting in room and returns its answer.
type Exchange func(room, offer string, wait time.Duration) (string, error)

// Settings is what a run calls itself and how long it waits.
type Settings struct {
	Name    string
	Version string
	Wait    time.Duration
	// PhoneAddress is an address the athlete gave for the phone's direct listener. It is tried before the kept one.
	PhoneAddress netip.AddrPort
	// Endpoints name the relay and STUN server this run uses in place of Veloq's own.
	Endpoints Endpoints
	// DirectOnly never contacts the relay: a reconnect that cannot reach the phone's address fails.
	DirectOnly bool
}

const (
	channelWait   = 15 * time.Second
	reconnectWait = 20 * time.Second
	pollEvery     = 500 * time.Millisecond
	// directWait is how long a direct attempt gets to open and say hello before the relay is used.
	directWait = 3 * time.Second
)

// Pair links this computer to the phone. show is handed the invitation text to draw as a QR code.
func Pair(exchange Exchange, settings Settings, now time.Time, show func(string)) (Saved, *Connection, Hello, error) {
	identity, err := NewIdentity()
	if err != nil {
		return Saved{}, nil, Hello{}, err
	}
	fingerprint, err := identity.Fingerprint()
	if err != nil {
		return Saved{}, nil, Hello{}, err
	}
	room, secret, invitation, err := invite(fingerprint, now, settings.Endpoints)
	if err != nil {
		return Saved{}, nil, Hello{}, err
	}
	show(invitation)

	conn, offer, err := Offer(identity, settings.Endpoints)
	if err != nil {
		return Saved{}, nil, Hello{}, err
	}
	closeOnError := func(err error) (Saved, *Connection, Hello, error) {
		conn.Close()
		return Saved{}, nil, Hello{}, err
	}
	answer, err := exchange(room, offer, PairingTTL*time.Second)
	if err != nil {
		return closeOnError(err)
	}
	phone, err := conn.AcceptAnswer(answer, "")
	if err != nil {
		return closeOnError(err)
	}
	if err := conn.Open(channelWait); err != nil {
		return closeOnError(err)
	}
	if err := proveBoth(conn, settings, secret, fingerprint, phone); err != nil {
		return closeOnError(err)
	}
	hello, err := conn.Hello(settings.Name, settings.Version, settings.Wait)
	if err != nil {
		return closeOnError(err)
	}
	saved := Saved{Certificate: identity.PEM, Secret: EncodeSecret(secret), Phone: phone}
	saved.WithHello(hello)
	return saved, conn, hello, nil
}

// invite makes the room, the one-time secret and the text the QR code carries.
func invite(fingerprint string, now time.Time, endpoints Endpoints) (string, []byte, string, error) {
	roomBytes := make([]byte, 16)
	secret := make([]byte, SecretBytes)
	if _, err := rand.Read(roomBytes); err != nil {
		return "", nil, "", err
	}
	if _, err := rand.Read(secret); err != nil {
		return "", nil, "", err
	}
	room := EncodeSecret(roomBytes)
	fields := map[string]any{
		"v":      2,
		"room":   room,
		"secret": EncodeSecret(secret),
		"fp":     fingerprint,
		"exp":    now.Unix() + PairingTTL,
		"kind":   "computer",
		"scope":  []string{"read"},
	}
	if endpoints.Relay != "" {
		fields["relay"] = endpoints.Relay
	}
	if endpoints.STUN != "" {
		fields["stun"] = endpoints.STUN
	}
	text, err := json.Marshal(fields)
	return room, secret, string(text), err
}

// proveBoth swaps proofs of the secret, then waits for the athlete to confirm on the phone.
func proveBoth(conn *Connection, settings Settings, secret []byte, fingerprint, phone string) error {
	mine := Proof(secret, RoleBrowser, fingerprint, phone)
	reply, err := conn.AskUnversioned("pair.prove", map[string]any{
		"proof": EncodeSecret(mine),
		"name":  settings.Name,
	}, settings.Wait)
	if err != nil {
		return err
	}
	var proved struct {
		PhoneProof string `json:"phoneProof"`
	}
	if err := json.Unmarshal(reply.Result, &proved); err != nil {
		return fmt.Errorf("the phone sent what could not be read: %w", err)
	}
	given, err := DecodeSecret(proved.PhoneProof)
	theirs := Proof(secret, RolePhone, fingerprint, phone)
	if err != nil || !ProofsMatch(theirs, given) {
		return errors.New("the phone could not prove the secret")
	}
	return awaitConfirmation(conn, settings.Wait)
}

// awaitConfirmation polls the phone until the athlete accepts, declines or the wait ends.
func awaitConfirmation(conn *Connection, wait time.Duration) error {
	deadline := time.Now().Add(PairingTTL * time.Second)
	for {
		reply, err := conn.AskUnversioned("pair.status", nil, wait)
		if err != nil {
			return err
		}
		var status string
		if err := json.Unmarshal(reply.Result, &status); err != nil {
			return fmt.Errorf("the phone sent what could not be read: %w", err)
		}
		switch status {
		case "confirmed":
			return nil
		case "declined", "refused":
			return errors.New(FarewellDeclined.Advice())
		}
		if time.Now().After(deadline) {
			return ErrTimedOut
		}
		time.Sleep(pollEvery)
	}
}

// ErrNoPhoneAddress is the failure of a direct-only reconnect that has no address to try.
var ErrNoPhoneAddress = errors.New("direct connection only, and no phone address is known: set VELOQ_LINK_PHONE or connect once through the relay")

// Unreachable is the failure of a direct-only reconnect whose address did not answer.
type Unreachable struct{ Address netip.AddrPort }

func (u Unreachable) Error() string {
	return fmt.Sprintf("the phone did not answer at %s: open Veloq on it, on the same network, with direct connections switched on", u.Address)
}

// Reconnect links to the phone paired earlier, with no QR. An address the athlete gave, else the one the pairing kept, is tried first with no relay and no ICE server. When it does not open within a few seconds the relay is used, unless settings.DirectOnly is set, which fails instead.
func Reconnect(exchange Exchange, settings Settings, saved Saved) (*Connection, Hello, error) {
	address, known := saved.Address()
	if settings.PhoneAddress.IsValid() {
		address, known = settings.PhoneAddress, true
	}
	switch {
	case known:
		if conn, hello, err := reconnectDirect(settings, saved, address); err == nil {
			return conn, hello, nil
		}
		if settings.DirectOnly {
			return nil, Hello{}, Unreachable{address}
		}
	case settings.DirectOnly:
		return nil, Hello{}, ErrNoPhoneAddress
	}
	return reconnectRelayed(exchange, settings, saved)
}

func reconnectDirect(settings Settings, saved Saved, address netip.AddrPort) (*Connection, Hello, error) {
	identity, err := IdentityFromPEM(saved.Certificate)
	if err != nil {
		return nil, Hello{}, err
	}
	secret, err := DecodeSecret(saved.Secret)
	if err != nil {
		return nil, Hello{}, err
	}
	conn, err := Direct(identity, secret, saved.Phone, address)
	if err != nil {
		return nil, Hello{}, err
	}
	if err := conn.Open(directWait); err != nil {
		conn.Close()
		return nil, Hello{}, err
	}
	hello, err := conn.Hello(settings.Name, settings.Version, directWait)
	if err != nil {
		conn.Close()
		return nil, Hello{}, err
	}
	return conn, hello, nil
}

func reconnectRelayed(exchange Exchange, settings Settings, saved Saved) (*Connection, Hello, error) {
	identity, err := IdentityFromPEM(saved.Certificate)
	if err != nil {
		return nil, Hello{}, err
	}
	secret, err := DecodeSecret(saved.Secret)
	if err != nil {
		return nil, Hello{}, err
	}
	fingerprint, err := identity.Fingerprint()
	if err != nil {
		return nil, Hello{}, err
	}
	conn, offer, err := Offer(identity, settings.Endpoints)
	if err != nil {
		return nil, Hello{}, err
	}
	fail := func(err error) (*Connection, Hello, error) {
		conn.Close()
		return nil, Hello{}, err
	}
	answer, err := exchange(RoomFor(secret, fingerprint, saved.Phone), offer, reconnectWait)
	if err != nil {
		return fail(err)
	}
	if _, err := conn.AcceptAnswer(answer, saved.Phone); err != nil {
		return fail(err)
	}
	if err := conn.Open(channelWait); err != nil {
		return fail(err)
	}
	hello, err := conn.Hello(settings.Name, settings.Version, settings.Wait)
	if err != nil {
		return fail(err)
	}
	return conn, hello, nil
}

// Read is one answered read, named by its method.
type Read struct {
	Method string
	Answer
}

// ReadLibrary takes a first look at the library: the newest activities, this week against last, the fitness screen and the newest activity's record.
func ReadLibrary(conn *Connection, wall int64, wait time.Duration) ([]Read, error) {
	asks := []struct {
		method string
		params map[string]any
	}{
		{"feed.page", RecentFeedParams(wall, 30, 5)},
		{"feed.summary", SummaryParams(wall)},
		{"fitness.screen", FitnessScreenParams(wall)},
	}
	pending := make([]*Pending, len(asks))
	for i, ask := range asks {
		sent, err := conn.SendRead(ask.method, ask.params)
		if err != nil {
			return nil, err
		}
		pending[i] = sent
	}
	var reads []Read
	for i, sent := range pending {
		got, err := sent.Wait(wait)
		if err != nil {
			return nil, err
		}
		reads = append(reads, Read{asks[i].method, got})
	}
	page := struct {
		Cards []struct {
			ID json.RawMessage `json:"id"`
		} `json:"cards"`
	}{}
	if err := json.Unmarshal(reads[0].Result, &page); err != nil {
		return nil, fmt.Errorf("the phone sent what could not be read: %w", err)
	}
	if len(page.Cards) == 0 {
		return reads, nil
	}
	sent, err := conn.SendRead("activity.record", map[string]any{"id": page.Cards[0].ID})
	if err != nil {
		return nil, err
	}
	got, err := sent.Wait(wait)
	if err != nil {
		return nil, err
	}
	return append(reads, Read{"activity.record", got}), nil
}
